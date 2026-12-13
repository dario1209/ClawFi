"use client";

import { useEffect, useState } from "react";
import { Bear, Claw } from "./art";
import styles from "./yield.module.css";

/** What the claw is doing, and how many milliseconds into the replay it starts. */
const STEPS = [
  ["wait", 0],
  ["reach", 400],
  ["grip", 1300],
  ["lift", 1650],
  ["lower", 2750],
  ["leave", 3650],
] as const;
type Step = (typeof STEPS)[number][0];

/**
 * One visit played back. A caught bear is lifted, set down again and left to hop. A claw that misses always does so
 * in the same way, so it never shows how close it came.
 */
export function Replay({ color, lunged, caught, look }: { color: number; lunged: boolean; caught: boolean; look: number }) {
  const [step, setStep] = useState<Step>("wait");

  useEffect(() => {
    if (!lunged) return;
    const timers = STEPS.slice(1).map(([next, at]) => setTimeout(() => setStep(next), at));
    return () => timers.forEach(clearTimeout);
  }, [lunged]);

  return (
    <div className={styles.replay} data-step={step} data-caught={caught}>
      {lunged && (
        <span className={styles.replayClaw}>
          <Claw look={look} closed={step === "grip" || step === "lift" || step === "lower"} />
        </span>
      )}
      <span className={styles.replayBear}>
        <Bear color={color} mood={caught && step === "leave" ? "happy" : "calm"} />
      </span>
    </div>
  );
}
