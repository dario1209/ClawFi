import { describe, expect, it } from "vitest";
import { isValidMove } from "../game/rules";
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
