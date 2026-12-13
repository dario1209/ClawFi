import { Contract, isAddress, ZeroHash, type ContractRunner, type Signer, type Wallet } from "ethers";
import { COIN_ABI, FAUCET_ABI, WRAPPER_ABI } from "../chain/abi";
import { readPrivateValues, type PrivateReader } from "../chain/private";
import { send } from "../match/arena";

export type FaucetToken = {
  /** The confidential token's address. */
  address: string;
  name: string;
  /** How many one visit to the faucet gives. */
  gives: number;
  /** Base units per whole token. */
  unit: bigint;
};

/** A token's everyday name: "cUSDCMock" is just USDC to a player. */
export const plainName = (symbol: string) => symbol.replace(/^c(?=[A-Z])/, "").replace(/Mock$/, "");

/** CLAW first, then every token the faucet serves. */
export async function readTokens(faucet: string, coin: string, runner: ContractRunner): Promise<FaucetToken[]> {
  const contract = new Contract(faucet, FAUCET_ABI, runner);
  const served = await Promise.all(
    [...((await contract.wrappers()) as string[])].map(async (address) => {
      const token = new Contract(address, WRAPPER_ABI, runner);
      const [symbol, decimals, rate, amount] = await Promise.all([
        token.symbol() as Promise<string>,
        token.decimals() as Promise<bigint>,
        token.rate() as Promise<bigint>,
        contract.amountOf(address) as Promise<bigint>,
      ]);
      const unit = 10n ** decimals;
      return { address, name: plainName(symbol), gives: Number(amount / rate / unit), unit };
    }),
  );
  return [{ address: coin, name: "CLAW", gives: 1000, unit: 1_000_000n }, ...served];
}

/** The account's own balance of each token, in base units, in the order given. Only its owner can read them. */
export async function readBalances(
  relayer: PrivateReader,
  wallet: Wallet,
  runner: ContractRunner,
  tokens: { address: string }[],
): Promise<bigint[]> {
  const handles = await Promise.all(
    tokens.map(async ({ address }) => {
      const token = new Contract(address, COIN_ABI, runner);
      return (await token.confidentialBalanceOf(wallet.address)) as string;
    }),
  );
  const held = tokens.map((token, i) => ({ handle: handles[i], contractAddress: token.address }));
  const wanted = held.filter(({ handle }) => handle !== ZeroHash);
  const values = wanted.length === 0 ? [] : await readPrivateValues(relayer, wallet, wanted);
  return held.map(({ handle }) => (handle === ZeroHash ? 0n : values[wanted.findIndex((w) => w.handle === handle)]));
}

/** Asks the faucet to give `to` its tokens. */
export async function drip(faucet: string, signer: Signer, to: string): Promise<void> {
  if (!isAddress(to)) throw new Error("That is not an account address");
  const contract = new Contract(faucet, FAUCET_ABI, signer);
  await send(signer, () => contract.drip(to));
}
