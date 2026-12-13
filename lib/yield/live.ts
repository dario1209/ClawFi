/** The live machine, seen and played by one account. */
import { ZeroHash, type ContractTransactionResponse, type Signer } from "ethers";
import type { PrivateValue } from "../chain/private";
import { send } from "../match/arena";
import type { Relayer } from "../match/relayer";
import {
  allowMachine,
  completeComparison,
  contracts,
  hangClaw,
  mintMoney,
  openPosition,
  putIn,
  sealClaw,
  sealMinimum,
  sendClawAfter,
  type Actor,
  type Parts,
} from "./actions";
import {
  feeOf,
  OFFERS,
  UNIT,
  type BearView,
  type CareState,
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
const SOLD = 2;
const WAITING = 1;
/** How many finished bears are listed, and how many claws the record covers. */
const HISTORY = 12;
const RECORDED = 24;
const ALBUM = 100;
/** Public nodes search at most 10,000 blocks of history at a time, a little over a day. */
const SEARCH_BLOCKS = 9_000;
/** The network reads at most 2,048 bits of private values at once, so they are asked for in small groups. */
const READ_GROUP = 16;

export function createLiveYield(deps: LiveDeps): YieldSource {
  const { address, signer } = deps;
  const pollMs = deps.pollMs ?? 2000;
  const patienceMs = deps.patienceMs ?? 30_000;
  const known = new Map<string, bigint>();
  let allowed: Promise<void> | null = null;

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

  async function load(): Promise<Snapshot> {
    const parts = await deps.parts();
    const c = contracts(parts, signer);
    const [slotIds, colorIds, pending, caughtIds, depositIds, balance, block] = await Promise.all([
      c.catcher.slots() as Promise<bigint[]>,
      c.catcher.waitingBears() as Promise<bigint[]>,
      c.catcher.pendingMatch() as Promise<bigint>,
      c.catcher.caughtBy(address) as Promise<bigint[]>,
      c.catcher.depositsOf(address) as Promise<bigint[]>,
      c.money.confidentialBalanceOf(address) as Promise<string>,
      signer.provider!.getBlock("latest"),
    ]);
    const now = block!.timestamp;
    const mineToo = (owner: string) => owner.toLowerCase() === address.toLowerCase();

    const [claws, waiting, caught, deposits, checking, album] = await Promise.all([
      Promise.all([...slotIds].map(async (id) => (id === 0n ? null : { id, ...(await clawFields(c, id)) }))),
      Promise.all(
        [...colorIds].map(async (id) => {
          if (id === 0n) return null;
          const bear = await c.catcher.bearOf(id);
          const [assessed, loan, tried] = await Promise.all([
            c.adapter.assess(bear.positionId),
            c.loans.loanOf(bear.positionId),
            c.catcher.tried(id, address) as Promise<boolean>,
          ]);
          return { id, bear, assessed, loan, tried };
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
    ]);

    const money = (handle: string) => ({ handle, contractAddress: parts.money });
    const own = (handle: string) => ({ handle, contractAddress: parts.catcher });
    const sold = deposits.filter(({ bear }) => Number(bear.status) === SOLD);
    const wanted = [
      money(balance),
      ...claws.flatMap((claw) => (claw && mineToo(claw.owner) ? [own(claw.percent), own(claw.money)] : [])),
      ...waiting.flatMap((w) => (w && mineToo(w.bear.depositor) ? [own(w.bear.minimum)] : [])),
      ...caught.map(({ bear }) => own(bear.price)),
      ...sold.map(({ bear }) => own(bear.price)),
    ];
    // A value that cannot be read just now is left out: the machine itself is still shown.
    const read = await reveal(wanted).catch((error) => {
      console.warn("private values unavailable", error);
      return (handle: string) => (handle === ZeroHash ? 0n : known.get(handle));
    });
    const held = read(balance) ?? null;

    return {
      slots: claws.map((claw, i): ClawView | null => {
        if (!claw) return null;
        const mine = mineToo(claw.owner);
        const percent = mine ? read(claw.percent) : undefined;
        return {
          id: claw.id,
          slot: i + 1,
          mine,
          risk: Number(claw.maxRisk) as Risk,
          expiresAt: Number(claw.expiresAt),
          percent: percent === undefined ? undefined : Number(percent),
          locked: mine ? read(claw.money) : undefined,
        };
      }),
      bears: waiting.map((w): BearView | null => {
        if (!w) return null;
        const mine = mineToo(w.bear.depositor);
        const minimum = mine ? read(w.bear.minimum) : undefined;
        return {
          id: w.id,
          color: Number(w.bear.color),
          worth: w.assessed.worth as bigint,
          risk: Number(w.assessed.risk) as BearView["risk"],
          unlockAt: Number(w.loan.unlockAt),
          mine,
          tried: w.tried,
          minimum: minimum === undefined ? undefined : Number(minimum),
        };
      }),
      checking,
      money: held,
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
    const { catcher } = await machine();
    const latest = await signer.provider!.getBlockNumber();
    const seen = Number(deps.memory.get() ?? NaN);
    // A first visit has nothing to look back on.
    if (!Number.isInteger(seen) || seen >= latest) {
      deps.memory.set(String(latest));
      return [];
    }
    const from = Math.max(seen + 1, latest - SEARCH_BLOCKS);
    const search = async (name: string) => {
      const logs = await catcher.queryFilter(name, from, latest);
      return logs.map((log) => catcher.interface.parseLog(log)!.args);
    };
    const [arrived, compared, caught, claws] = await Promise.all([
      search("BearArrived"),
      search("Compared"),
      search("Caught"),
      catcher.clawsOf(address) as Promise<bigint[]>,
    ]);
    const mine = new Set([...claws].map(String));
    const found = arrived
      .filter((bear) => (bear.depositor as string).toLowerCase() !== address.toLowerCase())
      .map((bear): Visit => {
        const id = bear.bearId as bigint;
        return {
          id,
          color: Number(bear.color),
          risk: Number(bear.risk) as Risk,
          worth: bear.worth as bigint,
          lunged: compared.some(
            (c) => c.bearId === id && [...(c.clawIds as bigint[])].some((i) => mine.has(String(i))),
          ),
          caught: caught.some((c) => c.bearId === id && mine.has(String(c.clawId))),
        };
      });
    deps.memory.set(String(latest));
    return found;
  }

  async function record(): Promise<ClawRecord[]> {
    const parts = await deps.parts();
    const { catcher } = contracts(parts, signer);
    const [clawIds, caughtIds, slotIds] = await Promise.all([
      catcher.clawsOf(address) as Promise<bigint[]>,
      catcher.caughtBy(address) as Promise<bigint[]>,
      catcher.slots() as Promise<bigint[]>,
    ]);
    const hanging = new Set([...slotIds].map(String));
    const gone = [...clawIds].filter((id) => !hanging.has(String(id))).slice(-RECORDED);
    const [claws, bears] = await Promise.all([
      Promise.all(gone.map(async (id) => ({ id, handle: (await catcher.clawOf(id)).percent as string }))),
      Promise.all([...caughtIds].slice(-ALBUM).map((id) => catcher.bearOf(id))),
    ]);
    const caught = new Set(bears.map((bear) => String(bear.clawId)));
    const read = await reveal(claws.map(({ handle }) => ({ handle, contractAddress: parts.catcher })));
    return claws.map(({ id, handle }) => ({ percent: Number(read(handle) ?? 0n), caught: caught.has(String(id)) }));
  }

  /** Waits for a comparison to be completed: by the server, or by this account if the server is slow. */
  async function finish(matchId: bigint): Promise<void> {
    const { catcher } = await machine();
    const waiting = async () => ((await catcher.pendingMatch()) as bigint) === matchId;
    void deps.askServer().catch((error) => console.warn("the server was not reached", error));
    const patient = Date.now() + patienceMs;
    while (await waiting()) {
      if (Date.now() >= patient) {
        try {
          await completeComparison(catcher, signer, await deps.relayer(), matchId);
        } catch (error) {
          const { deadline } = await catcher.comparisonOf(matchId);
          if (Date.now() / 1000 < Number(deadline)) throw error;
          await send(signer, () => catcher.cancelComparison(matchId) as Promise<ContractTransactionResponse>, waiting);
        }
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, pollMs));
    }
  }

  /** The machine takes one comparison at a time, so an earlier one is seen through first. */
  async function whenFree(progress: Progress) {
    const pending = (await (await machine()).catcher.pendingMatch()) as bigint;
    if (pending === 0n) return;
    progress("checking");
    await finish(pending);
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

  return {
    kind: "live",
    load,
    visits,
    record,

    async setClaw(risk, percent, locked, progress) {
      progress("preparing");
      const me = await prepare();
      const c = contracts(me.parts, signer);
      const balance = (await c.money.confidentialBalanceOf(address)) as string;
      const read = await reveal([{ handle: balance, contractAddress: me.parts.money }]);
      // A claw locking more than the player holds would hang empty, without saying so.
      if (locked > (read(balance) ?? 0n)) throw new YieldError("You do not have that much claw money yet.");
      if (((await c.dollars.balanceOf(address)) as bigint) < me.parts.clawFee) await mintMoney(me, 0n, TOP_UP_OPEN);
      progress("sealing");
      const sealed = await sealClaw(me, percent, locked);
      progress("sending");
      await hangClaw(me, risk, sealed);
    },

    async tryBear(bearId, clawId, progress) {
      progress("preparing");
      const me = await prepare();
      await whenFree(progress);
      progress("sending");
      const matchId = await sendClawAfter(me, bearId, clawId);
      progress("checking");
      await finish(matchId);
      const bear = await (await machine()).catcher.bearOf(bearId);
      const color = Number(bear.color);
      if (Number(bear.status) !== SOLD || (bear.clawId as bigint) !== clawId) return { kind: "missed", color };
      return { kind: "caught", color, paid: (await priceOfSale(bearId)).price };
    },

    async withdrawClaw(clawId) {
      await prepare();
      const { catcher } = await machine();
      await send(signer, () => catcher.withdrawClaw(clawId));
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
      if (colors.every((id) => id !== 0n)) throw new YieldError("Five bears are already waiting. Try again soon.");
      const positionId = await openPosition(me, offer);
      progress("sealing");
      const sealed = await sealMinimum(me, minimum);
      progress("sending");
      const { bearId, matchId } = await putIn(me, positionId, sealed);
      if (matchId !== 0n) {
        progress("checking");
        await finish(matchId);
      }
      const bear = await (await machine()).catcher.bearOf(bearId);
      const color = Number(bear.color);
      if (Number(bear.status) === WAITING) return { kind: "waiting", color };
      const { price, fee } = await priceOfSale(bearId);
      return { kind: "sold", color, received: price - fee };
    },

    async withdrawBear(bearId) {
      await prepare();
      await whenFree(() => undefined);
      const { catcher } = await machine();
      await send(signer, () => catcher.withdrawBear(bearId));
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

async function clawFields(c: ReturnType<typeof contracts>, id: bigint) {
  const claw = await c.catcher.clawOf(id);
  return {
    owner: claw.owner as string,
    maxRisk: claw.maxRisk as bigint,
    expiresAt: claw.expiresAt as bigint,
    percent: claw.percent as string,
    money: claw.money as string,
  };
}
