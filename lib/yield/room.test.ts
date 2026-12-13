import { describe, expect, it } from "vitest";
import { memoryStore } from "../guest/storage";
import { buy, DECOR, emptyRoom, keepsakeFor, KEEPSAKES, loadRoom, place, rename, reward, saveRoom } from "./room";
import type { CaughtView } from "./types";

const bear = (state: CaughtView["state"], id = 1n): CaughtView => ({
  id,
  color: 0,
  paid: 0n,
  state,
  debt: 0n,
  collateral: 0n,
  unlockAt: 0,
});

describe("the player's cabinet", () => {
  it("gives crystals once for each stage a bear reaches, and a keepsake on the shelf", () => {
    let room = reward(emptyRoom(), [bear("hurt")], []).room;
    expect(room.crystals).toBe(10);
    expect(reward(room, [bear("hurt")], []).gained).toBe(0);
    room = reward(room, [bear("resting")], []).room;
    expect(room.crystals).toBe(20);
    expect(reward(room, [bear("ready")], []).gained).toBe(0);
    const done = reward(room, [bear("collected")], []);
    expect(done.room.crystals).toBe(40);
    expect(done.kept).toEqual([{ bear: "1", kind: keepsakeFor(1n) }]);
    expect(reward(done.room, [bear("collected")], []).kept).toEqual([]);
  });

  it("rewards every stage a bear passed while the player was away, and nothing for a lost one", () => {
    expect(reward(emptyRoom(), [bear("collected")], []).gained).toBe(40);
    expect(reward(emptyRoom(), [bear("lost")], []).gained).toBe(0);
  });

  it("thanks a depositor once for each sale", () => {
    const sale = { id: 7n, color: 1, received: 1n };
    const { room, gained } = reward(emptyRoom(), [], [sale]);
    expect(gained).toBe(10);
    expect(reward(room, [], [sale]).gained).toBe(0);
  });

  it("sells each piece once, only when there are crystals for it", () => {
    const poor = { ...emptyRoom(), crystals: 10 };
    expect(buy(poor, "cushion")).toBe(poor);
    const rich = buy({ ...emptyRoom(), crystals: 100 }, "cushion");
    expect([rich.crystals, rich.owned]).toEqual([80, ["cushion"]]);
    expect(buy(rich, "cushion")).toBe(rich);
  });

  it("moves a piece between spots, and places only what is owned", () => {
    const room = { ...emptyRoom(), owned: ["rug" as const, "lamp" as const] };
    const moved = place(place(room, 0, "rug"), 2, "rug");
    expect(moved.placed).toEqual({ 2: "rug" });
    expect(place(moved, 2, "lamp").placed).toEqual({ 2: "lamp" });
    expect(place(moved, 2, null).placed).toEqual({});
    expect(place(room, 1, "machine")).toBe(room);
    expect(place(room, 99, "rug")).toBe(room);
  });

  it("keeps each account's room, with names, and shrugs off a damaged one", () => {
    const store = memoryStore();
    saveRoom(store, "0xAbc", rename(emptyRoom(), 3n, "  Biscuit  "));
    expect(loadRoom(store, "0xabc").names).toEqual({ "3": "Biscuit" });
    expect(loadRoom(store, "0xdef")).toEqual(emptyRoom());
    store.set("clawfi.yield.room.0xdef", "{nonsense");
    expect(loadRoom(store, "0xdef")).toEqual(emptyRoom());
  });

  it("prices every piece within reach of a few rescues", () => {
    expect(Math.max(...DECOR.map((d) => d.price))).toBeLessThanOrEqual(80);
    expect(new Set(KEEPSAKES).size).toBe(KEEPSAKES.length);
  });
});
