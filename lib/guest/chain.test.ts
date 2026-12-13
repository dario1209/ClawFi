import { describe, expect, it } from "vitest";
import { findLatest, LOG_WINDOW } from "./chain";

describe("searching events in windows", () => {
  it("covers every block from the newest down, never more than a window at a time", async () => {
    const windows: [number, number][] = [];
    const found = await findLatest(
      async (from, to) => {
        windows.push([from, to]);
        return [];
      },
      100,
      100 + 2 * LOG_WINDOW,
    );
    expect(found).toBeNull();
    expect(windows).toEqual([
      [101 + LOG_WINDOW, 100 + 2 * LOG_WINDOW],
      [101, 100 + LOG_WINDOW],
      [100, 100],
    ]);
  });

  it("returns the newest hit and stops", async () => {
    let calls = 0;
    const found = await findLatest(async () => (++calls, ["old", "new"]), 0, 50_000);
    expect(found).toBe("new");
    expect(calls).toBe(1);
  });
});
