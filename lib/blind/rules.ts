/**
 * The rules of Blind Claw, as contracts/contracts/BlindClaw.sol applies them. Each side shares 100 points of grip
 * between five bears, each bear goes to the bigger grip, and more bears wins. There are no dice. The live machine
 * works this out on encrypted values; this is the same arithmetic on plain numbers, for practice and for showing a
 * result.
 */

export const BEAR_NAMES = ["Orange", "Yellow", "Green", "Blue", "Pink"] as const;
export const BUDGET = 100;
/** ClawFi's share of a won pot, in hundredths of a percent. */
export const FEE_BPS = 500n;

/** Grip on the orange, yellow, green, blue and pink bears. */
export type Split = [number, number, number, number, number];
export type Take = "you" | "rival" | "none";
export type Winner = "you" | "rival" | "level";

export const emptySplit = (): Split => [0, 0, 0, 0, 0];
export const evenSplit = (): Split => [20, 20, 20, 20, 20];
export const spent = (split: Split): number => split.reduce((sum, grip) => sum + grip, 0);

export const isValidSplit = (split: Split): boolean =>
  split.every((grip) => Number.isInteger(grip) && grip >= 0) && spent(split) <= BUDGET;

/** Puts `grip` on one bear, never more than the other four leave free. */
export function setGrip(split: Split, bear: number, grip: number): Split {
  const free = BUDGET - spent(split) + split[bear];
  const next = [...split] as Split;
  next[bear] = Math.max(0, Math.min(free, Math.round(Number.isFinite(grip) ? grip : 0)));
  return next;
}

export function winnerOf(takes: readonly Take[]): Winner {
  const mine = takes.filter((take) => take === "you").length;
  const theirs = takes.filter((take) => take === "rival").length;
  return mine > theirs ? "you" : theirs > mine ? "rival" : "level";
}

/** Who takes each bear. A split that breaks the rules counts as no grip at all, as in the contract. */
export function judge(you: Split, rival: Split): Take[] {
  const mine = isValidSplit(you) ? you : emptySplit();
  const theirs = isValidSplit(rival) ? rival : emptySplit();
  return mine.map((grip, i) => (grip > theirs[i] ? "you" : theirs[i] > grip ? "rival" : "none"));
}

/** Reads the machine's two bitmasks from one side: `mine` has a bit for each bear that side took. */
export const takesFrom = (mine: number, theirs: number): Take[] =>
  BEAR_NAMES.map((_, i) => ((mine >> i) & 1 ? "you" : (theirs >> i) & 1 ? "rival" : "none"));

/** What the winner is paid: both entries less the fee. */
export const prizeOf = (entry: bigint): bigint => 2n * entry - (2n * entry * FEE_BPS) / 10_000n;
