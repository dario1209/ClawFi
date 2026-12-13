import { Contract, parseUnits, type ContractRunner, type ContractTransactionResponse } from "ethers";
import { VAULT_ABI } from "../chain/abi";
import { send } from "../match/arena";
import { sealAmount, type Relayer } from "../match/relayer";

/** Prize behind each bear, slot 1 to 5, in whole prize shares. */
export const PRIZES = ["100", "200", "300", "400", "500"];
const DECIMALS = 6;
const OPERATOR_SECONDS = 365 * 24 * 60 * 60;

const TOKEN_ABI = [
  "function underlying() view returns (address)",
  "function wrap(address to, uint256 amount)",
  "function isOperator(address holder, address spender) view returns (bool)",
  "function setOperator(address operator, uint48 until)",
  "function asset() view returns (address)",
  "function mint(address to, uint256 amount)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function deposit(uint256 assets, address receiver) returns (uint256)",
];

/** The bears that need prize shares: empty ones first, then those with nothing in reserve. */
export function slotsToStock(stocked: readonly boolean[], reserved: readonly boolean[]): number[] {
  const slots = [1, 2, 3, 4, 5];
  return [...slots.filter((s) => !stocked[s - 1]), ...slots.filter((s) => stocked[s - 1] && !reserved[s - 1])];
}

export type SponsorDeps = {
  runner: ContractRunner;
  /** The depositor's address. */
  address: string;
  vaultAddress: string;
  relayer: Relayer;
  machineId: number;
};

/**
 * Keeps the Sponsored machine stocked, with one position behind each bear and one in reserve. The prizes are test
 * assets: it mints them, turns them into vault shares, wraps them as the private prize token and lets the vault
 * take them. Returns the slots it stocked.
 */
export async function restockSponsor(deps: SponsorDeps): Promise<number[]> {
  const { runner, address, machineId } = deps;
  const vault = new Contract(deps.vaultAddress, VAULT_ABI, runner);
  const [stocked, reserved] = await Promise.all([vault.stockedSlots(machineId), vault.reservedSlots(machineId)]);
  const slots = slotsToStock(stocked as boolean[], reserved as boolean[]);
  if (slots.length === 0) return [];

  const prize = new Contract((await vault.prizeToken()) as string, TOKEN_ABI, runner);
  const shares = new Contract((await prize.underlying()) as string, TOKEN_ABI, runner);
  const asset = new Contract((await shares.asset()) as string, TOKEN_ABI, runner);
  const run = (submit: () => Promise<ContractTransactionResponse>) => send(runner, submit);

  const amounts = slots.map((slot) => parseUnits(PRIZES[slot - 1], DECIMALS));
  const total = amounts.reduce((sum, amount) => sum + amount, 0n);
  await run(() => asset.mint(address, total));
  await run(() => asset.approve(shares.target, total));
  await run(() => shares.deposit(total, address));
  await run(() => shares.approve(prize.target, total));
  await run(() => prize.wrap(address, total));
  if (!(await prize.isOperator(address, deps.vaultAddress))) {
    await run(() => prize.setOperator(deps.vaultAddress, Math.floor(Date.now() / 1000) + OPERATOR_SECONDS));
  }

  for (const [i, slot] of slots.entries()) {
    const sealed = await sealAmount(deps.relayer, deps.vaultAddress, address, amounts[i]);
    await run(() => vault.stock(machineId, slot, sealed.handles[0], sealed.proof));
  }
  return slots;
}
