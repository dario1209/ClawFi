import { describe, expect, it } from "vitest";
import { memoryStore } from "../guest/storage";
import { Status } from "./arena";
import { fakeArena, fakeRelayer } from "./fake";
import { pendingMatches, tidyMatches } from "./pending";

const nothing = { handles: [], proof: "0x" };

async function joinedMatch() {
  const chain = fakeArena();
  const arena = chain.seat(1n);
  const id = await arena.create(1n, nothing);
  await chain.seat(2n).join(id, 2n, nothing);
  const pending = pendingMatches(memoryStore());
  pending.add(id);
  return { chain, arena, id, pending };
}

describe("tidying up unfinished matches", () => {
  it("leaves a joined match alone while the other side still has time", async () => {
    const { chain, arena, id, pending } = await joinedMatch();
    await tidyMatches(arena, fakeRelayer(), pending, () => 500);
    expect(chain.matches.get(id)?.status).toBe(Status.Joined);
    expect(pending.list()).toEqual([id]);
  });

  it("refunds a joined match once its time has run out", async () => {
    const { chain, arena, id, pending } = await joinedMatch();
    await tidyMatches(arena, fakeRelayer(), pending, () => 2000);
    expect(chain.matches.get(id)?.status).toBe(Status.Cancelled);
    expect(pending.list()).toEqual([]);
  });

  it("settles and pays out when both moves are already in", async () => {
    const { chain, arena, id, pending } = await joinedMatch();
    await arena.commit(id, 1n, nothing);
    await arena.commit(id, 2n, nothing);
    await tidyMatches(arena, fakeRelayer(), pending, () => 500);
    expect(chain.matches.get(id)?.status).toBe(Status.Settled);
    expect(pending.list()).toEqual([]);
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
