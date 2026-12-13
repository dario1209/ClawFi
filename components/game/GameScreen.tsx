"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Machine, type MachineTheme, type Scene } from "@/components/machine/Machine";
import { BEARS, BUDGET, TIER_NAMES, type Move, type Slot } from "@/lib/game/rules";
import type { GameSource, MatchProgress, MatchResult } from "@/lib/game/source";
import { DEFAULT_WAGER, WAGERS } from "@/lib/match/live";
import { MoveControls } from "./MoveControls";
import styles from "./game.module.css";

type Phase =
  | { name: "aim" }
  | { name: "locked"; move: Move; progress: MatchProgress }
  | { name: "reveal"; move: Move; result: MatchResult; announced: boolean }
  | { name: "failed" };

/** The steps of a match as the player sees them, in order. */
const STEPS: { progress: MatchProgress; label: string }[] = [
  { progress: "placing-wager", label: "Sealing your choice" },
  { progress: "waiting-for-opponent", label: "Your opponent chooses" },
  { progress: "locking-in", label: "Locking your claw" },
  { progress: "working-out-result", label: "Who gets the bear?" },
];

function describe(result: MatchResult, live: boolean): { title: string; detail: string } {
  const bear = result.capturedSlot === null ? null : BEARS[result.capturedSlot - 1];
  const name = bear === null ? "" : `bear ${bear.slot}, a ${TIER_NAMES[bear.tier]} bear`;
  if (result.winner === "you") {
    return { title: "You caught it!", detail: live ? `You won ${name}, and the pot.` : `You won ${name}.` };
  }
  if (result.winner === "opponent") return { title: "Not this time", detail: `Your opponent won ${name}.` };
  const after = live ? "your wager comes back to you" : "every bear stays where it is";
  return { title: "A draw", detail: `Nobody came away with a better bear, so ${after}.` };
}

export function GameScreen({ source, theme = "wager" }: { source: GameSource; theme?: MachineTheme }) {
  const [slot, setSlot] = useState<Slot | null>(null);
  const [grip, setGrip] = useState(70);
  const [wager, setWager] = useState<number>(DEFAULT_WAGER);
  const [phase, setPhase] = useState<Phase>({ name: "aim" });
  const running = useRef<AbortController | null>(null);
  const live = source.kind === "live";

  // A match in flight is dropped if the player leaves the screen.
  useEffect(() => () => running.current?.abort(), []);

  // Seal the choice once it has stopped changing, so it is ready by the time the claw drops.
  useEffect(() => {
    if (phase.name !== "aim" || slot === null || !source.prepare) return;
    const timer = setTimeout(() => source.prepare?.({ slot, grip, precision: BUDGET - grip }, wager), 700);
    return () => clearTimeout(timer);
  }, [phase.name, slot, grip, wager, source]);

  const drop = useCallback(() => {
    if (slot === null) return;
    const move: Move = { slot, grip, precision: BUDGET - grip };
    const controller = new AbortController();
    running.current = controller;
    setPhase({ name: "locked", move, progress: live ? "placing-wager" : "waiting-for-opponent" });
    source
      .play(move, (progress) => setPhase((c) => (c.name === "locked" ? { ...c, progress } : c)), controller.signal, wager)
      .then((result) => {
        if (!controller.signal.aborted) setPhase({ name: "reveal", move, result, announced: false });
      })
      .catch((error) => {
        console.error("match failed", error);
        if (!controller.signal.aborted) setPhase({ name: "failed" });
      });
  }, [slot, grip, wager, live, source]);

  const revealed = useCallback(
    () => setPhase((current) => (current.name === "reveal" ? { ...current, announced: true } : current)),
    [],
  );

  const scene: Scene =
    phase.name === "reveal"
      ? {
          kind: "reveal",
          yourSlot: phase.move.slot,
          winner: phase.result.winner,
          capturedSlot: phase.result.capturedSlot,
        }
      : phase.name === "locked"
        ? { kind: "locked", slot: phase.move.slot }
        : { kind: "aim", slot };

  const summary = phase.name === "reveal" && phase.announced ? describe(phase.result, live) : null;
  const steps = live ? STEPS : STEPS.filter((s) => s.progress === "waiting-for-opponent" || s.progress === "working-out-result");
  const at = phase.name === "locked" ? steps.findIndex((s) => s.progress === phase.progress) : -1;

  return (
    <div className={styles.screen}>
      <div className={styles.stage}>
        <Machine
          scene={scene}
          theme={theme}
          onPick={phase.name === "aim" ? setSlot : undefined}
          onDrop={phase.name === "aim" && slot !== null ? drop : undefined}
          onRevealed={revealed}
        />
      </div>

      <aside className={styles.panel}>
        <header className={styles.intro}>
          <h1 className={styles.heading}>{theme === "wager" ? "The Wager machine" : "The Sponsored machine"}</h1>
          <p className={styles.sub}>
            {theme === "wager"
              ? "Two claws, one winner. Your aim, strength and wager stay secret."
              : "A fixed entry, and a prize waiting behind every bear."}
          </p>
          {source.kind === "practice" && <p className={styles.banner}>Practice match: nothing is at stake.</p>}
        </header>

        {phase.name === "aim" && (
          <MoveControls
            slot={slot}
            grip={grip}
            onSlot={setSlot}
            onGrip={setGrip}
            onDrop={drop}
            stake={live ? { options: WAGERS, value: wager, onChange: setWager } : undefined}
          />
        )}

        {phase.name === "locked" && (
          <div className={styles.card}>
            <ol className={styles.steps}>
              {steps.map((step, index) => (
                <li key={step.progress} data-state={index < at ? "done" : index === at ? "now" : "next"}>
                  {step.label}
                </li>
              ))}
            </ol>
            <p className={styles.sealed}>
              <span aria-hidden="true">✦</span> Bear {phase.move.slot} · grip {phase.move.grip} · steady hand{" "}
              {phase.move.precision}. Only you can see this.
            </p>
          </div>
        )}

        {phase.name === "reveal" && !summary && <p className={styles.card}>The claws are coming down…</p>}

        {summary && phase.name === "reveal" && (
          <div className={styles.card} data-winner={phase.result.winner}>
            <h2 className={styles.resultTitle}>{summary.title}</h2>
            <p>{summary.detail}</p>
            <button type="button" className={styles.dropButton} onClick={() => setPhase({ name: "aim" })}>
              Play again
            </button>
          </div>
        )}

        {phase.name === "failed" && (
          <div className={styles.card}>
            <h2 className={styles.resultTitle}>Something went wrong</h2>
            <p>
              {live
                ? "Your wager is safe. An unfinished match is completed or refunded when you next play."
                : "Nothing was lost. Give it another go."}
            </p>
            <button type="button" className={styles.dropButton} onClick={() => setPhase({ name: "aim" })}>
              Try again
            </button>
          </div>
        )}

        <p className={styles.visuallyHidden} role="status" aria-live="polite">
          {phase.name === "locked" ? steps[Math.max(at, 0)].label : summary ? `${summary.title} ${summary.detail}` : ""}
        </p>
      </aside>
    </div>
  );
}
