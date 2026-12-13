import { Contract, ZeroHash, type Wallet } from "ethers";
import { ARENA_ABI, COIN_ABI, VAULT_ABI } from "../chain/abi";
import { readPrivate, type PrivateReader } from "../chain/private";
import { toStanding, toRecent, type Standing } from "./record";

/** How many of the newest matches the dashboard lists. */
const RECENT = 6;

/** An agent's standing and latest matches, from the arena's own public record. */
export async function readStanding(arena: Contract, agentId: bigint): Promise<Standing> {
  const [record, history] = await Promise.all([arena.recordOf(agentId), arena.historyOf(agentId)]);
  const latest = [...(history as bigint[])].slice(-RECENT).reverse();
  const recent = await Promise.all(
    latest.map(async (matchId) => toRecent(matchId, await arena.matchInfo(matchId), agentId)),
  );
  return { ...toStanding(record), recent };
}

export function arenaReader(address: string, provider: Contract["runner"]) {
  return new Contract(address, ARENA_ABI, provider);
}

/**
 * The account's own balance of a confidential token, in base units. Balances are private: only their owner can
 * read them.
 */
export async function readBalance(
  relayer: PrivateReader,
  wallet: Wallet,
  provider: Contract["runner"],
  token: string,
): Promise<bigint> {
  const coin = new Contract(token, COIN_ABI, provider);
  const handle = (await coin.confidentialBalanceOf(wallet.address)) as string;
  if (handle === ZeroHash) return 0n;
  const [value] = await readPrivate(relayer, wallet, token, [handle]);
  return value;
}

/** The token the Sponsored machine pays its prizes in. */
export async function prizeTokenOf(arena: Contract): Promise<string> {
  const vault = new Contract((await arena.prizeVault()) as string, VAULT_ABI, arena.runner);
  return (await vault.prizeToken()) as string;
}
