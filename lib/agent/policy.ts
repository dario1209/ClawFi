import { BUDGET, type Move, type Slot } from "../game/rules";

export const PERSONALITIES = ["aggressive", "tactical", "cautious", "chaotic"] as const;
export type Personality = (typeof PERSONALITIES)[number];

export const PERSONALITY_COPY: { [name in Personality]: { title: string; line: string } } = {
  aggressive: { title: "Bold", line: "Goes for the Legendary bear with a fierce grip." },
  tactical: { title: "Clever", line: "Likes the Rare bear and keeps a steady hand for a contest." },
  cautious: { title: "Gentle", line: "Takes the easy bears and rarely comes away empty." },
  chaotic: { title: "Wild", line: "Anything can happen. Hard to read." },
};

/** For each personality: the bears it reaches for (repeats make a bear likelier) and its range of grip. */
const STYLE: { [name in Personality]: { slots: Slot[]; grip: [number, number] } } = {
  aggressive: { slots: [5, 5, 5, 4], grip: [80, 95] },
  tactical: { slots: [4, 4, 4, 5, 2], grip: [55, 80] },
  cautious: { slots: [1, 2, 3, 4], grip: [60, 75] },
  chaotic: { slots: [1, 2, 3, 4, 5], grip: [20, 100] },
};

/**
 * The move an agent makes by itself: a simple rule with chance in it, so an opponent cannot count on it.
 * `random` returns a number from 0 up to, but not including, 1.
 */
export function agentMove(personality: Personality, random: () => number = Math.random): Move {
  const style = STYLE[personality];
  const slot = style.slots[Math.floor(random() * style.slots.length)];
  const [low, high] = style.grip;
  const grip = low + Math.floor(random() * ((high - low) / 5 + 1)) * 5;
  return { slot, grip, precision: BUDGET - grip };
}
