import { describe, expect, it } from "vitest";
import { ConfigError, parseChainConfig } from "./config";

const valid = {
  chainId: "11155111",
  rpcUrl: "https://rpc.example.org/v3/key",
  registry: "0x5fbdb2315678afecb367f032d93f642f64180aa3",
  coin: "0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512",
  arena: "0x9fE46736679d2D9a65F0992F2272dE9f3c7fa6e0",
};

describe("parseChainConfig", () => {
  it("accepts a complete configuration and normalizes addresses", () => {
    const config = parseChainConfig({ ...valid, startBlock: "123" });
    expect(config.chainId).toBe(11155111);
    expect(config.registry).toBe("0x5FbDB2315678afecb367f032d93F642f64180aa3");
    expect(config.startBlock).toBe(123);
  });

  it("defaults the start block to 0", () => {
    expect(parseChainConfig(valid).startBlock).toBe(0);
  });

  it("names every missing or invalid variable at once", () => {
    try {
      parseChainConfig({ chainId: "abc", rpcUrl: "not-a-url", coin: "0x123" });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigError);
      expect((error as ConfigError).missing).toEqual([
        "NEXT_PUBLIC_CHAIN_ID",
        "NEXT_PUBLIC_RPC_URL",
        "NEXT_PUBLIC_REGISTRY_ADDRESS",
        "NEXT_PUBLIC_COIN_ADDRESS",
        "NEXT_PUBLIC_ARENA_ADDRESS",
      ]);
    }
  });

  it("rejects a negative start block", () => {
    expect(() => parseChainConfig({ ...valid, startBlock: "-1" })).toThrow(ConfigError);
  });
});
