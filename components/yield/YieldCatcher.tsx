"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { GuestGate } from "@/components/GuestGate";
import { ART } from "@/lib/art";
import { getGuestState, getServerGuestState, subscribeGuest } from "@/lib/guest/session";
import { browserStore, memoryStore, type KeyValueStore } from "@/lib/guest/storage";
import { browserYield, catcherConfigured } from "@/lib/yield/browser";
import { createPreviewYield } from "@/lib/yield/preview";
import { buy, collected, emptyRoom, GADGETS, has, loadRoom, rename, repaid, reward, saveRoom, sums, type Room } from "@/lib/yield/room";
import {
  COLOR_NAMES,
  YieldError,
  type CaughtView,
  type ClawRecord,
  type Outcome,
  type Progress,
  type Snapshot,
  type Step,
  type Visit,
  type YieldSource,
} from "@/lib/yield/types";
import { Album } from "./Album";
import { Crystal } from "./art";
import { Cabinet } from "./Cabinet";
import { CaseFile } from "./CaseFile";
import { amount, timeLeft } from "./format";
import { HowToPlay } from "./HowToPlay";
import { Replay } from "./Replay";
import { Scene } from "./Scene";
import { ClawCard, Sell, SetClaw, Sheet } from "./Sheets";
import { Sums } from "./Sums";
import styles from "./yield.module.css";

const STEPS: Record<Step, string> = {
  preparing: "Getting your claw ready…",
  sealing: "Sealing your secret numbers…",
  sending: "Sending it to the machine…",
  checking: "The claws are looking…",
  reading: "Listening for the answer…",
};
type Tab = "machine" | "cabinet" | "album";
type Open = { kind: "claw" } | { kind: "sell" } | { kind: "view"; id: bigint } | null;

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

/** What a collected bear brought, and how that compares with what it cost. */
function Homecoming({ bear, room, onClose }: { bear: CaughtView; room: Room; onClose: () => void }) {
  const figures = sums(room, bear.id, bear.paid);
  return (
    <div className={styles.form}>
      <p>
        <strong>You collected {amount(bear.collateral)}.</strong> It is in your wallet as the asset that was locked, so
        your claw money does not change.
      </p>
      <Sums paid={bear.paid} {...figures} />
      <p className={styles.fine}>Claw and clue fees are not counted. The case file is in your cabinet.</p>
      <button type="button" className={styles.primary} onClick={onClose}>
        Back to my cabinet
      </button>
    </div>
  );
}

function words(outcome: Outcome): string {
  const bear = `the ${COLOR_NAMES[outcome.color]} bear`;
  return outcome.kind === "sold"
    ? `Sold! T${bear.slice(1)} found a home and you got ${amount(outcome.received)}.`
    : `No waiting claw took ${bear}. Its case is open.`;
}

function Game({ source, store, owner }: { source: YieldSource; store: KeyValueStore; owner: string }) {
  const preview = source.kind === "preview";
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [record, setRecord] = useState<ClawRecord[] | null>(null);
  const [room, setRoom] = useState<Room>(emptyRoom);
  const [tab, setTab] = useState<Tab>("machine");
  const [open, setOpen] = useState<Open>(null);
  /** The bear whose case is on screen. */
  const [caseId, setCaseId] = useState<bigint | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; good: boolean } | null>(null);
  const [visits, setVisits] = useState<Visit[]>([]);
  /** A bear just collected, shown with what it brought. */
  const [home, setHome] = useState<CaughtView | null>(null);
  const [now, setNow] = useState(() => Date.now() / 1000);
  const loading = useRef(false);
  const working = useRef(false);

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
      if (result.gained > 0) {
        saveRoom(store, owner, result.room);
        const file = result.filed > 0 ? " and closed a case file" : "";
        setNotice((current) => ({
          text: `${current?.good ? `${current.text} ` : ""}You earned ${result.gained} crystals${file}.`,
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
  const hanging = snapshot?.rail.filter((claw) => claw.mine).length ?? 0;
  const caughtCount = snapshot?.album.length ?? 0;
  const readRecord = useCallback(() => {
    source.record().then(setRecord, (error) => console.warn("could not open the record", error));
  }, [source]);
  useEffect(() => {
    if (tab === "album") readRecord();
  }, [tab, readRecord, hanging, caughtCount]);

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

  const onCase = caseId === null ? null : snapshot.bears.find((b) => b?.id === caseId);
  const claw = open?.kind === "view" ? snapshot.rail.find((c) => c.id === open.id) : null;
  const show = (next: Tab) => {
    setCaseId(null);
    setTab(next);
  };
  const hurt = snapshot.caught.filter((b) => b.state === "hurt" || b.state === "ready").length;
  const full = snapshot.bears.every(Boolean);
  const topUp = () =>
    void act(
      () => source.topUp(),
      () => say("Test money added."),
    );
  const visit = visits[0];
  // The pocket watch speaks up in the last minute of a case the player has something riding on.
  const closing = has(room, "watch")
    ? snapshot.bears.find(
        (b) => b?.case && (b.mine || b.case.myClaw) && b.case.closesAt > now && b.case.closesAt - now <= 60,
      )
    : null;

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

      {closing?.case && (
        <p className={styles.refund} role="alert">
          Your pocket watch: the {COLOR_NAMES[closing.color]} bear&apos;s case closes in{" "}
          {timeLeft(closing.case.closesAt, now)}.
        </p>
      )}

      {snapshot.refunds.length > 0 && (
        <p className={styles.refund}>
          A claw of yours did not catch and still holds your money.{" "}
          <button
            type="button"
            className={styles.link}
            disabled={Boolean(busy)}
            onClick={() =>
              void act(
                () => source.reclaim(),
                () => say("Your money is back."),
              )
            }
          >
            Take it back
          </button>
        </p>
      )}

      {tab === "machine" && caseId !== null && (
        <>
          {onCase ? (
            <CaseFile
              key={caseId.toString()}
              bear={onCase}
              name={room.names[String(caseId)] ?? ""}
              now={now}
              money={snapshot.money}
              look={room.look}
              caught={snapshot.album.length}
              busy={Boolean(busy)}
              kit={GADGETS.filter((gadget) => has(room, gadget.id)).map((gadget) => gadget.id)}
              record={record}
              onNotebook={readRecord}
              onBack={() => setCaseId(null)}
              onName={(name) => keep((r) => rename(r, caseId, name))}
              onDrawer={(drawer) =>
                void act(
                  (progress) => source.openDrawer(caseId, drawer, progress),
                  (inside) => say(inside ? "The number is in there." : "Not in there."),
                )
              }
              onEnter={(percent, locked) =>
                void act(
                  (progress) => source.enterCase(caseId, percent, locked, progress),
                  () => say("Your sealed claw is in."),
                )
              }
              onTopUp={topUp}
            />
          ) : (
            <section className={styles.closed}>
              <h2>This case has closed</h2>
              <p>If your claw caught the bear, it is waiting in My cabinet.</p>
              <button type="button" className={styles.primary} onClick={() => setCaseId(null)}>
                Back to the machine
              </button>
            </section>
          )}
        </>
      )}
      {tab === "machine" && caseId === null && (
        <>
          <Scene
            snapshot={snapshot}
            room={room}
            now={now}
            onClaw={(c) => setOpen({ kind: "view", id: c.id })}
            onFree={() => setOpen({ kind: "claw" })}
            onBear={(b) => setCaseId(b.id)}
            onEmpty={() => setOpen({ kind: "sell" })}
          />
          <details className={styles.how}>
            <summary>How to play</summary>
            <HowToPlay />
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
              () => {
                keep((r) => repaid(r, b.id, b.debt));
                say("All patched up. Let it rest.");
              },
            )
          }
          onCollect={(b) =>
            void act(
              () => source.collect(b.id),
              () => {
                keep((r) => collected(r, b.id, b.collateral));
                setHome(b);
              },
            )
          }
          onBuy={(id) => keep((r) => buy(r, id))}
          onName={(id, name) => keep((r) => rename(r, id, name))}
          onMachine={() => show("machine")}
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
          onClick={() => show("machine")}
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
          onClick={() => show("cabinet")}
        />
        <DockButton
          label="Collection"
          icon={ART.cabinet.crystal}
          current={tab === "album"}
          onClick={() => show("album")}
        />
      </nav>

      {open?.kind === "claw" && (
        <Sheet title="Set your claw" onClose={() => setOpen(null)}>
          <SetClaw
            money={snapshot.money}
            fee={snapshot.nextClawFee}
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
      {!room.helped && !open && !busy && (
        <Sheet title="How to play" onClose={() => keep((r) => ({ ...r, helped: true }))}>
          <div className={styles.form}>
            <HowToPlay />
            <button type="button" className={styles.primary} onClick={() => keep((r) => ({ ...r, helped: true }))}>
              Start playing
            </button>
          </div>
        </Sheet>
      )}
      {home && !open && !busy && (
        <Sheet title="Home safe" onClose={() => setHome(null)}>
          <Homecoming bear={home} room={room} onClose={() => setHome(null)} />
        </Sheet>
      )}
      {room.helped && visit && !home && !open && !busy && (
        <Sheet
          key={visit.id.toString()}
          title={visit.sealed ? "Case closed" : "While you were away"}
          onClose={() => setVisits((v) => v.slice(1))}
        >
          <div className={styles.form}>
            <Replay color={visit.color} caught={visit.caught} look={room.look} />
            <p>
              {visit.sealed ? "The" : "A"} {COLOR_NAMES[visit.color]} bear worth {amount(visit.worth)}
              {visit.sealed ? " has been decided. " : " came by. "}
              {visit.caught
                ? "Your claw caught it!"
                : visit.sealed
                  ? "Your sealed claw did not take it, and its money comes back to you."
                  : "Your claw went for it and came up empty."}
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
