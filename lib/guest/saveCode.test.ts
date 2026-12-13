import { Wallet } from "ethers";
import { describe, expect, it } from "vitest";
import { fromSaveCode, restoreFromCode, toSaveCode } from "./saveCode";
import { memoryStore } from "./storage";
import { GUEST_AGENT_KEY, GUEST_KEY, loadOrCreateGuest } from "./wallet";

const key = Wallet.createRandom().privateKey;

describe("the save code", () => {
  it("brings back the same account, however it is typed", () => {
    const code = toSaveCode(key);
    expect(code).toMatch(/^CLAW(-[0-9A-Z]{4}){14}$/);
    expect(fromSaveCode(code)).toBe(key);
    expect(fromSaveCode(` ${code.toLowerCase().replaceAll("-", " ")} `)).toBe(key);
  });

  it("refuses a code with a mistake in it", () => {
    const code = toSaveCode(key);
    const last = code.at(-1) === "2" ? "3" : "2";
    expect(fromSaveCode(code.slice(0, -1) + last)).toBeNull();
    expect(fromSaveCode(code.slice(0, -5))).toBeNull();
    expect(fromSaveCode("hello")).toBeNull();
  });

  it("switches the browser to the saved account and keeps the old one aside", () => {
    const store = memoryStore();
    const old = loadOrCreateGuest(store).wallet.privateKey;
    store.set(GUEST_AGENT_KEY, "7");

    expect(restoreFromCode(store, "nonsense")).toBe(false);
    expect(store.get(GUEST_KEY)).toBe(old);

    expect(restoreFromCode(store, toSaveCode(key))).toBe(true);
    expect(loadOrCreateGuest(store).wallet.privateKey).toBe(key);
    expect(store.get(GUEST_AGENT_KEY)).toBeNull();
    expect(store.get(`${GUEST_KEY}.previous`)).toBe(old);
  });
});
