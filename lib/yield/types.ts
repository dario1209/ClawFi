/** What the Yield Catcher screens show and can do. Both the live machine and the preview give exactly this. */

export type Risk = 1 | 2 | 3;
export const RISK_NAMES: Record<Risk, string> = { 1: "Low", 2: "Medium", 3: "High" };

/** A bear's color only tells it apart from the others. */
export const COLOR_NAMES = ["orange", "yellow", "green", "blue", "pink"] as const;

export const MIN_PERCENT = 4;
export const MAX_PERCENT = 100;
/** ClawFi's share of a sale, as a percentage of the position's worth. */
export const FEE_PERCENT = 4n;
/** Money and worth count in millionths. */
export const UNIT = 1_000_000n;

/** What a claw pays at `percent`, worked out as the contract does. */
export const priceOf = (worth: bigint, percent: number): bigint => (worth / 100n) * BigInt(percent);
export const feeOf = (worth: bigint): bigint => (worth / 100n) * FEE_PERCENT;

/** A test position a player can put up for sale. */
export type Offer = {
  id: "careful" | "stretched" | "edge";
  name: string;
  collateral: bigint;
  debt: bigint;
  risk: Risk;
};

/** The test positions, from the safest to the one closest to liquidation. */
export const OFFERS: readonly Offer[] = [
  { id: "careful", name: "Careful loan", collateral: 500n * UNIT, debt: 150n * UNIT, risk: 1 },
  { id: "stretched", name: "Stretched loan", collateral: 800n * UNIT, debt: 440n * UNIT, risk: 2 },
  { id: "edge", name: "Close to the edge", collateral: 1000n * UNIT, debt: 800n * UNIT, risk: 3 },
];
/** Test positions unlock quickly, so a bear can be taken all the way to the shelf in one visit. */
export const TEST_LOCK_SECONDS = 10 * 60;

export type ClawView = {
  id: bigint;
  /** 1 to 10. */
  slot: number;
  mine: boolean;
  risk: Risk;
  /** Seconds. */
  expiresAt: number;
  /** Only for the player's own claws. */
  percent?: number;
  locked?: bigint;
};

export type BearView = {
  id: bigint;
  color: number;
  worth: bigint;
  /** 0 when the position can no longer be sold. */
  risk: Risk | 0;
  /** Seconds. */
  unlockAt: number;
  /** The player put it in. */
  mine: boolean;
  /** The player has had their one try on it. */
  tried: boolean;
  /** Only for the player's own bears. */
  minimum?: number;
};

/**
 * Where a caught bear is: hurt until its debt is paid, resting until the funds unlock, ready to collect, then on the
 * shelf. A liquidated one is lost, though what was left of it can still be collected.
 */
export type CareState = "hurt" | "resting" | "ready" | "collected" | "lost";

/** One bear that arrived while the player was away. It never says how close a claw came. */
export type Visit = {
  id: bigint;
  color: number;
  risk: Risk;
  worth: bigint;
  /** One of the player's claws went for it. */
  lunged: boolean;
  caught: boolean;
};

/** A claw that has left the machine: what it offered, and whether it caught. */
export type ClawRecord = { percent: number; caught: boolean };

/** A rescued bear's place in the album. */
export type AlbumEntry = { color: number; risk: Risk };

export type CaughtView = {
  id: bigint;
  color: number;
  paid: bigint;
  state: CareState;
  debt: bigint;
  /** What the position still holds. 0 once collected. */
  collateral: bigint;
  unlockAt: number;
};

export type SaleView = {
  id: bigint;
  color: number;
  /** What the depositor was paid, after ClawFi's share. */
  received: bigint;
};

export type Snapshot = {
  /** Ten entries, null for a free slot. */
  slots: (ClawView | null)[];
  /** Five entries, one per color, null when none waits. */
  bears: (BearView | null)[];
  /** The bear being compared right now, if any. */
  checking: bigint | null;
  /** The player's private balance, or null when it could not be read. */
  money: bigint | null;
  /** The most recent catches, newest last. */
  caught: CaughtView[];
  /** Every bear ever caught, which also sets the player's rank. */
  album: AlbumEntry[];
  sold: SaleView[];
};

/** Where an action has got to, for the screen to say so. */
export type Step = "preparing" | "sealing" | "sending" | "checking";

export type Outcome =
  | { kind: "caught"; color: number; paid: bigint }
  | { kind: "missed"; color: number }
  | { kind: "sold"; color: number; received: bigint }
  | { kind: "waiting"; color: number };

export type Progress = (step: Step) => void;

/** Something the player can put right, in words for them. */
export class YieldError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "YieldError";
  }
}

export interface YieldSource {
  /** A preview runs in the page alone and moves nothing. */
  kind: "live" | "preview";
  load(): Promise<Snapshot>;
  /** The bears that arrived since the last time this was asked. */
  visits(): Promise<Visit[]>;
  /** The player's own claws that have left the machine. Only they can read it. */
  record(): Promise<ClawRecord[]>;
  setClaw(risk: Risk, percent: number, locked: bigint, progress: Progress): Promise<void>;
  tryBear(bearId: bigint, clawId: bigint, progress: Progress): Promise<Outcome>;
  withdrawClaw(clawId: bigint): Promise<void>;
  /** Makes a test position and puts it in the machine. */
  sell(offer: Offer["id"], minimum: number, progress: Progress): Promise<Outcome>;
  withdrawBear(bearId: bigint): Promise<void>;
  /** Pays off a caught bear's debt. */
  patch(bearId: bigint): Promise<void>;
  collect(bearId: bigint): Promise<void>;
  /** Gets free test money. */
  topUp(): Promise<void>;
}

export type Rank = { name: string; from: number };
/** Ranks by bears caught. A higher one unlocks new claw looks, and gives no advantage in play. */
export const RANKS: readonly Rank[] = [
  { name: "New catcher", from: 0 },
  { name: "Catcher", from: 1 },
  { name: "Keen catcher", from: 3 },
  { name: "Master catcher", from: 8 },
];
export const rankOf = (caught: number): number => RANKS.reduce((best, rank, i) => (caught >= rank.from ? i : best), 0);
