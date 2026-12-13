/** The machine as a yard: claws swaying under the dome, and bears lounging below them on cloud cushions. */
import type { RefObject } from "react";
import { ART } from "@/lib/art";
import type { Room } from "@/lib/yield/room";
import { COLOR_NAMES, RISK_NAMES, type BearView, type ClawView, type Snapshot } from "@/lib/yield/types";
import { Bear, Claw } from "./art";
import { amount } from "./format";
import styles from "./yield.module.css";

type Props = {
  snapshot: Snapshot;
  room: Room;
  now: number;
  /** A claw or bear that is in the middle of a catch, so it is drawn by the lunge instead. */
  away: { claw: bigint; color: number } | null;
  stage: RefObject<HTMLDivElement | null>;
  onClaw: (claw: ClawView) => void;
  onFree: () => void;
  onBear: (bear: BearView) => void;
  onEmpty: () => void;
};

const CLAW_LIFE_SECONDS = 24 * 60 * 60;

export function Scene({ snapshot, room, now, away, stage, onClaw, onFree, onBear, onEmpty }: Props) {
  const { slots, bears, checking } = snapshot;
  const taken = slots.filter(Boolean).length;
  return (
    <div className={styles.glass} ref={stage} data-checking={checking !== null}>
      <div className={styles.backdrop} style={{ backgroundImage: `url(${ART.cabinet.backdrop})` }} />
      {/* eslint-disable-next-line @next/next/no-img-element -- painted cabinet part */}
      <img className={styles.dome} src={ART.cabinet.dome} alt="" />
      {/* eslint-disable-next-line @next/next/no-img-element -- painted cabinet part */}
      <img className={styles.column} src={ART.cabinet.column} alt="" />
      {/* eslint-disable-next-line @next/next/no-img-element -- painted cabinet part */}
      <img className={styles.column} src={ART.cabinet.column} alt="" />

      <ol className={styles.rail} aria-label={`${taken} of 10 claws are waiting to buy`}>
        {slots.map((claw, i) => (
          <li key={claw?.id.toString() ?? `free-${i}`} className={styles.slot}>
            {claw ? (
              <button
                type="button"
                className={styles.clawButton}
                data-mine={claw.mine}
                data-claw={claw.id.toString()}
                style={{ animationDelay: `-${i * 0.7}s`, visibility: away?.claw === claw.id ? "hidden" : undefined }}
                onClick={() => onClaw(claw)}
              >
                <span className={styles.cord} />
                <Claw look={claw.mine ? room.look : 0} />
                <span className={styles.percent}>{claw.mine ? `You ${claw.percent ?? "…"}%` : "?%"}</span>
                <span className={styles.risk} data-risk={claw.risk}>
                  {RISK_NAMES[claw.risk]}
                </span>
                {/* How much of its day a claw of yours has left, like a bowl running low. */}
                {claw.mine && (
                  <span className={styles.lasting}>
                    <span
                      style={{
                        width: `${Math.min(100, Math.max(4, ((claw.expiresAt - now) / CLAW_LIFE_SECONDS) * 100))}%`,
                      }}
                    />
                  </span>
                )}
              </button>
            ) : (
              <button type="button" className={styles.free} onClick={onFree} aria-label={`Set a claw in slot ${i + 1}`}>
                <span className={styles.cord} />
                <span className={styles.ring}>+</span>
              </button>
            )}
          </li>
        ))}
      </ol>

      <ul className={styles.yard}>
        {bears.map((bear, color) => (
          <li key={bear?.id.toString() ?? `none-${color}`} className={styles.spot} data-color={color}>
            {/* eslint-disable-next-line @next/next/no-img-element -- a painted cloud to sit on */}
            <img className={styles.seat} src={`${ART.showpiece}/cloud.webp`} alt="" />
            {bear ? (
              <button
                type="button"
                className={styles.bearButton}
                data-checking={checking === bear.id}
                data-mine={bear.mine}
                onClick={() => onBear(bear)}
                style={{ visibility: away?.color === color ? "hidden" : undefined }}
              >
                <span className={styles.drop}>
                  <Bear color={color} delay={color * 1.7} />
                </span>
                <span className={styles.tag}>
                  {room.names[String(bear.id)] && <em>{room.names[String(bear.id)]}</em>}
                  <strong>{amount(bear.worth)}</strong>
                  <span className={styles.risk} data-risk={bear.risk}>
                    {bear.risk ? RISK_NAMES[bear.risk] : "Closed"}
                  </span>
                  {bear.mine && <small>yours</small>}
                </span>
              </button>
            ) : (
              <button
                type="button"
                className={styles.emptySpot}
                onClick={onEmpty}
                style={{ visibility: away?.color === color ? "hidden" : undefined }}
              >
                <span>
                  Room for {COLOR_NAMES[color] === "orange" ? "an" : "a"} {COLOR_NAMES[color]} bear
                </span>
              </button>
            )}
          </li>
        ))}
      </ul>

      <p className={styles.checking} role="status">
        {checking !== null ? "The claws are looking…" : `${taken} of 10 claws waiting`}
      </p>
    </div>
  );
}
