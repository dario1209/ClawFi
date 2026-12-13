import { describe, expect, it } from "vitest";
import { summarize } from "./record";

const match = (id: number, winner: number | null, slot = 0) => ({
  matchId: BigInt(id),
  settled: winner === null ? null : { winnerAgentId: BigInt(winner), capturedSlot: slot },
});

describe("a player's record", () => {
  it("counts results and keeps the bears that were won", () => {
    const record = summarize([match(1, 7, 5), match(2, 9, 4), match(3, 0), match(4, null), match(5, 7, 5)], 7n);
    expect(record).toEqual({ played: 4, wins: 2, losses: 1, draws: 1, bears: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 2 } });
  });
});
