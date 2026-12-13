import { describe, expect, it } from "vitest";
import { fundingFor } from "./funding";

describe("funding an account for fees", () => {
  it("sends very little while fees are tiny", () => {
    expect(fundingFor(32n)).toEqual({ min: 10_000_000_000_000n, amount: 50_000_000_000_000n });
  });

  it("follows the fee as it rises, and stops at a ceiling", () => {
    expect(fundingFor(100_000_000n).min).toBe(800_000_000_000_000n);
    expect(fundingFor(50_000_000_000n)).toEqual({ min: 5_000_000_000_000_000n, amount: 25_000_000_000_000_000n });
  });
});
