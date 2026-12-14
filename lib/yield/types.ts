/** What the Yield Catcher screens show and can do. Both the live machine and the preview give exactly this. */

export type Risk = 1 | 2 | 3;
export const RISK_NAMES: Record<Risk, string> = { 1: "Low", 2: "Medium", 3: "High" };

/** A bear's color only tells it apart from the others. */
export const COLOR_NAMES = ["orange", "yellow", "green", "blue", "pink"] as const;

export const MIN_PERCENT = 4;
export const MAX_PERCENT = 100;
/** ClawFi's share of a sale, as a percentage of the position's worth. */
export const FEE_PERCENT = 4n;
/** Fees in hundredths of a percent of a bear's worth, as the contract charges them. */
export const LISTING_FEE_BPS = 100n;
export const DRAWER_FEE_BPS = 25n;
export const CASE_CLAW_FEE_BPS = 50n;
/** The waiting claw's fee: flat for this many hung within a day, then a tenth of the fee more for each. */
export const FLAT_CLAWS = 50;
export const CLAW_FEE = 1_000_000n;
export const curveFee = (hung: number, fee: bigint = CLAW_FEE): bigint =>
  hung + 1 <= FLAT_CLAWS ? fee : fee + (BigInt(hung + 1 - FLAT_CLAWS) * fee) / 10n;
/** The ranges the four clue drawers stand for. */
export const DRAWERS = [
  { low: 4, high: 25 },
  { low: 26, high: 50 },
  { low: 51, high: 75 },
  { low: 76, high: 100 },
] as const;
/** How many waiting claws are drawn on the rail; the rest are counted. */
export const RAIL_SHOWN = 10;
/** Money and worth count in millionths. */
export const UNIT = 1_000_000n;

/** What a claw pays at `percent`, worked out as the contract does. */
export const priceOf = (worth: bigint, percent: number): bigint => (worth / 100n) * BigInt(percent);
export const feeOf = (worth: bigint): bigint => (worth / 100n) * FEE_PERCENT;
export const shareOf = (worth: bigint, bps: bigint): bigint => (worth * bps) / 10_000n;
export const caseClawFeeOf = (worth: bigint, floor: bigint = CLAW_FEE): bigint => {
  const share = shareOf(worth, CASE_CLAW_FEE_BPS);
  return share > floor ? share : floor;
};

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
  mine: boolean;
  risk: Risk;
  /** Seconds. */
  expiresAt: number;
  /** Only for the player's own claws. */
  percent?: number;
  locked?: bigint;
};

/** A bear nobody caught on arrival, open to investigation until it closes. */
export type CaseView = {
  /** Seconds. */
  closesAt: number;
  /** How many sealed claws are in. */
  claws: number;
  /** The player's own sealed claw, if they have sent one. */
  myClaw: { percent?: number; locked?: bigint } | null;
  /** What each drawer told this player: null while shut. */
  drawers: (boolean | null)[];
  /** The highest percentage of the player's own waiting claws that missed this bear. */
  myMissed?: number;
  /** How many waiting claws missed it. */
  misses: number;
};

export type BearView = {
  id: bigint;
  color: number;
  worth: bigint;
  /** The loan on the position. It and the worth add up to what is locked inside. */
  owed: bigint;
  /** 0 when the position can no longer be sold. */
  risk: Risk | 0;
  /** Seconds. */
  arrivedAt: number;
  unlockAt: number;
  /** The player put it in. */
  mine: boolean;
  /** Only for the player's own bears. */
  minimum?: number;
  /** Null while the claws waiting for it are still being compared. */
  case: CaseView | null;
};

/**
 * Where a caught bear is: hurt until its debt is paid, resting until the funds unlock, ready to collect, then on the
 * shelf. A liquidated one is lost, though what was left of it can still be collected.
 */
export type CareState = "hurt" | "resting" | "ready" | "collected" | "lost";

/** How one bear went for a claw of the player's. It never says how close the claw came. */
export type Visit = {
  id: bigint;
  color: number;
  risk: Risk;
  worth: bigint;
  caught: boolean;
  /** It was the sealed claw of a case, not a waiting one. */
  sealed: boolean;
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
  /** The claws to draw on the rail, the player's own first, then oldest first. At most `RAIL_SHOWN`. */
  rail: ClawView[];
  /** Every claw waiting, including those not drawn. */
  waiting: number;
  /** What hanging one more costs now. */
  nextClawFee: bigint;
  /** Five entries, one per color, null when none is in. */
  bears: (BearView | null)[];
  /** The bear being compared right now, if any. */
  checking: bigint | null;
  /** The player's private balance, or null when it could not be read. */
  money: bigint | null;
  /** The player's claws that did not catch and still hold money. */
  refunds: bigint[];
  /** The most recent catches, newest last. */
  caught: CaughtView[];
  /** Every bear ever caught, which also sets the player's rank. */
  album: AlbumEntry[];
  sold: SaleView[];
};

/** Where an action has got to, for the screen to say so. */
export type Step = "preparing" | "sealing" | "sending" | "checking" | "reading";

export type Outcome =
  | { kind: "sold"; color: number; received: bigint }
  | { kind: "case"; color: number };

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
  /** Opens one clue drawer of a case, and says whether the seller's minimum is in its range. */
  openDrawer(bearId: bigint, drawer: number, progress: Progress): Promise<boolean>;
  /** Sends the player's one sealed claw into a case. */
  enterCase(bearId: bigint, percent: number, locked: bigint, progress: Progress): Promise<void>;
  withdrawClaw(clawId: bigint): Promise<void>;
  /** Takes back the money of every claw that did not catch. */
  reclaim(): Promise<void>;
  /** Makes a test position and puts it in the machine. */
  sell(offer: Offer["id"], minimum: number, progress: Progress): Promise<Outcome>;
  /** Pays off a caught bear's debt. */
  patch(bearId: bigint): Promise<void>;
  collect(bearId: bigint): Promise<void>;
  /** Gets free test money. */
  topUp(): Promise<void>;
}

export type Rank = { name: string; from: number };
/** Ranks by bears caught. A higher one unlocks new claw looks, and gives no advantage in play. */
export const RANKS: readonly Rank[] = [
  { name: "Rookie", from: 0 },
  { name: "Sleuth", from: 1 },
  { name: "Inspector", from: 3 },
  { name: "Master Detective", from: 8 },
];
export const rankOf = (caught: number): number => RANKS.reduce((best, rank, i) => (caught >= rank.from ? i : best), 0);

/** A test loan is liquidated once what is locked is worth no more than this share of its debt, in basis points. */
export const LIQUIDATION_BPS = 11_000;
