import { ART } from "@/lib/art";
import styles from "./showpiece.module.css";

export type ShowpieceName = "wager" | "sponsored" | "yield";

/** The cabinet picture's size. Layer boxes are in its pixels, as written by scripts/cut-placeholder-art.mjs. */
const SIZE = { width: 948, height: 1552 };
const BOXES = {
  body: { x: 276, y: 880, width: 260, height: 172 },
  head: { x: 338, y: 762, width: 196, height: 154 },
  bow: { x: 356, y: 888, width: 100, height: 82 },
  rod: { x: 412, y: 520, width: 20, height: 42 },
  hub: { x: 382, y: 554, width: 82, height: 178 },
  "prong-left": { x: 320, y: 606, width: 78, height: 146 },
  "prong-right": { x: 452, y: 606, width: 76, height: 146 },
} as const;
type Layer = keyof typeof BOXES;

const EYES = [
  { x: 385, y: 845.5 },
  { x: 442.5, y: 850.5 },
];
/** Where things turn: the bear's neck and the seat it hops from, and each prong's hinge. */
const NECK = { x: 414, y: 899 };
const SEAT = { x: 410, y: 1045 };
const HINGES = { "prong-left": { x: 394, y: 621 }, "prong-right": { x: 458, y: 621 } } as const;

/** One of the painted machines, with a bear that lives in it and a claw that can grab. */
export function Showpiece({ name, grabbing }: { name: ShowpieceName; grabbing: boolean }) {
  // The Sponsored cabinet is the Wager one mirrored, so every position is mirrored with it.
  const mirrored = name === "sponsored";
  const across = (x: number) => (mirrored ? SIZE.width - x : x);
  const origin = (point: { x: number; y: number }) => ({ transformOrigin: `${across(point.x)}px ${point.y}px` });
  const fur = mirrored ? "#e8d7b0" : "#fdcfb9";
  // Yield Catcher has no painting of its own yet: it wears the first cabinet's, tinted.
  const art = mirrored ? "sponsored" : "wager";

  const layer = (part: Layer) => {
    const box = BOXES[part];
    const x = mirrored ? SIZE.width - box.x - box.width : box.x;
    return <image href={`${ART.showpiece}/${art}-${part}.webp`} {...box} x={x} />;
  };
  const prong = (part: keyof typeof HINGES) => {
    // Mirroring swaps which way a prong swings to close.
    const turnsRight = (part === "prong-right") !== mirrored;
    return (
      <g className={turnsRight ? styles.closeRight : styles.closeLeft} style={origin(HINGES[part])}>
        {layer(part)}
      </g>
    );
  };

  return (
    <svg
      viewBox={`0 0 ${SIZE.width} ${SIZE.height}`}
      className={styles.showpiece}
      data-name={name}
      data-grabbing={grabbing}
      aria-hidden="true"
    >
      <image href={`${ART.showpiece}/${art}-base.webp`} width={SIZE.width} height={SIZE.height} />

      <g className={styles.carried}>
        <g className={styles.hop} style={origin(SEAT)}>
          <g className={styles.breathe} style={origin(SEAT)}>
            {layer("body")}
            <g className={styles.tilt} style={origin(NECK)}>
              {layer("head")}
              <g className={styles.blink}>
                {EYES.map((eye) => (
                  <g key={eye.x}>
                    <ellipse cx={across(eye.x)} cy={eye.y} rx={8} ry={9} fill={fur} />
                    <path d={`M${across(eye.x) - 7} ${eye.y} q7 6 14 0`} />
                  </g>
                ))}
              </g>
            </g>
            {layer("bow")}
          </g>
        </g>
      </g>

      <g className={styles.rod} style={origin(BOXES.rod)}>
        {layer("rod")}
      </g>
      <g className={styles.claw}>
        {prong("prong-left")}
        {prong("prong-right")}
        {layer("hub")}
      </g>
    </svg>
  );
}
