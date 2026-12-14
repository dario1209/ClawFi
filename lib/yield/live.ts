/** The live machine, seen and played by one account. */
import { ZeroHash, type Signer } from "ethers";
import type { PrivateValue } from "../chain/private";
import { readFresh, send } from "../match/arena";
import type { Relayer } from "../match/relayer";
import {
  allowMachine,
  contracts,
  enterCase,
  finishBear,
  hangClaw,
  mintMoney,
  openDrawer,
  openPosition,
  putIn,
  sealClaw,
  sealMinimum,
  STATUS,
  type Actor,
  type Parts,
} from "./actions";
import {
  caseClawFeeOf,
  DRAWER_FEE_BPS,
  DRAWERS,
  feeOf,
  LISTING_FEE_BPS,
  OFFERS,
  RAIL_SHOWN,
  shareOf,
  UNIT,
  type BearView,
  type CareState,
  type CaseView,
  type CaughtView,
  type ClawRecord,
  type ClawView,
  type Progress,
  type Risk,
  type SaleView,
  type Snapshot,
  type Visit,
  YieldError,
  type YieldSource,
} from "./types";

export type LiveDeps = {
  address: string;
  signer: Signer;
  /** The machine's addresses, read once. */
  parts: () => Promise<Parts>;
  relayer: () => Promise<Relayer>;
  /** Reads private values this account has been granted, in the order asked. */
  readPrivate: (wanted: PrivateValue[]) => Promise<bigint[]>;
  ensureFunds: () => Promise<void>;
  /** Asks the server to complete whatever comparison is waiting. */
  askServer: () => Promise<void>;
  /** Where the last block a visit was looked at is kept. */
  memory: { get(): string | null; set(value: string): void };
  /** How long the server is given before this account completes the comparison itself. */
  patienceMs?: number;
  pollMs?: number;
};

/** What one visit of the faucet-like button gives: claw money, and public money for fees and debts. */
const TOP_UP_PRIVATE = 1_000n * UNIT;
const TOP_UP_OPEN = 2_000n * UNIT;
/** How many finished bears are listed, and how many claws the record and refunds cover. */
const HISTORY = 12;
const RECORDED = 24;
const ALBUM = 100;
/** Public nodes search at most 10,000 blocks of history at a time, a little over a day. */
const SEARCH_BLOCKS = 9_000;
/** The network reads at most 2,048 bits of private values at once, so they are asked for in small groups. */
const READ_GROUP = 16;
/** How often the server is reminded that a case is waiting to be closed. */
const REMIND_MS = 20_000;

/** A claw as the machine keeps it. */
type Claw = {
  id: bigint;
  owner: string;
  expiresAt: number;
  held: boolean;
  maxRisk: Risk;
  bearId: bigint;
  percent: string;
  money: string;
};

type Machine = ReturnType<typeof contracts>;
/** A bear as the contract returns it. */
type BearOf = Awaited<ReturnType<Machine["catcher"]["bearOf"]>>;

export function createLiveYield(deps: LiveDeps): YieldSource {
  const { address, signer } = deps;
  const pollMs = deps.pollMs ?? 2000;
  const patienceMs = deps.patienceMs ?? 30_000;
  const known = new Map<string, bigint>();
  let allowed: Promise<void> | null = null;
  let reminded = 0;

  const actor = async (): Promise<Actor> => ({ address, signer, parts: await deps.parts(), relayer: deps.relayer });
  const machine = async () => contracts(await deps.parts(), signer);

  /** Funds for fees and the machine's permissions. Permissions are asked for once. */
  async function prepare(): Promise<Actor> {
    await deps.ensureFunds();
    const me = await actor();
    allowed ??= allowMachine(me).catch((error) => {
      allowed = null;
      throw error;
    });
    await allowed;
    return me;
  }

  /** Private values never change behind a handle, so each is read once. */
  async function reveal(wanted: PrivateValue[]): Promise<(value: string) => bigint | undefined> {
    const fresh = wanted.filter(({ handle }) => handle !== ZeroHash && !known.has(handle));
    for (let i = 0; i < fresh.length; i += READ_GROUP) {
      const group = fresh.slice(i, i + READ_GROUP);
      const values = await deps.readPrivate(group);
      group.forEach(({ handle }, at) => known.set(handle, values[at]));
    }
    return (handle) => (handle === ZeroHash ? 0n : known.get(handle));
  }

  async function claw(c: Machine, id: bigint): Promise<Claw> {
    const found = await c.catcher.clawOf(id);
    return {
      id,
      owner: found.owner as string,
      expiresAt: Number(found.expiresAt),
      held: found.held as boolean,
      maxRisk: Number(found.maxRisk) as Risk,
      bearId: found.bearId as bigint,
      percent: found.percent as string,
      money: found.money as string,
    };
  }

  const myClaws = async (c: Machine, last: number) =>
    Promise.all([...((await c.catcher.clawsOf(address)) as bigint[])].slice(-last).map((id) => claw(c, id)));

  /** Claws of the player's that can no longer catch but still hold money. */
  async function idle(c: Machine, mine: Claw[], now: number): Promise<bigint[]> {
    const over = await Promise.all(
      mine.map(async (found) => {
        if (!found.held) return false;
        if (found.bearId === 0n) return now >= found.expiresAt;
        const status = Number((await c.catcher.bearOf(found.bearId)).status);
        return status === STATUS.sold || status === STATUS.left;
      }),
    );
    return mine.filter((_, i) => over[i]).map((found) => found.id);
  }

  /** What the player knows about the case of one bear in the machine. */
  async function readCase(c: Machine, id: bigint, bear: BearOf, mine: Claw[]) {
    const status = Number(bear.status);
    if (status !== STATUS.open && status !== STATUS.closing) return null;
    const [entries, clues, compared] = await Promise.all([
      c.catcher.caseClaws(id) as Promise<bigint[]>,
      Promise.all(DRAWERS.map((_, drawer) => c.catcher.clueOf(id, address, drawer) as Promise<string>)),
      // While the case is open, the bear's latest comparison is the one with the claws that were waiting.
      status === STATUS.open && (bear.matchId as bigint) !== 0n
        ? c.catcher.comparisonOf(bear.matchId).then((found) => [...(found.clawIds as bigint[])])
        : Promise.resolve([] as bigint[]),
    ]);
    const entered = new Set([...entries].map(String));
    const waited = new Set(compared.map(String));
    return {
      closesAt: Number(bear.closesAt),
      claws: entries.length,
      clues,
      misses: compared.length,
      myClaw: mine.find((found) => found.bearId === id && entered.has(String(found.id))) ?? null,
      missed: mine.filter((found) => found.bearId === 0n && waited.has(String(found.id))),
    };
  }

  async function load(): Promise<Snapshot> {
    const parts = await deps.parts();
    const c = contracts(parts, signer);
    const [waitingIds, colorIds, pending, caughtIds, depositIds, balance, block, nextClawFee, mine] = await Promise.all([
      c.catcher.waitingClaws() as Promise<bigint[]>,
      c.catcher.waitingBears() as Promise<bigint[]>,
      c.catcher.pendingMatch() as Promise<bigint>,
      c.catcher.caughtBy(address) as Promise<bigint[]>,
      c.catcher.depositsOf(address) as Promise<bigint[]>,
      c.money.confidentialBalanceOf(address) as Promise<string>,
      signer.provider!.getBlock("latest"),
      c.catcher.nextClawFee() as Promise<bigint>,
      myClaws(c, RECORDED),
    ]);
    const now = block!.timestamp;
    const mineToo = (owner: string) => owner.toLowerCase() === address.toLowerCase();

    // The player's own claws are drawn first, then the oldest of the others, up to what the rail shows.
    const waiting = new Set([...waitingIds].map(String));
    const own = mine.filter((found) => waiting.has(String(found.id))).slice(-RAIL_SHOWN);
    const others = [...waitingIds].filter((id) => !own.some((found) => found.id === id));

    const [rivals, bears, caught, deposits, checking, album, refunds] = await Promise.all([
      Promise.all(others.slice(0, RAIL_SHOWN - own.length).map((id) => claw(c, id))),
      Promise.all(
        [...colorIds].map(async (id) => {
          if (id === 0n) return null;
          const bear = await c.catcher.bearOf(id);
          const [assessed, loan, file] = await Promise.all([
            c.adapter.assess(bear.positionId),
            c.loans.loanOf(bear.positionId),
            readCase(c, id, bear, mine),
          ]);
          return { id, bear, assessed, loan, file };
        }),
      ),
      Promise.all(
        [...caughtIds].slice(-HISTORY).map(async (id) => {
          const bear = await c.catcher.bearOf(id);
          return { id, bear, loan: await c.loans.loanOf(bear.positionId) };
        }),
      ),
      Promise.all([...depositIds].slice(-HISTORY).map(async (id) => ({ id, bear: await c.catcher.bearOf(id) }))),
      pending === 0n ? null : c.catcher.comparisonOf(pending).then((found) => found.bearId as bigint),
      Promise.all(
        [...caughtIds].slice(-ALBUM).map(async (id) => {
          const bear = await c.catcher.bearOf(id);
          return { color: Number(bear.color), risk: Number(bear.risk) as Risk };
        }),
      ),
      idle(c, mine, now),
    ]);

    // A case that has run out waits for someone to close it: the server is reminded.
    const due = bears.some(
      (found) =>
        found &&
        (Number(found.bear.status) === STATUS.closing ||
          (Number(found.bear.status) === STATUS.open && now >= Number(found.bear.closesAt))),
    );
    if (due && Date.now() - reminded >= REMIND_MS) {
      reminded = Date.now();
      void deps.askServer().catch((error) => console.warn("the server was not reached", error));
    }

    const money = (handle: string) => ({ handle, contractAddress: parts.money });
    const secret = (handle: string) => ({ handle, contractAddress: parts.catcher });
    const sold = deposits.filter(({ bear }) => Number(bear.status) === STATUS.sold);
    const wanted = [
      money(balance),
      ...own.flatMap((found) => [secret(found.percent), secret(found.money)]),
      ...bears.flatMap((found) => (found && mineToo(found.bear.depositor) ? [secret(found.bear.minimum)] : [])),
      ...bears.flatMap((found) => (found?.file ? found.file.clues.map(secret) : [])),
      ...bears.flatMap((found) => found?.file?.missed.map((entry) => secret(entry.percent)) ?? []),
      ...bears.flatMap((found) =>
        found?.file?.myClaw ? [secret(found.file.myClaw.percent), secret(found.file.myClaw.money)] : [],
      ),
      ...caught.map(({ bear }) => secret(bear.price)),
      ...sold.map(({ bear }) => secret(bear.price)),
    ];
    // A value that cannot be read just now is left out: the machine itself is still shown.
    const read = await reveal(wanted).catch((error) => {
      console.warn("private values unavailable", error);
      return (handle: string) => (handle === ZeroHash ? 0n : known.get(handle));
    });
    const number = (handle: string) => {
      const value = read(handle);
      return value === undefined ? undefined : Number(value);
    };

    const clawView = (found: Claw): ClawView => {
      const isMine = mineToo(found.owner);
      return {
        id: found.id,
        mine: isMine,
        risk: found.maxRisk,
        expiresAt: found.expiresAt,
        percent: isMine ? number(found.percent) : undefined,
        locked: isMine ? read(found.money) : undefined,
      };
    };

    const caseView = (file: NonNullable<Awaited<ReturnType<typeof readCase>>>): CaseView => {
      const missed = file.missed.map((entry) => number(entry.percent) ?? 0);
      return {
        closesAt: file.closesAt,
        claws: file.claws,
        misses: file.misses,
        myClaw: file.myClaw && { percent: number(file.myClaw.percent), locked: read(file.myClaw.money) },
        // A drawer never opened has no answer at all.
        drawers: file.clues.map((handle) => {
          const value = handle === ZeroHash ? undefined : read(handle);
          return value === undefined ? null : value === 1n;
        }),
        myMissed: missed.length > 0 ? Math.max(...missed) : undefined,
      };
    };

    return {
      rail: [...own, ...rivals].map(clawView),
      waiting: waitingIds.length,
      nextClawFee,
      bears: bears.map((found): BearView | null => {
        if (!found) return null;
        const isMine = mineToo(found.bear.depositor);
        return {
          id: found.id,
          color: Number(found.bear.color),
          worth: found.assessed.worth as bigint,
          owed: found.loan.debt as bigint,
          risk: Number(found.assessed.risk) as BearView["risk"],
          arrivedAt: Number(found.bear.arrivedAt),
          unlockAt: Number(found.loan.unlockAt),
          mine: isMine,
          minimum: isMine ? number(found.bear.minimum) : undefined,
          case: found.file && caseView(found.file),
        };
      }),
      checking,
      money: read(balance) ?? null,
      refunds,
      album,
      caught: caught.map(({ id, bear, loan }): CaughtView => {
        const collateral = loan.collateral as bigint;
        const debt = loan.debt as bigint;
        const unlockAt = Number(loan.unlockAt);
        const state: CareState =
          collateral === 0n
            ? "collected"
            : loan.liquidated
              ? "lost"
              : debt > 0n
                ? "hurt"
                : now < unlockAt
                  ? "resting"
                  : "ready";
        return { id, color: Number(bear.color), paid: read(bear.price) ?? 0n, state, debt, collateral, unlockAt };
      }),
      sold: sold.map(({ id, bear }): SaleView => {
        const price = read(bear.price);
        const received = price === undefined ? 0n : price - feeOf(bear.worth as bigint);
        return { id, color: Number(bear.color), received };
      }),
    };
  }

  async function visits(): Promise<Visit[]> {
    const c = await machine();
    const latest = await signer.provider!.getBlockNumber();
    const seen = Number(deps.memory.get() ?? NaN);
    // A first visit has nothing to look back on.
    if (!Number.isInteger(seen) || seen >= latest) {
      deps.memory.set(String(latest));
      return [];
    }
    const from = Math.max(seen + 1, latest - SEARCH_BLOCKS);
    const search = async (name: string) => {
      const logs = await c.catcher.queryFilter(name, from, latest);
      return logs.map((log) => c.catcher.interface.parseLog(log)!.args);
    };
    const [caught, missed, claws] = await Promise.all([
      search("Caught"),
      search("Missed"),
      c.catcher.clawsOf(address) as Promise<bigint[]>,
    ]);
    const mine = new Set([...claws].map(String));
    const found: Visit[] = [];
    for (const result of [...caught, ...missed]) {
      const compared = [...((await c.catcher.comparisonOf(result.matchId)).clawIds as bigint[])];
      const took = compared.find((id) => mine.has(String(id)));
      if (took === undefined) continue;
      const bear = await c.catcher.bearOf(result.bearId);
      found.push({
        id: result.bearId as bigint,
        color: Number(bear.color),
        risk: Number(bear.risk) as Risk,
        worth: bear.worth as bigint,
        caught: result.clawId !== undefined && mine.has(String(result.clawId)),
        sealed: (await claw(c, took)).bearId !== 0n,
      });
    }
    deps.memory.set(String(latest));
    return found.sort((a, b) => Number(a.id - b.id));
  }

  async function record(): Promise<ClawRecord[]> {
    const parts = await deps.parts();
    const c = contracts(parts, signer);
    const [mine, caughtIds, waitingIds, block] = await Promise.all([
      myClaws(c, RECORDED),
      c.catcher.caughtBy(address) as Promise<bigint[]>,
      c.catcher.waitingClaws() as Promise<bigint[]>,
      signer.provider!.getBlock("latest"),
    ]);
    const bears = await Promise.all([...caughtIds].slice(-ALBUM).map((id) => c.catcher.bearOf(id)));
    const caught = new Set(bears.map((bear) => String(bear.clawId)));
    const waiting = new Set([...waitingIds].map(String));
    const still = new Set((await idle(c, mine, block!.timestamp)).map(String));
    // Finished: it caught, it was taken back, or it can no longer catch.
    const gone = mine.filter(
      (found) => !found.held || still.has(String(found.id)) || (found.bearId === 0n && !waiting.has(String(found.id))),
    );
    const read = await reveal(gone.map((found) => ({ handle: found.percent, contractAddress: parts.catcher })));
    return gone.map((found) => ({
      percent: Number(read(found.percent) ?? 0n),
      caught: caught.has(String(found.id)),
    }));
  }

  /** Waits for a bear's comparison: completed by the server, or by this account if the server is slow. */
  async function finish(bearId: bigint): Promise<void> {
    const { catcher } = await machine();
    const comparing = async () => {
      const status = Number((await catcher.bearOf(bearId)).status);
      return status === STATUS.arriving || status === STATUS.closing;
    };
    void deps.askServer().catch((error) => console.warn("the server was not reached", error));
    const patient = Date.now() + patienceMs;
    while (await comparing()) {
      if (Date.now() >= patient) return finishBear(catcher, signer, await deps.relayer(), bearId);
      await new Promise((resolve) => setTimeout(resolve, pollMs));
    }
  }

  /** The waiting claws are compared with one new bear at a time, so an earlier one is seen through first. */
  async function whenFree(progress: Progress) {
    const { catcher } = await machine();
    const pending = (await catcher.pendingMatch()) as bigint;
    if (pending === 0n) return;
    progress("checking");
    await finish((await catcher.comparisonOf(pending)).bearId as bigint);
  }

  /** The public money for a fee, made up if it runs short. */
  async function cover(me: Actor, fee: bigint) {
    const { dollars } = contracts(me.parts, signer);
    if (((await dollars.balanceOf(address)) as bigint) < fee) await mintMoney(me, 0n, TOP_UP_OPEN);
  }

  /** A claw locking more than the player holds would go in empty, without saying so. */
  async function mustHold(me: Actor, locked: bigint) {
    const handle = (await contracts(me.parts, signer).money.confidentialBalanceOf(address)) as string;
    const read = await reveal([{ handle, contractAddress: me.parts.money }]);
    if (locked > (read(handle) ?? 0n)) throw new YieldError("You do not have that much claw money yet.");
  }

  async function priceOfSale(bearId: bigint) {
    const parts = await deps.parts();
    const bear = await (await machine()).catcher.bearOf(bearId);
    const read = await reveal([{ handle: bear.price as string, contractAddress: parts.catcher }]);
    return { price: read(bear.price as string) ?? 0n, fee: feeOf(bear.worth as bigint) };
  }

  async function positionOf(bearId: bigint) {
    const { catcher, loans } = await machine();
    const bear = await catcher.bearOf(bearId);
    return { id: bear.positionId as bigint, loan: await loans.loanOf(bear.positionId) };
  }

  async function takeBack(clawId: bigint) {
    const { catcher } = await machine();
    await send(signer, () => catcher.withdrawClaw(clawId));
  }

  return {
    kind: "live",
    load,
    visits,
    record,

    async setClaw(risk, percent, locked, progress) {
      progress("preparing");
      const me = await prepare();
      await mustHold(me, locked);
      const fee = (await contracts(me.parts, signer).catcher.nextClawFee()) as bigint;
      await cover(me, fee * 2n);
      progress("sealing");
      const sealed = await sealClaw(me, percent, locked);
      progress("sending");
      // A few claws getting in first may raise the price a little. More than that and this one is not sent.
      await hangClaw(me, risk, sealed, fee + me.parts.clawFee / 2n);
    },

    async openDrawer(bearId, drawer, progress) {
      progress("preparing");
      const me = await prepare();
      const { catcher } = contracts(me.parts, signer);
      const answer = () => catcher.clueOf(bearId, address, drawer) as Promise<string>;
      if ((await answer()) === ZeroHash) {
        await cover(me, shareOf((await catcher.bearOf(bearId)).worth as bigint, DRAWER_FEE_BPS));
        progress("sending");
        await openDrawer(me, bearId, drawer);
      }
      progress("reading");
      const handle = await readFresh(answer, (found) => found !== ZeroHash);
      const read = await reveal([{ handle, contractAddress: me.parts.catcher }]);
      return read(handle) === 1n;
    },

    async enterCase(bearId, percent, locked, progress) {
      progress("preparing");
      const me = await prepare();
      await mustHold(me, locked);
      const { catcher } = contracts(me.parts, signer);
      await cover(me, caseClawFeeOf((await catcher.bearOf(bearId)).worth as bigint, me.parts.clawFee));
      progress("sealing");
      const sealed = await sealClaw(me, percent, locked);
      progress("sending");
      await enterCase(me, bearId, sealed);
    },

    async withdrawClaw(clawId) {
      await prepare();
      await takeBack(clawId);
    },

    async reclaim() {
      await prepare();
      const c = await machine();
      const block = await signer.provider!.getBlock("latest");
      for (const id of await idle(c, await myClaws(c, RECORDED), block!.timestamp)) await takeBack(id);
    },

    async sell(offerId, minimum, progress) {
      const offer = OFFERS.find((o) => o.id === offerId);
      if (!offer) throw new YieldError("That position is not on offer.");
      progress("preparing");
      const me = await prepare();
      await whenFree(progress);
      const c = contracts(me.parts, signer);
      const colors = (await c.catcher.waitingBears()) as bigint[];
      // Checked first, so a test position is not made for a machine with no room.
      if (colors.every((id) => id !== 0n)) throw new YieldError("Five bears are already in. Try again soon.");
      await cover(me, shareOf(offer.collateral - offer.debt, LISTING_FEE_BPS));
      const positionId = await openPosition(me, offer);
      progress("sealing");
      const sealed = await sealMinimum(me, minimum);
      progress("sending");
      const bearId = await putIn(me, positionId, sealed);
      const status = async () => Number((await c.catcher.bearOf(bearId)).status);
      if ((await readFresh(status, (found) => found !== 0)) === STATUS.arriving) {
        progress("checking");
        await finish(bearId);
      }
      const color = Number((await c.catcher.bearOf(bearId)).color);
      if ((await status()) !== STATUS.sold) return { kind: "case", color };
      const { price, fee } = await priceOfSale(bearId);
      return { kind: "sold", color, received: price - fee };
    },

    async patch(bearId) {
      const me = await prepare();
      const { dollars, loans } = contracts(me.parts, signer);
      const { id, loan } = await positionOf(bearId);
      const debt = loan.debt as bigint;
      if (debt === 0n) return;
      const held = (await dollars.balanceOf(address)) as bigint;
      if (held < debt) await mintMoney(me, 0n, debt - held);
      await send(signer, () => loans.repay(id, debt));
    },

    async collect(bearId) {
      await prepare();
      const { loans } = await machine();
      const { id } = await positionOf(bearId);
      await send(signer, () => loans.withdraw(id));
    },

    async topUp() {
      await mintMoney(await prepare(), TOP_UP_PRIVATE, TOP_UP_OPEN);
    },
  };
}
