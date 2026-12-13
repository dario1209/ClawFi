import type { Move, Slot } from "./rules";

/** Who is on the other claw: the computer, a person, or a person's agent playing on autoplay. */
export type Rival = "computer" | "player" | "agent";

/** What the screen is told once a match is settled. It is exactly what the arena makes public, and no more. */
export type MatchResult = {
  winner: "you" | "opponent" | "draw";
  /** The bear that was won, or null when nobody caught one. */
  capturedSlot: Slot | null;
  rival: Rival;
};

/**
 * Where a locked-in match is. A live match seals the choice, drops, sometimes waits for an opponent, and reveals.
 * A practice match has nothing to seal or send.
 */
export type MatchProgress = "placing-wager" | "locking-in" | "waiting-for-opponent" | "working-out-result";

/** Something a player can wager, and the amounts on offer in it. */
export type StakeChoice = { index: number; name: string; wagers: readonly number[] };

/** The tokens a player can choose to wager, on a machine that offers a choice. */
export type Stakes = {
  list(): Promise<StakeChoice[]>;
  /** The player's own balance of one, in whole tokens. Only they can read it. */
  balance(token: number): Promise<number>;
  /** Gives the player more test tokens. Missing when there is nowhere to get them from. */
  topUp?(): Promise<void>;
};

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
  /** Gets a move ready before it is dropped, so the drop itself has less to wait for. */
  prepare?(move: Move, wager: number, token?: number): void;
  stakes?: Stakes;
  /** Finishes matches left unfinished by an earlier visit. */
  tidy?(): Promise<void>;
  play(
    move: Move,
    /** The rival is named as soon as it is known. */
    onProgress: (progress: MatchProgress, rival?: Rival) => void,
    signal: AbortSignal,
    /** In whole tokens. Practice matches stake nothing and ignore it. */
    wager?: number,
    /** Which token, as `stakes` numbers them. CLAW when left out. */
    token?: number,
  ): Promise<MatchResult>;
};
