import { describe, expect, it } from "vitest";
import type { Take } from "../blind/rules";
import { LAYOUT } from "./choreography";
import { contestFrame, contestLength } from "./contest";

const TAKES: Take[] = ["you", "rival", "you", "none", "you"];

describe("the Blind Claw reveal", () => {
  it("has each claw lift only its own side's bears, and ends with all five decided", () => {
    const lifted = { you: new Set<number>(), them: new Set<number>() };
    for (let t = 0; t <= contestLength(TAKES); t += 0.05) {
      for (const [slot, side] of Object.entries(contestFrame(TAKES, t).holds)) lifted[side].add(Number(slot));
    }
    expect([...lifted.you]).toEqual([1, 3, 5]);
    expect([...lifted.them]).toEqual([2]);

    const end = contestFrame(TAKES, contestLength(TAKES));
    expect([...end.decided].sort()).toEqual([1, 2, 3, 4, 5]);
    expect(end.holds).toEqual({});
    expect([end.you.length, end.them.length]).toEqual([LAYOUT.rest, LAYOUT.rest]);
  });

  it("sets a bear down where it was before letting go", () => {
    for (let t = 0; t < contestLength(TAKES); t += 0.05) {
      const before = contestFrame(TAKES, t);
      const after = contestFrame(TAKES, t + 0.05);
      // A claw that lets go was at the floor, not part way up.
      if (before.holds[1] && !after.holds[1]) expect(before.you.length).toBe(LAYOUT.reach);
    }
  });

  it("tells nothing early", () => {
    expect(contestFrame(TAKES, 0).decided).toEqual([]);
    expect(contestFrame(["none", "none", "none", "none", "none"], 0).decided).toEqual([]);
  });
});
