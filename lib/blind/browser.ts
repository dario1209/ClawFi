/** Blind Claw wired to this browser's guest account. */
import { isAddress } from "ethers";
import { readPrivate } from "../chain/private";
import { drip } from "../faucet/chain";
import { browserStore } from "../guest/storage";
import { browserRelayer } from "../match/browser";
import { browserAccount, ensureFunds, inTurn } from "../match/session";
import { createLiveBlind } from "./live";
import type { BlindSource } from "./types";

/** Fixed at build time, like the rest of the public configuration. */
const MACHINE = process.env.NEXT_PUBLIC_BLIND_ADDRESS;
const FAUCET = process.env.NEXT_PUBLIC_FAUCET_ADDRESS;

/** Whether this build knows where the machine is. Without it the page offers practice. */
export const blindConfigured = Boolean(MACHINE && isAddress(MACHINE));

const post = async (path: string, body?: unknown) => {
  const response = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`${path} answered with status ${response.status}`);
};

let computer: Promise<string | null> | null = null;
const readComputer = () =>
  (computer ??= fetch("/api/house").then(async (response) => {
    if (!response.ok) return null;
    return ((await response.json()) as { address: string }).address;
  })).catch((error) => {
    computer = null;
    throw error;
  });

let source: BlindSource | null = null;

export function browserBlind(): BlindSource {
  if (source) return source;
  const { config, wallet, signer } = browserAccount();
  const relayer = () => browserRelayer(config.rpcUrl);
  // Start loading the encryption library now, so the first match does not wait for it.
  void relayer().catch((error) => console.warn("relayer not ready yet", error));

  const live = createLiveBlind({
    machine: MACHINE!,
    address: wallet.address,
    signer,
    relayer,
    readBalance: async (token, handle) => (await readPrivate(await relayer(), wallet, token, [handle]))[0],
    ensureFunds,
    computer: readComputer,
    askComputer: (matchId) => post("/api/blind/answer", { matchId: matchId.toString() }),
    askServer: (matchId) => post("/api/blind/settle", { matchId: matchId.toString() }),
    store: browserStore(),
  });
  /** Lets the server put a new split out after one has been taken. */
  const restock = () => void post("/api/keeper").catch((error) => console.warn("restock later", error));

  // Everything this account sends goes through one queue, so steps never collide.
  return (source = {
    ...live,
    play: (...args) => inTurn(() => live.play(...args)).finally(restock),
    // Asked as the machine opens, so the computer has a split waiting by the time the player's grip is shared.
    catchUp: () => {
      restock();
      return inTurn(() => live.catchUp());
    },
    withdraw: (id) => inTurn(() => live.withdraw(id)),
    topUp:
      FAUCET && isAddress(FAUCET)
        ? () =>
            inTurn(async () => {
              await ensureFunds();
              await drip(FAUCET, signer, wallet.address);
            })
        : undefined,
  });
}
