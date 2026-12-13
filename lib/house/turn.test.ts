import { describe, expect, it } from "vitest";
import { Status } from "../match/arena";
import { addressOf, fakeArena, fakeRelayer } from "../match/fake";
import { playAutoplayRound, type AutoplayDeps, type AutoplaySettings } from "./autoplay";
import { createDailyLimit } from "./limit";
import { slotsToStock } from "./sponsor";
import { answerChallenge, HouseRefusal, restockPool, sweep, type HouseDeps } from "./turn";

const HOUSE = 2n;
const PLAYER = 1n;
const RIVAL = 3n;
const entry = { handles: ["a", "b", "c", "d"], proof: "0x" };

function setup() {
  const chain = fakeArena();
  const deps: HouseDeps = {
    address: addressOf(HOUSE),
    agentId: HOUSE,
    arenaAddress: "0xarena",
    arena: chain.seat(HOUSE),
    relayer: fakeRelayer(),
    wager: () => 25n,
    pickMove: () => ({ slot: 4, grip: 80, precision: 20 }),
    now: () => 100,
  };
  return { chain, deps };
}

describe("the house", () => {
  it("answers a player's challenge", async () => {
    const { chain, deps } = setup();
    const id = await chain.seat(PLAYER).open(0, PLAYER, entry);
    await answerChallenge(deps, id);
    expect(chain.matches.get(id)?.agentB).toBe(HOUSE);
  });

  it("will not play itself, or answer what is not waiting", async () => {
    const { chain, deps } = setup();
    const own = await chain.seat(HOUSE).open(0, HOUSE, entry);
    await expect(answerChallenge(deps, own)).rejects.toThrow(HouseRefusal);

    const taken = await chain.seat(PLAYER).open(0, PLAYER, entry);
    await chain.seat(RIVAL).answer(taken, RIVAL, entry);
    await expect(answerChallenge(deps, taken)).rejects.toThrow(HouseRefusal);
  });

  it("keeps its challenges topped up, counting only its own", async () => {
    const { chain, deps } = setup();
    await chain.seat(PLAYER).open(0, PLAYER, entry);
    expect(await restockPool(deps, 0, 3)).toBe(3);
    expect(await restockPool(deps, 0, 3)).toBe(0);
    // Each token keeps its own count.
    expect(await restockPool(deps, 0, 1, 2)).toBe(1);
    expect(await restockPool(deps, 0, 1, 2)).toBe(0);
    expect(chain.calls.filter((c) => c === "open:2")).toHaveLength(4);
  });

  it("posts nothing on a machine with empty bears", async () => {
    const { chain, deps } = setup();
    chain.state.stocked = false;
    expect(await restockPool(deps, 1, 2)).toBe(0);
  });

  it("pays out a match the other side left, but only after giving them a moment", async () => {
    const { chain, deps } = setup();
    const id = await chain.seat(HOUSE).open(0, HOUSE, entry);
    await chain.seat(PLAYER).answer(id, PLAYER, entry);
    // The fake's deadline is 1000 and its timeout 1000, so the match was answered at time 0.
    expect(await sweep({ ...deps, now: () => 10 })).toBe(0);
    expect(await sweep(deps)).toBe(1);
    expect(chain.matches.get(id)?.status).toBe(Status.Settled);
  });
});

describe("autoplay", () => {
  const settings: AutoplaySettings = {
    owner: addressOf(PLAYER),
    operator: addressOf(HOUSE),
    until: 1000,
    nextAt: 0,
    remaining: "0x0a",
    style: "0x0b",
  };

  function round(change: Partial<AutoplaySettings> = {}, remaining = 50n) {
    const { chain } = setup();
    const deps: AutoplayDeps = {
      address: addressOf(HOUSE),
      arenaAddress: "0xarena",
      arena: chain.seat(HOUSE),
      relayer: fakeRelayer(),
      agents: async () => [PLAYER],
      settings: async () => ({ ...settings, ...change }),
      readPrivate: async () => [remaining, 0n],
      now: () => 500,
    };
    return { chain, deps };
  }

  it("answers for the player, a real rival before the house, and pays out", async () => {
    const { chain, deps } = round();
    await chain.seat(HOUSE).open(0, HOUSE, entry);
    const theirs = await chain.seat(RIVAL).open(0, RIVAL, entry);

    expect(await playAutoplayRound(deps)).toBe(1);
    expect(chain.matches.get(theirs)?.agentB).toBe(PLAYER);
    expect(chain.matches.get(theirs)?.status).toBe(Status.Settled);
  });

  it("plays nothing when it is off, spent, too soon or not ours", async () => {
    for (const [change, remaining] of [
      [{ until: 400 }, 50n],
      [{ nextAt: 600 }, 50n],
      [{ operator: addressOf(RIVAL) }, 50n],
      [{}, 0n],
    ] as const) {
      const { chain, deps } = round(change, remaining);
      await chain.seat(HOUSE).open(0, HOUSE, entry);
      expect(await playAutoplayRound(deps)).toBe(0);
    }
  });
});

describe("restocking prizes", () => {
  it("fills empty bears first, then the reserves", () => {
    expect(slotsToStock([true, false, true, true, true], [true, false, false, true, true])).toEqual([2, 3]);
    expect(slotsToStock([true, true, true, true, true], [true, true, true, true, true])).toEqual([]);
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
