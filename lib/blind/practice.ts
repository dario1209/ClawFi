/** Blind Claw played in the page alone against the computer: the same rules, nothing sent and nothing at stake. */
import { computerSplit } from "./computer";
import { judge, prizeOf, winnerOf, type Split } from "./rules";
import { BlindError, UNIT, type BlindSource, type Coin, type Result } from "./types";

const COINS: Coin[] = [
  { index: 0, name: "CLAW", entry: 10n * UNIT },
  { index: 1, name: "ZAMA", entry: 220n * UNIT },
  { index: 2, name: "USDC", entry: 10n * UNIT },
  { index: 3, name: "USDT", entry: 10n * UNIT },
  { index: 4, name: "WETH", entry: (7n * UNIT) / 1000n },
];
/** Each coin starts with enough for ten matches. */
const MATCHES = 10n;

export type PracticeOptions = {
  /** Between 0 and 1. */
  random?: () => number;
  /** How long each step pretends to take. */
  stepMs?: number;
};

export function createPracticeBlind({ random, stepMs = 500 }: PracticeOptions = {}): BlindSource {
  const held = COINS.map((coin) => coin.entry * MATCHES);
  let id = 0n;
  const pause = () => new Promise<void>((resolve) => setTimeout(resolve, stepMs));

  return {
    kind: "practice",
    coins: async () => COINS,
    balance: async (index) => held[index],

    async play(index, split: Split, progress): Promise<Result> {
      const coin = COINS[index];
      if (held[index] < coin.entry) throw new BlindError(`You are out of practice ${coin.name}.`);
      progress("sealing");
      await pause();
      progress("comparing");
      await pause();
      const takes = judge(split, computerSplit(random));
      const winner = winnerOf(takes);
      if (winner === "you") held[index] += prizeOf(coin.entry) - coin.entry;
      if (winner === "rival") held[index] -= coin.entry;
      return { id: ++id, coin, split, takes, winner, rival: "computer" };
    },

    catchUp: async () => ({ waiting: [], results: [] }),
    withdraw: async () => undefined,
    topUp: async () => void COINS.forEach((coin, i) => (held[i] += coin.entry * MATCHES)),
  };
}
