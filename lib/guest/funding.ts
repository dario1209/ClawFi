import { getAddress, isAddress } from "ethers";

export type FundResult =
  | { status: "funded"; txHash: string }
  | { status: "already" }
  | { status: "limited" }
  | { status: "invalid" };

export type FunderDeps = {
  getBalance(address: string): Promise<bigint>;
  /** Sends `amount` wei to `address` and resolves with the transaction hash once it is submitted. */
  send(address: string, amount: bigint): Promise<string>;
  now?: () => number;
};

export type FunderLimits = {
  /** Wei sent per top-up. */
  amount: bigint;
  /** An account at or above this balance is not topped up. */
  minBalance: bigint;
  perAddressPerDay: number;
  perIpPerDay: number;
  globalPerDay: number;
};

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Decides whether to send starting funds to a guest account, and sends them.
 *
 * The limits live in this process's memory. On serverless hosting each warm instance counts separately and a
 * cold start forgets, so they slow abuse down but do not stop a determined one. The funder key should hold only
 * a small test balance. Durable limits (a shared store) are a later step.
 */
export function createFunder(deps: FunderDeps, limits: FunderLimits) {
  const now = deps.now ?? Date.now;
  const byAddress = new Map<string, number[]>();
  const byIp = new Map<string, number[]>();
  let global: number[] = [];
  const inFlight = new Map<string, Promise<FundResult>>();

  // The funder is one account, so its transactions must go out one at a time or their nonces collide.
  let sending: Promise<unknown> = Promise.resolve();
  const sendInTurn = (address: string, amount: bigint): Promise<string> => {
    const turn = sending.then(() => deps.send(address, amount));
    sending = turn.catch(() => undefined);
    return turn;
  };

  const recent = (list: number[] | undefined, at: number) => (list ?? []).filter((t) => at - t < DAY_MS);

  async function fundOnce(address: string, ip: string): Promise<FundResult> {
    if ((await deps.getBalance(address)) >= limits.minBalance) return { status: "already" };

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

    // Count it before sending so a burst of requests cannot slip past the limits while the send is pending.
    byAddress.set(address, [...addressHits, at]);
    byIp.set(ip, [...ipHits, at]);
    global.push(at);
    try {
      return { status: "funded", txHash: await sendInTurn(address, limits.amount) };
    } catch (error) {
      byAddress.set(address, addressHits);
      byIp.set(ip, ipHits);
      global.pop();
      throw error;
    }
  }

  return async function fund(rawAddress: string, ip: string): Promise<FundResult> {
    if (!isAddress(rawAddress)) return { status: "invalid" };
    const address = getAddress(rawAddress);

    const pending = inFlight.get(address);
    if (pending) return pending;
    const job = fundOnce(address, ip).finally(() => inFlight.delete(address));
    inFlight.set(address, job);
    return job;
  };
}
