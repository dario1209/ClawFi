/**
 * How much test currency an account needs for fees, worked out from what the network is charging now. A fixed
 * figure is either wasteful when fees are tiny, which empties the funder after a few players, or too little when
 * they spike.
 */
const GAS_TO_BE_READY = 8_000_000n; // a match or two
const FLOOR = 10_000_000_000_000n; // 0.00001
const CEILING = 5_000_000_000_000_000n; // 0.005, so a spike cannot drain the funder

export type Funding = {
  /** Below this an account cannot be sure of paying for a match. */
  min: bigint;
  /** What one top-up sends. */
  amount: bigint;
};

export function fundingFor(feePerGas: bigint): Funding {
  const needed = feePerGas * GAS_TO_BE_READY;
  const min = needed < FLOOR ? FLOOR : needed > CEILING ? CEILING : needed;
  return { min, amount: min * 5n };
}

type FeeSource = { getFeeData(): Promise<{ maxFeePerGas: bigint | null; gasPrice: bigint | null }> };

export async function readFunding(provider: FeeSource): Promise<Funding> {
  const fees = await provider.getFeeData();
  return fundingFor(fees.maxFeePerGas ?? fees.gasPrice ?? 0n);
}
