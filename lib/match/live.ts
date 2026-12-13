import type { Move, Slot } from "../game/rules";
import { SLOTS } from "../game/rules";
import type { GameSource, MatchResult } from "../game/source";
import { Status, type Arena } from "./arena";
import { tidyMatches, type PendingMatches } from "./pending";
import { reveal, sealMove, sealWager, type Relayer, type Sealed } from "./relayer";

/** Wagers a player can choose, in whole CLAW. The house always puts up the largest, so each is matched in full. */
export const WAGERS = [5, 10, 25] as const;
export const DEFAULT_WAGER = 10;
export const COIN_UNIT = 1_000_000n;

export type LiveDeps = {
  /** The player's address, the sender of every step. */
  player: string;
  agentId: bigint;
  arenaAddress: string;
  arena: Arena;
  relayer: () => Promise<Relayer>;
  pending: PendingMatches;
  /** Makes sure the player can still pay for the steps of one match. */
  ensureFunds: () => Promise<void>;
  /** Asks the house to take the other side of a match. Resolves once it has joined and locked its move. */
  askHouse: (matchId: bigint) => Promise<void>;
  /** Told about each result as soon as it is known. */
  onResult?: (matchId: bigint, result: MatchResult) => void;
  pollMs?: number;
  joinTimeoutMs?: number;
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A match on the live arena against the house. */
export function createLiveSource(deps: LiveDeps): GameSource {
  const { arena, agentId, player, arenaAddress, pending } = deps;
  const pollMs = deps.pollMs ?? 2000;
  const joinTimeoutMs = deps.joinTimeoutMs ?? 90_000;

  /** Waits for the house to sit down, and gives up as soon as it says it will not. */
  async function waitForOpponent(matchId: bigint, house: Promise<void>, signal: AbortSignal): Promise<void> {
    let refusal: unknown;
    house.catch((error) => (refusal = error ?? new Error("The house did not take the match")));
    const deadline = Date.now() + joinTimeoutMs;

    while ((await arena.info(matchId)).status !== Status.Joined) {
      signal.throwIfAborted();
      if (refusal) throw refusal;
      if (Date.now() > deadline) throw new Error("No opponent joined in time");
      await sleep(pollMs);
    }
  }

  type Prepared = { key: string; wager: Promise<Sealed>; move: Promise<Sealed> };
  let ready: Prepared | null = null;
  /** Paying out the last match, which carries on behind its result. */
  let finishing: Promise<unknown> = Promise.resolve();

  /** Seals a choice once. Asking again for the same one gets the work already done or under way. */
  function seal(move: Move, wager: number): Prepared {
    const key = [move.slot, move.grip, move.precision, wager].join(":");
    if (ready?.key === key) return ready;
    const relayer = deps.relayer();
    const next: Prepared = {
      key,
      wager: relayer.then((r) => sealWager(r, arenaAddress, player, BigInt(wager) * COIN_UNIT)),
      move: relayer.then((r) => sealMove(r, arenaAddress, player, move)),
    };
    // A failure is reported where the values are used, and the next attempt starts afresh.
    const forget = () => {
      if (ready === next) ready = null;
    };
    next.wager.catch(forget);
    next.move.catch(forget);
    return (ready = next);
  }

  return {
    kind: "live",
    prepare: (move, wager) => void seal(move, wager),
    async play(move: Move, onProgress, signal, wager = DEFAULT_WAGER): Promise<MatchResult> {
      onProgress("placing-wager");
      const sealed = seal(move, wager);
      ready = null; // each match seals anew
      await finishing;
      await deps.ensureFunds();
      const relayer = await deps.relayer();
      await tidyMatches(arena, relayer, pending);

      const sealedWager = await sealed.wager;
      signal.throwIfAborted();
      const matchId = await arena.create(agentId, sealedWager);
      pending.add(matchId);

      try {
        onProgress("waiting-for-opponent");
        const house = deps.askHouse(matchId);
        await waitForOpponent(matchId, house, signal);

        onProgress("locking-in");
        await arena.commit(matchId, agentId, await sealed.move);
        await house;

        onProgress("working-out-result");
        await arena.settle(matchId);
        const handles = await arena.resultHandles(matchId);
        const revealed = await reveal(relayer, handles.outcome, handles.capturedSlot);
        // The result is proven and public from here, so the player sees it while the payout goes through.
        finishing = arena
          .finalize(matchId, revealed.encoded, revealed.proof)
          .then(() => pending.remove(matchId))
          .catch((error) => console.warn(`match ${matchId} will be paid out later`, error));

        const capturedSlot = SLOTS.find((slot): slot is Slot => slot === revealed.capturedSlot) ?? null;
        const result: MatchResult = {
          winner: revealed.outcome === 1 ? "you" : revealed.outcome === 2 ? "opponent" : "draw",
          capturedSlot,
        };
        deps.onResult?.(matchId, result);
        return result;
      } catch (error) {
        // Takes back the wager straight away when nobody has joined. Anything further along is settled later.
        await tidyMatches(arena, relayer, pending);
        throw error;
      }
    },
  };
}
