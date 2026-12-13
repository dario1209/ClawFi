/** What the Blind Claw screen shows and can do. The live machine and practice both give exactly this. */
import type { Split, Take, Winner } from "./rules";

/** Money counts in millionths in every token. */
export const UNIT = 1_000_000n;

export type Coin = { index: number; name: string; entry: bigint };

export type Rival = "player" | "computer";

export type Result = {
  id: bigint;
  coin: Coin;
  split: Split;
  takes: Take[];
  winner: Winner;
  rival: Rival;
};

/** A split of the player's that nobody has answered yet. */
export type Waiting = { id: bigint; coin: Coin; split: Split };

export type Step = "preparing" | "sealing" | "sending" | "finding" | "comparing";

export type Progress = (step: Step) => void;

/** Something the player can put right, in words for them. */
export class BlindError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BlindError";
  }
}

export interface BlindSource {
  /** Practice runs in the page alone, against the computer, with nothing at stake. */
  kind: "live" | "practice";
  coins(): Promise<Coin[]>;
  /** The player's private balance of a coin, or null when it cannot be read. */
  balance(coin: number): Promise<bigint | null>;
  /** Plays a split. Answers with the result, or with the split still waiting for someone. */
  play(coin: number, split: Split, progress: Progress): Promise<Result | Waiting>;
  /** Splits of the player's still waiting, and results that came in while they were away. */
  catchUp(): Promise<{ waiting: Waiting[]; results: Result[] }>;
  /** Takes a waiting split back, with its entry. */
  withdraw(id: bigint): Promise<void>;
  /** Gets free test coins, when the faucet is set up. */
  topUp?(): Promise<void>;
}

export const isResult = (outcome: Result | Waiting): outcome is Result => "winner" in outcome;
