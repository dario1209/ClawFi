/**
 * The reveal of a Blind Claw match: the two claws work along the row at once, each lifting the bears its side took.
 * A bear with equal grip is left alone. Like the Face-Off reveal, it only shows a result that is already settled.
 */
import type { Take } from "../blind/rules";
import type { Slot } from "../game/rules";
import { LAYOUT, parkFor, RAIL_MIN, type Side } from "./choreography";
import type { ClawTarget } from "./motion";

const { rest, hover, reach, slotX } = LAYOUT;
/** How high a bear is lifted before it is set down again, as a cable length. */
const LIFT = 240;
/** Seconds a claw spends on one bear, and when in that time it lets go. */
const GRAB = 2.25;
const RELEASE = 1.95;
const PARK: Record<Side, number> = { you: RAIL_MIN, them: parkFor(null) };

export type ContestFrame = {
  you: ClawTarget;
  them: ClawTarget;
  /** The bears off the floor just now, and whose claw has each. */
  holds: Partial<Record<Slot, Side>>;
  /** The bears whose owner can now be shown. */
  decided: Slot[];
};

const slotsOf = (takes: readonly Take[], take: Take): Slot[] =>
  takes.flatMap((found, i) => (found === take ? [(i + 1) as Slot] : []));

/** Seconds from the start of a reveal until its result can be announced. */
export function contestLength(takes: readonly Take[]): number {
  const most = Math.max(slotsOf(takes, "you").length, slotsOf(takes, "rival").length);
  return most * GRAB + 0.9;
}

export function contestFrame(takes: readonly Take[], seconds: number): ContestFrame {
  const frame: ContestFrame = {
    you: { x: slotX[3], length: hover, grip: 0, tremble: 0 },
    them: { x: PARK.them, length: rest, grip: 0, tremble: 0 },
    holds: {},
    decided: seconds >= contestLength(takes) - 0.5 ? slotsOf(takes, "none") : [],
  };

  for (const [side, take] of [
    ["you", "you"],
    ["them", "rival"],
  ] as const) {
    // Each starts from its own end of the rail, so neither has far to go.
    const slots = side === "you" ? slotsOf(takes, take) : slotsOf(takes, take).reverse();
    const claw = frame[side];
    const turn = Math.floor(seconds / GRAB);
    frame.decided.push(...slots.filter((_, i) => seconds >= i * GRAB + RELEASE));

    if (turn >= slots.length) {
      frame[side] = { ...claw, x: PARK[side], length: rest };
      continue;
    }
    const slot = slots[turn];
    const at = seconds - turn * GRAB;
    frame[side] = {
      ...claw,
      x: slotX[slot],
      length: at < 0.35 || at >= RELEASE ? hover : at >= 1.2 && at < 1.55 ? LIFT : reach,
      grip: at >= 1 && at < RELEASE ? 1 : 0,
    };
    if (at >= 1.2 && at < RELEASE) frame.holds[slot] = side;
  }
  return frame;
}
