import { describe, expect, it } from "vitest";
import { readFresh } from "./arena";

describe("reading from a node that may lag", () => {
  it("tries again after a failed or empty read", async () => {
    const answers = [new Error("unknown match"), "", "ready"];
    const read = async () => {
      const next = answers.shift()!;
      if (next instanceof Error) throw next;
      return next;
    };
    await expect(readFresh(read, (value) => value !== "", 1)).resolves.toBe("ready");
  });

  it("gives up in the end", async () => {
    let calls = 0;
    const read = async () => {
      calls++;
      throw new Error("unknown match");
    };
    await expect(readFresh(read, () => true, 1)).rejects.toThrow("unknown match");
    expect(calls).toBe(10);
  });
});
