import type { CSSProperties } from "react";
import { ART } from "@/lib/art";
import styles from "./atmosphere.module.css";

/** Where each petal falls: across (%), size (px), seconds to fall, head start and sideways drift (px). */
const PETALS = [
  [4, 24, 19, 2, 90],
  [13, 16, 24, 15, -60],
  [22, 20, 21, 9, 70],
  [33, 14, 29, 24, -50],
  [46, 16, 27, 20, -80],
  [52, 22, 23, 5, 60],
  [61, 15, 25, 18, 90],
  [71, 18, 26, 13, -70],
  [83, 26, 20, 17, 80],
  [94, 18, 22, 7, -90],
];
/** Small bears among the petals: the same numbers, then which bear. */
const BEARS = [
  [2, 72, 30, 3, 40, 0],
  [9, 56, 38, 25, -30, 1],
  [15, 84, 27, 16, 35, 2],
  [22, 60, 34, 31, -40, 0],
  [33, 54, 40, 9, 30, 1],
  [45, 68, 32, 22, 25, 2],
  [50, 54, 37, 4, -25, 0],
  [66, 58, 29, 19, 40, 1],
  [77, 76, 35, 29, -35, 2],
  [83, 62, 31, 10, 30, 0],
  [89, 82, 26, 1, -45, 1],
  [94, 56, 39, 33, -30, 2],
] as const;
/** Height (%), width (vw), seconds to cross, head start and strength of each cloud. */
const CLOUDS = [
  [8, 28, 75, 30, 1],
  [34, 20, 100, 70, 0.9],
  [62, 36, 120, 55, 0.8],
];

/** Drifting clouds, falling petals and falling bears, cut from the painting, behind everything on the page. */
export function Atmosphere() {
  return (
    <div className={styles.air} aria-hidden="true">
      {CLOUDS.map(([top, width, seconds, start, opacity]) => (
        // eslint-disable-next-line @next/next/no-img-element -- a small transparent cut-out
        <img
          key={top}
          src={`${ART.showpiece}/cloud.webp`}
          alt=""
          className={styles.cloud}
          style={{ top: `${top}%`, width: `${width}vw`, opacity, animationDuration: `${seconds}s`, animationDelay: `-${start}s` }}
        />
      ))}
      {PETALS.map(([left, size, seconds, start, drift]) => (
        // eslint-disable-next-line @next/next/no-img-element -- a small transparent cut-out
        <img
          key={left}
          src={`${ART.showpiece}/petal.webp`}
          alt=""
          className={styles.petal}
          style={
            {
              left: `${left}%`,
              width: size,
              animationDuration: `${seconds}s`,
              animationDelay: `-${start}s`,
              "--drift": `${drift}px`,
            } as CSSProperties
          }
        />
      ))}
      {BEARS.map(([left, size, seconds, start, drift, tier]) => (
        // eslint-disable-next-line @next/next/no-img-element -- a small transparent cut-out
        <img
          key={left}
          src={ART.bears[tier]}
          alt=""
          className={styles.bear}
          style={
            {
              left: `${left}%`,
              width: size,
              animationDuration: `${seconds}s`,
              animationDelay: `-${start}s`,
              "--drift": `${drift}px`,
            } as CSSProperties
          }
        />
      ))}
    </div>
  );
}
