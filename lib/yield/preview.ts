/**
 * The machine played out in the page alone, for trying the screens: the same rules, made-up rivals, nothing sent and
 * nothing real. Time runs fast, so a bear can be caught, cared for and brought to the shelf in a minute.
 */
import {
  feeOf,
  MAX_PERCENT,
  MIN_PERCENT,
  OFFERS,
  priceOf,
  UNIT,
  YieldError,
  type AlbumEntry,
  type CaughtView,
  type ClawRecord,
  type Outcome,
  type Progress,
  type Risk,
  type SaleView,
  type Visit,
  type YieldSource,
} from "./types";

type Claw = { id: bigint; slot: number; mine: boolean; risk: Risk; percent: number; locked: bigint; setAt: number };
type Bear = {
  id: bigint;
  color: number;
  risk: Risk;
  collateral: bigint;
  debt: bigint;
  minimum: number;
  mine: boolean;
  tried: boolean;
  arrivedAt: number;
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
/** A waiting claw is brought a new bear after this long. */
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
  let visits: Visit[] = [];
  let nextId = 1n;
  let lastArrival = now();

  const wait = (progress: Progress, step: Parameters<Progress>[0]) => {
    progress(step);
    return new Promise<void>((resolve) => setTimeout(resolve, stepMs));
  };
  const freeColor = () => [0, 1, 2, 3, 4].find((color) => !bears.some((bear) => bear.color === color));
  const freeSlot = () =>
    Array.from({ length: 10 }, (_, i) => i + 1).find((slot) => !claws.some((c) => c.slot === slot));
  const worthOf = (bear: Bear) => bear.collateral - bear.debt;

  function hang(mine: boolean, risk: Risk, percent: number, locked: bigint) {
    const slot = freeSlot();
    if (!slot) throw new YieldError("All ten claws are taken. Try again soon.");
    claws.push({ id: nextId++, slot, mine, risk, percent, locked, setAt: now() });
  }

  function bring(mine: boolean, offerAt: number, size: number, minimum: number): Bear | null {
    const color = freeColor();
    if (color === undefined) return null;
    const offer = OFFERS[offerAt];
    const bear: Bear = {
      id: nextId++,
      color,
      risk: offer.risk,
      collateral: (offer.collateral * BigInt(size)) / 4n,
      debt: (offer.debt * BigInt(size)) / 4n,
      minimum,
      mine,
      tried: false,
      arrivedAt: now(),
    };
    bears.push(bear);
    return bear;
  }

  /** As the machine does: the highest qualifying percentage wins, and a tie goes to the older claw. */
  function compare(bear: Bear, candidates: Claw[]): Claw | null {
    const price = (claw: Claw) => priceOf(worthOf(bear), claw.percent);
    const qualified = candidates
      .filter((claw) => claw.percent >= Math.max(bear.minimum, MIN_PERCENT) && claw.percent <= MAX_PERCENT)
      .filter((claw) => claw.locked >= price(claw))
      .sort((a, b) => b.percent - a.percent || Number(a.id - b.id));
    const winner = qualified[0];
    if (!winner) return null;
    const paid = price(winner);
    claws = claws.filter((claw) => claw !== winner);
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
    return winner;
  }

  const candidatesFor = (bear: Bear) => claws.filter((claw) => claw.risk >= bear.risk && !(claw.mine && bear.mine));

  /** A new bear arrives for a claw of the player's that has been waiting, and is compared with every claw. */
  function arrive() {
    const waiting = claws.some((claw) => claw.mine && now() - claw.setAt >= ARRIVAL_MS);
    if (!waiting || now() - lastArrival < ARRIVAL_MS) return;
    if (freeColor() === undefined) bears.shift();
    const bear = bring(false, between(0, 2), between(2, 6), between(45, 80));
    if (!bear) return;
    lastArrival = now();
    const lunged = candidatesFor(bear).some((claw) => claw.mine);
    const winner = compare(bear, candidatesFor(bear));
    if (lunged) bear.tried = true;
    visits.push({
      id: bear.id,
      color: bear.color,
      risk: bear.risk,
      worth: worthOf(bear),
      lunged,
      caught: Boolean(winner?.mine),
    });
  }

  // Four rival claws and three bears to begin with.
  for (const risk of [3, 2, 3, 1] as const) hang(false, risk, between(50, 75), BigInt(between(2, 8)) * 100n * UNIT);
  for (let i = 0; i < 3; i++) bring(false, i, between(3, 5), between(45, 70));

  const heldState = (bear: Held): CaughtView["state"] =>
    bear.collected ? "collected" : !bear.patched ? "hurt" : now() / 1000 < bear.unlockAt ? "resting" : "ready";

  const caughtBear = (id: bigint) => {
    const bear = held.find((b) => b.id === id);
    if (!bear) throw new YieldError("That bear is not yours.");
    return bear;
  };

  return {
    kind: "preview",

    async load() {
      arrive();
      return {
        slots: Array.from({ length: 10 }, (_, i) => {
          const claw = claws.find((c) => c.slot === i + 1);
          if (!claw) return null;
          return {
            id: claw.id,
            slot: claw.slot,
            mine: claw.mine,
            risk: claw.risk,
            expiresAt: Math.floor((claw.setAt + CLAW_LIFE_MS) / 1000),
            percent: claw.mine ? claw.percent : undefined,
            locked: claw.mine ? claw.locked : undefined,
          };
        }),
        bears: Array.from({ length: 5 }, (_, color) => {
          const bear = bears.find((b) => b.color === color);
          if (!bear) return null;
          return {
            id: bear.id,
            color,
            worth: worthOf(bear),
            risk: bear.risk,
            unlockAt: Math.floor((bear.arrivedAt + LOCK_MS) / 1000),
            mine: bear.mine,
            tried: bear.tried,
            minimum: bear.mine ? bear.minimum : undefined,
          };
        }),
        checking: null,
        money,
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

    async tryBear(bearId, clawId, progress): Promise<Outcome> {
      const bear = bears.find((b) => b.id === bearId);
      const claw = claws.find((c) => c.id === clawId && c.mine);
      if (!bear || !claw) throw new YieldError("That bear has already gone.");
      if (bear.tried) throw new YieldError("You have had your try on this bear.");
      if (claw.risk < bear.risk) throw new YieldError("This claw does not accept that much risk.");
      await wait(progress, "sending");
      await wait(progress, "checking");
      bear.tried = true;
      const winner = compare(bear, [claw]);
      if (!winner) return { kind: "missed", color: bear.color };
      return { kind: "caught", color: bear.color, paid: priceOf(worthOf(bear), claw.percent) };
    },

    async withdrawClaw(clawId) {
      const claw = claws.find((c) => c.id === clawId && c.mine);
      if (!claw) return;
      claws = claws.filter((c) => c !== claw);
      money += claw.locked;
      finished.push({ percent: claw.percent, caught: false });
    },

    async sell(offerId, minimum, progress): Promise<Outcome> {
      if (freeColor() === undefined) throw new YieldError("Five bears are already waiting. Try again soon.");
      await wait(progress, "sealing");
      await wait(progress, "sending");
      const offerAt = OFFERS.findIndex((o) => o.id === offerId);
      const bear = bring(true, offerAt, 4, minimum)!;
      const color = bear.color;
      if (candidatesFor(bear).length > 0) await wait(progress, "checking");
      const winner = compare(bear, candidatesFor(bear));
      if (!winner) return { kind: "waiting", color };
      return { kind: "sold", color, received: priceOf(worthOf(bear), winner.percent) - feeOf(worthOf(bear)) };
    },

    async withdrawBear(bearId) {
      bears = bears.filter((bear) => !(bear.id === bearId && bear.mine));
    },

    async patch(bearId) {
      caughtBear(bearId).patched = true;
    },

    async collect(bearId) {
      const bear = caughtBear(bearId);
      if (heldState(bear) !== "ready") throw new YieldError("The funds are still locked.");
      bear.collected = true;
      money += bear.collateral;
    },

    async topUp() {
      money += 1_000n * UNIT;
    },
  };
}
