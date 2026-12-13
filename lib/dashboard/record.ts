import { SLOTS, type Slot } from "../game/rules";

export type PlayedMatch = {
  matchId: bigint;
  /** Null while the match is unfinished or if it was refunded. */
  settled: { winnerAgentId: bigint; capturedSlot: number } | null;
};

export type Record = {
  played: number;
  wins: number;
  losses: number;
  draws: number;
  /** How many times each bear has been won. */
  bears: { [slot in Slot]: number };
};

/** A player's standing, from the matches their agent took part in. Only public results go into it. */
export function summarize(matches: PlayedMatch[], agentId: bigint): Record {
  const record: Record = { played: 0, wins: 0, losses: 0, draws: 0, bears: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 } };
  for (const { settled } of matches) {
    if (!settled) continue;
    record.played++;
    if (settled.winnerAgentId === 0n) record.draws++;
    else if (settled.winnerAgentId !== agentId) record.losses++;
    else {
      record.wins++;
      const slot = SLOTS.find((s) => s === settled.capturedSlot);
      if (slot) record.bears[slot]++;
    }
  }
  return record;
}
