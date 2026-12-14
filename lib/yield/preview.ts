/**
 * The machine played out in the page alone, for trying the screens: the same rules, made-up rivals, nothing sent and
 * nothing real. Time runs fast, so a case closes in under a minute and a bear can reach the shelf in one visit.
 */
import {
  curveFee,
  DRAWERS,
  feeOf,
  MAX_PERCENT,
  MIN_PERCENT,
  OFFERS,
  priceOf,
  RAIL_SHOWN,
  UNIT,
  YieldError,
  type AlbumEntry,
  type CaughtView,
  type ClawRecord,
  type ClawView,
  type Progress,
  type Risk,
  type SaleView,
  type Visit,
  type YieldSource,
} from "./types";

type Claw = { id: bigint; mine: boolean; risk: Risk; percent: number; locked: bigint; setAt: number };
/** A sealed claw in a case. */
type Entry = { id: bigint; mine: boolean; percent: number; locked: bigint };
type Case = { closesAt: number; entries: Entry[]; opened: Set<number>; misses: number; myMissed?: number };
type Bear = {
  id: bigint;
  color: number;
  risk: Risk;
  collateral: bigint;
  debt: bigint;
  minimum: number;
  mine: boolean;
  arrivedAt: number;
  file: Case | null;
};
type Held = Omit<CaughtView, "state"> & { risk: Risk; patched: boolean; collected: boolean };

export type PreviewOptions = {
  /** Milliseconds. */
  now?: () => number;
  /** Between 0 and 1. */
  random?: () => number;
  /** How long each step pretends to take. */
  stepMs?: number;
};

const CLAW_LIFE_MS = 24 * 60 * 60 * 1000;
const LOCK_MS = 45_000;
/** A case stays open this long here, in place of ten minutes. */
export const PREVIEW_CASE_MS = 60_000;
/** A waiting claw is brought a new bear after this long, and an emptied place is filled after a third of it. */
const ARRIVAL_MS = 15_000;

export function createPreviewYield(options: PreviewOptions = {}): YieldSource {
  const now = options.now ?? Date.now;
  const random = options.random ?? Math.random;
  const stepMs = options.stepMs ?? 900;
  const between = (low: number, high: number) => Math.floor(low + random() * (high - low + 1));

  let claws: Claw[] = [];
  let bears: Bear[] = [];
  let money = 1_000n * UNIT;
  const held: Held[] = [];
  const sold: SaleView[] = [];
  const finished: ClawRecord[] = [];
  /** When each waiting claw was hung, for the price of the next. */
  const hungAt: number[] = [];
  let visits: Visit[] = [];
  let nextId = 1n;
  let nextCase = 1n;
  let lastArrival = now();

  const wait = (progress: Progress, step: Parameters<Progress>[0]) => {
    progress(step);
    return new Promise<void>((resolve) => setTimeout(resolve, stepMs));
  };
  const freeColor = () => [0, 1, 2, 3, 4].find((color) => !bears.some((bear) => bear.color === color));
  const worthOf = (bear: Bear) => bear.collateral - bear.debt;
  const hungToday = () => hungAt.filter((at) => now() - at < CLAW_LIFE_MS).length;
  const live = () => claws.filter((claw) => now() - claw.setAt < CLAW_LIFE_MS);

  function hang(mine: boolean, risk: Risk, percent: number, locked: bigint) {
    claws.push({ id: nextId++, mine, risk, percent, locked, setAt: now() });
    hungAt.push(now());
  }

  function bring(mine: boolean, offerAt: number, size: number, minimum: number): Bear | null {
    const color = freeColor();
    if (color === undefined) return null;
    const offer = OFFERS[offerAt];
    const bear: Bear = {
      id: nextCase++,
      color,
      risk: offer.risk,
      collateral: (offer.collateral * BigInt(size)) / 4n,
      debt: (offer.debt * BigInt(size)) / 4n,
      minimum,
      mine,
      arrivedAt: now(),
      file: null,
    };
    bears.push(bear);
    return bear;
  }

  /** As the machine does: the highest qualifying percentage wins, and a tie goes to the older claw. */
  function best<T extends { id: bigint; percent: number; locked: bigint }>(bear: Bear, candidates: T[]): T | null {
    const qualified = candidates
      .filter((claw) => claw.percent >= Math.max(bear.minimum, MIN_PERCENT) && claw.percent <= MAX_PERCENT)
      .filter((claw) => claw.locked >= priceOf(worthOf(bear), claw.percent))
      .sort((a, b) => b.percent - a.percent || Number(a.id - b.id));
    return qualified[0] ?? null;
  }

  function sell(bear: Bear, winner: { mine: boolean; percent: number; locked: bigint }) {
    const paid = priceOf(worthOf(bear), winner.percent);
    bears = bears.filter((other) => other !== bear);
    if (winner.mine) {
      money += winner.locked - paid;
      finished.push({ percent: winner.percent, caught: true });
      held.push({
        id: bear.id,
        color: bear.color,
        risk: bear.risk,
        paid,
        debt: bear.debt,
        collateral: bear.collateral,
        unlockAt: Math.floor((now() + LOCK_MS) / 1000),
        patched: false,
        collected: false,
      });
    }
    if (bear.mine) {
      const received = paid - feeOf(worthOf(bear));
      money += received;
      sold.push({ id: bear.id, color: bear.color, received });
    }
  }

  const tell = (bear: Bear, caught: boolean, sealed: boolean) =>
    visits.push({ id: bear.id, color: bear.color, risk: bear.risk, worth: worthOf(bear), caught, sealed });

  /** A new bear is compared with every waiting claw. With no catch, its case opens and rivals send sealed claws. */
  function compare(bear: Bear): Claw | null {
    const candidates = live().filter((claw) => claw.risk >= bear.risk && !(claw.mine && bear.mine));
    const winner = best(bear, candidates);
    const mine = candidates.filter((claw) => claw.mine);
    if (winner) {
      claws = claws.filter((claw) => claw !== winner);
      sell(bear, winner);
    } else {
      open(bear, candidates.length, mine.length > 0 ? Math.max(...mine.map((claw) => claw.percent)) : undefined);
    }
    if (mine.length > 0) tell(bear, Boolean(winner?.mine), false);
    return winner;
  }

  function open(bear: Bear, misses: number, myMissed?: number) {
    bear.file = { closesAt: now() + PREVIEW_CASE_MS, entries: [], opened: new Set(), misses, myMissed };
    for (let i = between(1, 3); i > 0; i--) {
      bear.file.entries.push({ id: nextId++, mine: false, percent: between(35, 70), locked: 10_000n * UNIT });
    }
  }

  /** Cases whose time is up are settled, all their claws at once. Money a claw did not spend comes straight back. */
  function closeCases() {
    for (const bear of bears.filter((b) => b.file && now() >= b.file.closesAt)) {
      const { entries } = bear.file!;
      const winner = best(bear, entries);
      const mine = entries.find((entry) => entry.mine);
      if (mine && winner !== mine) {
        money += mine.locked;
        finished.push({ percent: mine.percent, caught: false });
      }
      if (winner) sell(bear, winner);
      else bears = bears.filter((other) => other !== bear);
      if (mine) tell(bear, winner === mine, true);
    }
  }

  /** New bears fill the machine, and one comes for a claw of the player's that has been waiting. */
  function arrive() {
    const since = now() - lastArrival;
    const wanted = bears.length < 3 && since >= ARRIVAL_MS / 3;
    const waitedOn = live().some((claw) => claw.mine && now() - claw.setAt >= ARRIVAL_MS) && since >= ARRIVAL_MS;
    if (!wanted && !waitedOn) return;
    const bear = bring(false, between(0, 2), between(2, 6), between(45, 80));
    if (!bear) return;
    lastArrival = now();
    compare(bear);
  }

  // Four rival claws, and three cases already open to look into.
  for (const risk of [3, 2, 3, 1] as const) hang(false, risk, between(30, 44), BigInt(between(2, 8)) * 100n * UNIT);
  for (let i = 0; i < 3; i++) {
    const bear = bring(false, i, between(3, 5), between(46, 70))!;
    open(bear, 2);
    bear.file!.closesAt += i * PREVIEW_CASE_MS;
  }

  const heldState = (bear: Held): CaughtView["state"] =>
    bear.collected ? "collected" : !bear.patched ? "hurt" : now() / 1000 < bear.unlockAt ? "resting" : "ready";

  const caughtBear = (id: bigint) => {
    const bear = held.find((b) => b.id === id);
    if (!bear) throw new YieldError("That bear is not yours.");
    return bear;
  };

  /** A bear whose case the player may still work on. */
  const openCase = (id: bigint) => {
    const bear = bears.find((b) => b.id === id);
    if (!bear?.file || now() >= bear.file.closesAt) throw new YieldError("That case has closed.");
    if (bear.mine) throw new YieldError("This one is your own bear.");
    return { bear, file: bear.file };
  };

  return {
    kind: "preview",

    async load() {
      closeCases();
      arrive();
      const waiting = live();
      const shown = [...waiting.filter((c) => c.mine), ...waiting.filter((c) => !c.mine)].slice(0, RAIL_SHOWN);
      return {
        rail: shown.map(
          (claw): ClawView => ({
            id: claw.id,
            mine: claw.mine,
            risk: claw.risk,
            expiresAt: Math.floor((claw.setAt + CLAW_LIFE_MS) / 1000),
            percent: claw.mine ? claw.percent : undefined,
            locked: claw.mine ? claw.locked : undefined,
          }),
        ),
        waiting: waiting.length,
        nextClawFee: curveFee(hungToday()),
        bears: Array.from({ length: 5 }, (_, color) => {
          const bear = bears.find((b) => b.color === color);
          if (!bear) return null;
          const file = bear.file;
          const mine = file?.entries.find((entry) => entry.mine);
          return {
            id: bear.id,
            color,
            worth: worthOf(bear),
            owed: bear.debt,
            risk: bear.risk,
            arrivedAt: Math.floor(bear.arrivedAt / 1000),
            unlockAt: Math.floor((bear.arrivedAt + LOCK_MS) / 1000),
            mine: bear.mine,
            minimum: bear.mine ? bear.minimum : undefined,
            case: file && {
              closesAt: Math.floor(file.closesAt / 1000),
              claws: file.entries.length,
              misses: file.misses,
              myMissed: file.myMissed,
              myClaw: mine ? { percent: mine.percent, locked: mine.locked } : null,
              drawers: DRAWERS.map(({ low, high }, i) =>
                file.opened.has(i) ? bear.minimum >= low && bear.minimum <= high : null,
              ),
            },
          };
        }),
        checking: null,
        money,
        refunds: [],
        caught: held.slice(-12).map((bear) => ({
          id: bear.id,
          color: bear.color,
          paid: bear.paid,
          state: heldState(bear),
          debt: bear.patched ? 0n : bear.debt,
          collateral: bear.collected ? 0n : bear.collateral,
          unlockAt: bear.unlockAt,
        })),
        album: held.map(({ color, risk }): AlbumEntry => ({ color, risk })),
        sold: [...sold],
      };
    },

    async visits() {
      const seen = visits;
      visits = [];
      return seen;
    },

    record: async () => [...finished],

    async setClaw(risk, percent, locked, progress) {
      if (locked > money) throw new YieldError("You do not have that much claw money yet.");
      await wait(progress, "sealing");
      await wait(progress, "sending");
      hang(true, risk, percent, locked);
      money -= locked;
    },

    async openDrawer(bearId, drawer, progress) {
      const { bear, file } = openCase(bearId);
      if (!file.opened.has(drawer)) {
        await wait(progress, "sending");
        file.opened.add(drawer);
      }
      return bear.minimum >= DRAWERS[drawer].low && bear.minimum <= DRAWERS[drawer].high;
    },

    async enterCase(bearId, percent, locked, progress) {
      const { file } = openCase(bearId);
      if (file.entries.some((entry) => entry.mine)) throw new YieldError("Your claw is already in this case.");
      if (locked > money) throw new YieldError("You do not have that much claw money yet.");
      await wait(progress, "sealing");
      await wait(progress, "sending");
      file.entries.push({ id: nextId++, mine: true, percent, locked });
      money -= locked;
    },

    async withdrawClaw(clawId) {
      const claw = claws.find((c) => c.id === clawId && c.mine);
      if (!claw) return;
      claws = claws.filter((c) => c !== claw);
      money += claw.locked;
      finished.push({ percent: claw.percent, caught: false });
    },

    // Money comes straight back here, so there is never any to take.
    reclaim: async () => undefined,

    async sell(offerId, minimum, progress) {
      if (freeColor() === undefined) throw new YieldError("Five bears are already in. Try again soon.");
      await wait(progress, "sealing");
      await wait(progress, "sending");
      const offerAt = OFFERS.findIndex((o) => o.id === offerId);
      const bear = bring(true, offerAt, 4, minimum)!;
      const color = bear.color;
      if (live().some((claw) => !claw.mine)) await wait(progress, "checking");
      const winner = compare(bear);
      if (!winner) return { kind: "case", color };
      return { kind: "sold", color, received: priceOf(worthOf(bear), winner.percent) - feeOf(worthOf(bear)) };
    },

    async patch(bearId) {
      caughtBear(bearId).patched = true;
    },

    async collect(bearId) {
      const bear = caughtBear(bearId);
      if (heldState(bear) !== "ready") throw new YieldError("The funds are still locked.");
      bear.collected = true; // it brings the locked asset, not claw money
    },

    async topUp() {
      money += 1_000n * UNIT;
    },
  };
}
