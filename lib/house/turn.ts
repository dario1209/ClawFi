import type { Move } from "../game/rules";
import { Status, WAGER_MACHINE_ID, type Arena } from "../match/arena";
import { sealMove, sealWager, type Relayer } from "../match/relayer";

/** A match the house will not take. */
export class HouseRefusal extends Error {
  constructor(message: string) {
    super(message);
    this.name = "HouseRefusal";
  }
}

export type HouseDeps = {
  player: string;
  agentId: bigint;
  arenaAddress: string;
  arena: Arena;
  relayer: Relayer;
  /** In the stake token's base units. */
  wager: bigint;
  pickMove: () => Move;
};

/**
 * Takes the other side of a match: joins it and locks a move. The house picks its move from its own odds alone.
 * The player's move is encrypted, so it could not look even if it tried. Safe to call again after a failure.
 */
export async function playHouseTurn(deps: HouseDeps, matchId: bigint): Promise<void> {
  const { arena, relayer, agentId, arenaAddress, player } = deps;
  const info = await arena.info(matchId);
  if (info.machineId !== WAGER_MACHINE_ID) throw new HouseRefusal("The house only plays the Wager machine");

  if (info.status === Status.Open) {
    if (info.agentA === agentId) throw new HouseRefusal("The house does not play itself");
    await arena.join(matchId, agentId, await sealWager(relayer, arenaAddress, player, deps.wager));
  } else if (info.status !== Status.Joined || info.agentB !== agentId) {
    throw new HouseRefusal("That match is not waiting for the house");
  } else if (info.committedB) {
    return;
  }

  await arena.commit(matchId, agentId, await sealMove(relayer, arenaAddress, player, deps.pickMove()));
}
