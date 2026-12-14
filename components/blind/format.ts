import { UNIT } from "@/lib/blind/types";

/** A coin amount as players read it. Four places, since an entry in WETH is a few thousandths. */
export const amount = (value: bigint): string =>
  (Number(value) / Number(UNIT)).toLocaleString("en-US", { maximumFractionDigits: 4 });
