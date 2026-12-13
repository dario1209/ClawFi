import { describe, expect, it } from "vitest";
import { toRecent, toStanding } from "./record";

describe("a player's record", () => {
  it("counts what was not won or drawn as lost", () => {
    expect(toStanding({ played: 7n, won: 3n, drawn: 1n, bears: [2n, 0n, 1n] })).toEqual({
      played: 7,
      wins: 3,
      losses: 3,
      draws: 1,
      bears: [2, 0, 1],
    });
  });

  it("reads each match from the player's own side", () => {
    const info = { winnerSide: 2n, caughtSlot: 5n, agentA: 4n };
    expect(toRecent(9n, info, 4n)).toEqual({ matchId: 9n, result: "lost", tier: 2 });
    expect(toRecent(9n, info, 8n)).toEqual({ matchId: 9n, result: "won", tier: 2 });
    expect(toRecent(9n, { winnerSide: 0n, caughtSlot: 0n, agentA: 4n }, 4n)).toEqual({
      matchId: 9n,
      result: "draw",
      tier: null,
    });
  });
});
