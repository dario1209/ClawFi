/** The machine as a yard at dusk: claws swaying under the dome, and bears lounging below them on cloud cushions. */
import { ART } from "@/lib/art";
import type { Room } from "@/lib/yield/room";
import { COLOR_NAMES, RAIL_SHOWN, RISK_NAMES, type BearView, type ClawView, type Snapshot } from "@/lib/yield/types";
import { Bear, Claw } from "./art";
import { amount, timeLeft } from "./format";
import styles from "./yield.module.css";

type Props = {
  snapshot: Snapshot;
  room: Room;
  now: number;
  onClaw: (claw: ClawView) => void;
  onFree: () => void;
  onBear: (bear: BearView) => void;
  onEmpty: () => void;
};

const CLAW_LIFE_SECONDS = 24 * 60 * 60;

/** What a bear is up to, in a few words for its tag. */
function doing(bear: BearView, now: number): string {
  if (!bear.case) return "Being checked";
  return bear.case.closesAt > now ? `Case open · ${timeLeft(bear.case.closesAt, now)}` : "Checking result…";
}

export function Scene({ snapshot, room, now, onClaw, onFree, onBear, onEmpty }: Props) {
  const { rail, waiting, bears, checking } = snapshot;
  const places = Array.from({ length: RAIL_SHOWN }, (_, i) => rail[i] ?? null);
  const more = waiting - rail.length;
  const claws = `${waiting} ${waiting === 1 ? "claw" : "claws"} waiting`;
  // With nobody else's bear in the yard there is nothing to catch yet, and new ones take a while to arrive.
  const coming = bears.every((bear) => !bear || bear.mine);
  return (
    <div className={styles.glass} data-checking={checking !== null}>
      <div className={styles.sky} />
      {/* eslint-disable-next-line @next/next/no-img-element -- painted cabinet part */}
      <img className={styles.dome} src={ART.cabinet.dome} alt="" />
      {/* eslint-disable-next-line @next/next/no-img-element -- painted cabinet part */}
      <img className={styles.column} src={ART.cabinet.column} alt="" />
      {/* eslint-disable-next-line @next/next/no-img-element -- painted cabinet part */}
      <img className={styles.column} src={ART.cabinet.column} alt="" />

      <ol className={styles.rail} aria-label={`${claws} to buy`}>
        {places.map((claw, i) => (
          <li key={claw?.id.toString() ?? `free-${i}`} className={styles.slot}>
            {claw ? (
              <button
                type="button"
                className={styles.clawButton}
                data-mine={claw.mine}
                style={{ animationDelay: `-${i * 0.7}s` }}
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
              <button type="button" className={styles.free} onClick={onFree} aria-label="Set a claw">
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
                  <small data-open={Boolean(bear.case)}>{doing(bear, now)}</small>
                  {bear.mine && <small>yours</small>}
                </span>
              </button>
            ) : (
              <button type="button" className={styles.emptySpot} onClick={onEmpty}>
                <span>
                  Room for {COLOR_NAMES[color] === "orange" ? "an" : "a"} {COLOR_NAMES[color]} bear
                </span>
              </button>
            )}
          </li>
        ))}
      </ul>

      <p className={styles.checking} role="status">
        {checking !== null
          ? "The claws are looking…"
          : coming
            ? "Bears are on the way. This can take a few minutes."
            : more > 0
              ? `${claws} · +${more} more`
              : claws}
      </p>
    </div>
  );
}
