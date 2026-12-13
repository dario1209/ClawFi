import { hexlify } from "ethers";
import type { Move } from "../game/rules";

type EncryptedInput = {
  add8(value: number): unknown;
  add64(value: bigint): unknown;
  encrypt(): Promise<{ handles: Uint8Array[]; inputProof: Uint8Array }>;
};

/** The part of Zama's relayer SDK a match needs. The browser and server builds both have this shape. */
export type Relayer = {
  createEncryptedInput(contract: string, user: string): EncryptedInput;
  publicDecrypt(handles: string[]): Promise<{
    clearValues: Readonly<Record<string, unknown>>;
    abiEncodedClearValues: string;
    decryptionProof: string;
  }>;
};

/** Encrypted values ready to send, covered by one proof and bound to one contract and one sender. */
export type Sealed = { handles: string[]; proof: string };

export type Revealed = { outcome: number; capturedSlot: number; encoded: string; proof: string };

async function seal(input: EncryptedInput): Promise<Sealed> {
  const { handles, inputProof } = await input.encrypt();
  return { handles: handles.map((handle) => hexlify(handle)), proof: hexlify(inputProof) };
}

/**
 * A move, and on a Wager machine the stake with it. The arena takes them in this order: wager (when there is one),
 * slot, grip, precision.
 */
export function sealEntry(
  relayer: Relayer,
  arena: string,
  sender: string,
  move: Move,
  wager?: bigint,
): Promise<Sealed> {
  const input = relayer.createEncryptedInput(arena, sender);
  if (wager !== undefined) input.add64(wager);
  input.add8(move.slot);
  input.add8(move.grip);
  input.add8(move.precision);
  return seal(input);
}

/** A single private amount, such as a prize being stocked. */
export function sealAmount(relayer: Relayer, contract: string, sender: string, amount: bigint): Promise<Sealed> {
  const input = relayer.createEncryptedInput(contract, sender);
  input.add64(amount);
  return seal(input);
}

/** Autoplay settings, in the order `setAutoplay` takes them: per match, total, style. */
export function sealAutoplay(
  relayer: Relayer,
  arena: string,
  owner: string,
  perMatch: bigint,
  budget: bigint,
  style: number,
): Promise<Sealed> {
  const input = relayer.createEncryptedInput(arena, owner);
  input.add64(perMatch);
  input.add64(budget);
  input.add8(style);
  return seal(input);
}

/** Asks for the two public values of an answered match, with the proof the arena checks before paying out. */
export async function reveal(relayer: Relayer, outcome: string, capturedSlot: string): Promise<Revealed> {
  const result = await relayer.publicDecrypt([outcome, capturedSlot]);
  const clear = (handle: string): number => {
    const value = result.clearValues[handle];
    if (typeof value !== "bigint" && typeof value !== "number") throw new Error("The result came back incomplete");
    return Number(value);
  };
  return {
    outcome: clear(outcome),
    capturedSlot: clear(capturedSlot),
    encoded: result.abiEncodedClearValues,
    proof: result.decryptionProof,
  };
}
