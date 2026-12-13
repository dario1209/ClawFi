import { getAddress, isAddress } from "ethers";

export type ChainConfig = {
  chainId: number;
  rpcUrl: string;
  registry: string;
  coin: string;
  arena: string;
};

export type RawChainConfig = Partial<
  Record<"chainId" | "rpcUrl" | "registry" | "coin" | "arena", string | undefined>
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

  if (problems.length > 0) throw new ConfigError(problems);
  return { chainId, rpcUrl, registry, coin, arena };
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
  });
}
