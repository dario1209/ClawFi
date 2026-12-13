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

/** Encrypted values ready to send to the arena, bound to the arena and one sender. */
export type Sealed = { handles: string[]; proof: string };

export type Revealed = { outcome: number; capturedSlot: number; encoded: string; proof: string };

async function seal(input: EncryptedInput): Promise<Sealed> {
  const { handles, inputProof } = await input.encrypt();
  return { handles: handles.map((handle) => hexlify(handle)), proof: hexlify(inputProof) };
}

export function sealWager(relayer: Relayer, arena: string, sender: string, amount: bigint): Promise<Sealed> {
  const input = relayer.createEncryptedInput(arena, sender);
  input.add64(amount);
  return seal(input);
}

/** The order is the one `commitMove` takes: slot, grip, precision. */
export function sealMove(relayer: Relayer, arena: string, sender: string, move: Move): Promise<Sealed> {
  const input = relayer.createEncryptedInput(arena, sender);
  input.add8(move.slot);
  input.add8(move.grip);
  input.add8(move.precision);
  return seal(input);
}

/** Asks for the two public values of a settled match, with the proof the arena checks before paying out. */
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
