// Test doubles for the arena and the relayer: just enough of the contract's rules to exercise the match flow.
import { Status, type Arena, type MatchInfo } from "./arena";
import type { Relayer } from "./relayer";

export function fakeArena() {
  const matches = new Map<bigint, MatchInfo>();
  const calls: string[] = [];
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

  const seat = (agent: bigint): Arena => ({
    create: async () => {
      const id = ++next;
      matches.set(id, {
        machineId: 0,
        status: Status.Open,
        deadline: 0,
        agentA: agent,
        agentB: 0n,
        committedA: false,
        committedB: false,
      });
      calls.push("create");
      return id;
    },
    join: async (id, agentId) => {
      Object.assign(need(id, Status.Open), { status: Status.Joined, agentB: agentId, deadline: 1000 });
      calls.push("join");
    },
    commit: async (id, agentId) => {
      const match = need(id, Status.Joined);
      if (agentId === match.agentA) match.committedA = true;
      else match.committedB = true;
      calls.push(`commit:${agentId}`);
    },
    info: async (id) => ({ ...get(id) }),
    settle: async (id) => {
      const match = need(id, Status.Joined);
      if (!match.committedA || !match.committedB) throw new Error("not ready");
      Object.assign(match, { status: Status.Settling, deadline: 2 ** 40 });
      calls.push("settle");
    },
    resultHandles: async () => ({ outcome: "0x01", capturedSlot: "0x02" }),
    finalize: async (id) => {
      need(id, Status.Settling).status = Status.Settled;
      calls.push("finalize");
    },
    cancel: async (id) => {
      need(id, Status.Open, Status.Joined, Status.Settling).status = Status.Cancelled;
      calls.push("cancel");
    },
  });

  return { calls, matches, seat };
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
