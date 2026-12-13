import { describe, expect, it } from "vitest";
import { memoryStore } from "./storage";
import { GUEST_AGENT_KEY, GUEST_KEY, GUEST_KEY_UNREADABLE, loadOrCreateGuest } from "./wallet";

describe("loadOrCreateGuest", () => {
  it("creates a key the first time and saves it", () => {
    const store = memoryStore();
    const { wallet, created } = loadOrCreateGuest(store);
    expect(created).toBe(true);
    expect(store.get(GUEST_KEY)).toBe(wallet.privateKey);
  });

  it("returns the same account on every later visit", () => {
    const store = memoryStore();
    const first = loadOrCreateGuest(store);
    const second = loadOrCreateGuest(store);
    expect(second.created).toBe(false);
    expect(second.wallet.address).toBe(first.wallet.address);
  });

  it("makes a different account for each browser", () => {
    expect(loadOrCreateGuest(memoryStore()).wallet.address).not.toBe(loadOrCreateGuest(memoryStore()).wallet.address);
  });

  it("keeps an unreadable value for recovery instead of overwriting it, and forgets the old agent", () => {
    const store = memoryStore({ [GUEST_KEY]: "garbage", [GUEST_AGENT_KEY]: "7" });
    const { wallet, created } = loadOrCreateGuest(store);
    expect(created).toBe(true);
    expect(store.get(GUEST_KEY_UNREADABLE)).toBe("garbage");
    expect(store.get(GUEST_KEY)).toBe(wallet.privateKey);
    expect(store.get(GUEST_AGENT_KEY)).toBeNull();
  });
});
