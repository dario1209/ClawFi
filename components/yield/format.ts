import { UNIT } from "@/lib/yield/types";

/** A money amount as players read it: whole units, with cents only when there are some. */
export function amount(value: bigint): string {
  const cents = (value + UNIT / 200n) / (UNIT / 100n);
  return (Number(cents) / 100).toLocaleString("en-US", { maximumFractionDigits: 2 });
}

/** How long is left until `at`, in seconds since 1970. */
export function timeLeft(at: number, now: number): string {
  const left = Math.max(0, Math.ceil(at - now));
  if (left >= 3600) return `${Math.floor(left / 3600)}h ${Math.floor((left % 3600) / 60)}m`;
  if (left >= 60) return `${Math.floor(left / 60)}m ${left % 60}s`;
  return `${left}s`;
}
