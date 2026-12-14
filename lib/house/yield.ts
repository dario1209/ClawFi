/**
 * The server's part in Yield Catcher: it completes sales and closes cases, and on the test network it supplies bears and
 * claws so a player on their own has someone to trade with. Its claws never catch its own bears, so those open cases
 * for players.
 *
 * Every step costs test currency, so it only does what is missing.
 */
import { ZeroHash } from "ethers";
import { send } from "../match/arena";
import {
  allowMachine,
  contracts,
  finishBear,
  hangClaw,
  mintMoney,
  openPosition,
  putIn,
  sealClaw,
  sealMinimum,
  STATUS,
  type Actor,
} from "../yield/actions";
import { OFFERS, UNIT, type Risk } from "../yield/types";

export type SupplyTargets = { bears: number; claws: number };

export type SupplyDeps = {
  actor: Actor;
  /** Reads the server account's own private balance behind a handle. */
  readBalance: (handle: string) => Promise<bigint>;
  /** Between 0 and 1. */
  random?: () => number;
  targets?: SupplyTargets;
};

/** Leaves two colors for players. */
const TARGETS: SupplyTargets = { bears: 3, claws: 4 };
const SERVER_LOCK_SECONDS = 30 * 60;
/** Claw money is topped up to this when it runs under a quarter of it. */
const RESERVE = 20_000n * UNIT;
/** Public money for fees is topped up when it runs under this. */
const FEE_FLOAT = 100n * UNIT;
/** How far back the server looks for its own claws that have run out. */
const OWN_CLAWS = 24;

const between = (random: () => number, low: number, high: number) => Math.floor(low + random() * (high - low + 1));

/**
 * Takes every bear's comparison as far as it can go: batches left to compare, results to complete and cases whose time
 * is up. When a case ends, the claws that did not win get their money back.
 */
export async function settleWaiting(actor: Actor): Promise<void> {
  const { catcher } = contracts(actor.parts, actor.signer);
  const [colorIds, block] = await Promise.all([
    catcher.waitingBears() as Promise<bigint[]>,
    actor.signer.provider!.getBlock("latest"),
  ]);
  let failed: unknown;
  for (const id of [...colorIds].filter((id) => id !== 0n)) {
    try {
      const bear = await catcher.bearOf(id);
      const status = Number(bear.status);
      const due = status === STATUS.open && block!.timestamp >= Number(bear.closesAt);
      if (status !== STATUS.arriving && status !== STATUS.closing && !due) continue;
      await finishBear(catcher, actor.signer, await actor.relayer(), id);
      await returnCase(actor, id);
    } catch (error) {
      failed = error; // one bear's trouble does not hold up the others
    }
  }
  if (failed) throw failed;
}

/** Sends back the money of a finished case's claws. Anyone may, and it only ever goes to each claw's owner. */
async function returnCase(actor: Actor, bearId: bigint): Promise<void> {
  const { catcher } = contracts(actor.parts, actor.signer);
  const status = Number((await catcher.bearOf(bearId)).status);
  if (status !== STATUS.sold && status !== STATUS.left) return;
  for (const id of (await catcher.caseClaws(bearId)) as bigint[]) {
    if ((await catcher.clawOf(id)).held) await send(actor.signer, () => catcher.withdrawClaw(id));
  }
}

async function look(actor: Actor) {
  const c = contracts(actor.parts, actor.signer);
  const [waitingIds, colorIds, ownIds, block] = await Promise.all([
    c.catcher.waitingClaws() as Promise<bigint[]>,
    c.catcher.waitingBears() as Promise<bigint[]>,
    c.catcher.clawsOf(actor.address) as Promise<bigint[]>,
    actor.signer.provider!.getBlock("latest"),
  ]);
  const own = await Promise.all(
    [...ownIds].slice(-OWN_CLAWS).map(async (id) => ({ id, claw: await c.catcher.clawOf(id) })),
  );
  const bears = await Promise.all(
    [...colorIds]
      .filter((id) => id !== 0n)
      .map(async (id) => (await c.catcher.bearOf(id)).depositor as string),
  );
  const waiting = new Set([...waitingIds].map(String));
  return {
    c,
    /** The server's claws still waiting. */
    hung: own.filter(({ id }) => waiting.has(String(id))).length,
    /** The server's claws that ran out and still hold its money. */
    spent: own.filter(
      ({ claw }) => claw.held && claw.bearId === 0n && block!.timestamp >= Number(claw.expiresAt),
    ),
    bears: bears.length,
    mine: bears.filter((depositor) => depositor.toLowerCase() === actor.address.toLowerCase()).length,
  };
}

/** Finishes what is waiting and tops the machine back up. Returns how many claws and bears it added. */
export async function supplyMachine(deps: SupplyDeps): Promise<{ claws: number; bears: number }> {
  const { actor } = deps;
  const random = deps.random ?? Math.random;
  const targets = deps.targets ?? TARGETS;
  const added = { claws: 0, bears: 0 };

  await allowMachine(actor);
  await settleWaiting(actor);
  const found = await look(actor);
  const { c } = found;

  for (const { id } of found.spent) await send(actor.signer, () => c.catcher.withdrawClaw(id));

  // Claws first, so a bear that arrives has them to be compared with.
  for (let hung = found.hung; hung < targets.claws; hung++) {
    const fee = (await c.catcher.nextClawFee()) as bigint;
    // A rail crowded enough to raise the price has claws enough.
    if (fee > actor.parts.clawFee) break;
    const locked = BigInt(between(random, 4, 20)) * 100n * UNIT;
    await ensureMoney(deps, locked);
    const sealed = await sealClaw(actor, between(random, 55, 90), locked);
    await hangClaw(actor, between(random, 1, 3) as Risk, sealed, fee);
    added.claws++;
  }

  let { mine, bears } = found;
  while (mine < targets.bears && bears < 5 && added.bears < 2) {
    const offer = OFFERS[between(random, 0, OFFERS.length - 1)];
    // Sizes from half to double, so the bears are not all alike.
    const size = BigInt(between(random, 2, 8));
    await ensureMoney(deps, 0n);
    const positionId = await openPosition(
      actor,
      { collateral: (offer.collateral * size) / 4n, debt: (offer.debt * size) / 4n },
      SERVER_LOCK_SECONDS,
    );
    const sealed = await sealMinimum(actor, between(random, 40, 75));
    await putIn(actor, positionId, sealed);
    await settleWaiting(actor);
    mine++;
    bears++;
    added.bears++;
  }
  return added;
}

/** Keeps the server's fee money and claw money topped up. All of it is free test money. */
async function ensureMoney(deps: SupplyDeps, locked: bigint) {
  const { actor } = deps;
  const c = contracts(actor.parts, actor.signer);
  const [handle, dollars] = await Promise.all([
    c.money.confidentialBalanceOf(actor.address) as Promise<string>,
    c.dollars.balanceOf(actor.address) as Promise<bigint>,
  ]);
  const held = handle === ZeroHash ? 0n : await deps.readBalance(handle);
  const short = locked > 0n && (held < locked || held < RESERVE / 4n);
  if (short) await mintMoney(actor, RESERVE, RESERVE);
  else if (dollars < FEE_FLOAT) await mintMoney(actor, 0n, RESERVE);
}
