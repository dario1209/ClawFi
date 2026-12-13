import { agentMove, PERSONALITIES } from "../agent/policy";
import { TakenError, WAGER_MACHINE_ID, type Arena } from "../match/arena";
import { payOut } from "../match/pending";
import { sealEntry, type Relayer } from "../match/relayer";

export type AutoplaySettings = {
  owner: string;
  operator: string;
  /** Seconds. */
  until: number;
  nextAt: number;
  /** Encrypted handles, readable by the owner and the operator. */
  remaining: string;
  style: string;
};

export type AutoplayDeps = {
  /** The operator's address: the account that answers for the players. */
  address: string;
  arenaAddress: string;
  arena: Arena;
  relayer: Relayer;
  agents: () => Promise<bigint[]>;
  settings: (agentId: bigint) => Promise<AutoplaySettings>;
  /** Decrypts values the operator has been granted on the arena. */
  readPrivate: (handles: string[]) => Promise<bigint[]>;
  /** Seconds. */
  now?: () => number;
  random?: () => number;
};

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** The waiting CLAW challenge an agent should answer: a real player's if there is one, never its owner's own. */
async function pickChallenge(deps: AutoplayDeps, owner: string): Promise<bigint | null> {
  const waiting = await deps.arena.waiting(WAGER_MACHINE_ID);
  const found = await Promise.all(
    waiting.map(async (id) => {
      const { ownerA, token } = await deps.arena.info(id);
      return { id, by: ownerA, token };
    }),
  );
  // Autoplay wagers CLAW only.
  const others = found.filter((c) => c.token === 0 && !same(c.by, owner));
  return (others.find((c) => !same(c.by, deps.address)) ?? others[0])?.id ?? null;
}

/**
 * One turn for agents on autoplay whose next match is due. The arena enforces the stake, the total and the pacing.
 * This only chooses moves, in the agent's style. Returns how many matches were played.
 */
export async function playAutoplayRound(deps: AutoplayDeps, most = 3): Promise<number> {
  const now = deps.now ?? (() => Date.now() / 1000);
  let played = 0;

  for (const agentId of await deps.agents()) {
    if (played >= most) break;
    try {
      const set = await deps.settings(agentId);
      if (!same(set.operator, deps.address) || now() > set.until || now() < set.nextAt) continue;

      const [remaining, style] = await deps.readPrivate([set.remaining, set.style]);
      if (remaining === 0n) continue; // the total the player set is used up

      const matchId = await pickChallenge(deps, set.owner);
      if (matchId === null) continue;
      const move = agentMove(PERSONALITIES[Number(style)] ?? "tactical", deps.random);
      const entry = await sealEntry(deps.relayer, deps.arenaAddress, deps.address, move);
      const handles = await deps.arena.autoplayAnswer(matchId, agentId, entry);
      played++;
      await payOut(deps.arena, deps.relayer, matchId, handles);
    } catch (error) {
      if (!(error instanceof TakenError)) console.warn(`autoplay for agent ${agentId} failed`, error);
    }
  }
  return played;
}

