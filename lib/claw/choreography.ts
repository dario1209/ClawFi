import type { Slot } from "../game/rules";
import type { ClawTarget } from "./motion";

/** The layout of the machine, in the units of its drawing. */
export const LAYOUT = {
  width: 1000,
  height: 1140,
  railY: 350,
  floorY: 872,
  slotX: { 1: 150, 2: 325, 3: 500, 4: 675, 5: 850 } as const satisfies Record<Slot, number>,
  /** Cable lengths: tucked up, waiting just over the bears, and down around one. */
  rest: 40,
  hover: 165,
  reach: 290,
  /** How far below the end of the cable the prongs hold, and how far below a bear's head that is. */
  holdAt: 132,
  holdDepth: 74,
} as const;

/** Where the opponent's claw waits: the end of the rail away from your bear. */
export const parkFor = (yourSlot: Slot | null) => (yourSlot === 5 || yourSlot === 4 ? 95 : 905);

export const RAIL_MIN = 95;
export const RAIL_MAX = 905;

export function nearestSlot(x: number): Slot {
  const slots = [1, 2, 3, 4, 5] as const;
  return slots.reduce((best, slot) =>
    Math.abs(LAYOUT.slotX[slot] - x) < Math.abs(LAYOUT.slotX[best] - x) ? slot : best,
  );
}

export type Outcome = { yourSlot: Slot; winner: "you" | "opponent" | "draw"; capturedSlot: Slot | null };
export type Side = "you" | "them";

export type Frame = {
  you: ClawTarget;
  them: ClawTarget;
  /** Which claw is carrying which bear, if any. */
  held: { by: Side; slot: Slot } | null;
};

type Cue = { at: number; you?: Partial<ClawTarget>; them?: Partial<ClawTarget>; held?: Frame["held"] };

const { rest, reach, slotX } = LAYOUT;

/**
 * The reveal as a list of cues. It shows only what the arena made public: who won, and which bear. A claw that did
 * not win goes to its own bear and comes back empty, which says nothing about whether it missed or caught less.
 */
function cues({ yourSlot, winner, capturedSlot }: Outcome): Cue[] {
  if (winner === "you" && capturedSlot !== null) {
    return [
      { at: 0, you: { x: slotX[capturedSlot], length: reach, grip: 0, tremble: 0 } },
      { at: 1.1, you: { grip: 1 } },
      { at: 1.5, held: { by: "you", slot: capturedSlot } },
      { at: 1.7, you: { length: rest } },
      { at: 2.7, you: { x: slotX[3], length: rest + 20 } },
    ];
  }

  if (winner === "opponent" && capturedSlot !== null) {
    const shared = capturedSlot === yourSlot;
    const yours: Cue[] = shared
      ? [{ at: 0, you: { x: slotX[yourSlot] + (yourSlot === 1 ? 150 : -150), length: rest, grip: 0, tremble: 0 } }]
      : [
          { at: 0, you: { x: slotX[yourSlot], length: reach, grip: 0, tremble: 0 } },
          { at: 1.1, you: { grip: 1 } },
          { at: 1.7, you: { length: rest } },
          { at: 2.6, you: { grip: 0 } },
        ];
    return [
      ...yours,
      { at: 0.2, them: { x: slotX[capturedSlot], grip: 0 } },
      { at: 1.4, them: { length: reach } },
      { at: 2.3, them: { grip: 1 } },
      { at: 2.7, held: { by: "them", slot: capturedSlot } },
      { at: 2.9, them: { length: rest } },
      { at: 3.8, them: { x: parkFor(yourSlot), length: rest + 20 } },
    ];
  }

  return [
    { at: 0, you: { x: slotX[yourSlot], length: reach, grip: 0, tremble: 0 } },
    { at: 1.1, you: { grip: 1 } },
    { at: 1.7, you: { length: rest } },
    { at: 2.6, you: { grip: 0 } },
  ];
}

/** Seconds from the start of a reveal until its result can be announced. */
export function revealLength(outcome: Outcome): number {
  return Math.max(...cues(outcome).map((cue) => cue.at)) + 0.9;
}

export function revealFrame(outcome: Outcome, seconds: number): Frame {
  let frame: Frame = {
    you: { x: slotX[outcome.yourSlot], length: LAYOUT.hover, grip: 0, tremble: 0 },
    them: { x: parkFor(outcome.yourSlot), length: rest, grip: 0, tremble: 0 },
    held: null,
  };
  for (const cue of [...cues(outcome)].sort((a, b) => a.at - b.at)) {
    if (cue.at > seconds) break;
    frame = {
      you: { ...frame.you, ...cue.you },
      them: { ...frame.them, ...cue.them },
      held: cue.held === undefined ? frame.held : cue.held,
    };
  }
  return frame;
}
