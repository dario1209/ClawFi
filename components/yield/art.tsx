/** Yield Catcher's pictures, all made from the painted ClawFi world: the bears, the claws and the cabinet's pieces. */
import { ART } from "@/lib/art";
import { KEEPSAKES, type DecorId } from "@/lib/yield/room";
import { COLOR_NAMES } from "@/lib/yield/types";
import styles from "./art.module.css";

/* The painted rose bear, tinted once for each of the five colors. */
const BEAR_TINTS = [
  "hue-rotate(18deg) saturate(1.25)",
  "hue-rotate(38deg) saturate(1.5) brightness(1.06)",
  "hue-rotate(105deg) saturate(0.9)",
  "hue-rotate(200deg) saturate(0.95)",
  "hue-rotate(-35deg) saturate(1.05)",
];
/** Claw looks, one for each rank: copper, rose, silver and gold. */
export const CLAW_LOOKS = [
  { name: "Copper claw", tint: "none" },
  { name: "Rose claw", tint: "hue-rotate(-28deg) saturate(1.3)" },
  { name: "Silver claw", tint: "grayscale(0.85) brightness(1.15)" },
  { name: "Gold claw", tint: "hue-rotate(20deg) saturate(1.6) brightness(1.1)" },
];

const piece = (name: string) => `${ART.showpiece}/${name}.webp`;
const EYES = [
  { x: 385, y: 845.5 },
  { x: 442.5, y: 850.5 },
];

export type Mood = "calm" | "hurt" | "asleep" | "happy";

/**
 * A painted bear that breathes, looks about and blinks. A hurt one droops and wears a patch, a resting one sleeps,
 * and a happy one hops.
 */
export function Bear({ color, mood = "calm", delay = 0 }: { color: number; mood?: Mood; delay?: number }) {
  const label = `${COLOR_NAMES[color]} bear`;
  return (
    <svg
      viewBox="270 752 280 306"
      className={styles.bear}
      data-mood={mood}
      style={{ filter: BEAR_TINTS[color], animationDelay: `-${delay}s` }}
      role="img"
      aria-label={mood === "hurt" ? `Hurt ${label}` : label}
    >
      <g className={styles.hop} style={{ animationDelay: `-${delay}s` }}>
        <g className={styles.breathe} style={{ animationDelay: `-${delay}s` }}>
          <image href={piece("wager-body")} x="276" y="880" width="260" height="172" />
          <g className={styles.tilt} style={{ animationDelay: `-${delay}s` }}>
            <image href={piece("wager-head")} x="338" y="762" width="196" height="154" />
            <g className={styles.eyelids} style={{ animationDelay: `-${delay}s` }}>
              {EYES.map((eye) => (
                <g key={eye.x}>
                  <ellipse cx={eye.x} cy={eye.y} rx={8} ry={9} fill="#fdcfb9" />
                  <path d={`M${eye.x - 7} ${eye.y} q7 6 14 0`} />
                </g>
              ))}
            </g>
            {mood === "hurt" && (
              <g className={styles.patch} transform="translate(470 800) rotate(28)">
                <rect x="-24" y="-9" width="48" height="18" rx="9" />
                <rect x="-8" y="-9" width="16" height="18" />
              </g>
            )}
          </g>
          <image href={piece("wager-bow")} x="356" y="888" width="100" height="82" />
        </g>
      </g>
      {mood === "asleep" && (
        <g className={styles.zzz}>
          <text x="488" y="812">
            z
          </text>
          <text x="512" y="786">
            z
          </text>
        </g>
      )}
    </svg>
  );
}

/** A painted claw on its rod. Its two prongs can close. */
export function Claw({ look = 0, closed = false }: { look?: number; closed?: boolean }) {
  return (
    <svg
      viewBox="316 520 214 236"
      className={styles.claw}
      data-closed={closed}
      style={{ filter: CLAW_LOOKS[look]?.tint }}
      aria-hidden="true"
    >
      <image href={piece("wager-rod")} x="412" y="520" width="20" height="42" />
      <image className={styles.prongLeft} href={piece("wager-prong-left")} x="320" y="606" width="78" height="146" />
      <image className={styles.prongRight} href={piece("wager-prong-right")} x="452" y="606" width="76" height="146" />
      <image href={piece("wager-hub")} x="382" y="554" width="82" height="178" />
    </svg>
  );
}

/** A small painted picture from the cabinet. */
function Cut({ src, className }: { src: string; className?: string }) {
  // eslint-disable-next-line @next/next/no-img-element -- a small transparent cut-out
  return <img src={src} alt="" className={className} draggable={false} />;
}

export const Crystal = () => <Cut src={ART.cabinet.crystal} className={styles.crystalIcon} />;

/** One piece of furniture for the player's cabinet. */
export function DecorArt({ id }: { id: DecorId }) {
  switch (id) {
    case "cushion":
      return <Cut src={piece("cloud")} className={styles.cushion} />;
    case "rug":
      return (
        <span className={styles.rug}>
          {[0, 1, 2, 3, 4].map((i) => (
            <Cut key={i} src={piece("petal")} />
          ))}
        </span>
      );
    case "button":
      return <Cut src={ART.cabinet.button} className={styles.wide} />;
    case "ribbon":
      return (
        <span className={styles.bunting}>
          <Cut src={piece("wager-bow")} />
          <Cut src={piece("sponsored-bow")} />
          <Cut src={piece("wager-bow")} />
        </span>
      );
    case "joystick":
      return <Cut src={ART.cabinet.joystick} className={styles.tall} />;
    case "lamp":
      return <Cut src={ART.cabinet.crystal} className={styles.lamp} />;
    case "mobile":
      return (
        <span className={styles.mobile}>
          <Claw look={3} />
        </span>
      );
    case "machine":
      return <Cut src={piece("wager-base")} className={styles.tall} />;
  }
}

const KEEPSAKE_PICTURES = [
  ART.cabinet.button,
  ART.cabinet.joystick,
  ART.cabinet.crystal,
  piece("petal"),
  piece("wager-bow"),
  piece("sponsored-bow"),
  ART.claw.left,
  piece("cloud"),
];

export function KeepsakeArt({ kind }: { kind: number }) {
  return (
    <span className={styles.keepsake} title={KEEPSAKES[kind]}>
      <Cut src={KEEPSAKE_PICTURES[kind]} />
    </span>
  );
}
