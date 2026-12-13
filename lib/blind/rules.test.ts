import { describe, expect, it } from "vitest";
import { computerSplit, MIX } from "./computer";
import { isValidSplit, judge, prizeOf, setGrip, spent, takesFrom, winnerOf, type Split } from "./rules";

const UNIT = 1_000_000n;

describe("Blind Claw rules", () => {
  it("gives each bear to the bigger grip, and the match to whoever takes more", () => {
    const takes = judge([34, 33, 33, 0, 0], [20, 20, 20, 20, 20]);
    expect(takes).toEqual(["you", "you", "you", "rival", "rival"]);
    expect(winnerOf(takes)).toBe("you");
    expect(winnerOf(judge([20, 20, 20, 20, 20], [20, 20, 20, 20, 20]))).toBe("level");
  });

  it("counts a split over the budget as no grip", () => {
    expect(winnerOf(judge([100, 100, 100, 0, 0], [1, 1, 1, 0, 0]))).toBe("rival");
  });

  it("never lets a bear take more grip than is left", () => {
    const split: Split = [40, 40, 0, 0, 0];
    expect(setGrip(split, 2, 90)).toEqual([40, 40, 20, 0, 0]);
    expect(setGrip(split, 0, 100)).toEqual([60, 40, 0, 0, 0]);
    expect(setGrip(split, 0, -5)).toEqual([0, 40, 0, 0, 0]);
    expect(setGrip(split, 0, Number.NaN)).toEqual([0, 40, 0, 0, 0]);
  });

  it("reads the machine's bitmasks from either side", () => {
    expect(takesFrom(0b00011, 0b01100)).toEqual(["you", "you", "rival", "rival", "none"]);
  });

  it("pays both entries less a twentieth", () => {
    expect(prizeOf(10n * UNIT)).toBe(19n * UNIT);
  });

  it("has the computer always spend exactly its budget", () => {
    for (let i = 0; i < 500; i++) {
      const split = computerSplit();
      expect(isValidSplit(split)).toBe(true);
      expect(spent(split)).toBe(100);
    }
  });

  it("gives no split a profit against the computer once the fee is paid", () => {
    const orders = permutations([0, 1, 2, 3, 4]);
    const total = MIX.reduce((sum, [weight]) => sum + weight, 0);
    /** Average gain per match, in entries: a win pays 0.9 and a loss costs 1. */
    const gain = (split: Split) => {
      let sum = 0;
      for (const [weight, ...grips] of MIX) {
        for (const order of orders) {
          let ahead = 0;
          for (let i = 0; i < 5; i++) ahead += Math.sign(split[i] - grips[order[i]]);
          sum += weight * (ahead > 0 ? 0.9 : ahead < 0 ? -1 : 0);
        }
      }
      return sum / total / orders.length;
    };
    const likely: Split[] = [
      [20, 20, 20, 20, 20],
      [34, 33, 33, 0, 0],
      [25, 25, 25, 25, 0],
      [37, 22, 22, 12, 7],
      [35, 35, 10, 10, 10],
    ];
    // Every way of sharing the grip in steps of five, strongest first.
    for (let a = 20; a <= 100; a += 5)
      for (let b = 0; b <= Math.min(a, 100 - a); b += 5)
        for (let c = 0; c <= Math.min(b, 100 - a - b); c += 5)
          for (let d = 0; d <= Math.min(c, 100 - a - b - c); d += 5)
            if (100 - a - b - c - d <= d) likely.push([a, b, c, d, 100 - a - b - c - d]);
    expect(Math.max(...likely.map(gain))).toBeLessThan(0);
  });
});

function permutations(items: number[]): number[][] {
  if (items.length < 2) return [items];
  return items.flatMap((item, i) => permutations(items.filter((_, j) => j !== i)).map((rest) => [item, ...rest]));
}
