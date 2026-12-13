/**
 * The server's part in Yield Catcher: it completes sales, and on the test network it supplies bears and claws so a
 * player on their own has someone to trade with. Its claws never catch its own bears, so those wait for players.
 *
 * Every step costs test currency, so it only does what is missing, and only brings in a new bear when a player's
 * claw is waiting for one.
 */
import { ZeroHash, type ContractTransactionResponse } from "ethers";
import { send } from "../match/arena";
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

/** Leaves two colors and six slots for players. */
const TARGETS: SupplyTargets = { bears: 3, claws: 4 };
/** A player's claw waiting this long with nothing new arriving gets a fresh bear. */
const FRESH_AFTER_SECONDS = 10 * 60;
const SERVER_LOCK_SECONDS = 30 * 60;
/** Claw money is topped up to this when it runs under a quarter of it. */
const RESERVE = 20_000n * UNIT;

const between = (random: () => number, low: number, high: number) => Math.floor(low + random() * (high - low + 1));

/** Completes the comparison that is waiting, or cancels it when its result is long overdue. */
export async function settleWaiting(actor: Actor): Promise<void> {
  const { catcher } = contracts(actor.parts, actor.signer);
  const matchId = (await catcher.pendingMatch()) as bigint;
  if (matchId === 0n) return;
  try {
    await completeComparison(catcher, actor.signer, await actor.relayer(), matchId);
  } catch (error) {
    const [{ deadline }, block] = await Promise.all([
      catcher.comparisonOf(matchId),
      actor.signer.provider!.getBlock("latest"),
    ]);
    if (block!.timestamp < Number(deadline)) throw error;
    await send(actor.signer, () => catcher.cancelComparison(matchId) as Promise<ContractTransactionResponse>);
  }
}

async function look(actor: Actor) {
  const c = contracts(actor.parts, actor.signer);
  const [slotIds, colorIds, block] = await Promise.all([
    c.catcher.slots() as Promise<bigint[]>,
    c.catcher.waitingBears() as Promise<bigint[]>,
    actor.signer.provider!.getBlock("latest"),
  ]);
  const now = block!.timestamp;
  const mine = (owner: string) => owner.toLowerCase() === actor.address.toLowerCase();
  const claws = await Promise.all(
    [...slotIds]
      .filter((id) => id !== 0n)
      .map(async (id) => {
        const claw = await c.catcher.clawOf(id);
        const expiresAt = Number(claw.expiresAt);
        return { id, mine: mine(claw.owner), expired: now >= expiresAt, setAt: expiresAt - 24 * 60 * 60 };
      }),
  );
  const bears = await Promise.all(
    [...colorIds]
      .filter((id) => id !== 0n)
      .map(async (id) => {
        const bear = await c.catcher.bearOf(id);
        const { worth, roomBps } = await c.adapter.assess(bear.positionId);
        return {
          id,
          mine: mine(bear.depositor),
          arrivedAt: Number(bear.arrivedAt),
          sellable: (roomBps as bigint) >= 1_000n && (worth as bigint) >= UNIT,
        };
      }),
  );
  return { c, now, claws, bears, freeSlots: slotIds.length - claws.length };
}

/**
 * Clears what has run out and tops the machine back up. Returns how many claws and bears it added, at most two
 * bears a time so one run stays short.
 */
export async function supplyMachine(deps: SupplyDeps): Promise<{ claws: number; bears: number }> {
  const { actor } = deps;
  const random = deps.random ?? Math.random;
  const targets = deps.targets ?? TARGETS;
  const added = { claws: 0, bears: 0 };

  await allowMachine(actor);
  await settleWaiting(actor);
  const found = await look(actor);
  const { c, now } = found;

  // Expired claws are cleared, which returns their money to whoever hung them.
  for (const claw of found.claws.filter((claw) => claw.expired)) {
    await send(actor.signer, () => c.catcher.withdrawClaw(claw.id));
  }

  const leaving = found.bears.filter((bear) => !bear.sellable);
  // One of the server's own bears makes way when a player's claw has waited with nothing new to try for.
  const newest = Math.max(0, ...found.bears.map((bear) => bear.arrivedAt));
  const waitedOn = found.claws.some((claw) => !claw.mine && !claw.expired && claw.setAt > newest);
  const oldest = found.bears.filter((bear) => bear.mine && bear.sellable).sort((a, b) => a.arrivedAt - b.arrivedAt)[0];
  if (oldest && waitedOn && now - newest >= FRESH_AFTER_SECONDS) leaving.push(oldest);
  for (const bear of leaving) {
    await send(actor.signer, () => c.catcher.withdrawBear(bear.id));
  }

  const staying = found.bears.filter((bear) => !leaving.includes(bear));
  let waiting = staying.filter((bear) => bear.mine).length;
  let colorsFree = 5 - staying.length;
  let slotsFree = found.freeSlots + found.claws.filter((claw) => claw.expired).length;
  let hung = found.claws.filter((claw) => claw.mine && !claw.expired).length;

  // Claws first, so a bear that arrives has them to be compared with.
  while (hung < targets.claws && slotsFree > 0) {
    const locked = BigInt(between(random, 4, 20)) * 100n * UNIT;
    await ensureMoney(deps, locked);
    const sealed = await sealClaw(actor, between(random, 55, 90), locked);
    await hangClaw(actor, between(random, 1, 3) as Risk, sealed);
    hung++;
    slotsFree--;
    added.claws++;
  }

  while (waiting < targets.bears && colorsFree > 0 && added.bears < 2) {
    const offer = OFFERS[between(random, 0, OFFERS.length - 1)];
    // Sizes from half to double, so the bears are not all alike.
    const size = BigInt(between(random, 2, 8));
    const positionId = await openPosition(
      actor,
      { collateral: (offer.collateral * size) / 4n, debt: (offer.debt * size) / 4n },
      SERVER_LOCK_SECONDS,
    );
    const sealed = await sealMinimum(actor, between(random, 40, 75));
    const { matchId } = await putIn(actor, positionId, sealed);
    if (matchId !== 0n) await settleWaiting(actor);
    waiting++;
    colorsFree--;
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
  const short = held < locked || held < RESERVE / 4n;
  if (short) await mintMoney(actor, RESERVE, RESERVE);
  else if (dollars < actor.parts.clawFee) await mintMoney(actor, 0n, RESERVE);
}
