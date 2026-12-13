"use client";

/** The cards that open over the machine: setting a claw, putting a position up, and looking at a claw or a bear. */
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  MAX_PERCENT,
  MIN_PERCENT,
  OFFERS,
  priceOf,
  RISK_NAMES,
  UNIT,
  type BearView,
  type ClawView,
  type Offer,
  type Risk,
} from "@/lib/yield/types";
import { TEMPERS, temperOf } from "@/lib/yield/room";
import { Bear, Claw } from "./art";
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
  look,
  onTopUp,
  onSet,
}: {
  money: bigint | null;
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
      <p className={styles.fine}>Waits 24 hours. Costs 1 test dollar. Money you do not spend comes back to you.</p>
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
        Put up a test loan and it becomes a bear. You only need to say the least you will take. If no claw reaches it,
        the bear waits and you can take it back.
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
      <p className={styles.fine}>ClawFi takes 4% of the position&apos;s worth out of the price. No sale, no fee.</p>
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

export function BearCard({
  bear,
  claws,
  name,
  now,
  onName,
  onTry,
  onWithdraw,
  onSetClaw,
}: {
  bear: BearView;
  /** The player's own claws. */
  claws: ClawView[];
  name: string;
  now: number;
  onName: (name: string) => void;
  onTry: (bear: BearView, claw: ClawView) => void;
  onWithdraw: (bear: BearView) => void;
  onSetClaw: () => void;
}) {
  const [pokes, setPokes] = useState(0);
  const able = claws.filter((claw) => bear.risk !== 0 && claw.risk >= bear.risk);
  return (
    <div className={styles.form}>
      <button type="button" className={styles.poke} onClick={() => setPokes(pokes + 1)} aria-label="Say hello">
        <span key={pokes} data-poked={pokes > 0}>
          <Bear color={bear.color} mood={pokes > 2 ? "happy" : "calm"} />
        </span>
      </button>
      <p className={styles.temper}>
        <strong>{TEMPERS[temperOf(bear.id)].name}.</strong> {TEMPERS[temperOf(bear.id)].line}
      </p>
      <label>
        <span>Name this bear</span>
        <span className={styles.field}>
          <input
            defaultValue={name}
            maxLength={20}
            placeholder="Only you see it"
            onBlur={(e) => onName(e.target.value)}
          />
        </span>
      </label>
      <dl className={styles.facts}>
        <dt>Worth</dt>
        <dd>{amount(bear.worth)}</dd>
        <dt>Risk</dt>
        <dd>{bear.risk ? RISK_NAMES[bear.risk] : "Not for sale any more"}</dd>
        <dt>Funds unlock</dt>
        <dd>{bear.unlockAt > now ? `in ${timeLeft(bear.unlockAt, now)}` : "now"}</dd>
        <dt>Minimum</dt>
        <dd>{bear.mine ? `${bear.minimum ?? "…"}%` : "secret"}</dd>
      </dl>
      {bear.mine ? (
        <button type="button" className={styles.secondary} onClick={() => onWithdraw(bear)}>
          Take my bear back
        </button>
      ) : bear.tried ? (
        <p className={styles.fine}>You have had your one try on this bear.</p>
      ) : able.length > 0 ? (
        <>
          <p className={styles.fine}>
            You get one try on this bear, with one of your claws. You pay your own percentage.
          </p>
          {able.map((claw) => (
            <button type="button" key={claw.id.toString()} className={styles.primary} onClick={() => onTry(bear, claw)}>
              Try with my {claw.percent ?? "…"}% claw
            </button>
          ))}
        </>
      ) : (
        <>
          <p className={styles.fine}>
            {claws.length > 0 ? "None of your claws takes this much risk." : "You have no claw in the machine yet."}
          </p>
          <button type="button" className={styles.primary} onClick={onSetClaw}>
            Set a claw
          </button>
        </>
      )}
    </div>
  );
}
