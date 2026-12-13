import { browserStore } from "../guest/storage";
import { browserLiveSource } from "../match/session";
import { IDLE_AUTOPLAY, runAutoplay, type AutoplayPlan, type AutoplayState } from "./autoplay";
import { agentMove } from "./policy";
import { loadProfile } from "./profile";

/** Autoplay for this page. Kept outside React, so it carries on while the player moves between screens. */
let state: AutoplayState = IDLE_AUTOPLAY;
let stop: AbortController | null = null;
const listeners = new Set<() => void>();

const set = (next: AutoplayState) => {
  state = next;
  listeners.forEach((listener) => listener());
};

export const subscribeAutoplay = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
export const getAutoplayState = () => state;
export const getServerAutoplayState = () => IDLE_AUTOPLAY;

export function startAutoplay(agentId: bigint, plan: AutoplayPlan): void {
  if (state.running) return;
  const controller = new AbortController();
  stop = controller;
  const source = browserLiveSource(agentId);
  void runAutoplay(
    plan,
    {
      play: (move, wager, signal) => source.play(move, () => {}, signal, wager),
      move: () => agentMove(loadProfile(browserStore()).personality),
      report: set,
    },
    controller.signal,
  );
}

/** No further match starts. One already under way is left to finish or be refunded. */
export function stopAutoplay(): void {
  stop?.abort();
}
