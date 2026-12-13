import type { KeyValueStore } from "../guest/storage";
import type { PlayedMatch } from "./record";

/**
 * The results of matches played in this browser. Public nodes forget old events, so the record cannot be read back
 * from them alone. Every finished match is written down here too, the moment its result is known.
 */
const KEY = "clawfi.results.v1";
const KEEP = 500;

type Entry = [matchId: string, agentId: string, winnerAgentId: string, capturedSlot: number];

function read(store: KeyValueStore): Entry[] {
  try {
    const saved: unknown = JSON.parse(store.get(KEY) ?? "[]");
    return Array.isArray(saved) ? (saved as Entry[]) : [];
  } catch {
    return [];
  }
}

export function writeResult(
  store: KeyValueStore,
  agentId: bigint,
  matchId: bigint,
  winner: "you" | "opponent" | "draw",
  capturedSlot: number,
): void {
  // Only whether it was yours, a draw or someone else's matters here; 1 more than your id stands for "not you".
  const winnerAgentId = winner === "you" ? agentId : winner === "draw" ? 0n : agentId + 1n;
  const others = read(store).filter(([id]) => id !== matchId.toString());
  const entry: Entry = [matchId.toString(), agentId.toString(), winnerAgentId.toString(), capturedSlot];
  store.set(KEY, JSON.stringify([...others, entry].slice(-KEEP)));
}

export function journalMatches(store: KeyValueStore, agentId: bigint): PlayedMatch[] {
  return read(store)
    .filter(([, agent]) => agent === agentId.toString())
    .map(([matchId, , winner, slot]) => ({
      matchId: BigInt(matchId),
      settled: { winnerAgentId: BigInt(winner), capturedSlot: slot },
    }));
}

/** One list from what the node still remembers and what this browser wrote down. */
export function mergeMatches(fromNode: PlayedMatch[], fromJournal: PlayedMatch[]): PlayedMatch[] {
  const all = new Map(fromNode.map((match) => [match.matchId, match]));
  for (const match of fromJournal) {
    if (!all.get(match.matchId)?.settled) all.set(match.matchId, match);
  }
  return [...all.values()];
}
