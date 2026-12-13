import type { Arena } from "./arena";
import type { Challenge, Sighting } from "./matchmaking";

/** How many of the newest matches are looked at to tell whether anyone else is around. */
const RECENT = 8;
/** The most waiting challenges looked at, newest first, so a crowded list never slows a drop. */
const WAITING = 30;

const ZERO = "0x0000000000000000000000000000000000000000";

/** What is waiting on a machine in one token, and who has played with it lately. Nothing here is private. */
export async function readLobby(
  arena: Arena,
  machineId: number,
  decryptTimeout: number,
  token = 0,
): Promise<{ waiting: Challenge[]; recent: Sighting[] }> {
  const [ids, count] = await Promise.all([arena.waiting(machineId), arena.count()]);
  const newest: bigint[] = [];
  for (let id = count; id > 0n && newest.length < RECENT; id--) newest.push(id);

  const [open, latest] = await Promise.all([
    Promise.all(ids.sort((a, b) => (a < b ? 1 : -1)).slice(0, WAITING).map(async (matchId) => ({ matchId, info: await arena.info(matchId) }))),
    Promise.all(newest.map((id) => arena.info(id))),
  ]);
  return {
    waiting: open
      .filter(({ info }) => info.token === token)
      .map(({ matchId, info }) => ({ matchId, owner: info.ownerA })),
    recent: latest.filter((info) => info.token === token).map((info) => ({
      owners: [info.ownerA, info.ownerB].filter((owner) => owner !== ZERO),
      // An answered match's deadline is set from the moment it was answered.
      at: info.deadline > 0 ? info.deadline - decryptTimeout : info.openedAt,
    })),
  };
}
