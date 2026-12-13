import type { Wallet } from "ethers";

type Keypair = { publicKey: string; privateKey: string };

/** The part of the relayer SDK that lets an account read its own private values. */
export type PrivateReader = {
  generateKeypair(): Keypair | Promise<Keypair>;
  createEIP712(publicKey: string, contracts: string[], startTimestamp: number, durationDays: number): unknown;
  userDecrypt(
    handles: { handle: string; contractAddress: string }[],
    privateKey: string,
    publicKey: string,
    signature: string,
    contracts: string[],
    user: string,
    startTimestamp: number,
    durationDays: number,
  ): Promise<{ readonly [handle: string]: unknown }>;
};

type TypedData = {
  domain: Parameters<Wallet["signTypedData"]>[0];
  types: { [name: string]: { name: string; type: string }[] };
  message: { [name: string]: unknown };
};

/**
 * Reads private values that the account has been granted, all held by one contract. The account signs, without any
 * prompt, a one-day permission to read them.
 */
export async function readPrivate(
  relayer: PrivateReader,
  wallet: Wallet,
  contract: string,
  handles: string[],
): Promise<bigint[]> {
  const keys = await relayer.generateKeypair();
  const start = Math.floor(Date.now() / 1000);
  const request = (await relayer.createEIP712(keys.publicKey, [contract], start, 1)) as TypedData;
  const types = Object.fromEntries(Object.entries(request.types).filter(([name]) => name !== "EIP712Domain"));
  const signature = await wallet.signTypedData(request.domain, types, request.message);

  const values = await relayer.userDecrypt(
    handles.map((handle) => ({ handle, contractAddress: contract })),
    keys.privateKey,
    keys.publicKey,
    signature.replace("0x", ""),
    [contract],
    wallet.address,
    start,
    1,
  );
  return handles.map((handle) => {
    const value = values[handle];
    if (typeof value !== "bigint") throw new Error("A private value could not be read");
    return value;
  });
}
