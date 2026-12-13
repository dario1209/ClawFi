import { describe, expect, it } from "vitest";
import type { GuestChain } from "./chain";
import { CLAIM_COOLDOWN, onboardGuest, OnboardError, type OnboardStep } from "./onboard";

const NOW = 1_000_000;
const MIN_BALANCE = 1000n;

function fakeChain(initial: Partial<{ balance: bigint; claimed: bigint; agent: bigint }> = {}) {
  const state = { balance: 0n, claimed: 0n, agent: 0n, ...initial };
  const asked: string[] = [];
  const chain: GuestChain = {
    address: "0x00000000000000000000000000000000000000a1",
    balance: async () => state.balance,
    minBalance: async () => MIN_BALANCE,
    lastClaim: async () => state.claimed,
    agentId: async () => state.agent,
  };
  const setUp = async (address: string) => {
    asked.push(address);
    Object.assign(state, { balance: MIN_BALANCE * 2n, claimed: BigInt(NOW), agent: state.agent || 5n });
  };
  const options = { chain, setUp, pollMs: 1, now: () => NOW };
  return { chain, state, asked, options };
}

describe("onboardGuest", () => {
  it("asks once for a new account to be set up, and waits for it", async () => {
    const { chain, asked, options } = fakeChain();
    const steps: OnboardStep[] = [];
    await expect(onboardGuest({ ...options, onStep: (s) => steps.push(s) })).resolves.toEqual({
      address: chain.address,
      agentId: 5n,
    });
    expect(asked).toEqual([chain.address]);
    expect(steps).toEqual(["setup"]);
  });

  it("asks for nothing when the account is ready", async () => {
    const { asked, options } = fakeChain({ balance: MIN_BALANCE, claimed: BigInt(NOW - 60), agent: 3n });
    await expect(onboardGuest(options)).resolves.toMatchObject({ agentId: 3n });
    expect(asked).toEqual([]);
  });

  it("collects the daily coins, and plays on even if that fails", async () => {
    const old = BigInt(NOW - CLAIM_COOLDOWN - 120);
    const due = fakeChain({ balance: MIN_BALANCE, claimed: old, agent: 3n });
    await onboardGuest(due.options);
    expect(due.asked).toHaveLength(1);

    const limited = fakeChain({ balance: MIN_BALANCE, claimed: old, agent: 3n });
    const failing = { ...limited.options, setUp: async () => Promise.reject(new Error("429")) };
    await expect(onboardGuest(failing)).resolves.toMatchObject({ agentId: 3n });
  });

  it("reports a request that fails for a new account", async () => {
    const { options } = fakeChain();
    const failing = onboardGuest({ ...options, setUp: async () => Promise.reject(new Error("503")) });
    await expect(failing).rejects.toMatchObject({ name: "OnboardError", code: "setup-failed" });
  });

  it("gives up when setup never lands", async () => {
    const { options } = fakeChain();
    const waiting = onboardGuest({ ...options, setUp: async () => {}, timeoutMs: 20 });
    await expect(waiting).rejects.toBeInstanceOf(OnboardError);
    await expect(waiting).rejects.toMatchObject({ code: "setup-timeout" });
  });
});
