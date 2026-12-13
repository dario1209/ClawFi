"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Machine, type MachineTheme, type Scene } from "@/components/machine/Machine";
import { BEARS, BUDGET, TIER_NAMES, type Move, type Slot } from "@/lib/game/rules";
import type { GameSource, MatchProgress, MatchResult, Rival } from "@/lib/game/source";
import { DEFAULT_WAGER, MachineClosedError } from "@/lib/match/live";
import { wagerOptions } from "@/lib/match/tokens";
import { MoveControls } from "./MoveControls";
import { RivalPortrait } from "./RivalPortrait";
import { useStakes } from "./useStakes";
import styles from "./game.module.css";

type Phase =
  | { name: "aim" }
  | { name: "locked"; move: Move; progress: MatchProgress; rival?: Rival }
  | { name: "reveal"; move: Move; result: MatchResult; announced: boolean }
  | { name: "failed" };

/** The steps of a match as the player sees them, in order. */
const STEPS: { progress: MatchProgress; label: string }[] = [
  { progress: "placing-wager", label: "Sealing your choice" },
  { progress: "locking-in", label: "Dropping your claw" },
  { progress: "waiting-for-opponent", label: "Finding a rival" },
  { progress: "working-out-result", label: "Who gets the bear?" },
];

/** What a turn at the Sponsored machine costs, as the arena is deployed. */
const ENTRY_FEE = 10;

function describe(result: MatchResult, live: boolean, theme: MachineTheme): { title: string; detail: string } {
  const bear = result.capturedSlot === null ? null : BEARS[result.capturedSlot - 1];
  const name = bear === null ? "" : `bear ${bear.slot}, a ${TIER_NAMES[bear.tier]} bear`;
  if (result.winner === "you") {
    const extra = !live ? "" : theme === "wager" ? ", and the pot" : " and the prize behind it";
    return { title: "You caught it!", detail: `You won ${name}${extra}.` };
  }
  if (result.winner === "opponent") return { title: "Not this time", detail: `Your opponent won ${name}.` };
  const after = live && theme === "wager" ? "your wager comes back to you" : "every bear stays where it is";
  return { title: "A draw", detail: `Nobody came away with a better bear, so ${after}.` };
}

export function GameScreen({
  source,
  theme = "wager",
  onPractice,
}: {
  source: GameSource;
  theme?: MachineTheme;
  /** Offered when a live match cannot be played, so there is always someone to play against. */
  onPractice?: () => void;
}) {
  const [slot, setSlot] = useState<Slot | null>(null);
  const [grip, setGrip] = useState(70);
  const [wager, setWager] = useState<number>(DEFAULT_WAGER);
  const [phase, setPhase] = useState<Phase>({ name: "aim" });
  const [closed, setClosed] = useState<string | null>(null);
  const running = useRef<AbortController | null>(null);
  const live = source.kind === "live";
  const stakes = useStakes(source.stakes, phase.name === "aim");
  const token = stakes.token;
  const chosen = stakes.choices?.find((choice) => choice.index === token);
  const tokenName = chosen?.name ?? "CLAW";
  const options = chosen?.wagers ?? wagerOptions(tokenName);
  // A wager that cannot be covered would move nothing and be played for an empty pot, so it is not let through.
  const short = stakes.held !== null && stakes.held < wager ? tokenName : undefined;

  const chooseToken = (index: number) => {
    stakes.setToken(index);
    const next = stakes.choices?.find((choice) => choice.index === index);
    if (next) setWager(next.wagers[1]);
  };

  // A match in flight is dropped if the player leaves the screen.
  useEffect(() => () => running.current?.abort(), []);

  // Seal the choice once it has stopped changing, so it is ready by the time the claw drops.
  useEffect(() => {
    if (phase.name !== "aim" || slot === null || !source.prepare) return;
    const move: Move = { slot, grip, precision: BUDGET - grip };
    const timer = setTimeout(() => source.prepare?.(move, wager, token), 700);
    return () => clearTimeout(timer);
  }, [phase.name, slot, grip, wager, token, source]);

  const drop = useCallback(() => {
    if (slot === null || short) return;
    const move: Move = { slot, grip, precision: BUDGET - grip };
    const controller = new AbortController();
    running.current = controller;
    setPhase({ name: "locked", move, progress: live ? "placing-wager" : "waiting-for-opponent" });
    source
      .play(
        move,
        (progress, rival) => setPhase((c) => (c.name === "locked" ? { ...c, progress, rival: rival ?? c.rival } : c)),
        controller.signal,
        wager,
        token,
      )
      .then((result) => {
        if (!controller.signal.aborted) setPhase({ name: "reveal", move, result, announced: false });
      })
      .catch((error) => {
        console.error("match failed", error);
        if (controller.signal.aborted) return;
        setClosed(error instanceof MachineClosedError ? error.message : null);
        setPhase({ name: "failed" });
      });
  }, [slot, grip, wager, token, short, live, source]);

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

  const summary = phase.name === "reveal" && phase.announced ? describe(phase.result, live, theme) : null;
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
          {live && theme === "sponsored" && <p className={styles.banner}>Each turn costs {ENTRY_FEE} CLAW.</p>}
          {source.kind === "practice" && <p className={styles.banner}>Practice match: nothing is at stake.</p>}
        </header>

        {phase.name === "aim" && (
          <MoveControls
            slot={slot}
            grip={grip}
            onSlot={setSlot}
            onGrip={setGrip}
            onDrop={drop}
            short={short}
            stake={
              live && theme === "wager"
                ? {
                    name: tokenName,
                    options,
                    value: wager,
                    onChange: setWager,
                    tokens: stakes.choices,
                    token,
                    onToken: chooseToken,
                    held: stakes.held,
                    onTopUp: stakes.topUp,
                    toppingUp: stakes.toppingUp,
                  }
                : undefined
            }
          />
        )}

        {phase.name === "locked" && (
          <div className={styles.card}>
            {phase.rival && <RivalPortrait rival={phase.rival} />}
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

        {phase.name === "reveal" && !summary && (
          <div className={styles.card}>
            <RivalPortrait rival={phase.result.rival} />
            <p>The claws are coming down…</p>
          </div>
        )}

        {summary && phase.name === "reveal" && (
          <div className={styles.card} data-winner={phase.result.winner}>
            <RivalPortrait rival={phase.result.rival} />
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
              {closed ??
                (live
                  ? "Your tokens are safe. An unfinished match is completed or refunded when you next play."
                  : "Nothing was lost. Give it another go.")}
            </p>
            <button type="button" className={styles.dropButton} onClick={() => setPhase({ name: "aim" })}>
              Try again
            </button>
            {onPractice && (
              <button type="button" className={styles.practiceLink} onClick={onPractice}>
                Play a practice match instead
              </button>
            )}
          </div>
        )}

        <p className={styles.visuallyHidden} role="status" aria-live="polite">
          {phase.name === "locked" ? steps[Math.max(at, 0)].label : summary ? `${summary.title} ${summary.detail}` : ""}
        </p>
      </aside>
    </div>
  );
}
