/**
 * What a Wager match can be played with. The arena lists the tokens, CLAW first, and every one of them counts in
 * millionths. CLAW lets the arena move it from the start. Any other needs the owner's permission once.
 */
import { Contract, type Signer } from "ethers";
import { ARENA_ABI, COIN_ABI, WRAPPER_ABI } from "../chain/abi";
import { plainName } from "../faucet/chain";
import { send } from "./arena";

export type StakeToken = {
  /** Its position in the arena's list, which is how a match names it. */
  index: number;
  address: string;
  name: string;
};

export const TOKEN_UNIT = 1_000_000n;

/** The amounts a player can wager. The house always puts up the largest, so each is matched in full. */
export const wagerOptions = (name: string): readonly number[] => (name === "WETH" ? [0.05, 0.1, 0.25] : [5, 10, 25]);

/** A wager in the token's smallest units. */
export const toUnits = (amount: number) => BigInt(Math.round(amount * Number(TOKEN_UNIT)));

export async function readStakeTokens(arena: string, runner: Signer["provider"] | Signer): Promise<StakeToken[]> {
  const addresses = [...((await new Contract(arena, ARENA_ABI, runner).tokens()) as string[])];
  return Promise.all(
    addresses.map(async (address, index) => ({
      index,
      address,
      name: plainName((await new Contract(address, WRAPPER_ABI, runner).symbol()) as string),
    })),
  );
}

/** How long the arena may move a token before it has to be allowed again, in seconds. */
const ALLOW_FOR = 90 * 24 * 60 * 60;

/** Lets the arena move `owner`'s wagers in a token, if it cannot already. */
export async function allowArena(signer: Signer, token: string, owner: string, arena: string): Promise<void> {
  const contract = new Contract(token, COIN_ABI, signer);
  if (await contract.isOperator(owner, arena)) return;
  await send(signer, () => contract.setOperator(arena, Math.floor(Date.now() / 1000) + ALLOW_FOR));
}
