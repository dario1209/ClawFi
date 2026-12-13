import { describe, expect, it } from "vitest";
import { LAYOUT, nearestSlot, revealFrame, revealLength, type Outcome } from "./choreography";
import { advance, restingClaw } from "./motion";

const target = { x: 700, length: 200, grip: 1, tremble: 0 };

describe("claw motion", () => {
  it("swings while it travels and settles where it was sent", () => {
    let state = restingClaw(200, 40);
    let widest = 0;
    for (let i = 0; i < 300; i++) {
      state = advance(state, target, 1 / 60);
      widest = Math.max(widest, Math.abs(state.angle));
    }
    expect(widest).toBeGreaterThan(0.05);
    expect(state.x).toBeCloseTo(700, 0);
    expect(state.length).toBeCloseTo(200, 0);
    expect(state.grip).toBeCloseTo(1, 2);
    expect(Math.abs(state.angle)).toBeLessThan(0.03);
  });

  it("stays in bounds after a long pause between frames", () => {
    const state = advance(restingClaw(100, 40), target, 30);
    expect(Math.abs(state.angle)).toBeLessThanOrEqual(0.42);
    expect(state.x).toBeLessThan(700);
  });
});

describe("the reveal", () => {
  const end = (outcome: Outcome) => revealFrame(outcome, revealLength(outcome));

  it("aims at the closest bear", () => {
    expect(nearestSlot(0)).toBe(1);
    expect(nearestSlot(590)).toBe(4);
    expect(nearestSlot(999)).toBe(5);
  });

  it("carries the captured bear only in the winning claw", () => {
    expect(end({ yourSlot: 2, winner: "you", capturedSlot: 2 }).held).toEqual({ by: "you", slot: 2 });
    expect(end({ yourSlot: 2, winner: "opponent", capturedSlot: 5 }).held).toEqual({ by: "them", slot: 5 });
    expect(end({ yourSlot: 2, winner: "draw", capturedSlot: null }).held).toBeNull();
  });

  it("keeps your claw out of the way when the opponent takes the bear you aimed at", () => {
    const outcome: Outcome = { yourSlot: 4, winner: "opponent", capturedSlot: 4 };
    for (let t = 0; t <= revealLength(outcome); t += 0.1) {
      expect(revealFrame(outcome, t).you.length).toBeLessThan(LAYOUT.reach);
    }
  });
});
