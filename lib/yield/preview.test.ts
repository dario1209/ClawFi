import { describe, expect, it } from "vitest";
import { createPreviewYield } from "./preview";
import { priceOf, UNIT } from "./types";

const quiet = () => undefined;

/** A preview whose clock the test moves, with every random draw in the middle of its range. */
function preview() {
  let time = 1_000_000;
  const source = createPreviewYield({ now: () => time, random: () => 0.5, stepMs: 0 });
  return { source, pass: (ms: number) => (time += ms) };
}

describe("the preview machine", () => {
  it("starts with rivals whose offers stay hidden, and bears to try for", async () => {
    const seen = await preview().source.load();
    expect(seen.slots.filter(Boolean)).toHaveLength(4);
    expect(seen.bears.filter(Boolean)).toHaveLength(3);
    for (const claw of seen.slots.filter(Boolean)) expect(claw!.percent).toBeUndefined();
  });

  it("lets a high enough claw catch, pay its own price, and see the bear through to the shelf", async () => {
    const { source, pass } = preview();
    await source.setClaw(3, 90, 800n * UNIT, quiet);
    let seen = await source.load();
    const claw = seen.slots.find((c) => c?.mine)!;
    const bear = seen.bears.find(Boolean)!;
    const outcome = await source.tryBear(bear.id, claw.id, quiet);
    expect(outcome).toEqual({ kind: "caught", color: bear.color, paid: priceOf(bear.worth, 90) });

    await source.patch(bear.id);
    await expect(source.collect(bear.id)).rejects.toThrow("still locked");
    pass(60_000);
    await source.collect(bear.id);
    seen = await source.load();
    expect(seen.caught[0].state).toBe("collected");
    expect(seen.money! > 1_000n * UNIT).toBe(true);
    expect(await source.record()).toEqual([{ percent: 90, caught: true }]);
  });

  it("gives one try per bear", async () => {
    const { source } = preview();
    await source.setClaw(3, 10, 500n * UNIT, quiet);
    const seen = await source.load();
    const claw = seen.slots.find((c) => c?.mine)!;
    const bear = seen.bears.find(Boolean)!;
    expect((await source.tryBear(bear.id, claw.id, quiet)).kind).toBe("missed");
    await expect(source.tryBear(bear.id, claw.id, quiet)).rejects.toThrow("had your try");
  });

  it("brings a new bear to a waiting claw, and tells of it once", async () => {
    const { source, pass } = preview();
    await source.setClaw(3, 100, 900n * UNIT, quiet);
    await source.load();
    expect(await source.visits()).toEqual([]);
    pass(20_000);
    await source.load();
    const [visit] = await source.visits();
    expect([visit.lunged, visit.caught]).toEqual([true, true]);
    expect(await source.visits()).toEqual([]);
  });

  it("sells a player's position to the best rival claw", async () => {
    const outcome = await preview().source.sell("edge", 40, quiet);
    expect(outcome.kind).toBe("sold");
  });
});
