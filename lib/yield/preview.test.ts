import { describe, expect, it } from "vitest";
import { createPreviewYield, PREVIEW_CASE_MS } from "./preview";
import { curveFee, priceOf, UNIT } from "./types";

const quiet = () => undefined;

/** A preview whose clock the test moves, with every random draw in the middle of its range. */
function preview() {
  let time = 1_000_000;
  const source = createPreviewYield({ now: () => time, random: () => 0.5, stepMs: 0 });
  return { source, pass: (ms: number) => (time += ms) };
}

/** The first bear with a case open. */
const firstCase = async (source: ReturnType<typeof preview>["source"]) =>
  (await source.load()).bears.find((bear) => bear?.case)!;

describe("the preview machine", () => {
  it("starts with rivals whose offers stay hidden, and cases to look into", async () => {
    const seen = await preview().source.load();
    expect(seen.rail).toHaveLength(4);
    expect(seen.waiting).toBe(4);
    expect(seen.bears.filter((bear) => bear?.case)).toHaveLength(3);
    for (const claw of seen.rail) expect(claw.percent).toBeUndefined();
    for (const bear of seen.bears) if (bear) expect(bear.case!.drawers).toEqual([null, null, null, null]);
  });

  it("answers only the drawer that was opened", async () => {
    const { source } = preview();
    const bear = await firstCase(source);
    // The middle draw puts the minimum at 58, in the third drawer.
    expect(await source.openDrawer(bear.id, 1, quiet)).toBe(false);
    expect(await source.openDrawer(bear.id, 2, quiet)).toBe(true);
    expect((await firstCase(source)).case!.drawers).toEqual([null, false, true, null]);
  });

  it("takes one sealed claw, and sells to the highest when the case closes", async () => {
    const { source, pass } = preview();
    const bear = await firstCase(source);
    await source.enterCase(bear.id, 90, 800n * UNIT, quiet);
    await expect(source.enterCase(bear.id, 95, 10n * UNIT, quiet)).rejects.toThrow("already in");
    expect((await firstCase(source)).case!.myClaw).toEqual({ percent: 90, locked: 800n * UNIT });

    pass(PREVIEW_CASE_MS);
    let seen = await source.load();
    expect(await source.visits()).toMatchObject([{ id: bear.id, caught: true, sealed: true }]);
    expect(seen.caught[0].paid).toBe(priceOf(bear.worth, 90));

    await source.patch(bear.id);
    await expect(source.collect(bear.id)).rejects.toThrow("still locked");
    pass(60_000);
    await source.collect(bear.id);
    seen = await source.load();
    expect(seen.caught[0].state).toBe("collected");
    expect(await source.record()).toEqual([{ percent: 90, caught: true }]);
  });

  it("gives back the money of a claw that did not catch", async () => {
    const { source, pass } = preview();
    const bear = await firstCase(source);
    await source.enterCase(bear.id, 10, 500n * UNIT, quiet);
    pass(PREVIEW_CASE_MS);
    expect((await source.load()).money).toBe(1_000n * UNIT);
    expect(await source.visits()).toMatchObject([{ id: bear.id, caught: false, sealed: true }]);
  });

  it("brings a new bear to a waiting claw, and tells of it once", async () => {
    const { source, pass } = preview();
    await source.setClaw(3, 100, 900n * UNIT, quiet);
    await source.load();
    expect(await source.visits()).toEqual([]);
    pass(20_000);
    await source.load();
    expect(await source.visits()).toMatchObject([{ caught: true, sealed: false }]);
    expect(await source.visits()).toEqual([]);
  });

  it("sells a player's position to a waiting claw that is enough, and otherwise opens a case", async () => {
    expect((await preview().source.sell("edge", 30, quiet)).kind).toBe("sold");
    expect((await preview().source.sell("edge", 90, quiet)).kind).toBe("case");
  });

  it("charges more for a claw once fifty have been hung", () => {
    expect(curveFee(49)).toBe(UNIT);
    expect(curveFee(50)).toBe(1_100_000n);
    expect(curveFee(99)).toBe(6n * UNIT);
  });
});
