"use client";

/** The detective's kit: a drawing of each gadget, and what it shows about a case. */
import { useState } from "react";
import type { GadgetId } from "@/lib/yield/room";
import { LIQUIDATION_BPS, MAX_PERCENT, MIN_PERCENT, priceOf, type BearView, type ClawRecord } from "@/lib/yield/types";
import { amount, timeLeft } from "./format";
import styles from "./gadgets.module.css";

const INK = "#4a3a5e";
const BRASS = "#c79e6a";
const CORAL = "#e5636b";
const GLASS = "#cfe0f2";

export function GadgetArt({ id }: { id: GadgetId }) {
  return (
    <svg className={styles.art} viewBox="0 0 64 64" aria-hidden="true" strokeLinecap="round" strokeLinejoin="round">
      {id === "scales" && (
        <g fill="none" stroke={BRASS} strokeWidth="3">
          <path d="M32 12v40M20 54h24M10 18h44" />
          <path d="M10 18 3 34M10 18l7 16M54 18l-7 16M54 18l7 16" strokeWidth="1.5" />
          <path d="M2 34a8 7 0 0 0 16 0zM46 34a8 7 0 0 0 16 0z" fill={CORAL} strokeWidth="1.5" />
          <circle cx="32" cy="11" r="4" fill={BRASS} />
        </g>
      )}
      {id === "glass" && (
        <g>
          <path d="M39 39 56 56" stroke={INK} strokeWidth="9" />
          <circle cx="26" cy="26" r="18" fill={GLASS} stroke={BRASS} strokeWidth="5" />
          <path d="M16 23a11 11 0 0 1 9-8" fill="none" stroke="#fff" strokeWidth="3" />
        </g>
      )}
      {id === "storm" && (
        <g>
          <path d="M26 8h12v16a18 18 0 1 1-12 0z" fill={GLASS} stroke={BRASS} strokeWidth="3" />
          <path d="M17 42q8-6 15 0t15 0a15 15 0 0 1-30 0z" fill={INK} />
          <path d="M34 26l-6 9h6l-4 8" fill="none" stroke={CORAL} strokeWidth="2.5" />
          <path d="M23 8h18" stroke={BRASS} strokeWidth="5" />
        </g>
      )}
      {id === "notebook" && (
        <g>
          <rect x="14" y="8" width="38" height="48" rx="5" fill={INK} />
          <path d="M22 8v48" stroke={BRASS} strokeWidth="2.5" />
          <path d="M29 20h16M29 28h16M29 36h10" stroke="#fbf1de" strokeWidth="2.5" />
          <path d="M42 8v20l-4-4-4 4V8z" fill={CORAL} />
        </g>
      )}
      {id === "watch" && (
        <g>
          <path d="M28 8h8v7h-8z" fill={BRASS} />
          <circle cx="32" cy="36" r="21" fill="#fbf1de" stroke={BRASS} strokeWidth="5" />
          <path d="M32 24v12l9 6" fill="none" stroke={INK} strokeWidth="3" />
          <path d="M32 19v2M32 51v2M15 36h2M47 36h2" stroke={CORAL} strokeWidth="2.5" />
        </g>
      )}
    </svg>
  );
}

/** A list of what a gadget found, label and figure side by side. */
function Readings({ rows }: { rows: [string, string][] }) {
  return (
    <dl className={styles.readings}>
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Scales({ bear }: { bear: BearView }) {
  const [percent, setPercent] = useState(60);
  const pay = priceOf(bear.worth, percent);
  return (
    <>
      <label className={styles.slider}>
        <span>At {percent}% of its worth</span>
        <input
          type="range"
          min={MIN_PERCENT}
          max={MAX_PERCENT}
          value={percent}
          onChange={(event) => setPercent(Number(event.target.value))}
        />
      </label>
      <Readings
        rows={[
          ["You pay the seller", amount(pay)],
          ["Then you pay off its loan", amount(bear.owed)],
          ["When it wakes you collect", amount(bear.worth + bear.owed)],
          ["Your gain", amount(bear.worth - pay)],
        ]}
      />
      <p className={styles.note}>If the price of what is locked holds. Claw and clue fees are not counted.</p>
    </>
  );
}

/** How far, in whole percent, the price can fall before what is locked no longer covers the loan's floor. */
export function roomToFall(worth: bigint, owed: bigint): number {
  const value = worth + owed;
  const floor = (owed * BigInt(LIQUIDATION_BPS)) / 10_000n;
  return value > floor ? Number(((value - floor) * 100n) / value) : 0;
}

export function GadgetReading({
  id,
  bear,
  now,
  record,
}: {
  id: GadgetId;
  bear: BearView;
  now: number;
  record: ClawRecord[] | null;
}) {
  if (id === "scales") return <Scales bear={bear} />;
  if (id === "glass") {
    return (
      <Readings
        rows={[
          ["Locked inside", amount(bear.worth + bear.owed)],
          ["Loan on it", amount(bear.owed)],
          ["Price tag", amount(bear.worth)],
          ["Wakes", bear.unlockAt > now ? `in ${timeLeft(bear.unlockAt, now)}` : "it is awake"],
        ]}
      />
    );
  }
  if (id === "storm") {
    return bear.risk === 0 ? (
      <p>The storm has already broken. This bear can no longer be sold.</p>
    ) : (
      <>
        <p className={styles.big}>{roomToFall(bear.worth, bear.owed)}%</p>
        <p>
          The price of what is locked can fall this far before the loan is liquidated, and most of what is inside goes to
          paying it.
        </p>
      </>
    );
  }
  if (id === "notebook") {
    if (!record) return <p>Turning the pages…</p>;
    if (record.length === 0) return <p>Nothing written yet. A claw is noted here once it has finished.</p>;
    const rows = record.map((claw, i): [string, string] => [
      `${i + 1}. You offered ${claw.percent}%`,
      claw.caught ? "Caught" : "Missed",
    ]);
    return <Readings rows={rows} />;
  }
  return <p>It is ticking. One minute before a case with your claw closes, you will be told, while this page is open.</p>;
}
