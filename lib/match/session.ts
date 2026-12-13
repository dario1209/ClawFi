import { NonceManager } from "ethers";
import { readChainConfig } from "../chain/config";
import type { GameSource } from "../game/source";
import { createProvider } from "../guest/chain";
import { requestGuestFunds } from "../guest/client";
import { MIN_BALANCE } from "../guest/onboard";
import { browserStore } from "../guest/storage";
import { writeResult } from "../dashboard/journal";
import { loadOrCreateGuest } from "../guest/wallet";
import { ethersArena } from "./arena";
import { browserRelayer } from "./browser";
import { createLiveSource } from "./live";
import { pendingMatches } from "./pending";

async function askHouse(matchId: bigint): Promise<void> {
  const response = await fetch("/api/house/play", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ matchId: matchId.toString() }),
  });
  if (!response.ok) throw new Error(`the house answered with status ${response.status}`);
}

let shared: { agentId: bigint; source: GameSource } | null = null;

/**
 * The live match source for this browser's guest account, once that account is set up. The whole page shares one,
 * and it plays one match at a time, so the player and their agent on autoplay never send steps over each other.
 */
export function browserLiveSource(agentId: bigint): GameSource {
  if (shared?.agentId !== agentId) shared = { agentId, source: oneAtATime(openSource(agentId)) };
  return shared.source;
}

function oneAtATime(source: GameSource): GameSource {
  let last: Promise<unknown> = Promise.resolve();
  return {
    kind: source.kind,
    prepare: source.prepare,
    play: (move, onProgress, signal, wager) => {
      const turn = last.then(() => {
        signal.throwIfAborted();
        return source.play(move, onProgress, signal, wager);
      });
      last = turn.catch(() => undefined);
      return turn;
    },
  };
}

function openSource(agentId: bigint): GameSource {
  const config = readChainConfig();
  const provider = createProvider(config);
  const { wallet } = loadOrCreateGuest(browserStore());
  const signer = new NonceManager(wallet.connect(provider));

  // Start loading the encryption library now, so the first match does not wait for it.
  void browserRelayer(config.rpcUrl).catch((error) => console.warn("relayer not ready yet", error));

  return createLiveSource({
    player: wallet.address,
    agentId,
    arenaAddress: config.arena,
    arena: ethersArena(signer, config.arena),
    relayer: () => browserRelayer(config.rpcUrl),
    pending: pendingMatches(browserStore()),
    ensureFunds: async () => {
      if ((await provider.getBalance(wallet.address)) >= MIN_BALANCE) return;
      await requestGuestFunds(wallet.address);
      for (let tries = 0; tries < 40; tries++) {
        if ((await provider.getBalance(wallet.address)) >= MIN_BALANCE) return;
        await new Promise((resolve) => setTimeout(resolve, 1500));
      }
      throw new Error("The account could not be topped up");
    },
    askHouse,
    onResult: (matchId, { winner, capturedSlot }) =>
      writeResult(browserStore(), agentId, matchId, winner, capturedSlot ?? 0),
  });
}
