import { Contract } from "ethers";
import { ARENA_ABI } from "../chain/abi";
import { readPrivate } from "../chain/private";
import { send } from "../match/arena";
import { browserRelayer } from "../match/browser";
import { TOKEN_UNIT } from "../match/tokens";
import { sealAutoplay } from "../match/relayer";
import { browserAccount, inTurn } from "../match/session";
import { PERSONALITIES, type Personality } from "./policy";

/** How long autoplay stays on before the player has to switch it on again. */
const DAYS = 7;

export type AutoplayStatus =
  | { on: false }
  /** `left` is what the agent may still wager, in whole CLAW. */
  | { on: true; left: bigint; until: Date };

function arenaContract() {
  const { config, signer } = browserAccount();
  return { config, signer, arena: new Contract(config.arena, ARENA_ABI, signer) };
}

export async function readAutoplay(agentId: bigint): Promise<AutoplayStatus> {
  const { config, arena } = arenaContract();
  const set = await arena.autoplayOf(agentId);
  const until = Number(set.until) * 1000;
  if (/^0x0{40}$/i.test(set.operator as string) || until <= Date.now()) return { on: false };

  const relayer = await browserRelayer(config.rpcUrl);
  const [remaining] = await readPrivate(relayer, browserAccount().wallet, config.arena, [set.remaining as string]);
  return { on: true, left: remaining / TOKEN_UNIT, until: new Date(until) };
}

/**
 * Lets the house's account play for the agent while the player is away. The amounts and the style are sealed, and
 * the arena itself enforces the amounts.
 */
export async function startAutoplay(
  agentId: bigint,
  plan: { wager: number; limit: number; personality: Personality },
): Promise<void> {
  const { config, signer, arena } = arenaContract();
  const response = await fetch("/api/house");
  if (!response.ok) throw new Error("Autoplay is not available right now");
  const { address: operator } = (await response.json()) as { address: string };

  const relayer = await browserRelayer(config.rpcUrl);
  const sealed = await sealAutoplay(
    relayer,
    config.arena,
    browserAccount().wallet.address,
    BigInt(plan.wager) * TOKEN_UNIT,
    BigInt(plan.limit) * TOKEN_UNIT,
    PERSONALITIES.indexOf(plan.personality),
  );
  const until = Math.floor(Date.now() / 1000) + DAYS * 24 * 60 * 60;
  const [perMatch, budget, style] = sealed.handles;
  await inTurn(() =>
    send(signer, () => arena.setAutoplay(agentId, operator, perMatch, budget, style, sealed.proof, until)),
  );
  // Its first match need not wait for the next scheduled turn.
  void fetch("/api/keeper", { method: "POST" }).catch(() => undefined);
}

export async function stopAutoplay(agentId: bigint): Promise<void> {
  const { signer, arena } = arenaContract();
  await inTurn(() => send(signer, () => arena.stopAutoplay(agentId)));
}
