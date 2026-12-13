import { getBytes, hexlify, sha256, Wallet } from "ethers";
import type { KeyValueStore } from "./storage";
import { GUEST_AGENT_KEY, GUEST_KEY } from "./wallet";

/**
 * The save code: a player's account written so a person can copy it to another device. It is the account itself,
 * so whoever has it can play with its coins, and the screen says so. Letters that look alike are left out, and a
 * short checksum catches typing mistakes.
 */
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const KEY_BYTES = 32;
const CHECK_BYTES = 3;
const PREFIX = "CLAW";
const PREVIOUS_KEY = `${GUEST_KEY}.previous`;

const checksum = (key: Uint8Array) => getBytes(sha256(key)).slice(0, CHECK_BYTES);

export function toSaveCode(privateKey: string): string {
  const key = getBytes(privateKey);
  let bits = 0n;
  for (const byte of [...key, ...checksum(key)]) bits = (bits << 8n) | BigInt(byte);
  let text = "";
  for (let i = 0; i < ((KEY_BYTES + CHECK_BYTES) * 8) / 5; i++) {
    text = ALPHABET[Number(bits & 31n)] + text;
    bits >>= 5n;
  }
  return `${PREFIX}-${text.match(/.{4}/g)!.join("-")}`;
}

/** The account a save code stands for, or null when the code is not a whole, correctly typed one. */
export function fromSaveCode(code: string): string | null {
  let text = code.toUpperCase().replace(/[\s-]/g, "");
  if (text.startsWith(PREFIX)) text = text.slice(PREFIX.length);
  text = text.replace(/O/g, "0").replace(/[IL]/g, "1");
  if (text.length !== ((KEY_BYTES + CHECK_BYTES) * 8) / 5) return null;

  let bits = 0n;
  for (const letter of text) {
    const value = ALPHABET.indexOf(letter);
    if (value < 0) return null;
    bits = (bits << 5n) | BigInt(value);
  }
  const bytes = new Uint8Array(KEY_BYTES + CHECK_BYTES);
  for (let i = bytes.length - 1; i >= 0; i--) {
    bytes[i] = Number(bits & 255n);
    bits >>= 8n;
  }
  const key = bytes.slice(0, KEY_BYTES);
  if (hexlify(checksum(key)) !== hexlify(bytes.slice(KEY_BYTES))) return null;
  try {
    return new Wallet(hexlify(key)).privateKey;
  } catch {
    return null;
  }
}

/** Switches this browser to the account in the code. The one it replaces is kept aside, not thrown away. */
export function restoreFromCode(store: KeyValueStore, code: string): boolean {
  const key = fromSaveCode(code);
  if (key === null) return false;
  const current = store.get(GUEST_KEY);
  if (current !== null && current !== key) store.set(PREVIOUS_KEY, current);
  store.set(GUEST_KEY, key);
  store.remove(GUEST_AGENT_KEY);
  return true;
}
