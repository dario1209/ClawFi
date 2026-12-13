import { createInstance, SepoliaConfig } from "@zama-fhe/relayer-sdk/node";
import { Contract, NonceManager, Wallet } from "ethers";
import { readChainConfig } from "../chain/config";
import { opponentMove } from "../game/practice";
import { createProvider, ethersGuestChain } from "../guest/chain";
import { onboardGuest } from "../guest/onboard";
import { memoryStore } from "../guest/storage";
import { ethersArena, readFresh } from "../match/arena";
import { COIN_UNIT, WAGERS } from "../match/live";
import type { Relayer } from "../match/relayer";
import { playHouseTurn } from "./turn";

/** The house matches the biggest wager on offer, so a player's wager is always met in full. */
const HOUSE_WAGER = BigInt(Math.max(...WAGERS)) * COIN_UNIT;
const CLAIM_COOLDOWN_SECONDS = 24 * 60 * 60;

async function openHouse(privateKey: string) {
  const config = readChainConfig();
  const rpcUrl = process.env.RPC_URL || config.rpcUrl;
  const provider = createProvider({ rpcUrl, chainId: config.chainId });
  const wallet = new Wallet(privateKey);

  // The house sets itself up the way any player does, except that it has to be funded by hand.
  const { agentId } = await onboardGuest({
    chain: ethersGuestChain(wallet, provider, config),
    fund: async () => {
      throw new Error(`The house account ${wallet.address} needs test funds`);
    },
    store: memoryStore(),
  });

  const relayer = (await createInstance({ ...SepoliaConfig, network: rpcUrl })) as unknown as Relayer;
  const signer = new NonceManager(wallet.connect(provider));
  const coin = new Contract(
    config.coin,
    ["function claim()", "function lastClaim(address) view returns (uint256)"],
    signer,
  );

  /** Starter coins can be claimed again each day, which keeps the house able to cover wagers. */
  async function topUpCoins() {
    if (Date.now() / 1000 < Number(await coin.lastClaim(wallet.address)) + CLAIM_COOLDOWN_SECONDS + 60) return;
    try {
      await (await coin.claim()).wait();
    } catch (error) {
      signer.reset();
      console.warn("the house could not claim coins", error);
    }
  }

  return async (matchId: bigint) => {
    await topUpCoins();
    await playHouseTurn(
      {
        player: wallet.address,
        agentId,
        arenaAddress: config.arena,
        arena: ethersArena(signer, config.arena),
        relayer,
        wager: HOUSE_WAGER,
        pickMove: opponentMove,
      },
      matchId,
    );
  };
}

let house: ReturnType<typeof openHouse> | null = null;
// The house is one account, so it plays one turn at a time. Otherwise its transactions would collide.
let turns: Promise<unknown> = Promise.resolve();

/** Plays the house's side of a match, or returns false when no house is configured. */
export async function playAsHouse(matchId: bigint): Promise<boolean> {
  const key = process.env.HOUSE_PRIVATE_KEY;
  if (!key) return false;

  const turn = turns.then(async () => {
    // Setting up only repeats what is missing, so a bad read from a public node is simply tried again.
    house ??= readFresh(() => openHouse(key)).catch((error) => {
      house = null;
      throw error;
    });
    await (await house)(matchId);
  });
  turns = turn.catch(() => undefined);
  await turn;
  return true;
}
