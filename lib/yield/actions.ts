/** The steps the machine takes, shared by a player's browser and the server that keeps the machine supplied. */
import {
  Contract,
  hexlify,
  MaxUint256,
  type ContractRunner,
  type ContractTransactionResponse,
  type Signer,
} from "ethers";
import { ADAPTER_ABI, CATCHER_ABI, LOAN_ABI, MONEY_ABI, TEST_TOKEN_ABI } from "../chain/abi";
import { readFresh, send } from "../match/arena";
import type { Relayer, Sealed } from "../match/relayer";
import { TEST_LOCK_SECONDS, type Offer, type Risk } from "./types";

/** The addresses that make up one machine, all read from the machine itself. */
export type Parts = {
  catcher: string;
  money: string;
  dollars: string;
  adapter: string;
  loans: string;
  asset: string;
  clawFee: bigint;
};

export async function readParts(catcher: string, runner: ContractRunner): Promise<Parts> {
  const machine = new Contract(catcher, CATCHER_ABI, runner);
  const [money, dollars, types, clawFee] = await Promise.all([
    machine.money() as Promise<string>,
    machine.feeToken() as Promise<string>,
    machine.positionTypes() as Promise<{ adapter: string }[]>,
    machine.clawFee() as Promise<bigint>,
  ]);
  const adapter = types[0].adapter;
  const loans = (await new Contract(adapter, ADAPTER_ABI, runner).loans()) as string;
  const asset = (await new Contract(loans, LOAN_ABI, runner).collateralToken()) as string;
  return { catcher, money, dollars, adapter, loans, asset, clawFee };
}

export function contracts(parts: Parts, runner: ContractRunner) {
  return {
    catcher: new Contract(parts.catcher, CATCHER_ABI, runner),
    money: new Contract(parts.money, MONEY_ABI, runner),
    dollars: new Contract(parts.dollars, TEST_TOKEN_ABI, runner),
    adapter: new Contract(parts.adapter, ADAPTER_ABI, runner),
    loans: new Contract(parts.loans, LOAN_ABI, runner),
    asset: new Contract(parts.asset, TEST_TOKEN_ABI, runner),
  };
}

/** An account that can send, and what it needs to use the machine. */
export type Actor = {
  address: string;
  signer: Signer;
  parts: Parts;
  relayer: () => Promise<Relayer>;
};

/**
 * Sends steps together, so they land in one block, and waits for all of them. A step that depends on another one in
 * the same batch needs its own gas limit, because it cannot be estimated before the first has landed.
 */
async function together(signer: Signer, steps: (() => Promise<ContractTransactionResponse>)[]): Promise<void> {
  // Submitted one after another so each takes its own place in line, then confirmed side by side.
  const sent: ContractTransactionResponse[] = [];
  for (const step of steps) sent.push(await step());
  await Promise.all(
    sent.map(async (response) => {
      if (!(await response.wait())) throw new Error("A step was not confirmed");
    }),
  );
}

const ALLOW_SECONDS = 90 * 24 * 60 * 60;

/** The permissions the machine needs from an account. Only what is missing is sent. */
export async function allowMachine(actor: Actor): Promise<void> {
  const { address, parts, signer } = actor;
  const c = contracts(parts, signer);
  const [operator, feeAllowance, repayAllowance, assetAllowance, wrapAllowance, positions] = await Promise.all([
    c.money.isOperator(address, parts.catcher) as Promise<boolean>,
    c.dollars.allowance(address, parts.catcher) as Promise<bigint>,
    c.dollars.allowance(address, parts.loans) as Promise<bigint>,
    c.asset.allowance(address, parts.loans) as Promise<bigint>,
    c.dollars.allowance(address, parts.money) as Promise<bigint>,
    c.loans.isApprovedForAll(address, parts.catcher) as Promise<boolean>,
  ]);
  const steps: (() => Promise<ContractTransactionResponse>)[] = [];
  const enough = MaxUint256 / 2n;
  if (!operator) {
    steps.push(() => c.money.setOperator(parts.catcher, Math.floor(Date.now() / 1000) + ALLOW_SECONDS));
  }
  if (feeAllowance < enough) steps.push(() => c.dollars.approve(parts.catcher, MaxUint256));
  if (repayAllowance < enough) steps.push(() => c.dollars.approve(parts.loans, MaxUint256));
  if (assetAllowance < enough) steps.push(() => c.asset.approve(parts.loans, MaxUint256));
  if (wrapAllowance < enough) steps.push(() => c.dollars.approve(parts.money, MaxUint256));
  if (!positions) steps.push(() => c.loans.setApprovalForAll(parts.catcher, true));
  if (steps.length > 0) await together(signer, steps);
}

/**
 * Gives the account free test money: `privately` wrapped into its confidential balance, and `openly` in the public
 * token that pays fees and debts. Needs the permissions above.
 */
export async function mintMoney(actor: Actor, privately: bigint, openly: bigint): Promise<void> {
  const { address, parts, signer } = actor;
  const c = contracts(parts, signer);
  const steps = [() => c.dollars.mint(address, privately + openly, { gasLimit: 300_000 })];
  if (privately > 0n) steps.push(() => c.money.wrap(address, privately, { gasLimit: 2_000_000 }));
  await together(signer, steps);
}

/** Makes a test position of the given shape and returns its number. */
export async function openPosition(
  actor: Actor,
  offer: Pick<Offer, "collateral" | "debt">,
  lockSeconds: number = TEST_LOCK_SECONDS,
): Promise<bigint> {
  const { address, parts, signer } = actor;
  const c = contracts(parts, signer);
  const sent: ContractTransactionResponse[] = [];
  sent.push(await c.asset.mint(address, offer.collateral, { gasLimit: 300_000 }));
  sent.push(await c.loans.open(offer.collateral, offer.debt, lockSeconds, { gasLimit: 1_500_000 }));
  const receipts = await Promise.all(sent.map((response) => response.wait()));
  for (const log of receipts[1]?.logs ?? []) {
    const parsed = c.loans.interface.parseLog(log);
    if (parsed?.name === "Opened") return parsed.args[0] as bigint;
  }
  throw new Error("The position was made but its number was not in the receipt");
}

async function seal(actor: Actor, add: (input: ReturnType<Relayer["createEncryptedInput"]>) => void): Promise<Sealed> {
  const input = (await actor.relayer()).createEncryptedInput(actor.parts.catcher, actor.address);
  add(input);
  const { handles, inputProof } = await input.encrypt();
  return { handles: handles.map((handle) => hexlify(handle)), proof: hexlify(inputProof) };
}

export const sealClaw = (actor: Actor, percent: number, locked: bigint) =>
  seal(actor, (input) => {
    input.add8(percent);
    input.add64(locked);
  });

export const sealMinimum = (actor: Actor, minimum: number) => seal(actor, (input) => void input.add8(minimum));

export async function hangClaw(actor: Actor, risk: Risk, sealed: Sealed, maxFee: bigint): Promise<void> {
  const { catcher } = contracts(actor.parts, actor.signer);
  const [percent, amount] = sealed.handles;
  await send(actor.signer, () => catcher.setClaw(risk, percent, amount, sealed.proof, maxFee));
}

export async function enterCase(actor: Actor, bearId: bigint, sealed: Sealed): Promise<void> {
  const { catcher } = contracts(actor.parts, actor.signer);
  const [percent, amount] = sealed.handles;
  await send(actor.signer, () => catcher.enterCase(bearId, percent, amount, sealed.proof));
}

export async function openDrawer(actor: Actor, bearId: bigint, drawer: number): Promise<void> {
  const { catcher } = contracts(actor.parts, actor.signer);
  await send(actor.signer, () => catcher.openDrawer(bearId, drawer));
}

/** Puts a position in the machine and returns the new bear. */
export async function putIn(actor: Actor, positionId: bigint, sealed: Sealed): Promise<bigint> {
  const { catcher } = contracts(actor.parts, actor.signer);
  const receipt = await send(actor.signer, () => catcher.deposit(0, positionId, sealed.handles[0], sealed.proof));
  for (const log of receipt.logs) {
    const parsed = catcher.interface.parseLog(log);
    if (parsed?.name === "BearArrived") return parsed.args[0] as bigint;
  }
  throw new Error("The bear was put in but its number was not in the receipt");
}

/** A bear's state on the machine, as the contract numbers it. */
export const STATUS = { arriving: 1, open: 2, closing: 3, sold: 4, left: 5 } as const;

/** Whether a bear has a comparison under way: the arriving claws, or its case's. */
const comparing = (status: number) => status === STATUS.arriving || status === STATUS.closing;

/**
 * Takes a bear's comparison as far as it can go: closes its case if the time is up, compares the batches left, and
 * completes the result. Anyone may: the server does it, and a player's browser does it when the server has not.
 */
export async function finishBear(catcher: Contract, signer: Signer, relayer: Relayer, bearId: bigint): Promise<void> {
  const look = async () => {
    const bear = await catcher.bearOf(bearId);
    const matchId = bear.matchId as bigint;
    const comparison = matchId === 0n ? null : await catcher.comparisonOf(matchId);
    return { bear, status: Number(bear.status), matchId, comparison };
  };
  // A node can lag a block behind the one that confirmed the step that brought the bear.
  let found = await readFresh(look, ({ status }) => status !== 0);

  if (found.status === STATUS.open) {
    const block = await signer.provider!.getBlock("latest");
    if (block!.timestamp < Number(found.bear.closesAt)) return;
    await step(() => catcher.closeCase(bearId), async () => Number((await catcher.bearOf(bearId)).status) === STATUS.open);
    found = await look();
  }

  // One call for each batch still to be compared.
  while (comparing(found.status) && found.comparison && (found.comparison.deadline as bigint) === 0n) {
    const before = (found.comparison.clawIds as bigint[]).length;
    const method = found.status === STATUS.arriving ? "continueArrival" : "closeCase";
    await step(
      () => catcher[method](bearId),
      async () => (await look()).comparison?.clawIds.length === before,
    );
    found = await look();
  }

  if (!comparing(found.status) || !found.comparison) return;
  const { matchId, comparison } = found;
  const unsettled = async () => {
    const bear = await catcher.bearOf(bearId);
    return comparing(Number(bear.status)) && (bear.matchId as bigint) === matchId;
  };
  try {
    const result = await relayer.publicDecrypt([comparison.winner as string]);
    await step(() => catcher.settle(matchId, result.abiEncodedClearValues, result.decryptionProof), unsettled);
  } catch (error) {
    const block = await signer.provider!.getBlock("latest");
    if (block!.timestamp < Number(comparison.deadline)) throw error;
    await step(() => catcher.cancelComparison(matchId), unsettled);
  }

  /** Sends one step, treating someone else getting there first as done. */
  async function step(call: () => Promise<ContractTransactionResponse>, needed: () => Promise<boolean>) {
    try {
      await send(signer, call, needed);
    } catch (error) {
      if (await needed()) throw error;
    }
  }
}
