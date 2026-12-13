import { Contract, isError, NonceManager, ZeroHash, type ContractRunner, type ContractTransactionResponse } from "ethers";
import { ARENA_ABI } from "../chain/abi";
import type { Sealed } from "./relayer";

/** The machine `/play` uses: the Wager machine, which can run any number of matches at once. */
export const WAGER_MACHINE_ID = 0;

/** Mirrors `ClawArena.Status`. */
export const Status = { None: 0, Open: 1, Joined: 2, Settling: 3, Settled: 4, Cancelled: 5 } as const;

export type MatchInfo = {
  machineId: number;
  status: number;
  /** Seconds. After this a stuck match can be cancelled. */
  deadline: number;
  agentA: bigint;
  agentB: bigint;
  committedA: boolean;
  committedB: boolean;
};

/** Everything a match needs from the arena, so the match flow can be tested without a chain. */
export interface Arena {
  create(agentId: bigint, wager: Sealed): Promise<bigint>;
  join(matchId: bigint, agentId: bigint, wager: Sealed): Promise<void>;
  commit(matchId: bigint, agentId: bigint, move: Sealed): Promise<void>;
  info(matchId: bigint): Promise<MatchInfo>;
  settle(matchId: bigint): Promise<void>;
  /** Handles of the two values that become public once a match is settled. */
  resultHandles(matchId: bigint): Promise<{ outcome: string; capturedSlot: string }>;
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
 * one that just confirmed the previous step, and then refuses a step that is in fact allowed.
 */
async function send(runner: ContractRunner, submit: () => Promise<ContractTransactionResponse>) {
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
      if (!refusedBeforeSending || attempt >= RETRIES) throw error;
      await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
    }
  }
}

export function ethersArena(runner: ContractRunner, address: string): Arena {
  const arena = new Contract(address, ARENA_ABI, runner);

  return {
    create: async (agentId, wager) => {
      const receipt = await send(runner, () => arena.createMatch(WAGER_MACHINE_ID, agentId, wager.handles[0], wager.proof));
      for (const log of receipt.logs) {
        const parsed = arena.interface.parseLog(log);
        if (parsed?.name === "MatchCreated") return parsed.args[0] as bigint;
      }
      throw new Error("The match was created but its id was not in the receipt");
    },
    join: async (matchId, agentId, wager) => {
      await send(runner, () => arena.joinMatch(matchId, agentId, wager.handles[0], wager.proof));
    },
    commit: async (matchId, agentId, move) => {
      await send(runner, () => arena.commitMove(matchId, agentId, ...move.handles, move.proof));
    },
    info: async (matchId) => {
      const info = await readFresh(() => arena.matchInfo(matchId));
      return {
        machineId: Number(info.machineId),
        status: Number(info.status),
        deadline: Number(info.deadline),
        agentA: info.agentA as bigint,
        agentB: info.agentB as bigint,
        committedA: info.committedA as boolean,
        committedB: info.committedB as boolean,
      };
    },
    settle: async (matchId) => {
      await send(runner, () => arena.settle(matchId));
    },
    resultHandles: async (matchId) => {
      const handles = await readFresh(
        () => arena.matchHandles(matchId),
        (found) => found.outcome !== ZeroHash && found.capturedSlot !== ZeroHash,
      );
      return { outcome: handles.outcome as string, capturedSlot: handles.capturedSlot as string };
    },
    finalize: async (matchId, encoded, proof) => {
      await send(runner, () => arena.finalize(matchId, encoded, proof));
    },
    cancel: async (matchId) => {
      await send(runner, () => arena.cancel(matchId));
    },
  };
}
