"use client";

/** The cards that open over the machine: setting a claw, putting a position up, and looking at a claw. */
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  MAX_PERCENT,
  MIN_PERCENT,
  OFFERS,
  priceOf,
  RISK_NAMES,
  UNIT,
  type ClawView,
  type Offer,
  type Risk,
} from "@/lib/yield/types";
import { Claw } from "./art";
import { amount, timeLeft } from "./format";
import styles from "./yield.module.css";

export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog
      ref={dialog}
      className={styles.sheet}
      onClose={onClose}
      // A press outside the card closes it.
      onClick={(event) => event.target === dialog.current && onClose()}
    >
      <div className={styles.sheetBody}>
        <h2>{title}</h2>
        <button type="button" className={styles.close} onClick={onClose} aria-label="Close">
          ×
        </button>
        {children}
      </div>
    </dialog>
  );
}

const percentOk = (value: number) => Number.isInteger(value) && value >= MIN_PERCENT && value <= MAX_PERCENT;

export function SetClaw({
  money,
  fee,
  look,
  onTopUp,
  onSet,
}: {
  money: bigint | null;
  /** What hanging a claw costs now. */
  fee: bigint;
  look: number;
  onTopUp: () => void;
  onSet: (risk: Risk, percent: number, locked: bigint) => void;
}) {
  const [risk, setRisk] = useState<Risk>(2);
  const [percent, setPercent] = useState("75");
  const [locked, setLocked] = useState("500");
  const share = Number(percent);
  const whole = Number(locked);
  const value = Number.isFinite(whole) && whole > 0 ? BigInt(Math.round(whole * Number(UNIT))) : 0n;
  const short = money !== null && value > money;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (percentOk(share) && value > 0n && !short) onSet(risk, share, value);
  };

  return (
    <form onSubmit={submit} className={styles.form}>
      <div className={styles.preview}>
        <Claw look={look} />
      </div>
      <fieldset>
        <legend>Highest risk you accept</legend>
        <div className={styles.choices}>
          {([1, 2, 3] as const).map((level) => (
            <button type="button" key={level} aria-pressed={risk === level} onClick={() => setRisk(level)}>
              {RISK_NAMES[level]}
            </button>
          ))}
        </div>
      </fieldset>
      <label>
        <span>Your percentage of a position&apos;s worth</span>
        <span className={styles.field}>
          <input inputMode="numeric" value={percent} onChange={(e) => setPercent(e.target.value)} required />
          <em>% · secret</em>
        </span>
      </label>
      <label>
        <span>Money you lock</span>
        <span className={styles.field}>
          <input inputMode="decimal" value={locked} onChange={(e) => setLocked(e.target.value)} required />
          <em>secret</em>
        </span>
      </label>
      <p className={styles.fine}>
        {percentOk(share) && value > 0n
          ? `A position worth 200 would cost you ${amount(priceOf(200n * UNIT, share))}. Your claw can catch one worth up to ${amount((value * 100n) / BigInt(share))}.`
          : `Pick a whole percentage from ${MIN_PERCENT} to ${MAX_PERCENT}.`}
      </p>
      {short && (
        <p className={styles.warn}>
          You have {amount(money)} to lock.{" "}
          <button type="button" className={styles.link} onClick={onTopUp}>
            Get free test money
          </button>
        </p>
      )}
      <button type="submit" className={styles.primary} disabled={!percentOk(share) || value === 0n || short}>
        Set claw
      </button>
      <p className={styles.fine}>
        Waits 24 hours. Hanging it now costs {amount(fee)} in test money, and the price rises when a great many claws are
        hung in one day, to keep cheaters out. Money you do not spend comes back to you.
      </p>
    </form>
  );
}

export function Sell({ full, onSell }: { full: boolean; onSell: (offer: Offer["id"], minimum: number) => void }) {
  const [offer, setOffer] = useState<Offer["id"]>("stretched");
  const [minimum, setMinimum] = useState("60");
  const share = Number(minimum);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (percentOk(share) && !full) onSell(offer, share);
  };
  return (
    <form onSubmit={submit} className={styles.form}>
      <p className={styles.fine}>
        Put up a test loan and it becomes a bear. You only need to say the least you will take. If no waiting claw
        reaches it, its case opens for ten minutes and players send sealed claws. If none reaches it then, the bear goes
        home, and that position can be put up again after a day.
      </p>
      <fieldset>
        <legend>Your test position</legend>
        <div className={styles.offers}>
          {OFFERS.map((o) => (
            <button type="button" key={o.id} aria-pressed={offer === o.id} onClick={() => setOffer(o.id)}>
              <strong>{o.name}</strong>
              <span>Worth {amount(o.collateral - o.debt)}</span>
              <span className={styles.risk} data-risk={o.risk}>
                {RISK_NAMES[o.risk]} risk
              </span>
            </button>
          ))}
        </div>
      </fieldset>
      <label>
        <span>The least you will take, as a percentage of its worth</span>
        <span className={styles.field}>
          <input inputMode="numeric" value={minimum} onChange={(e) => setMinimum(e.target.value)} required />
          <em>% · secret</em>
        </span>
      </label>
      <p className={styles.fine}>
        Putting it up costs 1% of its worth. If it sells, ClawFi also takes 4% of its worth out of the price.
      </p>
      {full && <p className={styles.warn}>Five bears are already waiting. Try again when one has gone.</p>}
      <button type="submit" className={styles.primary} disabled={!percentOk(share) || full}>
        Put it in the machine
      </button>
    </form>
  );
}

export function ClawCard({
  claw,
  look,
  now,
  onWithdraw,
}: {
  claw: ClawView;
  look: number;
  now: number;
  onWithdraw: (claw: ClawView) => void;
}) {
  return (
    <div className={styles.form}>
      <div className={styles.preview}>
        <Claw look={claw.mine ? look : 0} />
      </div>
      <dl className={styles.facts}>
        <dt>Takes risk</dt>
        <dd>up to {RISK_NAMES[claw.risk].toLowerCase()}</dd>
        <dt>Percentage</dt>
        <dd>{claw.mine ? `${claw.percent ?? "…"}%` : "secret"}</dd>
        <dt>Money locked</dt>
        <dd>{claw.mine ? (claw.locked === undefined ? "…" : amount(claw.locked)) : "secret"}</dd>
        <dt>Time left</dt>
        <dd>{claw.expiresAt > now ? timeLeft(claw.expiresAt, now) : "over"}</dd>
      </dl>
      {claw.mine ? (
        <button type="button" className={styles.secondary} onClick={() => onWithdraw(claw)}>
          Take my claw back
        </button>
      ) : (
        <p className={styles.fine}>Another player&apos;s claw. Its numbers stay theirs.</p>
      )}
    </div>
  );
}
