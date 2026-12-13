"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { GuestGate } from "@/components/GuestGate";
import { ART } from "@/lib/art";
import { getGuestState, getServerGuestState, subscribeGuest } from "@/lib/guest/session";
import { browserStore, memoryStore, type KeyValueStore } from "@/lib/guest/storage";
import { browserYield, catcherConfigured } from "@/lib/yield/browser";
import { createPreviewYield } from "@/lib/yield/preview";
import { buy, emptyRoom, loadRoom, place, rename, reward, saveRoom, KEEPSAKES, type Room } from "@/lib/yield/room";
import {
  COLOR_NAMES,
  YieldError,
  type BearView,
  type ClawRecord,
  type ClawView,
  type Outcome,
  type Progress,
  type Snapshot,
  type Step,
  type Visit,
  type YieldSource,
} from "@/lib/yield/types";
import { Album } from "./Album";
import { Bear, Claw, Crystal } from "./art";
import { Cabinet } from "./Cabinet";
import { amount } from "./format";
import { Lunge, measure, type Grab } from "./Lunge";
import { Scene } from "./Scene";
import { BearCard, ClawCard, Sell, SetClaw, Sheet } from "./Sheets";
import styles from "./yield.module.css";

const STEPS: Record<Step, string> = {
  preparing: "Getting your claw ready…",
  sealing: "Sealing your secret numbers…",
  sending: "Sending it to the machine…",
  checking: "The claws are looking…",
};
type Tab = "machine" | "cabinet" | "album";
type Open = { kind: "claw" } | { kind: "sell" } | { kind: "bear"; id: bigint } | { kind: "view"; id: bigint } | null;

const noSubscription = () => () => {};
const asksForPreview = () => new URLSearchParams(window.location.search).has("preview");

/** Live when this build knows where the machine is; otherwise, or when asked for, a preview that moves nothing. */
export function YieldCatcher() {
  const asked = useSyncExternalStore(noSubscription, asksForPreview, () => false);
  return !catcherConfigured || asked ? <Preview /> : <Live />;
}

function Preview() {
  const [game] = useState(() => ({ source: createPreviewYield(), store: memoryStore(), owner: "preview" }));
  return <Game {...game} />;
}

function Live() {
  const guest = useSyncExternalStore(subscribeGuest, getGuestState, getServerGuestState);
  const ready = guest.phase === "ready";
  const game = useMemo(() => (ready ? { ...browserYield(), store: browserStore() } : null), [ready]);
  return game ? <Game {...game} /> : <GuestGate />;
}

/** One round button of the machine's menu, with a painted piece on it. */
function DockButton({
  label,
  icon,
  current,
  disabled,
  badge,
  onClick,
}: {
  label: string;
  icon: string;
  current?: boolean;
  disabled?: boolean;
  badge?: number;
  onClick: () => void;
}) {
  return (
    <button type="button" aria-current={current ? "page" : undefined} disabled={disabled} onClick={onClick}>
      <span>
        {/* eslint-disable-next-line @next/next/no-img-element -- a small painted icon */}
        <img src={icon} alt="" />
        {Boolean(badge) && <b>{badge}</b>}
      </span>
      {label}
    </button>
  );
}

function words(outcome: Outcome): string {
  const bear = `the ${COLOR_NAMES[outcome.color]} bear`;
  switch (outcome.kind) {
    case "caught":
      return `You caught ${bear} for ${amount(outcome.paid)}. It is in your cabinet and needs patching.`;
    case "missed":
      return `Your claw came up empty. ${bear[0].toUpperCase()}${bear.slice(1)} stays in the machine.`;
    case "sold":
      return `Sold! ${bear[0].toUpperCase()}${bear.slice(1)} found a home and you got ${amount(outcome.received)}.`;
    case "waiting":
      return `No claw took ${bear} yet. It is waiting in the machine.`;
  }
}

function Game({ source, store, owner }: { source: YieldSource; store: KeyValueStore; owner: string }) {
  const preview = source.kind === "preview";
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [record, setRecord] = useState<ClawRecord[] | null>(null);
  const [room, setRoom] = useState<Room>(emptyRoom);
  const [tab, setTab] = useState<Tab>("machine");
  const [open, setOpen] = useState<Open>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; good: boolean } | null>(null);
  const [visits, setVisits] = useState<Visit[]>([]);
  const [grab, setGrab] = useState<Grab | null>(null);
  const [now, setNow] = useState(() => Date.now() / 1000);
  const stage = useRef<HTMLDivElement>(null);
  const loading = useRef(false);
  const working = useRef(false);
  const grabbing = useRef(false);
  const afterGrab = useRef<(() => void) | null>(null);

  // A message is shown long enough to read, then leaves.
  useEffect(() => {
    if (!notice) return;
    const gone = setTimeout(() => setNotice(null), notice.good ? 6000 : 9000);
    return () => clearTimeout(gone);
  }, [notice]);

  /** Changes the player's room and keeps it. */
  const keep = useCallback(
    (change: (room: Room) => Room) =>
      setRoom((current) => {
        const next = change(current);
        saveRoom(store, owner, next);
        return next;
      }),
    [store, owner],
  );

  const refresh = useCallback(async () => {
    if (loading.current) return;
    loading.current = true;
    try {
      const next = await source.load();
      setSnapshot(next);
      // Rewards are worked out from the saved room, so showing them twice gives nothing twice.
      const result = reward(loadRoom(store, owner), next.caught, next.sold);
      // Held back while the claw is still on its way, so the reward does not give the catch away.
      if (grabbing.current) return;
      if (result.gained > 0) {
        saveRoom(store, owner, result.room);
        const keepsake = result.kept.map((k) => ` and a ${KEEPSAKES[k.kind].toLowerCase()}`).join("");
        setNotice((current) => ({
          text: `${current?.good ? `${current.text} ` : ""}You earned ${result.gained} crystals${keepsake}.`,
          good: true,
        }));
      }
      setRoom(result.room);
      // Never taken while the player is busy, so a replay does not cover a catch in progress.
      if (!working.current) {
        const seen = await source.visits();
        if (seen.length > 0) setVisits((current) => [...current, ...seen].slice(-6));
      }
    } catch (error) {
      console.warn("could not look at the machine", error);
    } finally {
      loading.current = false;
    }
  }, [source, store, owner]);

  useEffect(() => {
    const first = setTimeout(refresh, 0);
    const poll = setInterval(refresh, preview ? 1000 : 8000);
    const clock = setInterval(() => setNow(Date.now() / 1000), 1000);
    return () => {
      clearTimeout(first);
      clearInterval(poll);
      clearInterval(clock);
    };
  }, [refresh, preview]);

  // The record is opened only when the album is, and again when a claw of the player's has gone.
  const hanging = snapshot?.slots.filter((claw) => claw?.mine).length ?? 0;
  const caughtCount = snapshot?.album.length ?? 0;
  useEffect(() => {
    if (tab !== "album") return;
    source.record().then(setRecord, (error) => console.warn("could not open the record", error));
  }, [tab, source, hanging, caughtCount]);

  /** Runs one thing the player asked for, saying where it has got to and what came of it. */
  async function act<T>(job: (progress: Progress) => Promise<T>, after?: (result: T) => void) {
    if (working.current) return;
    working.current = true;
    setOpen(null);
    setNotice(null);
    setBusy(STEPS.preparing);
    try {
      const result = await job((step) => setBusy(STEPS[step]));
      after?.(result);
    } catch (error) {
      console.warn(error);
      grabbing.current = false;
      setNotice({
        text: error instanceof YieldError ? error.message : "That did not go through. Please try again in a moment.",
        good: false,
      });
    } finally {
      working.current = false;
      setBusy(null);
      void refresh();
    }
  }

  const say = (text: string) => setNotice({ text, good: true });

  const tryBear = (bear: BearView, claw: ClawView) => {
    const path = measure(stage.current, claw.id, bear.color);
    grabbing.current = Boolean(path);
    void act(
      (progress) => source.tryBear(bear.id, claw.id, progress),
      (outcome) => {
        if (!path) return say(words(outcome));
        afterGrab.current = () => say(words(outcome));
        setGrab({ claw: claw.id, color: bear.color, caught: outcome.kind === "caught", path });
      },
    );
  };

  const endGrab = useCallback(() => {
    grabbing.current = false;
    setGrab(null);
    afterGrab.current?.();
    afterGrab.current = null;
    void refresh();
  }, [refresh]);

  if (!snapshot) {
    return (
      <section className="play__card" aria-live="polite">
        <h2 className="play__title">
          Opening the machine
          <span className="play__dot" aria-hidden="true" />
        </h2>
      </section>
    );
  }

  const mine = snapshot.slots.filter((claw): claw is ClawView => Boolean(claw?.mine));
  const bear = open?.kind === "bear" ? snapshot.bears.find((b) => b?.id === open.id) : null;
  const claw = open?.kind === "view" ? snapshot.slots.find((c) => c?.id === open.id) : null;
  const hurt = snapshot.caught.filter((b) => b.state === "hurt" || b.state === "ready").length;
  const full = snapshot.bears.every(Boolean);
  const topUp = () =>
    void act(
      () => source.topUp(),
      () => say("Test money added."),
    );
  const visit = visits[0];

  return (
    <div className={styles.game}>
      <header className={styles.head}>
        <div>
          <h1>Yield Catcher</h1>
          <p>Set your claw. Catch what others let go.</p>
        </div>
        <p className={styles.wallet}>
          <span>
            <Crystal /> {room.crystals}
          </span>
          <span>
            Claw money <strong>{snapshot.money === null ? "…" : amount(snapshot.money)}</strong>
          </span>
          <button type="button" className={styles.link} onClick={topUp} disabled={Boolean(busy)}>
            Get test money
          </button>
        </p>
      </header>
      {preview && <p className={styles.banner}>Preview: made-up rivals, fast time, nothing real.</p>}

      <p className={styles.status} role="status" data-good={notice?.good} data-show={Boolean(busy ?? notice)}>
        {busy ?? notice?.text}
      </p>

      {tab === "machine" && (
        <>
          <div className={styles.machine}>
            <Scene
              snapshot={snapshot}
              room={room}
              now={now}
              away={grab}
              stage={stage}
              onClaw={(c) => setOpen({ kind: "view", id: c.id })}
              onFree={() => setOpen({ kind: "claw" })}
              onBear={(b) => setOpen({ kind: "bear", id: b.id })}
              onEmpty={() => setOpen({ kind: "sell" })}
            />
            {grab && (
              <div className={styles.overlay}>
                <Lunge grab={grab} look={room.look} onDone={endGrab} />
              </div>
            )}
          </div>
          <details className={styles.how}>
            <summary>How it works</summary>
            <p>
              <strong>A claw</strong> is a standing offer to buy: the most risk you accept, and a secret percentage of a
              position&apos;s worth.
            </p>
            <p>
              <strong>A bear</strong> is one position someone wants to sell. A new bear is checked against every claw at
              once, and the highest percentage that is enough catches it. You pay your own percentage.
            </p>
            <p>
              A bear nobody catches waits here. A claw set later gets one try on it. Nobody ever sees what a losing claw
              offered.
            </p>
          </details>
        </>
      )}
      {tab === "cabinet" && (
        <Cabinet
          caught={snapshot.caught}
          room={room}
          now={now}
          busy={Boolean(busy)}
          onPatch={(b) =>
            void act(
              () => source.patch(b.id),
              () => say("All patched up. Let it rest."),
            )
          }
          onCollect={(b) =>
            void act(
              () => source.collect(b.id),
              () => say("Home safe."),
            )
          }
          onBuy={(id) => keep((r) => buy(r, id))}
          onPlace={(spot, id) => keep((r) => place(r, spot, id))}
          onName={(id, name) => keep((r) => rename(r, id, name))}
          onMachine={() => setTab("machine")}
        />
      )}
      {tab === "album" && (
        <Album snapshot={snapshot} record={record} look={room.look} onLook={(look) => keep((r) => ({ ...r, look }))} />
      )}

      <nav className={styles.dock} aria-label="Yield Catcher">
        <DockButton
          label="Machine"
          icon={ART.showpiece + "/wager-base.webp"}
          current={tab === "machine"}
          onClick={() => setTab("machine")}
        />
        <DockButton
          label="Set a claw"
          icon={ART.cabinet.button}
          disabled={Boolean(busy)}
          onClick={() => setOpen({ kind: "claw" })}
        />
        <DockButton
          label="Sell"
          icon={ART.cabinet.joystick}
          disabled={Boolean(busy)}
          onClick={() => setOpen({ kind: "sell" })}
        />
        <DockButton
          label="My cabinet"
          icon={ART.showpiece + "/wager-bow.webp"}
          current={tab === "cabinet"}
          badge={hurt}
          onClick={() => setTab("cabinet")}
        />
        <DockButton
          label="Album"
          icon={ART.cabinet.crystal}
          current={tab === "album"}
          onClick={() => setTab("album")}
        />
      </nav>

      {open?.kind === "claw" && (
        <Sheet title="Set your claw" onClose={() => setOpen(null)}>
          <SetClaw
            money={snapshot.money}
            look={room.look}
            onTopUp={topUp}
            onSet={(risk, percent, locked) =>
              void act(
                (progress) => source.setClaw(risk, percent, locked, progress),
                () => say("Your claw is hanging. Come back to see what it caught."),
              )
            }
          />
        </Sheet>
      )}
      {open?.kind === "sell" && (
        <Sheet title="Sell a position" onClose={() => setOpen(null)}>
          <Sell
            full={full}
            onSell={(offer, minimum) =>
              void act(
                (progress) => source.sell(offer, minimum, progress),
                (outcome) => say(words(outcome)),
              )
            }
          />
        </Sheet>
      )}
      {claw && (
        <Sheet title={claw.mine ? "Your claw" : "A claw"} onClose={() => setOpen(null)}>
          <ClawCard
            claw={claw}
            look={room.look}
            now={now}
            onWithdraw={(c) =>
              void act(
                () => source.withdrawClaw(c.id),
                () => say("Your claw and its money are back."),
              )
            }
          />
        </Sheet>
      )}
      {bear && (
        <Sheet
          title={room.names[String(bear.id)] ?? `The ${COLOR_NAMES[bear.color]} bear`}
          onClose={() => setOpen(null)}
        >
          <BearCard
            bear={bear}
            claws={mine}
            name={room.names[String(bear.id)] ?? ""}
            now={now}
            onName={(name) => keep((r) => rename(r, bear.id, name))}
            onTry={tryBear}
            onWithdraw={(b) =>
              void act(
                () => source.withdrawBear(b.id),
                () => say("Your bear is back with you."),
              )
            }
            onSetClaw={() => setOpen({ kind: "claw" })}
          />
        </Sheet>
      )}

      {visit && !open && !busy && !grab && (
        <Sheet key={visit.id.toString()} title="While you were away" onClose={() => setVisits((v) => v.slice(1))}>
          <div className={styles.form}>
            <div className={styles.replay} data-lunged={visit.lunged} data-caught={visit.caught}>
              {visit.lunged && (
                <span className={styles.replayClaw}>
                  <Claw look={room.look} closed={visit.caught} />
                </span>
              )}
              <span className={styles.replayBear}>
                <Bear color={visit.color} mood={visit.caught ? "happy" : "calm"} />
              </span>
            </div>
            <p>
              A {COLOR_NAMES[visit.color]} bear worth {amount(visit.worth)} came by.{" "}
              {visit.caught
                ? "Your claw caught it!"
                : visit.lunged
                  ? "Your claw went for it and came up empty."
                  : "Your claws stayed where they were."}
            </p>
            <button type="button" className={styles.primary} onClick={() => setVisits((v) => v.slice(1))}>
              {visits.length > 1 ? "Next" : "Back to the machine"}
            </button>
          </div>
        </Sheet>
      )}
    </div>
  );
}
