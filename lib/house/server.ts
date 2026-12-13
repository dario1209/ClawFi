import { createInstance, SepoliaConfig } from "@zama-fhe/relayer-sdk/node";
import { Contract, Wallet, ZeroHash } from "ethers";
import { ARENA_ABI, COIN_ABI, REGISTRY_ABI } from "../chain/abi";
import { readChainConfig } from "../chain/config";
import { readFunding } from "../chain/funding";
import { readPrivate, type PrivateReader } from "../chain/private";
import { QueuedSigner } from "../chain/signer";
import { opponentMove } from "../game/practice";
import { createProvider } from "../guest/chain";
import { CLAIM_COOLDOWN } from "../guest/onboard";
import { ethersArena, readFresh, send, SPONSORED_MACHINE_ID, WAGER_MACHINE_ID } from "../match/arena";
import { COIN_UNIT, WAGERS } from "../match/live";
import type { Relayer } from "../match/relayer";
import { playAutoplayRound } from "./autoplay";
import { restockSponsor } from "./sponsor";
import { answerChallenge, restockPool, sweep, type HouseDeps } from "./turn";

/** The house matches the biggest wager on offer, so a player's wager is always met in full. */
const HOUSE_WAGER = BigInt(Math.max(...WAGERS)) * COIN_UNIT;
/** How many challenges the house keeps waiting on each machine. */
const POOL = { [WAGER_MACHINE_ID]: 3, [SPONSORED_MACHINE_ID]: 2 };
/** The house collects more CLAW when it holds less than this. */
const HOUSE_RESERVE = 500n * COIN_UNIT;
/** The house and the sponsor send far more than a player, so they are kept at this many times a player's minimum. */
const SERVER_FLOAT = 20n;

/** The house's public address, or null when no house is configured. */
export function houseAddress(): string | null {
  const key = process.env.HOUSE_PRIVATE_KEY;
  return key ? new Wallet(key).address : null;
}

function connect() {
  const config = readChainConfig();
  const rpcUrl = process.env.RPC_URL || config.rpcUrl;
  return { config, rpcUrl, provider: createProvider({ rpcUrl, chainId: config.chainId }) };
}

let relayer: Promise<Relayer & PrivateReader> | null = null;
function nodeRelayer(rpcUrl: string) {
  return (relayer ??= createInstance({ ...SepoliaConfig, network: rpcUrl })
    .then((instance) => instance as unknown as Relayer & PrivateReader)
    .catch((error) => {
      relayer = null;
      throw error;
    }));
}

async function openHouse(key: string) {
  const { config, rpcUrl, provider } = connect();
  const wallet = new Wallet(key);
  const signer = new QueuedSigner(wallet.connect(provider));
  const registry = new Contract(config.registry, REGISTRY_ABI, signer);
  const coin = new Contract(config.coin, COIN_ABI, signer);

  // The house is a player like any other, except that it has to be funded by hand.
  let agentId = (await registry.agentOf(wallet.address)) as bigint;
  if (agentId === 0n) {
    await send(signer, () => registry.registerAgent());
    agentId = await readFresh(
      () => registry.agentOf(wallet.address) as Promise<bigint>,
      (id) => id > 0n,
    );
  }

  const instance = await nodeRelayer(rpcUrl);
  const deps: HouseDeps = {
    address: wallet.address,
    agentId,
    arenaAddress: config.arena,
    arena: ethersArena(signer, config.arena),
    relayer: instance,
    wager: HOUSE_WAGER,
    pickMove: opponentMove,
  };

  /** Keeps enough CLAW to cover wagers. The arena's token lets the house claim as often as it needs. */
  async function topUpCoins() {
    const handle = (await coin.confidentialBalanceOf(wallet.address)) as string;
    const [held] = handle === ZeroHash ? [0n] : await readPrivate(instance, wallet, config.coin, [handle]);
    if (held >= HOUSE_RESERVE) return;
    const named = ((await coin.house()) as string).toLowerCase() === wallet.address.toLowerCase();
    if (!named && Date.now() / 1000 < Number(await coin.lastClaim(wallet.address)) + CLAIM_COOLDOWN + 60) return;
    await send(signer, () => coin.claim());
  }

  const arena = new Contract(config.arena, ARENA_ABI, signer);
  const autoplay = () =>
    playAutoplayRound({
      address: wallet.address,
      arenaAddress: config.arena,
      arena: deps.arena,
      relayer: instance,
      agents: async () => [...((await arena.autoplayAgents()) as bigint[])],
      settings: async (id) => {
        const set = await arena.autoplayOf(id);
        return {
          owner: set.owner as string,
          operator: set.operator as string,
          until: Number(set.until),
          nextAt: Number(set.nextAt),
          remaining: set.remaining as string,
          style: set.style as string,
        };
      },
      readPrivate: (handles) => readPrivate(instance, wallet, config.arena, handles),
    });

  return { deps, topUpCoins, autoplay };
}

let house: ReturnType<typeof openHouse> | null = null;
/** Setting up only repeats what is missing, so a bad read from a public node is simply tried again. */
function getHouse() {
  const key = process.env.HOUSE_PRIVATE_KEY;
  if (!key) return null;
  return (house ??= readFresh(() => openHouse(key)).catch((error) => {
    house = null;
    throw error;
  }));
}

/** Answers a player's challenge, or returns false when no house is configured. */
export async function answerAsHouse(matchId: bigint): Promise<boolean> {
  const ready = await getHouse();
  if (!ready) return false;
  await answerChallenge(ready.deps, matchId);
  return true;
}

/** Tops up the accounts the server sends from, out of the funder, before they run short. */
async function topUpGas() {
  const funderKey = process.env.GUEST_FUNDER_PRIVATE_KEY;
  if (!funderKey) return;
  const { provider } = connect();
  const funder = new QueuedSigner(new Wallet(funderKey, provider));
  const { min } = await readFunding(provider);
  for (const key of [process.env.HOUSE_PRIVATE_KEY, process.env.SPONSOR_PRIVATE_KEY]) {
    if (!key) continue;
    const address = new Wallet(key).address;
    const held = await provider.getBalance(address);
    if (held >= min * SERVER_FLOAT) continue;
    await (await funder.sendTransaction({ to: address, value: min * SERVER_FLOAT * 2n - held })).wait();
  }
}

async function stockSponsoredMachine() {
  const key = process.env.SPONSOR_PRIVATE_KEY;
  if (!key) return;
  const { config, rpcUrl, provider } = connect();
  const wallet = new Wallet(key);
  const signer = new QueuedSigner(wallet.connect(provider));
  const arena = new Contract(config.arena, ARENA_ABI, provider);
  await restockSponsor({
    runner: signer,
    address: wallet.address,
    vaultAddress: (await arena.prizeVault()) as string,
    relayer: await nodeRelayer(rpcUrl),
    machineId: SPONSORED_MACHINE_ID,
  });
}

async function upkeep() {
  const step = async (name: string, work: () => Promise<unknown>) => {
    try {
      await work();
    } catch (error) {
      console.error(`upkeep: ${name} failed:`, error instanceof Error ? error.message : String(error));
    }
  };

  // Before the house signs in, so that a house with nothing left for fees can still be rescued.
  await step("fees", topUpGas);
  const ready = await getHouse();
  if (!ready) return;
  await step("coins", ready.topUpCoins);
  await step("payouts", () => sweep(ready.deps));
  await step("wager challenges", () => restockPool(ready.deps, WAGER_MACHINE_ID, POOL[WAGER_MACHINE_ID]));
  await step("prizes", stockSponsoredMachine);
  await step("sponsored challenges", () =>
    restockPool(ready.deps, SPONSORED_MACHINE_ID, POOL[SPONSORED_MACHINE_ID]),
  );
  await step("autoplay", ready.autoplay);
}

let running: Promise<void> | null = null;
let again = false;

/**
 * Keeps the game ready: pays out abandoned matches, puts out house challenges, restocks prizes and plays autoplay
 * turns. Calls that arrive while it is working are folded into one more pass.
 */
export function keepUp(): Promise<void> {
  if (running) {
    again = true;
    return running;
  }
  return (running = (async () => {
    do {
      again = false;
      await upkeep();
    } while (again);
  })().finally(() => (running = null)));
}

export type Health = { ok: boolean; house: boolean; funder: boolean; sponsor: boolean };

/** Whether the computer opponent and new-player setup can keep going. Only yes or no, never amounts. */
export async function checkHealth(): Promise<Health> {
  const { provider } = connect();
  const { min, amount } = await readFunding(provider);
  const holds = async (key: string | undefined, least: bigint) =>
    Boolean(key) && (await provider.getBalance(new Wallet(key!).address)) >= least;
  const [house, funder, sponsor] = await Promise.all([
    holds(process.env.HOUSE_PRIVATE_KEY, min * 4n),
    holds(process.env.GUEST_FUNDER_PRIVATE_KEY, amount * 25n), // room for 25 more new players
    holds(process.env.SPONSOR_PRIVATE_KEY, min * 4n),
  ]);
  return { ok: house && funder && sponsor, house, funder, sponsor };
}
