import { runBars, BarsState } from './vendor/makefun-bars.ts';
import type { Batch, OrderInput } from './vendor/makefun-bars.ts';

interface Tranche {
  id: string;
  levelBps: number;
  entryPrice: bigint;
  notional: bigint;
}

interface PendingBuy {
  client_id: string;
  symbol: string;
  decisionClose: bigint;
  notional: bigint;
  levelBps: number;
}

const LEVELS = [10, 22, 34, 46, 58, 70, 82, 94];

class BotState {
  closes: bigint[] = [];
  ema: number | null = null;
  levelStates: Map<number, boolean> = new Map(LEVELS.map(bps => [bps, true]));
  activeTranches: Tranche[] = [];
  pendingBuys: Map<string, PendingBuy> = new Map();
}

const botState = new BotState();

async function main() {
  await runBars({
    async onBatch(state: BarsState, batch: Batch): Promise<OrderInput[]> {
      const symbol = state.hello.symbols[0]?.symbol;
      if (!symbol) return [];

      const currentClose = state.close(symbol);
      if (currentClose === null) return [];

      // 1. Process fills from this batch
      for (const fill of batch.fills) {
        const pending = botState.pendingBuys.get(fill.client_id);
        if (pending) {
          botState.pendingBuys.delete(fill.client_id);
          if (fill.status === 'filled') {
            const notional = BigInt(fill.notional_quote_units);
            botState.activeTranches.push({
              id: fill.client_id,
              levelBps: pending.levelBps,
              entryPrice: pending.decisionClose,
              notional,
            });
          }
        }
      }

      // 2. Update closes and EMA(60)
      botState.closes.push(currentClose);
      const closesCount = botState.closes.length;

      if (closesCount === 60 && botState.ema === null) {
        let sum = 0n;
        for (let i = closesCount - 60; i < closesCount; i++) {
          sum += botState.closes[i]!;
        }
        botState.ema = Number(sum) / 60;
      } else if (closesCount > 60 && botState.ema !== null) {
        const k = 2 / 61;
        botState.ema = Number(currentClose) * k + botState.ema * (1 - k);
      }

      // Do not act until at least 10 bars seen
      if (closesCount < 10) {
        return [];
      }

      // 3. Reference ref = highest close of the last 60 bars INCLUDING the current bar
      const lookbackEnd = closesCount;
      const lookbackStart = Math.max(0, lookbackEnd - 60);
      let ref = 0n;
      for (let i = lookbackStart; i < lookbackEnd; i++) {
        const c = botState.closes[i]!;
        if (c > ref) ref = c;
      }

      const quoteScale = state.hello.capital.quote_scale;
      const minNotional = 100n * 10n ** BigInt(quoteScale);

      const orders: OrderInput[] = [];

      // 4. Check Per-Tranche Exits
      const currentQty = state.positions.get(symbol)?.qty ?? 0n;
      const totalCost = state.positions.get(symbol)?.cost ?? 0n;

      if (currentQty === 0n) {
        botState.activeTranches = [];
        for (const levelBps of LEVELS) {
          botState.levelStates.set(levelBps, true);
        }
      }

      if (currentQty > 0n && totalCost > 0n && botState.activeTranches.length > 0) {
        let remainingQty = currentQty;
        const survivingTranches: Tranche[] = [];
        for (const tranche of botState.activeTranches) {
          // Exit when close >= tranche entry price * (1 + 31 / 10000)
          const exitTriggerPrice = (tranche.entryPrice * 10031n) / 10000n;
          if (currentClose >= exitTriggerPrice) {
            let trancheQty = (currentQty * tranche.notional) / totalCost;
            if (trancheQty > remainingQty) trancheQty = remainingQty;
            if (trancheQty <= 0n) {
              survivingTranches.push(tranche);
              continue;
            }

            const sellValue = state.value(symbol, trancheQty, currentClose);
            const isEmptying = (trancheQty >= remainingQty);

            if (sellValue < minNotional && !isEmptying) {
              survivingTranches.push(tranche);
            } else {
              const clientId = state.clientId();
              orders.push({
                side: 'sell',
                symbol,
                qty: trancheQty,
                max_slippage_bps: 10000,
                client_id: clientId,
              });
              remainingQty -= trancheQty;
            }
          } else {
            survivingTranches.push(tranche);
          }
        }
        botState.activeTranches = survivingTranches;
      }

      // If any sell is due, the reply contains sells only (no buys mixed in)
      if (orders.length > 0) {
        return orders;
      }

      // 5. Downtrend brake check
      let suppressBuys = false;
      if (botState.ema !== null && Number(currentClose) < botState.ema) {
        if (totalCost >= (state.equity * 50n) / 100n) {
          suppressBuys = true;
        }
      }

      // 6. Ladder & Re-arming
      for (const levelBps of LEVELS) {
        const levelTrigger = (ref * (10000n - BigInt(levelBps))) / 10000n;
        const rearmTrigger = (ref * (10000n - BigInt(levelBps) + 8n)) / 10000n;

        const armed = botState.levelStates.get(levelBps) ?? true;

        if (!armed) {
          if (currentClose > rearmTrigger) {
            botState.levelStates.set(levelBps, true);
          }
        }

        const currentArmed = botState.levelStates.get(levelBps) ?? true;
        if (currentArmed && !suppressBuys && currentClose <= levelTrigger) {
          const equity = state.equity;
          let notional = equity / 8n; // 12.5% of current equity
          const cash = state.cash;
          if (notional > cash) notional = cash;
          const room = state.weightRoom(symbol);
          if (notional > room) notional = room;

          if (notional >= minNotional && notional > 0n) {
            const clientId = state.clientId();
            botState.levelStates.set(levelBps, false);
            botState.pendingBuys.set(clientId, {
              client_id: clientId,
              symbol,
              decisionClose: currentClose,
              notional,
              levelBps,
            });
            orders.push({
              side: 'buy',
              symbol,
              notional_quote_units: notional,
              max_slippage_bps: 10000,
              client_id: clientId,
            });
          }
        }
      }

      return orders;
    },
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
