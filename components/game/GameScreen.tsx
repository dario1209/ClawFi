"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { BEARS, BUDGET, TIER_NAMES, type Move, type Slot } from "@/lib/game/rules";
import type { GameSource, MatchProgress, MatchResult } from "@/lib/game/source";
import { DEFAULT_WAGER, WAGERS } from "@/lib/match/live";
import { ClawMachine, type RevealStep, type Scene } from "./ClawMachine";
import { MoveControls } from "./MoveControls";
import styles from "./game.module.css";

type Phase =
  | { name: "aim" }
  | { name: "locked"; move: Move; progress: MatchProgress }
  | { name: "reveal"; move: Move; result: MatchResult; step: RevealStep }
  | { name: "failed" };

/** How long each stage of the reveal lasts. The machine's transitions are tuned to the same numbers. */
const STEP_MS: Record<Exclude<RevealStep, "done">, number> = { travel: 800, drop: 1000, grab: 600, lift: 1100 };
const NEXT: Record<Exclude<RevealStep, "done">, RevealStep> = { travel: "drop", drop: "grab", grab: "lift", lift: "done" };

const PROGRESS_COPY: Record<MatchProgress, string> = {
  "placing-wager": "Sealing your choice. Nobody else can see it.",
  "waiting-for-opponent": "Waiting for your opponent to choose.",
  "locking-in": "Your opponent is in. Locking your claw.",
  "working-out-result": "Both claws are locked in. Working out who gets the bear.",
};

function describe(result: MatchResult, live: boolean): { title: string; detail: string } {
  const bear = result.capturedSlot === null ? null : BEARS[result.capturedSlot - 1];
  const name = bear === null ? "" : `bear ${bear.slot}, a ${TIER_NAMES[bear.tier]} bear`;
  if (result.winner === "you") {
    return { title: "You caught it", detail: live ? `You won ${name}, and the pot.` : `You won ${name}.` };
  }
  if (result.winner === "opponent") return { title: "Not this time", detail: `Your opponent won ${name}.` };
  const after = live ? "your wager comes back to you" : "every bear stays where it is";
  return { title: "A draw", detail: `Nobody came away with a better bear, so ${after}.` };
}

export function GameScreen({ source }: { source: GameSource }) {
  const [slot, setSlot] = useState<Slot | null>(null);
  const [grip, setGrip] = useState(70);
  const [wager, setWager] = useState<number>(DEFAULT_WAGER);
  const live = source.kind === "live";
  const [phase, setPhase] = useState<Phase>({ name: "aim" });
  const running = useRef<AbortController | null>(null);

  // A match in flight is dropped if the player leaves the screen.
  useEffect(() => () => running.current?.abort(), []);

  const revealStep = phase.name === "reveal" ? phase.step : null;
  useEffect(() => {
    if (revealStep === null || revealStep === "done") return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const timer = setTimeout(
      () => setPhase((current) => (current.name === "reveal" ? { ...current, step: NEXT[revealStep] } : current)),
      reduced ? 0 : STEP_MS[revealStep],
    );
    return () => clearTimeout(timer);
  }, [revealStep]);

  const drop = useCallback(() => {
    if (slot === null) return;
    const move: Move = { slot, grip, precision: BUDGET - grip };
    const controller = new AbortController();
    running.current = controller;
    setPhase({ name: "locked", move, progress: live ? "placing-wager" : "waiting-for-opponent" });
    source
      .play(move, (progress) => setPhase((c) => (c.name === "locked" ? { ...c, progress } : c)), controller.signal, wager)
      .then((result) => {
        if (!controller.signal.aborted) setPhase({ name: "reveal", move, result, step: "travel" });
      })
      .catch((error) => {
        console.error("match failed", error);
        if (!controller.signal.aborted) setPhase({ name: "failed" });
      });
  }, [slot, grip, wager, live, source]);

  const playAgain = () => {
    setPhase({ name: "aim" });
  };

  const scene: Scene =
    phase.name === "reveal"
      ? {
          kind: "reveal",
          yourSlot: phase.move.slot,
          winner: phase.result.winner,
          capturedSlot: phase.result.capturedSlot,
          step: phase.step,
        }
      : phase.name === "locked"
        ? { kind: "locked", slot: phase.move.slot }
        : { kind: "aim", slot };

  const finished = phase.name === "reveal" && phase.step === "done";
  const summary = finished ? describe(phase.result, live) : null;

  let status = "Pick a bear and decide how to spend your strength.";
  if (phase.name === "locked") status = PROGRESS_COPY[phase.progress];
  else if (phase.name === "reveal" && !finished) status = "The claws are coming down.";
  else if (summary) status = `${summary.title}. ${summary.detail}`;
  else if (phase.name === "failed") status = "The match could not finish.";

  return (
    <div className={styles.screen}>
      {source.kind === "practice" && <p className={styles.banner}>Practice match: nothing is at stake.</p>}
      <div className={styles.layout}>
        <ClawMachine scene={scene} onPick={phase.name === "aim" ? setSlot : undefined} />
        <div className={styles.panel}>
          <p className={styles.status} role="status" aria-live="polite">
            {status}
          </p>
          {phase.name === "aim" && (
            <MoveControls
              slot={slot}
              grip={grip}
              disabled={false}
              onSlot={setSlot}
              onGrip={setGrip}
              onDrop={drop}
              stake={live ? { options: WAGERS, value: wager, onChange: setWager } : undefined}
            />
          )}
          {phase.name === "locked" && (
            <p className={styles.locked}>
              Bear {phase.move.slot}, grip {phase.move.grip}, steady hand {phase.move.precision}. Locked in.
            </p>
          )}
          {summary && (
            <div className={styles.result} data-winner={phase.name === "reveal" ? phase.result.winner : undefined}>
              <h2 className={styles.resultTitle}>{summary.title}</h2>
              <p>{summary.detail}</p>
              <button type="button" className={styles.dropButton} onClick={playAgain}>
                Play again
              </button>
            </div>
          )}
          {phase.name === "failed" && (
            <div className={styles.result}>
              <h2 className={styles.resultTitle}>Something went wrong</h2>
              <p>
                {live
                  ? "Your wager is safe. An unfinished match is completed or refunded when you next play."
                  : "Nothing was lost. Give it another go."}
              </p>
              <button type="button" className={styles.dropButton} onClick={playAgain}>
                Try again
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
