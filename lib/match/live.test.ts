import { describe, expect, it, vi } from "vitest";
import { memoryStore } from "../guest/storage";
import { Status, TakenError } from "./arena";
import { addressOf, fakeArena, fakeRelayer } from "./fake";
import { createLiveSource, type LiveDeps } from "./live";
import { pendingMatches } from "./pending";

const move = { slot: 3, grip: 70, precision: 30 } as const;
const PLAYER = 1n;
const HOUSE = 2n;
const RIVAL = 3n;
const sealed = { handles: ["a", "b", "c", "d"], proof: "0x" };

function setup(overrides: Partial<LiveDeps> = {}, outcome = 2n, slot = 3n) {
  const chain = fakeArena();
  const relayer = fakeRelayer(outcome, slot);
  const pending = pendingMatches(memoryStore());
  const house = {
    address: addressOf(HOUSE),
    answer: vi.fn(async (matchId: bigint) => void (await chain.seat(HOUSE).answer(matchId, HOUSE, sealed))),
    restock: vi.fn(),
  };
  const source = createLiveSource({
    player: addressOf(PLAYER),
    agentId: PLAYER,
    machineId: 0,
    arenaAddress: "0xarena",
    arena: chain.seat(PLAYER),
    relayer: async () => relayer,
    pending,
    ensureFunds: async () => {},
    house,
    pollMs: 1,
    rivalWaitMs: 20,
    payoutGraceMs: 5,
    now: () => 50,
    ...overrides,
  });
  const play = (progress: string[] = [], signal = new AbortController().signal) =>
    source.play(move, (step) => progress.push(step), signal, 10);
  const houseChallenge = () => chain.seat(HOUSE).open(0, HOUSE, sealed);
  return { chain, pending, play, source, house, houseChallenge, relayer };
}

describe("a live match", () => {
  it("answers the house's waiting challenge in one step and reports the result", async () => {
    const { chain, pending, play, house, houseChallenge } = setup();
    await houseChallenge();
    const progress: string[] = [];

    await expect(play(progress)).resolves.toEqual({ winner: "you", capturedSlot: 3, rival: "computer" });
    expect(progress).toEqual(["placing-wager", "locking-in", "working-out-result"]);
    expect(house.answer).not.toHaveBeenCalled();
    expect(house.restock).toHaveBeenCalled();
    // The payout carries on behind the result.
    await vi.waitFor(() => expect(chain.matches.get(1n)?.status).toBe(Status.Settled));
    await vi.waitFor(() => expect(pending.list()).toEqual([]));
    expect(chain.calls).toEqual(["open:2", "answer:1", "finalize"]);
  });

  it("answers a real player who is waiting, ahead of the house", async () => {
    const { chain, play, house, houseChallenge } = setup();
    await houseChallenge();
    const theirs = await chain.seat(RIVAL).open(0, RIVAL, sealed);

    await play();
    expect(chain.matches.get(theirs)?.agentB).toBe(PLAYER);
    expect(house.restock).not.toHaveBeenCalled();
  });

  it("asks the house straight away when it has nothing waiting and nobody is around", async () => {
    const { chain, play, house } = setup({ rivalWaitMs: 60_000 }, 1n);
    const progress: string[] = [];

    await expect(play(progress)).resolves.toEqual({ winner: "you", capturedSlot: 3, rival: "computer" });
    expect(progress).toEqual(["placing-wager", "locking-in", "waiting-for-opponent", "working-out-result"]);
    expect(house.answer).toHaveBeenCalledWith(1n);
    await vi.waitFor(() => expect(chain.matches.get(1n)?.status).toBe(Status.Settled));
  });

  it("gives a player who has just been playing a moment to take the challenge", async () => {
    const { chain, play, house } = setup();
    const earlier = await chain.seat(RIVAL).open(0, RIVAL, sealed);
    await chain.seat(RIVAL).cancel(earlier);
    // The rival answers shortly after the challenge appears.
    const timer = setInterval(() => {
      if (chain.matches.get(2n)?.status === Status.Open) void chain.seat(RIVAL).answer(2n, RIVAL, sealed);
    }, 2);

    await play();
    clearInterval(timer);
    expect(house.answer).not.toHaveBeenCalled();
    // The one who answered pays out; here it never does, so the challenger steps in after a moment.
    await vi.waitFor(() => expect(chain.matches.get(2n)?.status).toBe(Status.Settled));
  });

  it("moves to another challenge when one is taken first", async () => {
    const chain = fakeArena();
    const arena = chain.seat(PLAYER);
    const answer = arena.answer;
    let first = true;
    arena.answer = async (...args) => {
      if (first) {
        first = false;
        chain.matches.get(args[0])!.status = Status.Resolving;
        throw new TakenError(args[0]);
      }
      return answer(...args);
    };
    await chain.seat(HOUSE).open(0, HOUSE, sealed);
    await chain.seat(HOUSE).open(0, HOUSE, sealed);
    const { play } = setup({ arena });

    await play();
    expect(chain.calls.filter((c) => c === "answer:1")).toHaveLength(1);
  });

  it("uses the values sealed while the player was aiming", async () => {
    const { source, play, houseChallenge, relayer } = setup();
    await houseChallenge();
    const create = vi.spyOn(relayer, "createEncryptedInput");

    source.prepare!(move, 10);
    source.prepare!(move, 10);
    await play();
    expect(create).toHaveBeenCalledTimes(1); // the stake and the move travel together
  });

  it("reads a draw with no bear", async () => {
    const { play, houseChallenge } = setup({}, 0n, 0n);
    await houseChallenge();
    await expect(play()).resolves.toMatchObject({ winner: "draw", capturedSlot: null });
  });

  it("takes the challenge back when the house will not play", async () => {
    const { chain, pending, play, house } = setup();
    house.answer.mockRejectedValue(new Error("closed"));

    await expect(play()).rejects.toThrow("closed");
    expect(chain.matches.get(1n)?.status).toBe(Status.Cancelled);
    expect(pending.list()).toEqual([]);
  });

  it("says so when the Sponsored machine is being refilled", async () => {
    const { chain, play } = setup({ machineId: 1 });
    await chain.seat(HOUSE).open(1, HOUSE, { handles: ["a", "b", "c"], proof: "0x" });
    chain.state.stocked = false;
    await expect(play()).rejects.toThrow("being refilled");
  });

  it("keeps a match it could not reveal and finishes it later", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { chain, pending, play, source, houseChallenge, relayer } = setup();
    await houseChallenge();
    const good = relayer.publicDecrypt;
    relayer.publicDecrypt = async () => Promise.reject(new Error("relayer down"));

    await expect(play()).rejects.toThrow("relayer down");
    expect(pending.list()).toEqual([1n]);

    relayer.publicDecrypt = good;
    await source.tidy!();
    expect(chain.matches.get(1n)?.status).toBe(Status.Settled);
    expect(pending.list()).toEqual([]);
  });
});

describe("a match in another token", () => {
  const USDC = 1;

  it("allows the token, then meets only challenges made in it", async () => {
    const approve = vi.fn(async () => {});
    const { chain, source } = setup({ approve });
    const inClaw = await chain.seat(HOUSE).open(0, HOUSE, sealed);
    const inUsdc = await chain.seat(HOUSE).open(0, HOUSE, sealed, USDC);

    await source.play(move, () => {}, new AbortController().signal, 10, USDC);
    expect(approve).toHaveBeenCalledWith(USDC);
    expect(chain.matches.get(inUsdc)?.agentB).toBe(PLAYER);
    expect(chain.matches.get(inClaw)?.status).toBe(Status.Open);
  });

  it("posts its own challenge in that token when none is waiting", async () => {
    const approve = vi.fn(async () => {});
    const { chain, source } = setup({ approve });
    await chain.seat(RIVAL).open(0, RIVAL, sealed); // a CLAW challenge is no use here

    await source.play(move, () => {}, new AbortController().signal, 10, USDC);
    expect(chain.matches.get(2n)).toMatchObject({ agentA: PLAYER, token: USDC });
  });

  it("needs no permission for CLAW", async () => {
    const approve = vi.fn(async () => {});
    const { play, houseChallenge } = setup({ approve });
    await houseChallenge();
    await play();
    expect(approve).not.toHaveBeenCalled();
  });
});

describe("naming the rival", () => {
  /** The player posts a challenge because someone was just around, and that someone takes it. */
  async function takenByRival(clock?: { operator: string; nextAt: number }) {
    const { chain, source } = setup({ rivalWaitMs: 60_000, now: () => 0 });
    const earlier = await chain.seat(RIVAL).open(0, RIVAL, sealed);
    await chain.seat(HOUSE).answer(earlier, HOUSE, sealed);
    if (clock) chain.autoplay.set(RIVAL, clock);

    const playing = source.play(move, () => {}, new AbortController().signal, 10);
    await vi.waitFor(() => expect(chain.matches.get(2n)?.status).toBe(Status.Open));
    await chain.seat(RIVAL).answer(2n, RIVAL, sealed);
    return (await playing).rival;
  }

  it("is a player when they answered themselves", async () => {
    await expect(takenByRival()).resolves.toBe("player");
  });

  // The fake answers at second 0, so autoplay would book the next turn for second 120.
  it("is an agent when autoplay answered for them", async () => {
    await expect(takenByRival({ operator: addressOf(HOUSE), nextAt: 120 })).resolves.toBe("agent");
  });

  it("is a player when autoplay is on but did not make this answer", async () => {
    await expect(takenByRival({ operator: addressOf(HOUSE), nextAt: 9 })).resolves.toBe("player");
  });
});
