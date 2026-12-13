import { BUDGET, resolve, ROLL_BOUND, type Move, type Slot } from "./rules";
import type { GameSource, MatchResult } from "./source";

/** A random whole number from 0 up to, but not including, `bound`, from the browser's secure generator. */
function draw(bound: number): number {
  const value = new Uint32Array(1);
  const limit = Math.floor(0x1_0000_0000 / bound) * bound;
  do crypto.getRandomValues(value);
  while (value[0] >= limit);
  return value[0] % bound;
}

/** The scripted opponent. It leans toward the easy bears, with a real chance at the rare ones. */
export function opponentMove(): Move {
  const slots: Slot[] = [1, 2, 3, 3, 4, 4, 5];
  const slot = slots[draw(slots.length)];
  const grip = 55 + draw(41); // 55 to 95
  return { slot, grip, precision: BUDGET - grip };
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((done, fail) => {
    if (signal.aborted) return fail(signal.reason);
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      done();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      fail(signal.reason);
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * A practice match: nothing is staked, the opponent is a script, and the rules are applied on plain numbers. The
 * pauses stand in for the live arena's, so the screen gets the same moments to show.
 */
export const practiceSource: GameSource = {
  kind: "practice",
  async play(move, onProgress, signal): Promise<MatchResult> {
    onProgress("waiting-for-opponent");
    await wait(1400 + draw(1200), signal);
    onProgress("working-out-result", "computer");
    await wait(1600, signal);

    const result = resolve(move, opponentMove(), {
      rollA: draw(ROLL_BOUND),
      rollB: draw(ROLL_BOUND),
      aFirstOnTie: draw(2) === 0,
    });
    return {
      winner: result.winner === "a" ? "you" : result.winner === "b" ? "opponent" : "draw",
      capturedSlot: result.capturedSlot,
      rival: "computer",
    };
  },
};

