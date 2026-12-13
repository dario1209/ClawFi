import { describe, expect, it, vi } from "vitest";
import { playHouseTurn } from "../house/turn";
import { memoryStore } from "../guest/storage";
import { Status } from "./arena";
import { fakeArena, fakeRelayer } from "./fake";
import { createLiveSource, type LiveDeps } from "./live";
import { pendingMatches } from "./pending";

const move = { slot: 3, grip: 70, precision: 30 } as const;
const PLAYER = 1n;
const HOUSE = 2n;

function setup(overrides: Partial<LiveDeps> = {}, outcome = 1n, slot = 3n) {
  const chain = fakeArena();
  const relayer = fakeRelayer(outcome, slot);
  const pending = pendingMatches(memoryStore());
  const askHouse = (matchId: bigint) =>
    playHouseTurn(
      {
        player: "0xhouse",
        agentId: HOUSE,
        arenaAddress: "0xarena",
        arena: chain.seat(HOUSE),
        relayer,
        wager: 25n,
        pickMove: () => move,
      },
      matchId,
    );
  const source = createLiveSource({
    player: "0xplayer",
    agentId: PLAYER,
    arenaAddress: "0xarena",
    arena: chain.seat(PLAYER),
    relayer: async () => relayer,
    pending,
    ensureFunds: async () => {},
    askHouse,
    pollMs: 1,
    ...overrides,
  });
  const play = (progress: string[] = []) =>
    source.play(move, (step) => progress.push(step), new AbortController().signal, 10);
  return { chain, pending, play, source };
}

describe("a live match", () => {
  it("runs from wager to payout and reports the public result", async () => {
    const { chain, pending, play } = setup();
    const progress: string[] = [];

    await expect(play(progress)).resolves.toEqual({ winner: "you", capturedSlot: 3 });
    expect(progress).toEqual(["placing-wager", "waiting-for-opponent", "locking-in", "working-out-result"]);
    // The payout carries on behind the result.
    await vi.waitFor(() => expect(chain.matches.get(1n)?.status).toBe(Status.Settled));
    await vi.waitFor(() => expect(pending.list()).toEqual([]));
  });

  it("uses the values sealed while the player was aiming", async () => {
    const relayer = fakeRelayer();
    const create = vi.spyOn(relayer, "createEncryptedInput");
    const { source, play } = setup({ relayer: async () => relayer });

    source.prepare!(move, 10);
    source.prepare!(move, 10);
    await play();
    expect(create).toHaveBeenCalledTimes(2); // one wager and one move; the house has its own relayer
  });

  it("reads a draw with no bear", async () => {
    const { play } = setup({}, 0n, 0n);
    await expect(play()).resolves.toEqual({ winner: "draw", capturedSlot: null });
  });

  it("takes the wager back when the house will not play", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { chain, pending, play } = setup({ askHouse: async () => Promise.reject(new Error("closed")) });

    await expect(play()).rejects.toThrow("closed");
    expect(chain.matches.get(1n)?.status).toBe(Status.Cancelled);
    expect(pending.list()).toEqual([]);
  });

  it("keeps an unfinished match and completes it before the next one", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const chain = fakeArena();
    const relayer = fakeRelayer();
    const good = relayer.publicDecrypt;
    relayer.publicDecrypt = async () => Promise.reject(new Error("relayer down"));
    const arena = chain.seat(PLAYER);
    const pending = pendingMatches(memoryStore());
    const source = createLiveSource({
      player: "0xplayer",
      agentId: PLAYER,
      arenaAddress: "0xarena",
      arena,
      relayer: async () => relayer,
      pending,
      ensureFunds: async () => {},
      askHouse: async (id) => {
        const house = chain.seat(HOUSE);
        await house.join(id, HOUSE, { handles: [], proof: "0x" });
        await house.commit(id, HOUSE, { handles: [], proof: "0x" });
      },
      pollMs: 1,
    });
    const play = () => source.play(move, () => {}, new AbortController().signal);

    await expect(play()).rejects.toThrow("relayer down");
    expect(pending.list()).toEqual([1n]);

    relayer.publicDecrypt = good;
    await play();
    expect(chain.matches.get(1n)?.status).toBe(Status.Settled);
    await vi.waitFor(() => expect(chain.matches.get(2n)?.status).toBe(Status.Settled));
    await vi.waitFor(() => expect(pending.list()).toEqual([]));
  });
});
