import { describe, expect, it, vi } from "vitest";
import { isValidMove } from "../game/rules";
import { runAutoplay, type AutoplayState } from "./autoplay";
import { agentMove, PERSONALITIES } from "./policy";

describe("an agent's moves", () => {
  it("always follow the rules", () => {
    for (const personality of PERSONALITIES) {
      for (const roll of [0, 0.25, 0.5, 0.75, 0.999999]) {
        expect(isValidMove(agentMove(personality, () => roll))).toBe(true);
      }
    }
  });
});

describe("autoplay", () => {
  const run = async (play: () => Promise<{ winner: "you" | "draw"; capturedSlot: null }>, signal?: AbortSignal) => {
    const states: AutoplayState[] = [];
    await runAutoplay(
      { wager: 10, limit: 35 },
      { play, move: () => agentMove("cautious"), report: (s) => states.push(s) },
      signal ?? new AbortController().signal,
    );
    return states.at(-1)!;
  };

  it("never wagers past the limit", async () => {
    const play = vi.fn(async () => ({ winner: "you" as const, capturedSlot: null }));
    const last = await run(play);
    expect(play).toHaveBeenCalledTimes(3);
    expect(last).toMatchObject({ running: false, matches: 3, wins: 3, used: 30, note: "Reached your spending limit." });
  });

  it("stops when switched off", async () => {
    const off = new AbortController();
    const last = await run(async () => {
      off.abort();
      return { winner: "draw", capturedSlot: null };
    }, off.signal);
    expect(last).toMatchObject({ running: false, matches: 1, note: "Switched off." });
  });

  it("stops after two failures in a row", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const play = vi.fn(async () => Promise.reject(new Error("down")));
    const last = await run(play);
    expect(play).toHaveBeenCalledTimes(2);
    expect(last.running).toBe(false);
  });
});
