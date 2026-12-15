/** The steps of a Blind Claw match, shared by a player's browser and the server's computer player. */
import { Contract, hexlify, ZeroHash, type ContractRunner, type ContractTransactionResponse, type Signer } from "ethers";
import { BLIND_CLAW_ABI, WRAPPER_ABI } from "../chain/abi";
import { plainName } from "../faucet/chain";
import { readFresh, send } from "../match/arena";
import type { Relayer, Sealed } from "../match/relayer";
import { allowArena } from "../match/tokens";
import type { Split } from "./rules";

export const STATUS = { Open: 1, Resolving: 2, Settled: 3, Cancelled: 4 } as const;

export type Token = { index: number; address: string; name: string; entry: bigint };

export type Info = {
  ownerA: string;
  ownerB: string;
  token: number;
  status: number;
  /** Seconds. */
  deadline: number;
  takenA: number;
  takenB: number;
};

/** An account that can play, and the machine it plays. */
export type Seat = {
  machine: string;
  address: string;
  signer: Signer;
  relayer: () => Promise<Relayer>;
};

const contractAt = (machine: string, runner: ContractRunner) => new Contract(machine, BLIND_CLAW_ABI, runner);

export async function readTokens(machine: string, runner: ContractRunner): Promise<Token[]> {
  const [addresses, entries] = (await contractAt(machine, runner).tokens()) as [string[], bigint[]];
  return Promise.all(
    [...addresses].map(async (address, index) => ({
      index,
      address,
      name: plainName((await new Contract(address, WRAPPER_ABI, runner).symbol()) as string),
      entry: entries[index],
    })),
  );
}

export async function readInfo(machine: string, runner: ContractRunner, matchId: bigint): Promise<Info> {
  const found = await readFresh(() => contractAt(machine, runner).matchInfo(matchId));
  return {
    ownerA: found.ownerA as string,
    ownerB: found.ownerB as string,
    token: Number(found.token),
    status: Number(found.status),
    deadline: Number(found.deadline),
    takenA: Number(found.takenA),
    takenB: Number(found.takenB),
  };
}

export const waitingSplits = async (machine: string, runner: ContractRunner, token: number): Promise<bigint[]> => [
  ...((await contractAt(machine, runner).openMatches(token)) as bigint[]),
];

export const matchesOf = async (machine: string, runner: ContractRunner, player: string): Promise<bigint[]> => [
  ...((await contractAt(machine, runner).matchesOf(player)) as bigint[]),
];

/** Lets the machine take an account's entries in a token, if it cannot already. */
export const allowMachine = (seat: Seat, token: Token) =>
  allowArena(seat.signer, token.address, seat.address, seat.machine);

/** Seals five grips under one proof, bound to the machine and the sender. */
export async function sealSplit(seat: Seat, split: Split): Promise<Sealed> {
  const input = (await seat.relayer()).createEncryptedInput(seat.machine, seat.address);
  for (const grip of split) input.add8(grip);
  const { handles, inputProof } = await input.encrypt();
  return { handles: handles.map((handle) => hexlify(handle)), proof: hexlify(inputProof) };
}

export async function postSplit(seat: Seat, token: number, { handles, proof }: Sealed): Promise<bigint> {
  const machine = contractAt(seat.machine, seat.signer);
  const receipt = await send(seat.signer, () => machine.open(token, handles, proof));
  for (const log of receipt.logs) {
    const parsed = machine.interface.parseLog(log);
    if (parsed?.name === "Opened") return parsed.args[0] as bigint;
  }
  throw new Error("The split was posted but its number was not in the receipt");
}

/** Someone else answered first. */
export class Taken extends Error {
  constructor() {
    super("Someone else got there first");
    this.name = "Taken";
  }
}

export async function answerSplit(seat: Seat, matchId: bigint, { handles, proof }: Sealed): Promise<void> {
  const machine = contractAt(seat.machine, seat.signer);
  const waiting = async () => (await readInfo(seat.machine, seat.signer, matchId)).status === STATUS.Open;
  try {
    await send(seat.signer, () => machine.answer(matchId, handles, proof), waiting);
  } catch (error) {
    if (!(await waiting().catch(() => true))) throw new Taken();
    // A node a block behind can still show the split as open after another answer got in, so look once more.
    await new Promise((resolve) => setTimeout(resolve, 1500));
    if (!(await waiting().catch(() => true))) throw new Taken();
    throw error;
  }
}

/** Pays out an answered match with the network's signed result. Does nothing if someone already has. */
export async function finishMatch(seat: Seat, matchId: bigint): Promise<void> {
  const machine = contractAt(seat.machine, seat.signer);
  const resolving = async () => (await readInfo(seat.machine, seat.signer, matchId)).status === STATUS.Resolving;
  if (!(await resolving())) return;
  // A node a block behind returns empty handles for an answered match, so they are read again until they are set.
  const handles = await readFresh(
    () => machine.takenHandles(matchId),
    (found) => found.takenA !== ZeroHash && found.takenB !== ZeroHash,
  );
  const result = await (await seat.relayer()).publicDecrypt([handles.takenA as string, handles.takenB as string]);
  try {
    await send(
      seat.signer,
      () => machine.finalize(matchId, result.abiEncodedClearValues, result.decryptionProof),
      resolving,
    );
  } catch (error) {
    if (await resolving().catch(() => true)) throw error;
  }
}

export async function cancelMatch(seat: Seat, matchId: bigint): Promise<void> {
  const machine = contractAt(seat.machine, seat.signer);
  await send(seat.signer, () => machine.cancel(matchId) as Promise<ContractTransactionResponse>);
}
