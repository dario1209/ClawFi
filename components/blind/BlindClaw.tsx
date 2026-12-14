"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { GuestGate } from "@/components/GuestGate";
import game from "@/components/game/game.module.css";
import { RivalPortrait } from "@/components/game/RivalPortrait";
import { Machine, type BearLook, type Scene } from "@/components/machine/Machine";
import { ART } from "@/lib/art";
import { blindConfigured, browserBlind } from "@/lib/blind/browser";
import { createPracticeBlind } from "@/lib/blind/practice";
import { BEAR_NAMES, emptySplit, prizeOf, spent, type Split, type Take } from "@/lib/blind/rules";
import {
  BlindError,
  isResult,
  type BlindSource,
  type Coin,
  type Result,
  type Step,
  type Waiting,
} from "@/lib/blind/types";
import type { Slot } from "@/lib/game/rules";
import { getGuestState, getServerGuestState, subscribeGuest } from "@/lib/guest/session";
import { amount } from "./format";
import { GripControls } from "./GripControls";
import styles from "./blind.module.css";

/** The painted bear, tinted once for each color. */
const TINTS = [
  "hue-rotate(14deg) saturate(1.45)",
  "hue-rotate(34deg) saturate(1.5) brightness(1.1)",
  "hue-rotate(95deg) saturate(1.1)",
  "hue-rotate(192deg) saturate(1.25)",
  "hue-rotate(-40deg) saturate(1.25)",
];
const TAKEN: Record<Take, string> = { you: "Yours", rival: "Theirs", none: "Stays" };

/** The steps of a match as the player sees them, in order. */
const STEPS: { steps: Step[]; label: string; live?: true }[] = [
  { steps: ["preparing", "sealing"], label: "Sealing your split" },
  { steps: ["sending"], label: "Dropping your claws", live: true },
  { steps: ["finding"], label: "Waiting for a player, or the computer", live: true },
  { steps: ["comparing"], label: "Who gets the bears?" },
];

type Phase =
  | { name: "aim" }
  | { name: "locked"; step: Step }
  | { name: "reveal"; result: Result; decided: Slot[]; announced: boolean }
  | { name: "failed"; message: string | null };

const noSubscription = () => () => {};
const asksForPractice = () => new URLSearchParams(window.location.search).has("practice");

/** Live when this build knows where the machine is; otherwise, or when asked for, practice with nothing at stake. */
export function BlindClaw() {
  const asked = useSyncExternalStore(noSubscription, asksForPractice, () => false);
  const [practicing, setPracticing] = useState(false);
  if (!blindConfigured || asked || practicing) return <Practice />;
  return <Live onPractice={() => setPracticing(true)} />;
}

function Practice() {
  const [source] = useState(() => createPracticeBlind());
  return <Game source={source} />;
}

function Live({ onPractice }: { onPractice: () => void }) {
  const guest = useSyncExternalStore(subscribeGuest, getGuestState, getServerGuestState);
  const ready = guest.phase === "ready";
  const source = useMemo(() => (ready ? browserBlind() : null), [ready]);
  if (source) return <Game source={source} onPractice={onPractice} />;
  return (
    <div className={game.setup}>
      <GuestGate />
      <button type="button" className={game.practiceLink} onClick={onPractice}>
        Play a practice match instead
      </button>
    </div>
  );
}

const bears = (count: number) => `${count} ${count === 1 ? "bear" : "bears"}`;

function describe({ coin, takes, winner }: Result, live: boolean): { title: string; detail: string } {
  const mine = takes.filter((take) => take === "you").length;
  const theirs = takes.filter((take) => take === "rival").length;
  const score = `You took ${bears(mine)} and your opponent took ${bears(theirs)}`;
  if (winner === "you") {
    return {
      title: "You win!",
      detail: `${score}${live ? `. ${amount(prizeOf(coin.entry))} ${coin.name} is yours` : ""}.`,
    };
  }
  if (winner === "rival") return { title: "Not this time", detail: `${score}.` };
  return { title: "A draw", detail: `${score}${live ? ", so your entry comes back to you" : ""}.` };
}

/** The bear with the most grip, for the claw to wait over. */
const strongest = (split: Split): Slot => (split.indexOf(Math.max(...split)) + 1) as Slot;

function Game({ source, onPractice }: { source: BlindSource; onPractice?: () => void }) {
  const live = source.kind === "live";
  const [coins, setCoins] = useState<Coin[] | null>(null);
  const [choice, setChoice] = useState(0);
  const [read, setRead] = useState<{ coin: number; held: bigint | null } | null>(null);
  const [split, setSplit] = useState<Split>(emptySplit);
  const [picked, setPicked] = useState<Slot | null>(null);
  const [phase, setPhase] = useState<Phase>({ name: "aim" });
  const [waiting, setWaiting] = useState<Waiting[]>([]);
  const [unseen, setUnseen] = useState<Result[]>([]);
  const [toppingUp, setToppingUp] = useState(false);
  const [returning, setReturning] = useState(false);
  const playing = useRef(false);
  const checking = useRef(false);

  const coin = coins?.[choice] ?? null;
  const held = read?.coin === choice ? read.held : null;

  const readBalance = useCallback(
    () =>
      source.balance(choice).then(
        (found) => setRead({ coin: choice, held: found }),
        (error) => console.warn("balance unavailable", error),
      ),
    [source, choice],
  );

  useEffect(() => {
    let current = true;
    let retry: ReturnType<typeof setTimeout>;
    const load = () =>
      source.coins().then(
        (found) => current && setCoins(found),
        (error) => {
          console.warn("could not look at the machine", error);
          if (current) retry = setTimeout(load, 4000);
        },
      );
    void load();
    return () => {
      current = false;
      clearTimeout(retry);
    };
  }, [source]);

  // Read again on coming back from a match, since the balance has moved.
  const aiming = phase.name === "aim";
  useEffect(() => {
    if (coins && aiming) void readBalance();
  }, [coins, aiming, readBalance]);

  /** Looks for a waiting split that someone has answered. */
  const catchUp = useCallback(async () => {
    if (checking.current || playing.current) return;
    checking.current = true;
    try {
      const found = await source.catchUp();
      setWaiting(found.waiting);
      if (found.results.length > 0) setUnseen((current) => [...current, ...found.results]);
    } catch (error) {
      console.warn("could not look back at your matches", error);
    } finally {
      checking.current = false;
    }
  }, [source]);

  const isWaiting = waiting.length > 0;
  useEffect(() => {
    const first = setTimeout(catchUp, 0);
    const poll = isWaiting ? setInterval(catchUp, 10_000) : undefined;
    return () => {
      clearTimeout(first);
      clearInterval(poll);
    };
  }, [catchUp, isWaiting]);

  const show = (result: Result) => setPhase({ name: "reveal", result, decided: [], announced: false });

  const drop = async () => {
    if (playing.current) return;
    playing.current = true;
    setPhase({ name: "locked", step: "preparing" });
    try {
      const outcome = await source.play(choice, split, (step) => setPhase({ name: "locked", step }));
      if (isResult(outcome)) {
        show(outcome);
      } else {
        setWaiting((current) => [...current, outcome]);
        setPhase({ name: "aim" });
      }
    } catch (error) {
      console.error("match failed", error);
      setPhase({ name: "failed", message: error instanceof BlindError ? error.message : null });
    } finally {
      playing.current = false;
    }
  };

  const topUp = source.topUp
    ? () => {
        setToppingUp(true);
        source
          .topUp?.()
          .then(readBalance, (error) => console.warn("could not get test tokens", error))
          .finally(() => setToppingUp(false));
      }
    : undefined;

  const takeBack = (id: bigint) => {
    setReturning(true);
    source
      .withdraw(id)
      .then(
        () => setWaiting((current) => current.filter((other) => other.id !== id)),
        (error) => console.warn("could not take the split back", error),
      )
      .then(readBalance)
      .finally(() => setReturning(false));
  };

  const decided = useCallback(
    (slots: Slot[]) => setPhase((current) => (current.name === "reveal" ? { ...current, decided: slots } : current)),
    [],
  );
  const revealed = useCallback(
    () => setPhase((current) => (current.name === "reveal" ? { ...current, announced: true } : current)),
    [],
  );

  const result = phase.name === "reveal" ? phase.result : null;
  const scene: Scene = result
    ? { kind: "contest", takes: result.takes }
    : phase.name === "locked"
      ? { kind: "locked", slot: strongest(split) }
      : { kind: "aim", slot: picked };
  const shown = result?.split ?? split;
  const looks: BearLook[] = BEAR_NAMES.map((name, bear) => {
    const tone =
      phase.name === "reveal" && phase.decided.includes((bear + 1) as Slot) ? phase.result.takes[bear] : undefined;
    return {
      image: ART.bears[2],
      tint: TINTS[bear],
      tag: tone ? TAKEN[tone] : shown[bear] > 0 ? `${name} · ${shown[bear]}` : name,
      tone,
    };
  });

  const summary = phase.name === "reveal" && phase.announced ? describe(phase.result, live) : null;
  const steps = STEPS.filter((step) => live || !step.live);
  const at = phase.name === "locked" ? steps.findIndex((step) => step.steps.includes(phase.step)) : -1;

  return (
    <div className={game.screen}>
      <div className={game.stage}>
        <Machine
          scene={scene}
          theme="sponsored"
          looks={looks}
          celebrate={Boolean(summary) && result?.winner === "you"}
          onPick={aiming ? setPicked : undefined}
          onDrop={aiming && coin && spent(split) > 0 && !(held !== null && held < coin.entry) ? drop : undefined}
          onDecided={decided}
          onRevealed={revealed}
        />
      </div>

      <aside className={game.panel}>
        <header className={game.intro}>
          <h1 className={game.heading}>Blind Claw</h1>
          <p className={game.sub}>Five bears, 100 grip, one secret split. Take more bears than your opponent.</p>
          {!live && <p className={game.banner}>Practice match: nothing is at stake.</p>}
        </header>

        {aiming && unseen.length > 0 && (
          <p className={styles.extra}>
            Someone answered your waiting split.
            <button
              type="button"
              className={game.practiceLink}
              onClick={() => {
                show(unseen[0]);
                setUnseen((current) => current.slice(1));
              }}
            >
              See who took what
            </button>
          </p>
        )}
        {aiming &&
          waiting.map((w) => (
            <p key={String(w.id)} className={styles.extra}>
              Your {amount(w.coin.entry)} {w.coin.name} split is sealed and waiting for an opponent.
              <button type="button" className={game.practiceLink} disabled={returning} onClick={() => takeBack(w.id)}>
                Take it back
              </button>
            </p>
          ))}

        {aiming &&
          (coins && coin ? (
            <GripControls
              looks={looks}
              split={split}
              onSplit={setSplit}
              picked={picked}
              onPicked={setPicked}
              coins={coins}
              coin={coin}
              onCoin={setChoice}
              held={held}
              onTopUp={topUp}
              toppingUp={toppingUp}
              onDrop={drop}
            />
          ) : (
            <div className={game.card}>Opening the machine…</div>
          ))}

        {phase.name === "locked" && (
          <div className={game.card}>
            <ol className={game.steps}>
              {steps.map((step, index) => (
                <li key={step.label} data-state={index < at ? "done" : index === at ? "now" : "next"}>
                  {step.label}
                </li>
              ))}
            </ol>
            <p className={game.sealed}>
              <span aria-hidden="true">✦</span> Only you can see how you shared your grip.
            </p>
          </div>
        )}

        {result && !summary && (
          <div className={game.card}>
            <RivalPortrait rival={result.rival} />
            <p>The claws are coming down…</p>
          </div>
        )}

        {result && summary && (
          <div className={game.card} data-winner={result.winner}>
            <RivalPortrait rival={result.rival} />
            <h2 className={game.resultTitle}>{summary.title}</h2>
            <p>Your opponent: {result.rival === "computer" ? "the computer" : "another player"}</p>
            <p>{summary.detail}</p>
            <button type="button" className={game.dropButton} onClick={() => setPhase({ name: "aim" })}>
              Play again
            </button>
          </div>
        )}

        {phase.name === "failed" && (
          <div className={game.card}>
            <h2 className={game.resultTitle}>Something went wrong</h2>
            <p>
              {phase.message ??
                (live
                  ? "Your tokens are safe. An unfinished match is completed when you come back."
                  : "Nothing was lost.")}
            </p>
            <button type="button" className={game.dropButton} onClick={() => setPhase({ name: "aim" })}>
              Try again
            </button>
            {onPractice && (
              <button type="button" className={game.practiceLink} onClick={onPractice}>
                Play a practice match instead
              </button>
            )}
          </div>
        )}

        {aiming && (
          <details className={styles.extra}>
            <summary>How it works</summary>
            <p>
              You and your opponent each share 100 grip between the same five bears, and neither sees the other&apos;s
              split. The stronger grip takes each bear. With equal grip the bear stays. Whoever takes more bears wins
              the pot, less ClawFi&apos;s 5%. There are no dice.
            </p>
          </details>
        )}

        <p className={game.visuallyHidden} role="status" aria-live="polite">
          {phase.name === "locked" ? steps[Math.max(at, 0)].label : summary ? `${summary.title} ${summary.detail}` : ""}
        </p>
      </aside>
    </div>
  );
}
