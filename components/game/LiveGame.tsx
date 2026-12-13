"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import { GuestGate } from "@/components/GuestGate";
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
 * A live match as soon as the player's account is ready. If it cannot be set up, or while they wait, they can
 * choose a practice match instead.
 */
export function LiveGame() {
  return arenaConfigured ? <ArenaGame /> : <PracticeGame />;
}

function ArenaGame() {
  const guest = useSyncExternalStore(subscribeGuest, getGuestState, getServerGuestState);
  const [practicing, setPracticing] = useState(false);
  const agentId = guest.phase === "ready" ? guest.agentId : null;
  const source = useMemo(() => (agentId === null ? null : browserLiveSource(agentId)), [agentId]);

  if (practicing) return <PracticeGame />;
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
