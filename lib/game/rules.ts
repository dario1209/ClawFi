/**
 * The rules of a claw match, as the contracts compute them (contracts/contracts/ClawArena.sol).
 *
 * The live arena does all of this on encrypted values. This file is the same arithmetic on plain numbers. The
 * screen uses it for two things only: telling a player their own odds while they aim, and settling a practice
 * match against the scripted opponent. It never decides a live match.
 */

/** Bears are numbered 1 to 5 from left to right, the same as the arena. */
export const SLOTS = [1, 2, 3, 4, 5] as const;
export type Slot = (typeof SLOTS)[number];

/** Grip and precision share one budget: together they may not pass this. */
export const BUDGET = 100;
/** Grab rolls are drawn in [0, ROLL_BOUND). */
export const ROLL_BOUND = 128;

export type Tier = 0 | 1 | 2;

export type Bear = {
  slot: Slot;
  tier: Tier;
  /** Grip the bear takes off before the grab roll. A harder bear needs a firmer grip. */
  penalty: number;
};

/** What the machine's players are told about a bear. Matches deploy.ts: slots 1-3 Common, 4 Rare, 5 Legendary. */
export const TIER_NAMES: Record<Tier, string> = { 0: "Common", 1: "Rare", 2: "Legendary" };

export const BEARS: readonly Bear[] = [
  { slot: 1, tier: 0, penalty: 0 },
  { slot: 2, tier: 0, penalty: 0 },
  { slot: 3, tier: 0, penalty: 0 },
  { slot: 4, tier: 1, penalty: 20 },
  { slot: 5, tier: 2, penalty: 40 },
];

export type Move = { slot: Slot; grip: number; precision: number };

/** A move that follows the rules. Anything else the arena turns into grip 0 and precision 0. */
export function isValidMove(move: Move): boolean {
  return (
    SLOTS.includes(move.slot) &&
    Number.isInteger(move.grip) &&
    Number.isInteger(move.precision) &&
    move.grip >= 0 &&
    move.precision >= 0 &&
    move.grip + move.precision <= BUDGET
  );
}

/** The arena's grip scaling: grip 100 with no penalty maps to 128, so it always grabs. */
function threshold(grip: number, penalty: number): number {
  const effective = Math.max(grip - penalty, 0);
  return effective + (effective >> 2) + (effective >> 5);
}

/** The chance, from 0 to 1, that a grab on this bear holds. Shown to a player about their own move only. */
export function grabChance(slot: Slot, grip: number): number {
  const bear = BEARS[slot - 1];
  return Math.min(threshold(grip, bear.penalty), ROLL_BOUND) / ROLL_BOUND;
}

export type Winner = "a" | "b" | "draw";
export type Resolution = { winner: Winner; capturedSlot: Slot | null };

/**
 * Settles two moves with the given draws. Same order as the contract: both grabs roll, then a shared bear goes
 * to the steadier hand first (a coin flip breaks a tie), then the higher tier wins. Only the winner and the bear
 * are returned, because that is all the arena ever makes public.
 */
export function resolve(
  a: Move,
  b: Move,
  draws: { rollA: number; rollB: number; aFirstOnTie: boolean },
): Resolution {
  const sanitize = (move: Move): Move => (isValidMove(move) ? move : { slot: move.slot, grip: 0, precision: 0 });
  const moveA = sanitize(a);
  const moveB = sanitize(b);

  const successA = draws.rollA < threshold(moveA.grip, BEARS[moveA.slot - 1].penalty);
  const successB = draws.rollB < threshold(moveB.grip, BEARS[moveB.slot - 1].penalty);

  const same = moveA.slot === moveB.slot;
  const aFirst =
    moveA.precision > moveB.precision ? true : moveA.precision === moveB.precision ? draws.aFirstOnTie : false;
  const aCaptures = successA && (!same || aFirst || !successB);
  const bCaptures = successB && (!same || !aFirst || !successA);

  // Tier value is 0 for "nothing captured", otherwise tier + 1, so any capture beats an empty claw.
  const valueA = aCaptures ? BEARS[moveA.slot - 1].tier + 1 : 0;
  const valueB = bCaptures ? BEARS[moveB.slot - 1].tier + 1 : 0;

  if (valueA > valueB) return { winner: "a", capturedSlot: moveA.slot };
  if (valueB > valueA) return { winner: "b", capturedSlot: moveB.slot };
  return { winner: "draw", capturedSlot: null };
}
