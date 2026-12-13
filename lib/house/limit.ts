const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Counts house matches per visitor and in total. Like the funding limits, these live in one process's memory:
 * they slow abuse down and do not stop a determined one. The house key should hold only a small test balance.
 */
export function createDailyLimit(perKey: number, total: number, now: () => number = Date.now) {
  const hits = new Map<string, number[]>();
  let all: number[] = [];

  return function allow(key: string): boolean {
    const at = now();
    const recent = (list: number[]) => list.filter((t) => at - t < DAY_MS);
    const own = recent(hits.get(key) ?? []);
    all = recent(all);
    if (own.length >= perKey || all.length >= total) return false;
    hits.set(key, [...own, at]);
    all.push(at);
    return true;
  };
}
