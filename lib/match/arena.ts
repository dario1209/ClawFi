import { Contract, isError, NonceManager, ZeroHash, type ContractRunner, type ContractTransactionResponse } from "ethers";
import { ARENA_ABI, VAULT_ABI } from "../chain/abi";
import type { Sealed } from "./relayer";

/** Face-Off, the wager machine, which can run any number of matches at once. */
export const WAGER_MACHINE_ID = 0;
/** The Sponsored machine: a fixed entry, a prize behind each bear, one match at a time. */
export const SPONSORED_MACHINE_ID = 1;

/** Mirrors `ClawArena.Status`. */
export const Status = { None: 0, Open: 1, Resolving: 2, Settled: 3, Cancelled: 4 } as const;

export type MatchInfo = {
  machineId: number;
  status: number;
  /** Once settled: 0 draw, 1 the challenger (A), 2 the one who answered (B). */
  winnerSide: number;
  caughtSlot: number;
  /** Seconds. */
  openedAt: number;
  /** Seconds. After this an answered match can be cancelled. 0 while unanswered. */
  deadline: number;
  agentA: bigint;
  agentB: bigint;
  ownerA: string;
  ownerB: string;
  /** What is wagered: a position in the arena's token list, 0 for CLAW. */
  token: number;
};

/** The handles of the two values that become public once a match is answered. */
export type ResultHandles = { outcome: string; capturedSlot: string };

/** Mirrors `ClawArena.AUTOPLAY_GAP`, in seconds. */
export const AUTOPLAY_GAP = 120;

/** A challenge was answered or withdrawn before this answer reached it. Another one can be tried. */
export class TakenError extends Error {
  constructor(matchId: bigint) {
    super(`challenge ${matchId} is no longer waiting`);
    this.name = "TakenError";
  }
}

/** Everything a match needs from the arena, so the match flow can be tested without a chain. */
export interface Arena {
  /**
   * Posts a challenge. `sealed` holds the stake and move on a Wager machine, the move alone on a Vault one. `token`
   * is what both sides of a Wager match will put up.
   */
  open(machineId: number, agentId: bigint, sealed: Sealed, token?: number): Promise<bigint>;
  /** Answers a challenge, which computes the result. Throws `TakenError` if someone got there first. */
  answer(matchId: bigint, agentId: bigint, sealed: Sealed): Promise<ResultHandles>;
  /** Answers a challenge for an agent on autoplay. Only its autoplay operator may. */
  autoplayAnswer(matchId: bigint, agentId: bigint, sealed: Sealed): Promise<ResultHandles>;
  info(matchId: bigint): Promise<MatchInfo>;
  /** Who plays for an agent on autoplay, and when its next turn is due. Both empty when autoplay is off. */
  autoplayClock(agentId: bigint): Promise<{ operator: string; nextAt: number }>;
  /** Challenges waiting on a machine. */
  waiting(machineId: number): Promise<bigint[]>;
  /** The id of the newest match, 0 before the first. */
  count(): Promise<bigint>;
  /** Whether a Vault machine can take a match right now. Always true for a Wager machine. */
  available(machineId: number): Promise<{ stocked: boolean; busy: boolean }>;
  decryptTimeout(): Promise<number>;
  resultHandles(matchId: bigint): Promise<ResultHandles>;
  finalize(matchId: bigint, encoded: string, proof: string): Promise<void>;
  cancel(matchId: bigint): Promise<void>;
}

const RETRIES = 4;
const RETRY_MS = 2000;
// A read that is a block behind is usually right again within a second.
const READS = 10;
const READ_MS = 700;

/**
 * Reads, trying again while the node has not caught up with what another node already confirmed: a match it has
 * not heard of yet, or values that are still empty.
 */
export async function readFresh<T>(
  read: () => Promise<T>,
  complete: (value: T) => boolean = () => true,
  retryMs: number = READ_MS,
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      const value = await read();
      if (complete(value)) return value;
      if (attempt >= READS) throw new Error("The arena has not caught up yet");
    } catch (error) {
      if (attempt >= READS) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, retryMs));
  }
}

/**
 * Sends a transaction, trying again if it is refused before it goes out. A public node can lag a block behind the
 * one that just confirmed the previous step, and then refuses a step that is in fact allowed. `stillAllowed` says
 * whether a refusal is worth another try.
 */
export async function send(
  runner: ContractRunner,
  submit: () => Promise<ContractTransactionResponse>,
  stillAllowed: () => Promise<boolean> = async () => true,
) {
  for (let attempt = 1; ; attempt++) {
    try {
      const receipt = await (await submit()).wait();
      if (!receipt) throw new Error("The step was not confirmed");
      return receipt;
    } catch (error) {
      // A NonceManager counts a transaction as sent before it is, so a failure leaves it one ahead.
      if (runner instanceof NonceManager) runner.reset();
      const refusedBeforeSending =
        (isError(error, "CALL_EXCEPTION") && error.receipt == null) || isError(error, "NONCE_EXPIRED");
      const retry = refusedBeforeSending && attempt < RETRIES;
      if (!retry || !(await stillAllowed())) throw error;
      await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
    }
  }
}

export function ethersArena(runner: ContractRunner, address: string): Arena {
  const arena = new Contract(address, ARENA_ABI, runner);
  let vault: Promise<Contract> | null = null;
  const prizeVault = () =>
    (vault ??= (async () => new Contract((await arena.prizeVault()) as string, VAULT_ABI, runner))());

  const move = ([slot, grip, precision]: string[]) => ({ slot, grip, precision });

  const info = async (matchId: bigint): Promise<MatchInfo> => {
    const found = await readFresh(() => arena.matchInfo(matchId));
    return {
      machineId: Number(found.machineId),
      status: Number(found.status),
      winnerSide: Number(found.winnerSide),
      caughtSlot: Number(found.caughtSlot),
      openedAt: Number(found.openedAt),
      deadline: Number(found.deadline),
      agentA: found.agentA as bigint,
      agentB: found.agentB as bigint,
      ownerA: found.ownerA as string,
      ownerB: found.ownerB as string,
      token: Number(found.token),
    };
  };

  /** Sends an answer and reads the result handles from its receipt. */
  const answered = async (matchId: bigint, submit: () => Promise<ContractTransactionResponse>) => {
    const waiting = async () => (await info(matchId)).status === Status.Open;
    let receipt;
    try {
      receipt = await send(runner, submit, waiting);
    } catch (error) {
      if (!(await waiting().catch(() => true))) throw new TakenError(matchId);
      throw error;
    }
    for (const log of receipt.logs) {
      const parsed = arena.interface.parseLog(log);
      if (parsed?.name === "MatchAnswered") {
        return { outcome: parsed.args[2] as string, capturedSlot: parsed.args[3] as string };
      }
    }
    throw new Error("The answer was confirmed but its result was not in the receipt");
  };

  return {
    open: async (machineId, agentId, { handles, proof }, token = 0) => {
      const receipt = await send(runner, () =>
        handles.length === 4
          ? arena.open(machineId, agentId, token, handles[0], move(handles.slice(1)), proof)
          : arena.openVault(machineId, agentId, move(handles), proof),
      );
      for (const log of receipt.logs) {
        const parsed = arena.interface.parseLog(log);
        if (parsed?.name === "MatchOpened") return parsed.args[0] as bigint;
      }
      throw new Error("The challenge was posted but its id was not in the receipt");
    },
    answer: (matchId, agentId, { handles, proof }) =>
      answered(matchId, () =>
        handles.length === 4
          ? arena.answer(matchId, agentId, handles[0], move(handles.slice(1)), proof)
          : arena.answerVault(matchId, agentId, move(handles), proof),
      ),
    autoplayAnswer: (matchId, agentId, { handles, proof }) =>
      answered(matchId, () => arena.autoplayAnswer(matchId, agentId, move(handles), proof)),
    info,
    autoplayClock: async (agentId) => {
      const set = await arena.autoplayOf(agentId);
      return { operator: set.operator as string, nextAt: Number(set.nextAt) };
    },
    waiting: async (machineId) => [...((await arena.openMatches(machineId)) as bigint[])],
    count: async () => (await arena.matchCount()) as bigint,
    available: async (machineId) => {
      if (machineId !== SPONSORED_MACHINE_ID) return { stocked: true, busy: false };
      const [ready, active] = await Promise.all([
        (await prizeVault()).isReady(machineId),
        arena.activeMatch(machineId),
      ]);
      return { stocked: ready as boolean, busy: (active as bigint) !== 0n };
    },
    decryptTimeout: async () => Number(await arena.decryptTimeout()),
    resultHandles: async (matchId) => {
      const handles = await readFresh(
        () => arena.matchHandles(matchId),
        (found) => found.outcome !== ZeroHash && found.capturedSlot !== ZeroHash,
      );
      return { outcome: handles.outcome as string, capturedSlot: handles.capturedSlot as string };
    },
    finalize: async (matchId, encoded, proof) => {
      await send(
        runner,
        () => arena.finalize(matchId, encoded, proof),
        async () => (await info(matchId)).status === Status.Resolving,
      );
    },
    cancel: async (matchId) => {
      await send(runner, () => arena.cancel(matchId));
    },
  };
}
