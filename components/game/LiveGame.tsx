"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import { GuestGate } from "@/components/GuestGate";
import type { MachineTheme } from "@/components/machine/Machine";
import { readChainConfig } from "@/lib/chain/config";
import { getGuestState, getServerGuestState, subscribeGuest } from "@/lib/guest/session";
import { browserLiveSource } from "@/lib/match/session";
import { GameScreen } from "./GameScreen";
import { PracticeGame } from "./PracticeGame";
import styles from "./game.module.css";

/** Whether this build knows where the arena is. Fixed at build time, so the server and browser agree. */
const arenaConfigured = (() => {
  try {
    readChainConfig();
    return true;
  } catch {
    return false;
  }
})();

/**
 * The Wager machine plays live as soon as the player's account is ready. The Sponsored machine has no live
 * opponent yet, so it plays practice matches.
 */
export function LiveGame({ machine }: { machine: MachineTheme }) {
  return machine === "wager" && arenaConfigured ? <ArenaGame /> : <PracticeGame machine={machine} />;
}

function ArenaGame() {
  const guest = useSyncExternalStore(subscribeGuest, getGuestState, getServerGuestState);
  const [practicing, setPracticing] = useState(false);
  const agentId = guest.phase === "ready" ? guest.agentId : null;
  const source = useMemo(() => (agentId === null ? null : browserLiveSource(agentId)), [agentId]);

  if (practicing) return <PracticeGame machine="wager" />;
  if (source) return <GameScreen source={source} />;

  return (
    <div className={styles.setup}>
      <GuestGate />
      <button type="button" className={styles.practiceLink} onClick={() => setPracticing(true)}>
        Play a practice match instead
      </button>
    </div>
  );
}
