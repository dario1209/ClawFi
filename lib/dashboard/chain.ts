import { Contract, EventLog, ZeroHash, type JsonRpcProvider, type Wallet } from "ethers";
import { ARENA_ABI, COIN_ABI } from "../chain/abi";
import type { ChainConfig } from "../chain/config";
import { isPruned, LOG_WINDOW } from "../guest/chain";
import type { PlayedMatch } from "./record";

/** Small enough that one request never reaches far past what the node still keeps. */
const WINDOW = Math.min(LOG_WINDOW, 3_000);

/**
 * Runs an event search over history, newest window first, in windows the node accepts. A public node only keeps
 * recent events, so the search ends quietly where its memory does.
 */
export async function searchBack<T>(search: (from: number, to: number) => Promise<T[]>, start: number, latest: number) {
  const found: T[] = [];
  for (let to = latest; to >= start; to -= WINDOW) {
    try {
      found.push(...(await search(Math.max(start, to - WINDOW + 1), to)));
    } catch (error) {
      if (isPruned(error)) break;
      throw error;
    }
  }
  return found;
}

/** Every match an agent has started or joined, with the public result of the finished ones. */
export async function readMatches(
  provider: JsonRpcProvider,
  config: ChainConfig,
  agentId: bigint,
): Promise<PlayedMatch[]> {
  const arena = new Contract(config.arena, ARENA_ABI, provider);
  const latest = await provider.getBlockNumber();
  const events = (filter: Parameters<Contract["queryFilter"]>[0]) =>
    searchBack((from, to) => arena.queryFilter(filter, from, to), config.startBlock, latest);

  const [created, joined] = await Promise.all([
    events(arena.filters.MatchCreated(null, null, agentId)),
    events(arena.filters.MatchJoined(null, agentId)),
  ]);
  const ids = [...created, ...joined].flatMap((event) => (event instanceof EventLog ? [event.args[0] as bigint] : []));
  if (ids.length === 0) return [];

  const settled = new Map<bigint, PlayedMatch["settled"]>();
  for (const event of await events(arena.filters.MatchSettled(ids))) {
    if (!(event instanceof EventLog)) continue;
    settled.set(event.args[0] as bigint, {
      winnerAgentId: event.args[1] as bigint,
      capturedSlot: Number(event.args[2]),
    });
  }
  return ids.map((matchId) => ({ matchId, settled: settled.get(matchId) ?? null }));
}

type Keypair = { publicKey: string; privateKey: string };

/** The part of the relayer SDK that lets an account read its own private values. */
export type PrivateReader = {
  generateKeypair(): Keypair | Promise<Keypair>;
  createEIP712(publicKey: string, contracts: string[], startTimestamp: number, durationDays: number): unknown;
  userDecrypt(
    handles: { handle: string; contractAddress: string }[],
    privateKey: string,
    publicKey: string,
    signature: string,
    contracts: string[],
    user: string,
    startTimestamp: number,
    durationDays: number,
  ): Promise<{ readonly [handle: string]: unknown }>;
};

type TypedData = {
  domain: Parameters<Wallet["signTypedData"]>[0];
  types: { [name: string]: { name: string; type: string }[] };
  message: { [name: string]: unknown };
};

/**
 * The account's own CLAW balance, in base units. Balances are private: the account signs, without any prompt, a
 * one-day permission to read its own.
 */
export async function readBalance(
  relayer: PrivateReader,
  wallet: Wallet,
  provider: JsonRpcProvider,
  coinAddress: string,
): Promise<bigint> {
  const coin = new Contract(coinAddress, COIN_ABI, provider);
  const handle = (await coin.confidentialBalanceOf(wallet.address)) as string;
  if (handle === ZeroHash) return 0n;

  const keys = await relayer.generateKeypair();
  const start = Math.floor(Date.now() / 1000);
  const request = (await relayer.createEIP712(keys.publicKey, [coinAddress], start, 1)) as TypedData;
  const types = Object.fromEntries(Object.entries(request.types).filter(([name]) => name !== "EIP712Domain"));
  const signature = await wallet.signTypedData(request.domain, types, request.message);

  const values = await relayer.userDecrypt(
    [{ handle, contractAddress: coinAddress }],
    keys.privateKey,
    keys.publicKey,
    signature.replace("0x", ""),
    [coinAddress],
    wallet.address,
    start,
    1,
  );
  const value = values[handle];
  if (typeof value !== "bigint") throw new Error("The balance could not be read");
  return value;
}
