import { describe, expect, it } from "vitest";
import { plainName } from "./chain";

describe("token names", () => {
  it("reads the way a player would say them", () => {
    expect(["cZAMAMock", "cUSDCMock", "cUSDTMock", "cWETHMock", "cfPRIZE"].map(plainName)).toEqual([
      "ZAMA",
      "USDC",
      "USDT",
      "WETH",
      "cfPRIZE",
    ]);
  });
});
