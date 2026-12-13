import type { Move, Slot } from "./rules";

/** What the screen is told once a match is settled. It is exactly what the arena makes public, and no more. */
export type MatchResult = {
  winner: "you" | "opponent" | "draw";
  /** The bear that was won, or null when nobody caught one. */
  capturedSlot: Slot | null;
};

/** Where a locked-in match is: the opponent has not locked in yet, or both have and the result is being worked out. */
export type MatchProgress = "waiting-for-opponent" | "working-out-result";

/**
 * Where a match comes from. The game screen only knows this shape, so the same screen plays a practice match
 * today and a match on the live arena once that source exists.
 *
 * A source resolves with the settled result and never throws for a lost or drawn match. It rejects only when the
 * match could not be played at all, and the screen then offers another try.
 */
export type GameSource = {
  /** "practice" matches stake nothing and use a scripted opponent. "live" ones are real. */
  readonly kind: "practice" | "live";
  play(move: Move, onProgress: (progress: MatchProgress) => void, signal: AbortSignal): Promise<MatchResult>;
};
