import { Contract, JsonRpcProvider, Wallet } from "ethers";
import { COIN_ABI, REGISTRY_ABI } from "../chain/abi";
import type { ChainConfig } from "../chain/config";

/** Operators are valid until this timestamp (seconds). About 4 million years: effectively never expires. */
export const OPERATOR_UNTIL = 2n ** 47n;

/** Nodes limit how many blocks one event search may cover, some to 10,000. */
export const LOG_WINDOW = 9_000;

/** A public node saying it no longer keeps events that old. */
export function isPruned(error: unknown): boolean {
  const { message, error: inner } = (error ?? {}) as { message?: string; error?: { message?: string } };
  return /pruned/i.test(`${message} ${inner?.message}`);
}

/** Searches from the newest block backwards, one window at a time, and returns the first hit. */
export async function findLatest<T>(
  search: (from: number, to: number) => Promise<T[]>,
  startBlock: number,
  latestBlock: number,
): Promise<T | null> {
  for (let to = latestBlock; to >= startBlock; to -= LOG_WINDOW) {
    let hits: T[];
    try {
      hits = await search(Math.max(startBlock, to - LOG_WINDOW + 1), to);
    } catch (error) {
      if (isPruned(error)) return null; // older than the node remembers
      throw error;
    }
    const last = hits.at(-1);
    if (last !== undefined) return last;
  }
  return null;
}

/** Everything the onboarding sequence needs from the chain, so it can be tested without one. */
export interface GuestChain {
  readonly address: string;
  /** Spendable balance for fees, in wei. */
  balance(): Promise<bigint>;
  /** Timestamp of the last starter-coin claim, 0 if never. */
  lastClaim(): Promise<bigint>;
  claimCoins(): Promise<void>;
  arenaIsOperator(): Promise<boolean>;
  allowArena(): Promise<void>;
  agentOwnedBy(agentId: bigint): Promise<boolean>;
  /** An agent this account already owns, found from the registry's events, or null. */
  findAgent(): Promise<bigint | null>;
  registerAgent(): Promise<bigint>;
}

export function createProvider(config: Pick<ChainConfig, "rpcUrl" | "chainId">): JsonRpcProvider {
  // Fixing the network up front saves a lookup call on every request. The read cache is off: ethers reuses an
  // identical read for 250 ms, so on a fast chain the second step would send with the first step's stale nonce.
  // Confirmations are checked every second: the default of four adds that much to every step of a match.
  return new JsonRpcProvider(config.rpcUrl, config.chainId, {
    staticNetwork: true,
    cacheTimeout: -1,
    pollingInterval: 1000,
  });
}

export function ethersGuestChain(wallet: Wallet, provider: JsonRpcProvider, config: ChainConfig): GuestChain {
  const signer = wallet.connect(provider);
  const registry = new Contract(config.registry, REGISTRY_ABI, signer);
  const coin = new Contract(config.coin, COIN_ABI, signer);

  return {
    address: signer.address,
    balance: () => provider.getBalance(signer.address),
    lastClaim: async () => (await coin.lastClaim(signer.address)) as bigint,
    claimCoins: async () => {
      await (await coin.claim()).wait();
    },
    arenaIsOperator: async () => (await coin.isOperator(signer.address, config.arena)) as boolean,
    allowArena: async () => {
      await (await coin.setOperator(config.arena, OPERATOR_UNTIL)).wait();
    },
    agentOwnedBy: async (agentId) => {
      try {
        return ((await registry.ownerOf(agentId)) as string).toLowerCase() === signer.address.toLowerCase();
      } catch {
        return false; // the agent does not exist
      }
    },
    findAgent: async () => {
      if ((await registry.balanceOf(signer.address)) === 0n) return null;
      const mine = registry.filters.AgentRegistered(null, signer.address);
      const last = await findLatest(
        (from, to) => registry.queryFilter(mine, from, to),
        config.startBlock,
        await provider.getBlockNumber(),
      );
      return last && "args" in last ? (last.args[0] as bigint) : null;
    },
    registerAgent: async () => {
      const receipt = await (await registry.registerAgent()).wait();
      for (const log of receipt?.logs ?? []) {
        const parsed = registry.interface.parseLog(log);
        if (parsed?.name === "AgentRegistered") return parsed.args[0] as bigint;
      }
      throw new Error("The agent was registered but its id was not in the receipt");
    },
  };
}
