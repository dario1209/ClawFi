import { BEARS, type Tier } from "../game/rules";

export type RecentMatch = {
  matchId: bigint;
  result: "won" | "lost" | "draw";
  /** The kind of bear the winner caught, or null when nobody caught one. */
  tier: Tier | null;
};

export type Standing = {
  played: number;
  wins: number;
  losses: number;
  draws: number;
  /** How many bears of each kind have been won, Common first. */
  bears: [number, number, number];
  recent: RecentMatch[];
};

/** The arena's record of an agent, as the dashboard shows it. */
export function toStanding(record: {
  played: bigint;
  won: bigint;
  drawn: bigint;
  bears: ArrayLike<bigint>;
}): Omit<Standing, "recent"> {
  const [played, wins, draws] = [Number(record.played), Number(record.won), Number(record.drawn)];
  return {
    played,
    wins,
    draws,
    losses: played - wins - draws,
    bears: [Number(record.bears[0]), Number(record.bears[1]), Number(record.bears[2])],
  };
}

/** One settled match, seen from the given agent's side. */
export function toRecent(
  matchId: bigint,
  info: { winnerSide: bigint | number; caughtSlot: bigint | number; agentA: bigint },
  agentId: bigint,
): RecentMatch {
  const side = info.agentA === agentId ? 1 : 2;
  const winner = Number(info.winnerSide);
  const bear = BEARS.find((b) => b.slot === Number(info.caughtSlot));
  return { matchId, result: winner === 0 ? "draw" : winner === side ? "won" : "lost", tier: bear?.tier ?? null };
}
