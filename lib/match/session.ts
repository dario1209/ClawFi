import { Contract, isAddress, ZeroHash } from "ethers";
import { COIN_ABI } from "../chain/abi";
import { readChainConfig } from "../chain/config";
import { readPrivate } from "../chain/private";
import { QueuedSigner } from "../chain/signer";
import type { GameSource, Stakes } from "../game/source";
import { drip } from "../faucet/chain";
import { createProvider } from "../guest/chain";
import { requestGuestSetup } from "../guest/client";
import { readFunding } from "../chain/funding";
import { browserStore } from "../guest/storage";
import { loadOrCreateGuest } from "../guest/wallet";
import { ethersArena, WAGER_MACHINE_ID } from "./arena";
import { browserRelayer } from "./browser";
import { createLiveSource } from "./live";
import { pendingMatches } from "./pending";
import { allowArena, readStakeTokens, TOKEN_UNIT, wagerOptions, type StakeToken } from "./tokens";

async function post(path: string, body?: unknown): Promise<Response> {
  const response = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`${path} answered with status ${response.status}`);
  return response;
}

/** The house's address is public. It is asked for once. */
let houseAddress: Promise<string> | null = null;
function readHouseAddress(): Promise<string> {
  return (houseAddress ??= fetch("/api/house")
    .then(async (response) => {
      if (!response.ok) throw new Error(`no house (${response.status})`);
      return ((await response.json()) as { address: string }).address;
    })
    .catch((error) => {
      houseAddress = null;
      throw error;
    }));
}

/** One signer for the page, so steps sent from either machine never collide. */
function openAccount() {
  const config = readChainConfig();
  const provider = createProvider(config);
  const { wallet } = loadOrCreateGuest(browserStore());
  return { config, provider, wallet, signer: new QueuedSigner(wallet.connect(provider)) };
}
let account: ReturnType<typeof openAccount> | null = null;
export const browserAccount = () => (account ??= openAccount());

/** Tops the account up, through the server, when it could not be sure of paying for what comes next. */
export async function ensureFunds(): Promise<void> {
  const { provider, wallet } = browserAccount();
  const { min } = await readFunding(provider);
  if ((await provider.getBalance(wallet.address)) >= min) return;
  await requestGuestSetup(wallet.address);
  for (let tries = 0; tries < 40; tries++) {
    if ((await provider.getBalance(wallet.address)) >= min) return;
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  throw new Error("The account could not be topped up");
}

/** Everything this account sends goes through here, one match or setting at a time. */
let last: Promise<unknown> = Promise.resolve();
export function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const turn = last.then(work);
  last = turn.catch(() => undefined);
  return turn;
}

/** Fixed at build time, like the rest of the public configuration. */
const FAUCET = process.env.NEXT_PUBLIC_FAUCET_ADDRESS;

let stakeTokens: Promise<StakeToken[]> | null = null;
function readTokens(): Promise<StakeToken[]> {
  const { config, provider } = browserAccount();
  return (stakeTokens ??= readStakeTokens(config.arena, provider).catch((error) => {
    stakeTokens = null;
    throw error;
  }));
}

const allowed = new Map<number, Promise<void>>();
/** Lets the arena move a token, once. */
function allow(token: number): Promise<void> {
  let done = allowed.get(token);
  if (!done) {
    const { config, signer, wallet } = browserAccount();
    done = (async () => {
      await ensureFunds();
      await allowArena(signer, (await readTokens())[token].address, wallet.address, config.arena);
    })().catch((error) => {
      allowed.delete(token);
      throw error;
    });
    allowed.set(token, done);
  }
  return done;
}

const stakes: Stakes = {
  list: async () =>
    (await readTokens()).map(({ index, name }) => ({ index, name, wagers: wagerOptions(name) })),
  balance: async (token) => {
    const { config, provider, wallet } = browserAccount();
    const { address } = (await readTokens())[token];
    const handle = (await new Contract(address, COIN_ABI, provider).confidentialBalanceOf(wallet.address)) as string;
    if (handle === ZeroHash) return 0;
    const [held] = await readPrivate(await browserRelayer(config.rpcUrl), wallet, address, [handle]);
    return Number(held) / Number(TOKEN_UNIT);
  },
  topUp:
    FAUCET && isAddress(FAUCET)
      ? () =>
          inTurn(async () => {
            const { signer, wallet } = browserAccount();
            await ensureFunds();
            await drip(FAUCET, signer, wallet.address);
          })
      : undefined,
};

const sources = new Map<string, GameSource>();

/** The live match source for this browser's guest account, once that account is set up. */
export function browserLiveSource(agentId: bigint, machineId: number): GameSource {
  const key = `${agentId}:${machineId}`;
  let source = sources.get(key);
  if (!source) sources.set(key, (source = oneAtATime(openSource(agentId, machineId))));
  return source;
}

function oneAtATime(source: GameSource): GameSource {
  return {
    kind: source.kind,
    prepare: source.prepare,
    stakes: source.stakes,
    tidy: () => inTurn(async () => source.tidy?.()),
    play: (move, onProgress, signal, wager, token) =>
      inTurn(() => {
        signal.throwIfAborted();
        return source.play(move, onProgress, signal, wager, token);
      }),
  };
}

function openSource(agentId: bigint, machineId: number): GameSource {
  const { config, wallet, signer } = browserAccount();
  // Start loading the encryption library now, so the first match does not wait for it.
  void browserRelayer(config.rpcUrl).catch((error) => console.warn("relayer not ready yet", error));
  const arena = ethersArena(signer, config.arena);

  let house = "";
  const source = createLiveSource({
    player: wallet.address,
    agentId,
    machineId,
    arenaAddress: config.arena,
    arena,
    relayer: () => browserRelayer(config.rpcUrl),
    pending: pendingMatches(browserStore()),
    ensureFunds: async () => {
      house = await readHouseAddress();
      await ensureFunds();
    },
    approve: allow,
    house: {
      get address() {
        return house;
      },
      answer: async (matchId) => void (await post("/api/house/answer", { matchId: matchId.toString() })),
      restock: () => void post("/api/keeper").catch((error) => console.warn("restock later", error)),
    },
  });
  return machineId === WAGER_MACHINE_ID ? { ...source, stakes } : source;
}
