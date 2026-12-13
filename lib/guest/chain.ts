import { Contract, JsonRpcProvider } from "ethers";
import { COIN_ABI, REGISTRY_ABI } from "../chain/abi";
import type { ChainConfig } from "../chain/config";
import { readFunding } from "../chain/funding";

/** Everything setup needs to know about an account. All of it is read; a new player sends nothing. */
export interface GuestChain {
  readonly address: string;
  /** Spendable balance for fees, in wei. */
  balance(): Promise<bigint>;
  /** The least balance that is sure to cover a match at today's fees. */
  minBalance(): Promise<bigint>;
  /** Timestamp of the last starter-coin claim, 0 if never. */
  lastClaim(): Promise<bigint>;
  /** The agent this account plays with, or 0. */
  agentId(): Promise<bigint>;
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

export function ethersGuestChain(address: string, provider: JsonRpcProvider, config: ChainConfig): GuestChain {
  const registry = new Contract(config.registry, REGISTRY_ABI, provider);
  const coin = new Contract(config.coin, COIN_ABI, provider);
  return {
    address,
    balance: () => provider.getBalance(address),
    minBalance: async () => (await readFunding(provider)).min,
    lastClaim: async () => (await coin.lastClaim(address)) as bigint,
    agentId: async () => (await registry.agentOf(address)) as bigint,
  };
}
