import { describe, expect, it } from "vitest";
import type { GuestChain } from "./chain";
import { MIN_BALANCE, OnboardError, onboardGuest, type OnboardStep } from "./onboard";
import { memoryStore } from "./storage";
import { GUEST_AGENT_KEY } from "./wallet";

/** An in-memory chain that records every write, so tests can see exactly what onboarding did. */
function fakeChain(initial: Partial<{ balance: bigint; claimed: bigint; operator: boolean; agents: bigint[] }> = {}) {
  const calls: string[] = [];
  const state = { balance: 0n, claimed: 0n, operator: false, agents: [] as bigint[], ...initial };
  const chain: GuestChain & { calls: string[]; state: typeof state } = {
    address: "0x00000000000000000000000000000000000000a1",
    calls,
    state,
    balance: async () => state.balance,
    lastClaim: async () => state.claimed,
    claimCoins: async () => {
      calls.push("claim");
      state.claimed = 1n;
    },
    arenaIsOperator: async () => state.operator,
    allowArena: async () => {
      calls.push("allow");
      state.operator = true;
    },
    agentOwnedBy: async (id) => state.agents.includes(id),
    findAgent: async () => state.agents.at(-1) ?? null,
    registerAgent: async () => {
      calls.push("register");
      const id = BigInt(state.agents.length + 1);
      state.agents.push(id);
      return id;
    },
  };
  return chain;
}

const funded = (chain: ReturnType<typeof fakeChain>) => async () => {
  chain.calls.push("fund");
  chain.state.balance = MIN_BALANCE * 3n;
};

describe("onboardGuest", () => {
  it("sets up a brand-new account in order", async () => {
    const chain = fakeChain();
    const steps: OnboardStep[] = [];
    const result = await onboardGuest({
      chain,
      fund: funded(chain),
      store: memoryStore(),
      onStep: (s) => steps.push(s),
      pollMs: 1,
    });
    expect(chain.calls).toEqual(["fund", "claim", "allow", "register"]);
    expect(steps).toEqual(["funds", "coins", "permission", "agent"]);
    expect(result).toEqual({ address: chain.address, agentId: 1n });
  });

  it("does nothing a second time", async () => {
    const chain = fakeChain();
    const store = memoryStore();
    await onboardGuest({ chain, fund: funded(chain), store, pollMs: 1 });
    chain.calls.length = 0;

    const again = await onboardGuest({ chain, fund: funded(chain), store, pollMs: 1 });
    expect(chain.calls).toEqual([]);
    expect(again.agentId).toBe(1n);
  });

  it("does not ask for funds when the account already has enough", async () => {
    const chain = fakeChain({ balance: MIN_BALANCE });
    await onboardGuest({ chain, fund: funded(chain), store: memoryStore(), pollMs: 1 });
    expect(chain.calls).not.toContain("fund");
  });

  it("resumes after a failure without repeating finished steps", async () => {
    const chain = fakeChain({ balance: MIN_BALANCE });
    const store = memoryStore();
    const original = chain.allowArena;
    chain.allowArena = async () => {
      throw new Error("network dropped");
    };
    await expect(onboardGuest({ chain, fund: funded(chain), store, pollMs: 1 })).rejects.toMatchObject({
      code: "step-failed",
      step: "permission",
    });
    expect(chain.calls).toEqual(["claim"]);

    chain.allowArena = original;
    await onboardGuest({ chain, fund: funded(chain), store, pollMs: 1 });
    expect(chain.calls).toEqual(["claim", "allow", "register"]);
  });

  it("finds an agent it registered before the page was reloaded, instead of registering another", async () => {
    const chain = fakeChain({ balance: MIN_BALANCE, claimed: 1n, operator: true, agents: [4n] });
    const result = await onboardGuest({ chain, fund: funded(chain), store: memoryStore(), pollMs: 1 });
    expect(chain.calls).toEqual([]);
    expect(result.agentId).toBe(4n);
  });

  it("ignores a saved agent the account does not own", async () => {
    const chain = fakeChain({ balance: MIN_BALANCE, claimed: 1n, operator: true, agents: [] });
    const store = memoryStore({ [GUEST_AGENT_KEY]: "9" });
    const result = await onboardGuest({ chain, fund: funded(chain), store, pollMs: 1 });
    expect(chain.calls).toEqual(["register"]);
    expect(result.agentId).toBe(1n);
    expect(store.get(GUEST_AGENT_KEY)).toBe("1");
  });

  it("reports a failed funding request as such", async () => {
    const chain = fakeChain();
    const failing = onboardGuest({
      chain,
      fund: async () => {
        throw new Error("503");
      },
      store: memoryStore(),
      pollMs: 1,
    });
    await expect(failing).rejects.toMatchObject({ name: "OnboardError", code: "funding-failed", step: "funds" });
  });

  it("gives up when funds never arrive", async () => {
    const chain = fakeChain();
    const waiting = onboardGuest({ chain, fund: async () => {}, store: memoryStore(), pollMs: 1, timeoutMs: 20 });
    await expect(waiting).rejects.toBeInstanceOf(OnboardError);
    await expect(waiting).rejects.toMatchObject({ code: "funding-timeout" });
  });
});
