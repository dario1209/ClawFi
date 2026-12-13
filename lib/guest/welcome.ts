import { getAddress, isAddress } from "ethers";
import { CLAIM_COOLDOWN } from "./onboard";

export type WelcomeResult =
  | { status: "sent" }
  | { status: "already" }
  | { status: "limited" }
  | { status: "invalid" };

/** The three things a new player needs. Each send resolves once it is submitted, not confirmed. */
export type WelcomeDeps = {
  getBalance(address: string): Promise<bigint>;
  lastClaim(address: string): Promise<bigint>;
  agentOf(address: string): Promise<bigint>;
  sendFunds(address: string, amount: bigint): Promise<void>;
  claimFor(address: string): Promise<void>;
  registerFor(address: string): Promise<void>;
  /** What an account needs for fees at today's prices, and what one top-up sends. */
  funding(): Promise<{ min: bigint; amount: bigint }>;
  /** Milliseconds. */
  now?: () => number;
};

export type WelcomeLimits = {
  perAddressPerDay: number;
  perIpPerDay: number;
  globalPerDay: number;
};

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Sets up a guest account on its behalf: funds, starter coins and an agent, only what is missing, all sent at
 * once so they land together.
 *
 * The limits live in this process's memory. On serverless hosting each warm instance counts separately and a
 * cold start forgets, so they slow abuse down but do not stop a determined one. The funder key should hold only
 * a small test balance. Durable limits (a shared store) are a later step.
 */
export function createWelcome(deps: WelcomeDeps, limits: WelcomeLimits) {
  const now = deps.now ?? Date.now;
  const byAddress = new Map<string, number[]>();
  const byIp = new Map<string, number[]>();
  let global: number[] = [];
  const inFlight = new Map<string, Promise<WelcomeResult>>();

  const recent = (list: number[] | undefined, at: number) => (list ?? []).filter((t) => at - t < DAY_MS);

  async function welcomeOnce(address: string, ip: string): Promise<WelcomeResult> {
    const [{ min, amount }, balance, lastClaim, agent] = await Promise.all([
      deps.funding(),
      deps.getBalance(address),
      deps.lastClaim(address),
      deps.agentOf(address),
    ]);
    // Twice the minimum, so a browser that sees a slightly higher fee than this server is still topped up.
    const needsFunds = balance < min * 2n;
    const needsCoins = lastClaim === 0n || now() / 1000 > Number(lastClaim) + CLAIM_COOLDOWN + 60;
    const needsAgent = agent === 0n;
    if (!needsFunds && !needsCoins && !needsAgent) return { status: "already" };

    const at = now();
    const addressHits = recent(byAddress.get(address), at);
    const ipHits = recent(byIp.get(ip), at);
    global = recent(global, at);
    if (
      addressHits.length >= limits.perAddressPerDay ||
      ipHits.length >= limits.perIpPerDay ||
      global.length >= limits.globalPerDay
    ) {
      return { status: "limited" };
    }

    // Count it before sending so a burst of requests cannot slip past the limits while sends are pending.
    byAddress.set(address, [...addressHits, at]);
    byIp.set(ip, [...ipHits, at]);
    global.push(at);
    let sent = 0;
    try {
      const send = async (step: Promise<void>) => {
        await step;
        sent++;
      };
      const steps = [];
      if (needsFunds) steps.push(send(deps.sendFunds(address, amount)));
      if (needsCoins) steps.push(send(deps.claimFor(address)));
      if (needsAgent) steps.push(send(deps.registerFor(address)));
      const failed = (await Promise.allSettled(steps)).find((step) => step.status === "rejected");
      if (failed) throw failed.reason;
      return { status: "sent" };
    } catch (error) {
      if (sent === 0) {
        byAddress.set(address, addressHits);
        byIp.set(ip, ipHits);
        global.pop();
      }
      throw error;
    }
  }

  return async function welcome(rawAddress: string, ip: string): Promise<WelcomeResult> {
    if (!isAddress(rawAddress)) return { status: "invalid" };
    const address = getAddress(rawAddress);

    const pending = inFlight.get(address);
    if (pending) return pending;
    const job = welcomeOnce(address, ip).finally(() => inFlight.delete(address));
    inFlight.set(address, job);
    return job;
  };
}
