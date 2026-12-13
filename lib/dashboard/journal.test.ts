import { describe, expect, it } from "vitest";
import { memoryStore } from "../guest/storage";
import { journalMatches, mergeMatches, writeResult } from "./journal";
import { summarize } from "./record";

describe("the match journal", () => {
  it("keeps each account's results, once each", () => {
    const store = memoryStore();
    writeResult(store, 7n, 1n, "you", 5);
    writeResult(store, 7n, 1n, "you", 5);
    writeResult(store, 7n, 2n, "opponent", 4);
    writeResult(store, 7n, 3n, "draw", 0);
    writeResult(store, 8n, 4n, "you", 1);
    expect(summarize(journalMatches(store, 7n), 7n)).toMatchObject({ played: 3, wins: 1, losses: 1, draws: 1 });
  });

  it("fills in what the node has forgotten or not yet seen", () => {
    const store = memoryStore();
    writeResult(store, 7n, 2n, "you", 3);
    const node = [{ matchId: 2n, settled: null }];
    expect(summarize(mergeMatches(node, journalMatches(store, 7n)), 7n)).toMatchObject({ played: 1, wins: 1 });
  });
});
