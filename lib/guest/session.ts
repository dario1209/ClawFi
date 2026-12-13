import { readChainConfig, ConfigError } from "../chain/config";
import { createProvider, ethersGuestChain } from "./chain";
import { requestGuestFunds } from "./client";
import { onboardGuest, OnboardError, type OnboardStep } from "./onboard";
import { browserStore, StorageUnavailableError } from "./storage";
import { loadOrCreateGuest } from "./wallet";

export type GuestState =
  | { phase: "idle" }
  | { phase: "working"; step: OnboardStep }
  | { phase: "ready"; address: string; agentId: bigint }
  | { phase: "error"; message: string };

/**
 * One guest session per page, shared by everything that renders it. Keeping the state here, outside React,
 * means a second mount (React strict mode does this in development) cannot start a second setup that would
 * send the same steps twice.
 */
let state: GuestState = { phase: "idle" };
const listeners = new Set<() => void>();
const IDLE: GuestState = { phase: "idle" };

function set(next: GuestState) {
  state = next;
  listeners.forEach((listener) => listener());
}

export const subscribeGuest = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
export const getGuestState = () => state;
export const getServerGuestState = () => IDLE;

/** The words a player sees when setup fails. Never a stack trace, and never wallet or fee jargon. */
export function describeError(error: unknown): string {
  if (error instanceof ConfigError) return "The arena is not open yet. Please check back soon.";
  if (error instanceof StorageUnavailableError) {
    return "Your browser is blocking saved data, which the game needs to remember you. Allow it, then reload.";
  }
  if (error instanceof OnboardError && error.code === "funding-timeout") {
    return "Setting up your claw is taking longer than expected. Please try again.";
  }
  return "We could not set up your claw. Please try again.";
}

/** Starts setup unless it is already running or done. Safe to call from every mount and every retry button. */
export function startGuest(): void {
  if (state.phase === "working" || state.phase === "ready") return;
  set({ phase: "working", step: "funds" });

  void (async () => {
    try {
      const config = readChainConfig();
      const { wallet } = loadOrCreateGuest(browserStore());
      const chain = ethersGuestChain(wallet, createProvider(config), config);
      const result = await onboardGuest({
        chain,
        fund: requestGuestFunds,
        store: browserStore(),
        onStep: (step) => set({ phase: "working", step }),
      });
      set({ phase: "ready", ...result });
    } catch (error) {
      console.error("guest setup failed", error);
      set({ phase: "error", message: describeError(error) });
    }
  })();
}
