import type { GuestChain } from "./chain";
import type { KeyValueStore } from "./storage";
import { GUEST_AGENT_KEY } from "./wallet";

/**
 * Below this the account cannot be sure of paying for a match, so it asks for funds first. 0.001 ETH: a player's
 * steps in one match use under 10M gas, which this covers up to a fee of 0.1 gwei.
 */
export const MIN_BALANCE = 1_000_000_000_000_000n;

export type OnboardStep = "funds" | "coins" | "permission" | "agent";

/** What a player sees for each step. Plain words: no wallets, fees or transactions. */
export const STEP_COPY: Record<OnboardStep, string> = {
  funds: "Setting up your claw",
  coins: "Collecting your starter coins",
  permission: "Opening the arena for you",
  agent: "Meeting your claw agent",
};

export type OnboardErrorCode = "funding-failed" | "funding-timeout" | "step-failed";

export class OnboardError extends Error {
  constructor(
    public readonly code: OnboardErrorCode,
    public readonly step: OnboardStep,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "OnboardError";
  }
}

export type Onboarded = { address: string; agentId: bigint };

export type OnboardOptions = {
  chain: GuestChain;
  /** Asks the server to send the account its starting funds. */
  fund: (address: string) => Promise<void>;
  store: KeyValueStore;
  onStep?: (step: OnboardStep) => void;
  /** Milliseconds between balance checks while waiting for funds. */
  pollMs?: number;
  /** Give up waiting for funds after this many milliseconds. */
  timeoutMs?: number;
  minBalance?: bigint;
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Gets a guest account ready to play: funds, starter coins, permission for the arena to move those coins,
 * and an agent. Every step checks the chain first, so it is safe to run again after a failure or a reload,
 * and it never repeats work that is already done.
 */
export async function onboardGuest(options: OnboardOptions): Promise<Onboarded> {
  const { chain, fund, store, onStep } = options;
  const pollMs = options.pollMs ?? 1500;
  const timeoutMs = options.timeoutMs ?? 60_000;
  const minBalance = options.minBalance ?? MIN_BALANCE;

  const run = async <T>(step: OnboardStep, work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } catch (error) {
      if (error instanceof OnboardError) throw error;
      throw new OnboardError("step-failed", step, `Setup failed at: ${STEP_COPY[step]}`, { cause: error });
    }
  };

  onStep?.("funds");
  await run("funds", async () => {
    if ((await chain.balance()) >= minBalance) return;
    try {
      await fund(chain.address);
    } catch (error) {
      throw new OnboardError("funding-failed", "funds", "Could not set up the account", { cause: error });
    }
    const deadline = Date.now() + timeoutMs;
    while ((await chain.balance()) < minBalance) {
      if (Date.now() > deadline) {
        throw new OnboardError("funding-timeout", "funds", "Setting up the account took too long");
      }
      await sleep(pollMs);
    }
  });

  onStep?.("coins");
  await run("coins", async () => {
    if ((await chain.lastClaim()) === 0n) await chain.claimCoins();
  });

  onStep?.("permission");
  await run("permission", async () => {
    if (!(await chain.arenaIsOperator())) await chain.allowArena();
  });

  onStep?.("agent");
  const agentId = await run("agent", async () => {
    const saved = store.get(GUEST_AGENT_KEY);
    if (saved !== null && /^\d+$/.test(saved) && (await chain.agentOwnedBy(BigInt(saved)))) return BigInt(saved);

    const found = (await chain.findAgent()) ?? (await chain.registerAgent());
    store.set(GUEST_AGENT_KEY, found.toString());
    return found;
  });

  return { address: chain.address, agentId };
}
