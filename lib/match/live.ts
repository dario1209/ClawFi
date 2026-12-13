import type { Move, Slot } from "../game/rules";
import { SLOTS } from "../game/rules";
import type { GameSource, MatchResult } from "../game/source";
import { Status, type Arena } from "./arena";
import { payOut, tidyMatches, type PendingMatches } from "./pending";
import { sealMove, sealWager, type Relayer } from "./relayer";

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

  return {
    kind: "live",
    async play(move: Move, onProgress, signal, wager = DEFAULT_WAGER): Promise<MatchResult> {
      onProgress("placing-wager");
      await deps.ensureFunds();
      const relayer = await deps.relayer();
      await tidyMatches(arena, relayer, pending);

      const sealedWager = await sealWager(relayer, arenaAddress, player, BigInt(wager) * COIN_UNIT);
      signal.throwIfAborted();

      // Encrypting takes a while, so the move is encrypted while the wager is being confirmed.
      const sealing = sealMove(relayer, arenaAddress, player, move);
      sealing.catch(() => {}); // reported where it is awaited, below
      const matchId = await arena.create(agentId, sealedWager);
      pending.add(matchId);

      try {
        onProgress("waiting-for-opponent");
        const house = deps.askHouse(matchId);
        await waitForOpponent(matchId, house, signal);

        onProgress("locking-in");
        await arena.commit(matchId, agentId, await sealing);
        await house;

        onProgress("working-out-result");
        await arena.settle(matchId);
        const result = await payOut(arena, relayer, matchId);
        pending.remove(matchId);

        const capturedSlot = SLOTS.find((slot): slot is Slot => slot === result.capturedSlot) ?? null;
        return {
          winner: result.outcome === 1 ? "you" : result.outcome === 2 ? "opponent" : "draw",
          capturedSlot,
        };
      } catch (error) {
        // Takes back the wager straight away when nobody has joined. Anything further along is settled later.
        await tidyMatches(arena, relayer, pending);
        throw error;
      }
    },
  };
}
