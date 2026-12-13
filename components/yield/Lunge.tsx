"use client";

import { Bear, Claw } from "./art";
import styles from "./yield.module.css";

type Box = { left: number; top: number; width: number };
/** Where a claw and a bear hang and sit, inside the glass, and how far the claw has to travel. */
export type Path = { claw: Box; bear: Box; dx: number; dy: number };
export type Grab = { claw: bigint; color: number; caught: boolean; path: Path };

/** Taken before the claw is sent: once it has caught, it is no longer in the machine to be found. */
export function measure(glass: HTMLElement | null, claw: bigint, color: number): Path | null {
  const from = glass?.querySelector(`[data-claw="${claw}"] svg`)?.getBoundingClientRect();
  const to = glass?.querySelector(`[data-color="${color}"] svg`)?.getBoundingClientRect();
  if (!glass || !from || !to) return null;
  const at = glass.getBoundingClientRect();
  // The prongs come down around the bear's head.
  const width = Math.max(from.width, to.width * 0.75);
  return {
    claw: { left: from.left - at.left, top: from.top - at.top, width: from.width },
    bear: { left: to.left - at.left, top: to.top - at.top, width: to.width },
    dx: to.left + to.width / 2 - (from.left + from.width / 2),
    dy: to.top - from.top - width * 0.55,
  };
}

/**
 * The player's claw going for a bear. A miss looks the same every time, whatever the numbers were, so it gives nothing
 * away about how close the claw came.
 */
export function Lunge({ grab, look, onDone }: { grab: Grab; look: number; onDone: () => void }) {
  const { path } = grab;
  const move = { "--dx": `${path.dx}px`, "--dy": `${path.dy}px` } as React.CSSProperties;
  return (
    <div className={styles.lunge} style={move} data-caught={grab.caught} aria-hidden="true">
      <div className={styles.lungeBear} style={path.bear}>
        <Bear color={grab.color} mood={grab.caught ? "happy" : "calm"} />
      </div>
      <div
        className={styles.lungeClaw}
        style={path.claw}
        onAnimationEnd={(event) => {
          // The bear and claw inside have animations of their own; only the journey ending matters.
          if (event.target === event.currentTarget) onDone();
        }}
      >
        <Claw look={look} closed />
      </div>
    </div>
  );
}
