import { describe, expect, it } from "vitest";
import { fakeArena, fakeRelayer } from "../match/fake";
import { createDailyLimit } from "./limit";
import { HouseRefusal, playHouseTurn } from "./turn";

const nothing = { handles: [], proof: "0x" };

function setup() {
  const chain = fakeArena();
  const take = (matchId: bigint) =>
    playHouseTurn(
      {
        player: "0xhouse",
        agentId: 2n,
        arenaAddress: "0xarena",
        arena: chain.seat(2n),
        relayer: fakeRelayer(),
        wager: 25n,
        pickMove: () => ({ slot: 4, grip: 80, precision: 20 }),
      },
      matchId,
    );
  return { chain, take };
}

describe("the house's turn", () => {
  it("joins an open match and locks a move, once", async () => {
    const { chain, take } = setup();
    const id = await chain.seat(1n).create(1n, nothing);
    await take(id);
    await take(id);
    expect(chain.calls).toEqual(["create", "join", "commit:2"]);
  });

  it("finishes its move if it had only joined", async () => {
    const { chain, take } = setup();
    const id = await chain.seat(1n).create(1n, nothing);
    await chain.seat(2n).join(id, 2n, nothing);
    await take(id);
    expect(chain.matches.get(id)?.committedB).toBe(true);
  });

  it("will not play itself or sit in someone else's match", async () => {
    const { chain, take } = setup();
    const own = await chain.seat(2n).create(2n, nothing);
    await expect(take(own)).rejects.toThrow(HouseRefusal);

    const taken = await chain.seat(1n).create(1n, nothing);
    await chain.seat(3n).join(taken, 3n, nothing);
    await expect(take(taken)).rejects.toThrow(HouseRefusal);
  });
});

describe("the daily limit", () => {
  it("stops a visitor and then everyone, and resets the next day", () => {
    let now = 0;
    const allow = createDailyLimit(2, 3, () => now);
    expect([allow("a"), allow("a"), allow("a"), allow("b"), allow("c")]).toEqual([true, true, false, true, false]);
    now += 24 * 60 * 60 * 1000;
    expect(allow("a")).toBe(true);
  });
});
