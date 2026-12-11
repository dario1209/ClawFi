import { getAddress, isAddress } from "ethers";

export type ChainConfig = {
  chainId: number;
  rpcUrl: string;
  registry: string;
  coin: string;
  arena: string;
  /** First block worth scanning for a player's agent. Keeps the lookup cheap. */
  startBlock: number;
};

export type RawChainConfig = Partial<
  Record<"chainId" | "rpcUrl" | "registry" | "coin" | "arena" | "startBlock", string | undefined>
>;

export class ConfigError extends Error {
  constructor(public readonly missing: string[]) {
    super(`Missing or invalid configuration: ${missing.join(", ")}`);
    this.name = "ConfigError";
  }
}

/** Validates raw values (from the environment) into a chain configuration. */
export function parseChainConfig(raw: RawChainConfig): ChainConfig {
  const problems: string[] = [];

  const chainId = Number(raw.chainId);
  if (!Number.isInteger(chainId) || chainId <= 0) problems.push("NEXT_PUBLIC_CHAIN_ID");

  const rpcUrl = raw.rpcUrl?.trim() ?? "";
  if (!/^https?:\/\//.test(rpcUrl)) problems.push("NEXT_PUBLIC_RPC_URL");

  const address = (value: string | undefined, name: string): string => {
    if (value && isAddress(value)) return getAddress(value);
    problems.push(name);
    return "";
  };
  const registry = address(raw.registry, "NEXT_PUBLIC_REGISTRY_ADDRESS");
  const coin = address(raw.coin, "NEXT_PUBLIC_COIN_ADDRESS");
  const arena = address(raw.arena, "NEXT_PUBLIC_ARENA_ADDRESS");

  const startBlock = raw.startBlock === undefined || raw.startBlock === "" ? 0 : Number(raw.startBlock);
  if (!Number.isInteger(startBlock) || startBlock < 0) problems.push("NEXT_PUBLIC_START_BLOCK");

  if (problems.length > 0) throw new ConfigError(problems);
  return { chainId, rpcUrl, registry, coin, arena, startBlock };
}

/**
 * Reads the public configuration. Each variable is named in full on purpose: Next.js only inlines
 * `process.env.NEXT_PUBLIC_*` into browser code when it can see the exact name.
 */
export function readChainConfig(): ChainConfig {
  return parseChainConfig({
    chainId: process.env.NEXT_PUBLIC_CHAIN_ID,
    rpcUrl: process.env.NEXT_PUBLIC_RPC_URL,
    registry: process.env.NEXT_PUBLIC_REGISTRY_ADDRESS,
    coin: process.env.NEXT_PUBLIC_COIN_ADDRESS,
    arena: process.env.NEXT_PUBLIC_ARENA_ADDRESS,
    startBlock: process.env.NEXT_PUBLIC_START_BLOCK,
  });
}
