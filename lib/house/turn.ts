import type { Move } from "../game/rules";
import { SPONSORED_MACHINE_ID, Status, TakenError, type Arena } from "../match/arena";
import { payOut } from "../match/pending";
import { sealEntry, type Relayer } from "../match/relayer";

/** A challenge the house will not answer. */
export class HouseRefusal extends Error {
  constructor(message: string) {
    super(message);
    this.name = "HouseRefusal";
  }
}

export type HouseDeps = {
  address: string;
  agentId: bigint;
  arenaAddress: string;
  arena: Arena;
  relayer: Relayer;
  /** The house's wager in a token, in its base units. */
  wager: (token: number) => bigint;
  /** Lets the arena move the house's balance of a token other than CLAW. */
  approve?: (token: number) => Promise<void>;
  pickMove: () => Move;
  /** Seconds. */
  now?: () => number;
};

/** How far back the house looks for its own matches that still need paying out. */
const SWEEP = 30;
/** An answered match is left this long for the other side to pay it out before the house does. */
export const SWEEP_AFTER_SECONDS = 45;

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/**
 * The house seals a move and stake for a machine. It picks its move from its own odds alone: the other side's
 * move is encrypted, so it could not look even if it tried.
 */
function sealHouseEntry(deps: HouseDeps, machineId: number, token: number) {
  const wager = machineId === SPONSORED_MACHINE_ID ? undefined : deps.wager(token);
  return sealEntry(deps.relayer, deps.arenaAddress, deps.address, deps.pickMove(), wager);
}

/** Takes the other side of a challenge a player posted. */
export async function answerChallenge(deps: HouseDeps, matchId: bigint): Promise<void> {
  const info = await deps.arena.info(matchId);
  if (info.status !== Status.Open) throw new HouseRefusal("That match is not waiting for anyone");
  if (same(info.ownerA, deps.address)) throw new HouseRefusal("The house does not play itself");
  const { stocked, busy } = await deps.arena.available(info.machineId);
  if (!stocked || busy) throw new HouseRefusal("The machine cannot take a match right now");

  try {
    if (info.token !== 0) await deps.approve?.(info.token);
    await deps.arena.answer(matchId, deps.agentId, await sealHouseEntry(deps, info.machineId, info.token));
  } catch (error) {
    if (error instanceof TakenError) throw new HouseRefusal("Someone else got there first");
    throw error;
  }
}

/** Tops the house's waiting challenges in a token on a machine up to `size`. Returns how many it posted. */
export async function restockPool(
  deps: HouseDeps,
  machineId: number,
  size: number,
  token = 0,
): Promise<number> {
  if (!(await deps.arena.available(machineId)).stocked) return 0;
  const waiting = await deps.arena.waiting(machineId);
  const found = await Promise.all(waiting.map((id) => deps.arena.info(id)));
  const missing = size - found.filter((c) => c.token === token && same(c.ownerA, deps.address)).length;
  if (missing > 0 && token !== 0) await deps.approve?.(token);
  for (let i = 0; i < missing; i++) {
    await deps.arena.open(machineId, deps.agentId, await sealHouseEntry(deps, machineId, token), token);
  }
  return Math.max(missing, 0);
}

/** Pays out any recent match of the house's that the other side answered and left. Returns how many. */
export async function sweep(deps: HouseDeps): Promise<number> {
  const now = deps.now ?? (() => Date.now() / 1000);
  const timeout = await deps.arena.decryptTimeout();
  const count = await deps.arena.count();
  let paid = 0;
  for (let id = count; id > 0n && id > count - BigInt(SWEEP); id--) {
    try {
      const info = await deps.arena.info(id);
      if (info.status !== Status.Resolving) continue;
      if (!same(info.ownerA, deps.address) && !same(info.ownerB, deps.address)) continue;
      if (now() - (info.deadline - timeout) < SWEEP_AFTER_SECONDS) continue;
      await payOut(deps.arena, deps.relayer, id);
      paid++;
    } catch (error) {
      console.warn(`the house could not pay out match ${id}`, error);
    }
  }
  return paid;
}
