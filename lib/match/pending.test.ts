import { describe, expect, it, vi } from "vitest";
import { memoryStore } from "../guest/storage";
import { Status } from "./arena";
import { addressOf, fakeArena, fakeRelayer } from "./fake";
import { finish, pendingMatches, tidyMatches } from "./pending";

const nothing = { handles: [], proof: "0x" };

async function setup(answered: boolean) {
  const chain = fakeArena();
  const arena = chain.seat(1n);
  const id = await arena.open(0, 1n, nothing);
  if (answered) await chain.seat(2n).answer(id, 2n, nothing);
  const pending = pendingMatches(memoryStore());
  pending.add(id);
  return { chain, arena, id, pending };
}

describe("tidying up unfinished matches", () => {
  it("takes back a challenge nobody answered", async () => {
    const { chain, arena, id, pending } = await setup(false);
    await tidyMatches(arena, fakeRelayer(), pending, addressOf(1n));
    expect(chain.matches.get(id)?.status).toBe(Status.Cancelled);
    expect(pending.list()).toEqual([]);
  });

  it("forgets someone else's challenge it never managed to answer", async () => {
    const { chain, id, pending } = await setup(false);
    await tidyMatches(chain.seat(3n), fakeRelayer(), pending, addressOf(3n));
    expect(chain.matches.get(id)?.status).toBe(Status.Open);
    expect(pending.list()).toEqual([]);
  });

  it("pays out an answered match", async () => {
    const { chain, arena, id, pending } = await setup(true);
    await tidyMatches(arena, fakeRelayer(), pending, addressOf(1n));
    expect(chain.matches.get(id)?.status).toBe(Status.Settled);
    expect(pending.list()).toEqual([]);
  });

  it("keeps a match it cannot reveal yet, and refunds it once its time has run out", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { chain, arena, id, pending } = await setup(true);
    const relayer = fakeRelayer();
    relayer.publicDecrypt = async () => Promise.reject(new Error("down"));

    await tidyMatches(arena, relayer, pending, addressOf(1n), () => 500);
    expect(chain.matches.get(id)?.status).toBe(Status.Resolving);
    expect(pending.list()).toEqual([id]);

    await tidyMatches(arena, relayer, pending, addressOf(1n), () => 2000);
    expect(chain.matches.get(id)?.status).toBe(Status.Cancelled);
    expect(pending.list()).toEqual([]);
  });

  it("counts a payout the other side already made as done", async () => {
    const { arena, id } = await setup(true);
    const result = { outcome: 1, capturedSlot: 3, encoded: "0x", proof: "0x" };
    await finish(arena, id, result);
    await expect(finish(arena, id, result)).resolves.toBeUndefined();
  });

  it("remembers each match once", () => {
    const pending = pendingMatches(memoryStore());
    pending.add(4n);
    pending.add(4n);
    pending.add(9n);
    pending.remove(4n);
    expect(pending.list()).toEqual([9n]);
  });
});
