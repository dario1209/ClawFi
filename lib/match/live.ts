import type { Move, Slot } from "../game/rules";
import { SLOTS } from "../game/rules";
import type { GameSource, MatchProgress, MatchResult, Rival } from "../game/source";
import {
  AUTOPLAY_GAP,
  SPONSORED_MACHINE_ID,
  Status,
  TakenError,
  type Arena,
  type MatchInfo,
  type ResultHandles,
} from "./arena";
import { readLobby } from "./lobby";
import { chooseOpponent } from "./matchmaking";
import { finish, tidyMatches, type PendingMatches } from "./pending";
import { reveal, sealEntry, type Relayer, type Revealed, type Sealed } from "./relayer";
import { toUnits } from "./tokens";

export const DEFAULT_WAGER = 10;

/** The match could not start, for a reason worth telling the player. */
export class MachineClosedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MachineClosedError";
  }
}

export type House = {
  address: string;
  /** Asks the house to answer a challenge this player posted. */
  answer: (matchId: bigint) => Promise<void>;
  /** Tells the house one of its challenges was used, so it can put out another. Never waited for. */
  restock: () => void;
};

export type LiveDeps = {
  /** The player's address, the sender of every step. */
  player: string;
  agentId: bigint;
  machineId: number;
  arenaAddress: string;
  arena: Arena;
  relayer: () => Promise<Relayer>;
  pending: PendingMatches;
  /** Makes sure the player can still pay for the steps of one match. */
  ensureFunds: () => Promise<void>;
  /** Lets the arena move a token other than CLAW, which the player only has to do once. */
  approve?: (token: number) => Promise<void>;
  house: House;
  /** Told about each result as soon as it is known. */
  onResult?: (matchId: bigint, result: MatchResult) => void;
  /** How long a posted challenge waits for a real player before the house is asked. */
  rivalWaitMs?: number;
  /** How long to wait for the house after asking it. */
  answerTimeoutMs?: number;
  /** How long the challenger gives the other side to pay out before doing it themselves. */
  payoutGraceMs?: number;
  pollMs?: number;
  now?: () => number;
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** How many taken challenges are passed over before posting one instead. */
const TRIES = 3;

type Played = { matchId: bigint; side: "A" | "B"; rival: Rival; handles: ResultHandles };

/** A match on the live arena, against another player when there is one and the house when there is not. */
export function createLiveSource(deps: LiveDeps): GameSource {
  const { arena, agentId, player, arenaAddress, pending, machineId, house } = deps;
  const staked = machineId !== SPONSORED_MACHINE_ID;
  const pollMs = deps.pollMs ?? 1500;
  const rivalWaitMs = deps.rivalWaitMs ?? 15_000;
  const answerTimeoutMs = deps.answerTimeoutMs ?? 90_000;
  const payoutGraceMs = deps.payoutGraceMs ?? 12_000;
  const now = deps.now ?? (() => Date.now() / 1000);

  let ready: { key: string; entry: Promise<Sealed> } | null = null;
  /** Paying out the last match, which carries on behind its result. */
  let finishing: Promise<unknown> = Promise.resolve();
  let timeout: number | null = null;

  /** Seals a choice once. Asking again for the same one gets the work already done or under way. */
  function seal(move: Move, wager: number) {
    const key = [move.slot, move.grip, move.precision, staked ? wager : ""].join(":");
    if (ready?.key === key) return ready;
    const entry = deps
      .relayer()
      .then((r) => sealEntry(r, arenaAddress, player, move, staked ? toUnits(wager) : undefined));
    const next = { key, entry };
    // A failure is reported where the value is used, and the next attempt starts afresh.
    entry.catch(() => {
      if (ready === next) ready = null;
    });
    return (ready = next);
  }

  /**
   * Who took a challenge this player posted. An autoplay answer leaves a mark: it books the agent's next turn from
   * the same moment the match was answered.
   */
  async function rivalOf(info: MatchInfo): Promise<Rival> {
    const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
    if (same(info.ownerB, house.address)) return "computer";
    const booked = info.deadline - (timeout ?? 0) + AUTOPLAY_GAP;
    try {
      for (let again = false; ; again = true) {
        const { operator, nextAt } = await arena.autoplayClock(info.agentB);
        if (!same(operator, house.address)) return "player";
        if (nextAt === booked) return "agent";
        if (again) return "player";
        await sleep(pollMs); // a node can be a moment behind
      }
    } catch {
      return "player"; // a portrait is never worth failing a match over
    }
  }

  /** Posts a challenge and waits for someone to take it: a real player for a while, then the house. */
  async function post(
    entry: Sealed,
    token: number,
    waitForRival: boolean,
    step: (progress: MatchProgress) => void,
    signal: AbortSignal,
  ): Promise<Played> {
    const matchId = await arena.open(machineId, agentId, entry, token);
    pending.add(matchId);
    step("waiting-for-opponent");

    const started = Date.now();
    const rivalUntil = started + (waitForRival ? rivalWaitMs : 0);
    let asked: number | null = null;
    let refusal: unknown;

    for (;;) {
      signal.throwIfAborted();
      const info = await arena.info(matchId);
      if (info.status === Status.Resolving || info.status === Status.Settled) {
        const [rival, handles] = await Promise.all([rivalOf(info), arena.resultHandles(matchId)]);
        return { matchId, side: "A", rival, handles };
      }
      if (info.status === Status.Cancelled) throw new Error("The challenge was withdrawn");
      if (asked === null && Date.now() >= rivalUntil) {
        asked = Date.now();
        house.answer(matchId).catch((error) => (refusal = error ?? new Error("The house did not take the match")));
      }
      if (refusal) throw refusal;
      if (asked !== null && Date.now() - asked > answerTimeoutMs) throw new Error("No opponent came in time");
      await sleep(pollMs);
    }
  }

  /** Finds an opponent and gets the match answered, one way or the other. */
  async function meet(
    entry: Sealed,
    token: number,
    step: (progress: MatchProgress) => void,
    signal: AbortSignal,
  ): Promise<Played> {
    const taken = new Set<bigint>();
    timeout ??= await arena.decryptTimeout();
    for (;;) {
      signal.throwIfAborted();
      const lobby = await readLobby(arena, machineId, timeout, token);
      const choice = chooseOpponent({ ...lobby, me: player, house: house.address, now: now(), skip: taken });
      if (choice.kind === "post" || taken.size >= TRIES) {
        step("locking-in");
        return post(entry, token, choice.kind === "post" && choice.waitForRival, step, signal);
      }

      step("locking-in");
      await waitUntilFree(signal);
      try {
        pending.add(choice.matchId);
        const handles = await arena.answer(choice.matchId, agentId, entry);
        return { matchId: choice.matchId, side: "B", rival: choice.house ? "computer" : "player", handles };
      } catch (error) {
        // On any other failure the answer may still land, so the match stays on the list to be checked.
        if (!(error instanceof TakenError)) throw error;
        pending.remove(choice.matchId);
        taken.add(choice.matchId);
      }
    }
  }

  /** The Sponsored machine takes one match at a time. */
  async function waitUntilFree(signal: AbortSignal) {
    if (staked) return;
    const until = Date.now() + answerTimeoutMs;
    for (;;) {
      signal.throwIfAborted();
      const { stocked, busy } = await arena.available(machineId);
      if (!stocked) throw new MachineClosedError("The machine is being refilled. Try again in a minute.");
      if (!busy) return;
      if (Date.now() > until) throw new MachineClosedError("Someone else is at the machine. Try again in a minute.");
      await sleep(pollMs);
    }
  }

  /** Pays out behind the result. */
  async function payOutLater(played: Played, result: Revealed) {
    // Between two players both browsers know the result. The one who answered pays out; the challenger only
    // steps in if that does not happen, so the two do not spend the same step twice.
    if (played.side === "A" && played.rival !== "computer") {
      await sleep(payoutGraceMs);
      if ((await arena.info(played.matchId)).status !== Status.Resolving) return;
    }
    await finish(arena, played.matchId, result);
  }

  return {
    kind: "live",
    prepare: (move, wager, token = 0) => {
      void seal(move, wager);
      // Asked for early, so the drop does not wait on it. A failure is met again when the claw drops.
      if (staked && token !== 0) void deps.approve?.(token).catch(() => undefined);
    },
    async play(move: Move, onProgress, signal, wager = DEFAULT_WAGER, token = 0): Promise<MatchResult> {
      onProgress("placing-wager");
      const sealed = seal(move, wager);
      ready = null; // each match seals anew
      // The Sponsored machine stays busy until the last match is paid out.
      if (!staked) await finishing;
      await deps.ensureFunds();
      const asset = staked ? token : 0;
      if (asset !== 0) await deps.approve?.(asset);
      const relayer = await deps.relayer();

      try {
        const entry = await sealed.entry;
        signal.throwIfAborted();
        const played = await meet(entry, asset, onProgress, signal);

        onProgress("working-out-result", played.rival);
        const revealed = await reveal(relayer, played.handles.outcome, played.handles.capturedSlot);
        // The result is proven and public from here, so the player sees it while the payout goes through.
        finishing = payOutLater(played, revealed)
          .then(() => pending.remove(played.matchId))
          .catch((error) => console.warn(`match ${played.matchId} will be paid out later`, error));
        if (played.rival === "computer") house.restock();

        const mine = played.side === "A" ? 1 : 2;
        const result: MatchResult = {
          winner: revealed.outcome === 0 ? "draw" : revealed.outcome === mine ? "you" : "opponent",
          capturedSlot: SLOTS.find((slot): slot is Slot => slot === revealed.capturedSlot) ?? null,
          rival: played.rival,
        };
        deps.onResult?.(played.matchId, result);
        return result;
      } catch (error) {
        // Takes back an unanswered challenge straight away. Anything further along is finished later.
        await tidyMatches(arena, relayer, pending, player, now);
        throw error;
      }
    },
    /** Finishes matches left over from an earlier visit. */
    async tidy() {
      await tidyMatches(arena, await deps.relayer(), pending, player, now);
    },
  };
}
