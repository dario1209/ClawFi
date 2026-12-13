import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Contract, JsonRpcProvider, Wallet, parseEther } from "ethers";
import { describe, expect, it } from "vitest";
import { COIN_ABI, REGISTRY_ABI } from "../chain/abi";
import type { ChainConfig } from "../chain/config";
import { readFunding } from "../chain/funding";
import { QueuedSigner } from "../chain/signer";
import { createProvider, ethersGuestChain } from "./chain";
import { onboardGuest } from "./onboard";
import { memoryStore } from "./storage";
import { loadOrCreateGuest } from "./wallet";
import { createWelcome } from "./welcome";

/**
 * Runs the real setup code against a local chain with the real contracts.
 *
 *   cd contracts && npx hardhat node          (one terminal)
 *   cd contracts && npx hardhat deploy --network localhost --tags ClawFi
 *   CLAWFI_LOCAL=1 npm test                   (from the repo root)
 *
 * Skipped otherwise, so the normal test run needs no chain.
 */
const enabled = process.env.CLAWFI_LOCAL === "1";
const RPC = "http://127.0.0.1:8545";
// The first account of hardhat's public test mnemonic. It only exists on local chains.
const HARDHAT_ACCOUNT_0 = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";

function deployed(name: string): string {
  const file = resolve(__dirname, "../../contracts/deployments/localhost", `${name}.json`);
  return JSON.parse(readFileSync(file, "utf8")).address;
}

describe.skipIf(!enabled)("guest setup against a local chain", () => {
  it("sets up a new account without it sending anything", async () => {
    const config: ChainConfig = {
      chainId: 31337,
      rpcUrl: RPC,
      registry: deployed("AgentRegistry"),
      coin: deployed("Claw"),
      arena: deployed("ClawArena"),
    };
    const provider = createProvider(config);
    const signer = new QueuedSigner(
      new Wallet(HARDHAT_ACCOUNT_0, new JsonRpcProvider(RPC, 31337, { staticNetwork: true, cacheTimeout: -1 })),
    );
    const coin = new Contract(config.coin, COIN_ABI, signer);
    const registry = new Contract(config.registry, REGISTRY_ABI, signer);
    const welcome = createWelcome(
      {
        getBalance: (address) => provider.getBalance(address),
        lastClaim: async (address) => (await coin.lastClaim(address)) as bigint,
        agentOf: async (address) => (await registry.agentOf(address)) as bigint,
        sendFunds: async (address, value) => void (await signer.sendTransaction({ to: address, value })),
        claimFor: async (address) => void (await coin.claimFor(address)),
        registerFor: async (address) => void (await registry.registerAgentFor(address)),
        funding: async () => ({ min: (await readFunding(provider)).min, amount: parseEther("1") }),
      },
      { perAddressPerDay: 9, perIpPerDay: 9, globalPerDay: 9 },
    );

    const { wallet } = loadOrCreateGuest(memoryStore());
    const chain = ethersGuestChain(wallet.address, provider, config);
    const setUp = async (address: string) => void (await welcome(address, "local"));

    const first = await onboardGuest({ chain, setUp, pollMs: 50 });
    expect(first.agentId).toBeGreaterThan(0n);
    expect(await chain.lastClaim()).toBeGreaterThan(0n);
    expect(await coin.isOperator(wallet.address, config.arena)).toBe(true);
    expect(await provider.getTransactionCount(wallet.address)).toBe(0);
  });
});
