import { Wallet } from "ethers";
import type { KeyValueStore } from "./storage";

export const GUEST_KEY = "clawfi.guest.v1";
export const GUEST_KEY_UNREADABLE = `${GUEST_KEY}.unreadable`;
export const GUEST_AGENT_KEY = `${GUEST_KEY}.agent`;

/**
 * The guest account: a key made in the player's browser the first time they play, then reused.
 * It never leaves the browser, so play needs no prompts. Clearing browser data loses the account,
 * which the spec accepts on the test network (see the risk table).
 *
 * A stored value that cannot be read as a key is kept under a separate name instead of being
 * overwritten, so it can still be recovered by hand.
 */
export function loadOrCreateGuest(store: KeyValueStore): { wallet: Wallet; created: boolean } {
  const stored = store.get(GUEST_KEY);
  if (stored !== null) {
    try {
      return { wallet: new Wallet(stored), created: false };
    } catch {
      store.set(GUEST_KEY_UNREADABLE, stored);
      store.remove(GUEST_AGENT_KEY);
    }
  }
  const wallet = Wallet.createRandom();
  store.set(GUEST_KEY, wallet.privateKey);
  store.remove(GUEST_AGENT_KEY);
  return { wallet: new Wallet(wallet.privateKey), created: true };
}
