// Test doubles for the arena and the relayer: just enough of the contract's rules to exercise the match flow.
import { Status, TakenError, type Arena, type MatchInfo } from "./arena";
import type { Relayer } from "./relayer";

const ZERO = "0x0000000000000000000000000000000000000000";
const HANDLES = { outcome: "0x01", capturedSlot: "0x02" };

/** The address the fake gives the owner of an agent. */
export const addressOf = (agent: bigint) => `0x${agent.toString(16).padStart(40, "0")}`;

export function fakeArena() {
  const matches = new Map<bigint, MatchInfo>();
  const calls: string[] = [];
  const state = { stocked: true, busy: false };
  const autoplay = new Map<bigint, { operator: string; nextAt: number }>();
  let next = 0n;

  const get = (id: bigint) => {
    const match = matches.get(id);
    if (!match) throw new Error("unknown match");
    return match;
  };
  const need = (id: bigint, ...allowed: number[]) => {
    const match = get(id);
    if (!allowed.includes(match.status)) throw new Error(`wrong status ${match.status}`);
    return match;
  };

  const seat = (agent: bigint): Arena => {
    const take = async (id: bigint, agentId: bigint) => {
      const match = get(id);
      if (match.status !== Status.Open) throw new TakenError(id);
      Object.assign(match, {
        status: Status.Resolving,
        agentB: agentId,
        ownerB: addressOf(agentId),
        deadline: 1000,
      });
      calls.push(`answer:${agentId}`);
      return { ...HANDLES };
    };

    return {
      open: async (machineId, agentId, _sealed, token = 0) => {
        const id = ++next;
        matches.set(id, {
          machineId,
          status: Status.Open,
          winnerSide: 0,
          caughtSlot: 0,
          openedAt: 0,
          deadline: 0,
          agentA: agentId,
          agentB: 0n,
          ownerA: addressOf(agentId),
          ownerB: ZERO,
          token,
        });
        calls.push(`open:${agent}`);
        return id;
      },
      answer: take,
      autoplayAnswer: take,
      info: async (id) => ({ ...get(id) }),
      autoplayClock: async (id) => autoplay.get(id) ?? { operator: ZERO, nextAt: 0 },
      waiting: async (machineId) =>
        [...matches].filter(([, m]) => m.status === Status.Open && m.machineId === machineId).map(([id]) => id),
      count: async () => next,
      available: async () => ({ ...state }),
      decryptTimeout: async () => 1000,
      resultHandles: async () => ({ ...HANDLES }),
      finalize: async (id) => {
        need(id, Status.Resolving).status = Status.Settled;
        calls.push("finalize");
      },
      cancel: async (id) => {
        need(id, Status.Open, Status.Resolving).status = Status.Cancelled;
        calls.push("cancel");
      },
    };
  };

  return { calls, matches, state, autoplay, seat };
}

export function fakeRelayer(outcome = 1n, capturedSlot = 3n): Relayer {
  return {
    createEncryptedInput: () => {
      const values: unknown[] = [];
      return {
        add8: (value) => values.push(value),
        add64: (value) => values.push(value),
        encrypt: async () => ({ handles: values.map(() => new Uint8Array(32)), inputProof: new Uint8Array(1) }),
      };
    },
    publicDecrypt: async ([a, b]) => ({
      clearValues: { [a]: outcome, [b]: capturedSlot },
      abiEncodedClearValues: "0x",
      decryptionProof: "0x",
    }),
  };
}
