import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { JsonRpcProvider, Wallet, parseEther } from "ethers";
import { describe, expect, it } from "vitest";
import type { ChainConfig } from "../chain/config";
import { createProvider, ethersGuestChain } from "./chain";
import { onboardGuest } from "./onboard";
import { memoryStore } from "./storage";
import { loadOrCreateGuest } from "./wallet";

/**
 * Runs the real onboarding code against a local chain with the real contracts.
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

describe.skipIf(!enabled)("guest onboarding against a local chain", () => {
  it("sets up a new account, then does nothing the second time", async () => {
    const config: ChainConfig = {
      chainId: 31337,
      rpcUrl: RPC,
      registry: deployed("AgentRegistry"),
      coin: deployed("TCIL"),
      arena: deployed("ClawArena"),
      startBlock: 0,
    };
    const provider = createProvider(config);
    const funder = new Wallet(HARDHAT_ACCOUNT_0, new JsonRpcProvider(RPC, 31337, { staticNetwork: true, cacheTimeout: -1 }));

    const store = memoryStore();
    const { wallet } = loadOrCreateGuest(store);
    const chain = ethersGuestChain(wallet, provider, config);
    const fund = async (address: string) => {
      await (await funder.sendTransaction({ to: address, value: parseEther("1") })).wait();
    };

    const first = await onboardGuest({ chain, fund, store, pollMs: 50 });
    expect(first.address).toBe(wallet.address);
    expect(first.agentId).toBeGreaterThan(0n);
    expect(await chain.lastClaim()).toBeGreaterThan(0n);
    expect(await chain.arenaIsOperator()).toBe(true);
    expect(await chain.agentOwnedBy(first.agentId)).toBe(true);

    const nonce = await provider.getTransactionCount(wallet.address);
    const second = await onboardGuest({ chain, fund, store, pollMs: 50 });
    expect(second).toEqual(first);
    expect(await provider.getTransactionCount(wallet.address)).toBe(nonce);

    // A fresh browser with the same key (agent id forgotten) finds its agent from the registry events.
    const forgetful = memoryStore({ "clawfi.guest.v1": wallet.privateKey });
    const third = await onboardGuest({ chain, fund, store: forgetful, pollMs: 50 });
    expect(third.agentId).toBe(first.agentId);
    expect(await provider.getTransactionCount(wallet.address)).toBe(nonce);
  });
});
