/** The computer player at Blind Claw: it keeps a sealed split waiting in each coin, and answers when asked. */
import { Contract, ZeroAddress } from "ethers";
import { BLIND_CLAW_ABI } from "../chain/abi";
import {
  allowMachine,
  answerSplit,
  finishMatch,
  postSplit,
  readInfo,
  readTokens,
  sealSplit,
  STATUS,
  Taken,
  waitingSplits,
  type Seat,
} from "../blind/actions";
import { computerSplit } from "../blind/computer";
import { HouseRefusal } from "./turn";

export type BlindHouseDeps = Seat & {
  random?: () => number;
  /** Seconds. */
  now?: () => number;
};

/** How far back the computer looks for matches that still need paying out. */
const SWEEP = 30;
/** An answered match is left this long for a player to pay it out before the server does. */
export const SWEEP_AFTER_SECONDS = 45;

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Takes the other side of a split a player posted. */
export async function answerAsComputer(deps: BlindHouseDeps, matchId: bigint): Promise<void> {
  const info = await readInfo(deps.machine, deps.signer, matchId);
  if (info.status !== STATUS.Open) throw new HouseRefusal("That match is not waiting for anyone");
  if (same(info.ownerA, deps.address)) throw new HouseRefusal("The computer does not play itself");
  const token = (await readTokens(deps.machine, deps.signer))[info.token];
  await allowMachine(deps, token);
  try {
    await answerSplit(deps, matchId, await sealSplit(deps, computerSplit(deps.random)));
  } catch (error) {
    if (error instanceof Taken) throw new HouseRefusal(error.message);
    throw error;
  }
}

/** Puts a split out in each coin that has none of the computer's waiting. Returns the coins it stocked. */
export async function restockSplits(deps: BlindHouseDeps): Promise<string[]> {
  const stocked: string[] = [];
  for (const token of await readTokens(deps.machine, deps.signer)) {
    try {
      const open = await waitingSplits(deps.machine, deps.signer, token.index);
      const owners = await Promise.all(open.map(async (id) => (await readInfo(deps.machine, deps.signer, id)).ownerA));
      if (owners.some((owner) => same(owner, deps.address))) continue;
      await allowMachine(deps, token);
      await postSplit(deps, token.index, await sealSplit(deps, computerSplit(deps.random)));
      stocked.push(token.name);
    } catch (error) {
      // One coin that fails does not hold up the others.
      console.error(`blind claw: ${token.name} failed:`, error instanceof Error ? error.message : String(error));
    }
  }
  return stocked;
}

/** Pays out matches whose players have gone. */
export async function sweepMatches(deps: BlindHouseDeps): Promise<bigint[]> {
  const machine = new Contract(deps.machine, BLIND_CLAW_ABI, deps.signer);
  const [count, timeout] = await Promise.all([
    machine.matchCount() as Promise<bigint>,
    machine.decryptTimeout() as Promise<bigint>,
  ]);
  const now = (deps.now ?? (() => Date.now() / 1000))();
  const paid: bigint[] = [];
  for (let id = count; id > 0n && id > count - BigInt(SWEEP); id--) {
    const info = await readInfo(deps.machine, deps.signer, id);
    if (info.status !== STATUS.Resolving || info.ownerB === ZeroAddress) continue;
    if (now < info.deadline - Number(timeout) + SWEEP_AFTER_SECONDS) continue;
    try {
      await finishMatch(deps, id);
      paid.push(id);
    } catch (error) {
      console.error(`blind claw: match ${id} not paid:`, error instanceof Error ? error.message : String(error));
    }
  }
  return paid;
}
