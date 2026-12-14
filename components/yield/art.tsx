/** Yield Catcher's pictures, all made from the painted ClawFi world: the bears, the claws and the cabinet's pieces. */
import { useId } from "react";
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

const BEAR_VIEW = "270 752 280 306";
const after = (delay: number) => ({ animationDelay: `-${delay}s` });

const CROWN = "M378 806C374 766 398 741 434 741C470 741 495 768 492 812C458 795 412 793 378 806Z";
const BACK_BRIM = "M466 776C494 780 516 800 518 818C505 826 486 817 476 800Z";
const FLAP = "M380 770C392 762 408 772 414 792C408 804 392 808 381 802C374 790 374 778 380 770Z";
const FRONT_BRIM = "M384 802C412 790 458 791 488 808C486 822 468 828 446 820C420 811 396 813 376 822C369 818 372 808 384 802Z";

/** A tweed detective's hat with its ear flap tied up, drawn in the bear's own measurements. */
function Deerstalker() {
  const id = useId();
  const tweed = `url(#${id}-tweed)`;
  const cloth = (d: string) => (
    <>
      <path d={d} fill={tweed} />
      <path d={d} fill={`url(#${id}-shade)`} stroke="#5d3b33" strokeWidth="2.3" />
    </>
  );
  return (
    <g transform="rotate(4 434 800)">
      <defs>
        <pattern id={`${id}-tweed`} width="14" height="14" patternUnits="userSpaceOnUse" patternTransform="rotate(12)">
          <rect width="14" height="14" fill="#a7795f" />
          <path d="M0 3H14M3 0V14" stroke="#7d5546" strokeWidth="3" opacity="0.55" />
          <path d="M0 10H14" stroke="#e5636b" strokeWidth="1" opacity="0.75" />
          <path d="M10 0V14" stroke="#f3dcc0" strokeWidth="1" opacity="0.55" />
        </pattern>
        <radialGradient id={`${id}-shade`} cx="0.38" cy="0.25" r="0.85">
          <stop offset="0" stopColor="#fff3df" stopOpacity="0.45" />
          <stop offset="0.5" stopColor="#fff3df" stopOpacity="0" />
          <stop offset="1" stopColor="#2e1820" stopOpacity="0.5" />
        </radialGradient>
      </defs>
      <ellipse cx="434" cy="812" rx="56" ry="9" fill="#5a2f2a" opacity="0.22" />
      {cloth(BACK_BRIM)}
      {cloth(CROWN)}
      <path d="M434 742C420 754 414 774 415 795M434 742C450 754 458 773 458 796" fill="none" stroke="#5d3b33" opacity="0.6" />
      {cloth(FLAP)}
      <path
        d="M385 773C395 769 405 777 409 791C404 799 394 802 386 798C381 789 381 780 385 773Z"
        fill="none"
        stroke="#f3dcc0"
        strokeDasharray="3 4"
      />
      <path d="M396 774C406 762 418 751 431 744" fill="none" stroke="#6d2f38" strokeWidth="3.4" />
      {cloth(FRONT_BRIM)}
      <path d="M381 815C402 805 424 806 448 815C464 821 476 819 483 812" fill="none" stroke="#f3dcc0" strokeDasharray="3 4" />
      <circle cx="396" cy="788" r="4.2" fill="#d9ad62" stroke="#7a5526" />
      <path
        d="M433 742C420 726 404 730 409 741C413 750 425 746 433 742C441 725 460 729 456 740C453 749 441 746 433 742Z"
        fill="#e5636b"
        stroke="#9c3844"
      />
      <path d="M431 744C427 752 423 756 418 759M436 744C441 752 446 755 451 756" fill="none" stroke="#c94a56" strokeWidth="3.6" />
      <circle cx="433" cy="742" r="4.5" fill="#e5636b" stroke="#9c3844" />
    </g>
  );
}

/**
 * A painted bear in its detective's hat that breathes, looks about and blinks. A hurt one droops and wears a patch,
 * a resting one sleeps, and a happy one hops. The hat lies on a layer of its own, so a bear's tint leaves it alone.
 */
export function Bear({ color, mood = "calm", delay = 0 }: { color: number; mood?: Mood; delay?: number }) {
  const label = `${COLOR_NAMES[color]} bear`;
  return (
    <i className={styles.figure} data-bear={mood}>
      <svg
        viewBox={BEAR_VIEW}
        className={styles.bear}
        data-mood={mood}
        style={{ filter: BEAR_TINTS[color], ...after(delay) }}
        role="img"
        aria-label={mood === "hurt" ? `Hurt ${label}` : label}
      >
        <g className={styles.hop} style={after(delay)}>
          <g className={styles.breathe} style={after(delay)}>
            <image href={piece("wager-body")} x="276" y="880" width="260" height="172" />
            <g className={styles.tilt} style={after(delay)}>
              <image href={piece("wager-head")} x="338" y="762" width="196" height="154" />
              <g className={styles.eyelids} style={after(delay)}>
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
            <text x="500" y="812">
              z
            </text>
            <text x="524" y="786">
              z
            </text>
          </g>
        )}
      </svg>
      <svg viewBox={BEAR_VIEW} className={`${styles.bear} ${styles.headwear}`} data-mood={mood} style={after(delay)} aria-hidden="true">
        <g className={styles.hop} style={after(delay)}>
          <g className={styles.breathe} style={after(delay)}>
            <g className={styles.tilt} style={after(delay)}>
              <Deerstalker />
            </g>
          </g>
        </g>
      </svg>
    </i>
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
