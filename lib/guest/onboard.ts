import type { GuestChain } from "./chain";

/**
 * Below this the account cannot be sure of paying for a match, so it asks for funds first. 0.001 ETH: a player's
 * steps in one match use under 4M gas, which this covers up to a fee of 0.25 gwei.
 */
export const MIN_BALANCE = 1_000_000_000_000_000n;

/** Starter coins can be collected again this long after the last time, in seconds. */
export const CLAIM_COOLDOWN = 24 * 60 * 60;

export type OnboardStep = "setup" | "agent";

/** What a player sees for each step. Plain words: no wallets, fees or transactions. */
export const STEP_COPY: Record<OnboardStep, string> = {
  setup: "Setting up your claw",
  agent: "Meeting your claw agent",
};

export type OnboardErrorCode = "setup-failed" | "setup-timeout";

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
  /** Asks the server to fund the account, give it its coins and register its agent, all on its behalf. */
  setUp: (address: string) => Promise<void>;
  onStep?: (step: OnboardStep) => void;
  /** Milliseconds between checks while setup is going through. */
  pollMs?: number;
  /** Give up after this many milliseconds. */
  timeoutMs?: number;
  minBalance?: bigint;
  /** Seconds. */
  now?: () => number;
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Gets a guest account ready to play. The server does the work in one go; this waits for it to land. An account
 * that is already set up asks for nothing, except once a day when more starter coins are due.
 */
export async function onboardGuest(options: OnboardOptions): Promise<Onboarded> {
  const { chain, setUp, onStep } = options;
  const pollMs = options.pollMs ?? 1500;
  const timeoutMs = options.timeoutMs ?? 90_000;
  const minBalance = options.minBalance ?? MIN_BALANCE;
  const now = options.now ?? (() => Date.now() / 1000);

  const look = async () => {
    const [balance, lastClaim, agentId] = await Promise.all([chain.balance(), chain.lastClaim(), chain.agentId()]);
    return { agentId, lastClaim, playable: balance >= minBalance && lastClaim > 0n && agentId > 0n };
  };
  const done = (agentId: bigint) => ({ address: chain.address, agentId });

  onStep?.("setup");
  let found = await look();
  const coinsDue = found.playable && now() > Number(found.lastClaim) + CLAIM_COOLDOWN + 60;
  if (found.playable && !coinsDue) return done(found.agentId);

  try {
    await setUp(chain.address);
  } catch (error) {
    // Missing out on the daily coins is no reason to keep someone from playing.
    if (found.playable) return done(found.agentId);
    throw new OnboardError("setup-failed", "setup", "Could not set up the account", { cause: error });
  }
  if (found.playable) return done(found.agentId);

  const deadline = Date.now() + timeoutMs;
  for (;;) {
    found = await look();
    if (found.playable) break;
    if (found.agentId > 0n) onStep?.("agent");
    if (Date.now() > deadline) {
      throw new OnboardError("setup-timeout", "setup", "Setting up the account took too long");
    }
    await sleep(pollMs);
  }
  return done(found.agentId);
}
