import { describe, expect, it } from "vitest";
import { chooseOpponent } from "./matchmaking";

const me = "0x00000000000000000000000000000000000000Aa";
const house = "0x00000000000000000000000000000000000000Bb";
const rival = "0x00000000000000000000000000000000000000Cc";
const base = { me, house, now: 1000, recent: [], random: () => 0 };

describe("choosing an opponent", () => {
  it("answers a waiting real player before the house, newest first", () => {
    const waiting = [
      { matchId: 1n, owner: house },
      { matchId: 4n, owner: rival },
      { matchId: 9n, owner: rival },
    ];
    expect(chooseOpponent({ ...base, waiting })).toEqual({ kind: "answer", matchId: 9n, house: false });
  });

  it("posts a challenge and waits when another player has just been playing", () => {
    const waiting = [{ matchId: 1n, owner: house }];
    const recent = [{ owners: [house, rival], at: 900 }];
    expect(chooseOpponent({ ...base, waiting, recent })).toEqual({ kind: "post", waitForRival: true });
  });

  it("answers the house straight away when nobody else is around", () => {
    const waiting = [{ matchId: 1n, owner: house.toLowerCase() }];
    // A rival seen long ago, and the player's own matches, do not count.
    const recent = [
      { owners: [rival], at: 100 },
      { owners: [me, house], at: 990 },
    ];
    expect(chooseOpponent({ ...base, waiting, recent })).toEqual({ kind: "answer", matchId: 1n, house: true });
  });

  it("never answers itself, skips taken challenges, and posts when nothing is left", () => {
    const waiting = [
      { matchId: 1n, owner: me },
      { matchId: 2n, owner: house },
    ];
    expect(chooseOpponent({ ...base, waiting, skip: new Set([2n]) })).toEqual({ kind: "post", waitForRival: false });
  });
});
