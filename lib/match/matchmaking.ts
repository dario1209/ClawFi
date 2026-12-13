/**
 * Who to play. Real players come first: a waiting one is answered straight away. If someone else has been playing
 * in the last few minutes, the player posts a challenge and gives them a moment to take it. Otherwise the house
 * has a sealed challenge ready, and answering it takes a single step.
 */
export type Challenge = { matchId: bigint; owner: string };

/** A match someone took part in, and when. */
export type Sighting = { owners: string[]; at: number };

export type Choice =
  | { kind: "answer"; matchId: bigint; house: boolean }
  /** Post a challenge. `waitForRival` says whether to give real players a moment before calling the house. */
  | { kind: "post"; waitForRival: boolean };

/** Someone seen this recently, in seconds, is probably still around. */
export const RIVAL_SEEN_SECONDS = 180;

export function chooseOpponent(input: {
  waiting: Challenge[];
  recent: Sighting[];
  me: string;
  house: string;
  /** Seconds. */
  now: number;
  /** Challenges already tried and found taken. */
  skip?: ReadonlySet<bigint>;
  random?: () => number;
}): Choice {
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const stranger = (owner: string) => !same(owner, input.me) && !same(owner, input.house);
  const open = input.waiting.filter((c) => !input.skip?.has(c.matchId) && !same(c.owner, input.me));

  // The newest real challenge is the one most likely to have someone still watching.
  const human = open.filter((c) => stranger(c.owner)).sort((a, b) => (a.matchId < b.matchId ? 1 : -1))[0];
  if (human) return { kind: "answer", matchId: human.matchId, house: false };

  if (input.recent.some((s) => input.now - s.at <= RIVAL_SEEN_SECONDS && s.owners.some(stranger))) {
    return { kind: "post", waitForRival: true };
  }

  // Any of the house's challenges will do; picking at random keeps two players from reaching for the same one.
  const houses = open.filter((c) => same(c.owner, input.house));
  if (houses.length > 0) {
    const pick = houses[Math.floor((input.random ?? Math.random)() * houses.length)];
    return { kind: "answer", matchId: pick.matchId, house: true };
  }
  return { kind: "post", waitForRival: false };
}
