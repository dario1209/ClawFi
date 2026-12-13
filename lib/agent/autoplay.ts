import type { Move } from "../game/rules";
import type { MatchResult } from "../game/source";

export type AutoplayPlan = {
  /** CLAW wagered on each match. */
  wager: number;
  /** The most CLAW the agent may put on the table in total. */
  limit: number;
};

export type AutoplayState = {
  running: boolean;
  matches: number;
  wins: number;
  /** CLAW put on the table so far, counting every wager whether it was won back or not. */
  used: number;
  /** Why it last stopped, in words for the player. Empty while running or before it has run. */
  note: string;
};

export const IDLE_AUTOPLAY: AutoplayState = { running: false, matches: 0, wins: 0, used: 0, note: "" };

export type AutoplayDeps = {
  play: (move: Move, wager: number, signal: AbortSignal) => Promise<MatchResult>;
  move: () => Move;
  report: (state: AutoplayState) => void;
};

/**
 * Plays match after match until the player switches it off or the next wager would pass their limit. The limit
 * counts every wager before it is placed, so it can never be passed. Two failures in a row stop it.
 */
export async function runAutoplay(plan: AutoplayPlan, deps: AutoplayDeps, signal: AbortSignal): Promise<void> {
  let state: AutoplayState = { ...IDLE_AUTOPLAY, running: true };
  const report = (change: Partial<AutoplayState>) => deps.report((state = { ...state, ...change }));
  report({});

  let failures = 0;
  while (!signal.aborted) {
    if (state.used + plan.wager > plan.limit) return report({ running: false, note: "Reached your spending limit." });
    report({ used: state.used + plan.wager });
    try {
      const result = await deps.play(deps.move(), plan.wager, signal);
      failures = 0;
      report({ matches: state.matches + 1, wins: state.wins + (result.winner === "you" ? 1 : 0) });
    } catch (error) {
      if (signal.aborted) break;
      console.warn("autoplay match failed", error);
      if (++failures >= 2) return report({ running: false, note: "Stopped: matches are not going through." });
    }
  }
  report({ running: false, note: "Switched off." });
}
