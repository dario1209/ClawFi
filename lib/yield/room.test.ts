import { describe, expect, it } from "vitest";
import { memoryStore } from "../guest/storage";
import { buy, collected, emptyRoom, GADGETS, has, loadRoom, rename, repaid, reward, saveRoom, sums } from "./room";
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
  it("gives crystals once for each stage a bear reaches, and a case file on the shelf", () => {
    let room = reward(emptyRoom(), [bear("hurt")], []).room;
    expect(room.crystals).toBe(10);
    expect(reward(room, [bear("hurt")], []).gained).toBe(0);
    room = reward(room, [bear("resting")], []).room;
    expect(room.crystals).toBe(20);
    expect(reward(room, [bear("ready")], []).gained).toBe(0);
    const done = reward(room, [bear("collected")], []);
    expect(done.room.crystals).toBe(40);
    expect(done.filed).toBe(1);
    expect(reward(done.room, [bear("collected")], []).filed).toBe(0);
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

  it("sells each gadget once, only when there are crystals for it", () => {
    const poor = { ...emptyRoom(), crystals: 10 };
    expect(buy(poor, "glass")).toBe(poor);
    const rich = buy({ ...emptyRoom(), crystals: 100 }, "glass");
    expect([rich.crystals, rich.owned]).toEqual([80, ["glass"]]);
    expect(buy(rich, "glass")).toBe(rich);
  });

  it("puts the scales in every kit from the start", () => {
    expect(has(emptyRoom(), "scales")).toBe(true);
    expect(has(emptyRoom(), "glass")).toBe(false);
  });

  it("gives back the crystals spent on furniture", () => {
    const store = memoryStore();
    store.set("clawfi.yield.room.0xabc", JSON.stringify({ crystals: 5, owned: ["cushion"], placed: { 0: "cushion" } }));
    const room = loadRoom(store, "0xabc");
    expect([room.crystals, room.owned]).toEqual([25, []]);
    saveRoom(store, "0xabc", room);
    expect(loadRoom(store, "0xabc").crystals).toBe(25);
  });

  it("keeps each account's room, with names, and shrugs off a damaged one", () => {
    const store = memoryStore();
    saveRoom(store, "0xAbc", rename(emptyRoom(), 3n, "  Biscuit  "));
    expect(loadRoom(store, "0xabc").names).toEqual({ "3": "Biscuit" });
    expect(loadRoom(store, "0xdef")).toEqual(emptyRoom());
    store.set("clawfi.yield.room.0xdef", "{nonsense");
    expect(loadRoom(store, "0xdef")).toEqual(emptyRoom());
  });

  it("works out a case's gain only from figures it has seen", () => {
    expect(sums(emptyRoom(), 1n, 50n)).toEqual({ loan: null, brought: null, gain: null });
    const paidOff = repaid(emptyRoom(), 1n, 100n);
    expect(sums(paidOff, 1n, 50n).gain).toBeNull();
    expect(sums(collected(paidOff, 1n, 300n), 1n, 50n)).toEqual({ loan: 100n, brought: 300n, gain: 150n });
  });

  it("prices every gadget within reach of a few rescues", () => {
    expect(Math.max(...GADGETS.map((g) => g.price))).toBeLessThanOrEqual(80);
  });
});
