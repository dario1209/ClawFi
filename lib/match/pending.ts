import type { KeyValueStore } from "../guest/storage";
import { Status, type Arena, type ResultHandles } from "./arena";
import { reveal, type Relayer, type Revealed } from "./relayer";

/**
 * Matches a player is in that are not over yet, kept in the browser. A closed tab or a dropped connection would
 * otherwise leave a wager locked in the arena.
 */
const PENDING_KEY = "clawfi.matches.v1";

export function pendingMatches(store: KeyValueStore) {
  const read = (): string[] => {
    const stored = store.get(PENDING_KEY);
    return stored === null ? [] : stored.split(",").filter((id) => /^\d+$/.test(id));
  };
  const write = (ids: string[]) => (ids.length === 0 ? store.remove(PENDING_KEY) : store.set(PENDING_KEY, ids.join(",")));

  return {
    list: () => read().map(BigInt),
    add: (id: bigint) => write([...read().filter((other) => other !== id.toString()), id.toString()]),
    remove: (id: bigint) => write(read().filter((other) => other !== id.toString())),
  };
}

export type PendingMatches = ReturnType<typeof pendingMatches>;

/**
 * Pays out a match whose result has been revealed. Either side may do this, so another may get there first, which
 * counts as done.
 */
export async function finish(arena: Arena, matchId: bigint, result: Revealed): Promise<void> {
  try {
    await arena.finalize(matchId, result.encoded, result.proof);
  } catch (error) {
    if ((await arena.info(matchId)).status !== Status.Settled) throw error;
  }
}

/** Reveals an answered match and pays it out. */
export async function payOut(
  arena: Arena,
  relayer: Relayer,
  matchId: bigint,
  known?: ResultHandles,
): Promise<Revealed> {
  const handles = known ?? (await arena.resultHandles(matchId));
  const result = await reveal(relayer, handles.outcome, handles.capturedSlot);
  await finish(arena, matchId, result);
  return result;
}

/**
 * Finishes or refunds whatever was left unfinished, as far as the arena allows right now. A match it cannot act
 * on yet stays on the list. One failure never stops the others, and never stops the player from playing again.
 */
export async function tidyMatches(
  arena: Arena,
  relayer: Relayer,
  pending: PendingMatches,
  me: string,
  now: () => number = () => Date.now() / 1000,
): Promise<void> {
  for (const matchId of pending.list()) {
    try {
      const info = await arena.info(matchId);
      if (info.status === Status.Open) {
        // Someone else's challenge is on the list when an answer to it never landed. It is theirs to withdraw.
        if (info.ownerA.toLowerCase() === me.toLowerCase()) await arena.cancel(matchId);
      } else if (info.status === Status.Resolving) {
        try {
          await payOut(arena, relayer, matchId);
        } catch (error) {
          if (now() <= info.deadline) throw error;
          await arena.cancel(matchId);
        }
      }
      pending.remove(matchId);
    } catch (error) {
      console.warn(`could not tidy up match ${matchId}`, error);
    }
  }
}
