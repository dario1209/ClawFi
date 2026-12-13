"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { GuestGate } from "@/components/GuestGate";
import type { MachineTheme } from "@/components/machine/Machine";
import { readChainConfig } from "@/lib/chain/config";
import { getGuestState, getServerGuestState, subscribeGuest } from "@/lib/guest/session";
import { SPONSORED_MACHINE_ID, WAGER_MACHINE_ID } from "@/lib/match/arena";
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

const MACHINE_IDS: { [name in MachineTheme]: number } = {
  wager: WAGER_MACHINE_ID,
  sponsored: SPONSORED_MACHINE_ID,
};

/** Both machines play live as soon as the player's account is ready. */
export function LiveGame({ machine }: { machine: MachineTheme }) {
  return arenaConfigured ? <ArenaGame machine={machine} /> : <PracticeGame machine={machine} />;
}

function ArenaGame({ machine }: { machine: MachineTheme }) {
  const guest = useSyncExternalStore(subscribeGuest, getGuestState, getServerGuestState);
  const [practicing, setPracticing] = useState(false);
  const agentId = guest.phase === "ready" ? guest.agentId : null;
  const source = useMemo(
    () => (agentId === null ? null : browserLiveSource(agentId, MACHINE_IDS[machine])),
    [agentId, machine],
  );

  useEffect(() => {
    void source?.tidy?.().catch((error) => console.warn("could not finish older matches", error));
  }, [source]);

  if (practicing) return <PracticeGame machine={machine} />;
  if (source) return <GameScreen source={source} theme={machine} onPractice={() => setPracticing(true)} />;

  return (
    <div className={styles.setup}>
      <GuestGate />
      <button type="button" className={styles.practiceLink} onClick={() => setPracticing(true)}>
        Play a practice match instead
      </button>
    </div>
  );
}
