import { BEARS, SLOTS, type Slot } from "@/lib/game/rules";
import { Bear } from "./Bear";
import styles from "./game.module.css";

export const VIEW = { width: 640, height: 520 } as const;
const FLOOR_Y = 440;
const RAIL_Y = 150;
/** How far below the rail a resting claw head hangs, and how much further it drops to reach a bear. */
const HANG = 40;
const DROP = 128;
const SLOT_X = { 1: 120, 2: 220, 3: 320, 4: 420, 5: 520 } as const satisfies Record<Slot, number>;
const PARK_X = 566;
const SHIFT = 15;

export type RevealStep = "travel" | "drop" | "grab" | "lift" | "done";

/** What the machine is showing. The reveal only displays a result that is already settled. */
export type Scene =
  | { kind: "aim"; slot: Slot | null }
  | { kind: "locked"; slot: Slot }
  | { kind: "reveal"; yourSlot: Slot; winner: "you" | "opponent" | "draw"; capturedSlot: Slot | null; step: RevealStep };

type ClawPose = { x: number; drop: boolean; closed: boolean; dimmed: boolean };

function poses(scene: Scene): { you: ClawPose; them: ClawPose; carried: Slot | null; lifted: boolean } {
  const rest = { drop: false, closed: false, dimmed: false };
  if (scene.kind === "aim") {
    return { you: { ...rest, x: SLOT_X[scene.slot ?? 3] }, them: { ...rest, x: PARK_X, dimmed: true }, carried: null, lifted: false };
  }
  if (scene.kind === "locked") {
    return { you: { ...rest, x: SLOT_X[scene.slot] }, them: { ...rest, x: PARK_X, dimmed: true }, carried: null, lifted: false };
  }

  const { yourSlot, winner, capturedSlot, step } = scene;
  const theirsMoves = winner === "opponent" && capturedSlot !== null;
  const shared = theirsMoves && capturedSlot === yourSlot;
  const traveled = step !== "travel";
  const reaching = step === "drop" || step === "grab";
  const closed = step === "grab" || step === "lift" || step === "done";
  const lifted = step === "lift" || step === "done";

  // Only the winning claw is known to hold the captured bear. The loser's claw drops on its own bear, which the
  // player already knows, and comes back without claiming anything about it.
  const you: ClawPose = {
    x: SLOT_X[yourSlot] + (shared ? -SHIFT : 0),
    drop: reaching,
    closed,
    dimmed: false,
  };
  const them: ClawPose = theirsMoves
    ? {
        x: (traveled ? SLOT_X[capturedSlot] : PARK_X) + (shared && traveled ? SHIFT : 0),
        drop: reaching,
        closed,
        dimmed: false,
      }
    : { x: PARK_X, drop: false, closed: false, dimmed: true };

  const carried = capturedSlot !== null && winner !== "draw" ? capturedSlot : null;
  return { you, them, carried, lifted };
}

function Claw({ pose, tone, label }: { pose: ClawPose; tone: "you" | "them"; label: string }) {
  const headY = HANG + (pose.drop ? DROP : 0);
  return (
    <g className={`${styles.claw} ${tone === "them" ? styles.clawThem : ""}`} data-dimmed={pose.dimmed} aria-label={label}>
      <g className={styles.carriage} style={{ transform: `translateX(${pose.x}px)` }}>
        <rect x={-15} y={RAIL_Y - 7} width={30} height={14} rx={5} className={styles.clawFill} />
      </g>
      {/* The clip is set outside the sliding group, so it stays put while the claw moves. */}
      <g clipPath="url(#belowRail)">
        <g className={styles.carriage} style={{ transform: `translateX(${pose.x}px)` }}>
          <g className={styles.head} style={{ transform: `translateY(${RAIL_Y + headY}px)` }}>
            <rect x={-1.5} y={-520} width={3} height={520} className={styles.clawFill} />
            <circle r={13} className={styles.clawFill} />
            <circle cx={-4} cy={-4} r={3.5} className={styles.clawShine} />
            <path d="M0 0 C-7 12 -22 18 -25 40" className={`${styles.arm} ${pose.closed ? styles.armLeftClosed : styles.armLeftOpen}`} />
            <path d="M0 0 C7 12 22 18 25 40" className={`${styles.arm} ${pose.closed ? styles.armRightClosed : styles.armRightOpen}`} />
          </g>
        </g>
      </g>
    </g>
  );
}

export function ClawMachine({
  scene,
  onPick,
}: {
  scene: Scene;
  /** Clicking a bear in the machine picks it, when picking is allowed. */
  onPick?: (slot: Slot) => void;
}) {
  const { you, them, carried, lifted } = poses(scene);
  const picked = scene.kind === "aim" ? scene.slot : scene.kind === "locked" ? scene.slot : scene.yourSlot;

  return (
    <svg
      viewBox={`0 0 ${VIEW.width} ${VIEW.height}`}
      className={styles.machine}
      role="img"
      aria-label="A claw machine with five teddy bears in a row."
    >
      <defs>
        <clipPath id="belowRail">
          <rect x={0} y={RAIL_Y + 4} width={VIEW.width} height={VIEW.height} />
        </clipPath>
        <linearGradient id="glass" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#FBF5F0" />
          <stop offset="1" stopColor="#F6C9C1" stopOpacity="0.55" />
        </linearGradient>
      </defs>

      <path d={`M20 ${FLOOR_Y} V200 A300 140 0 0 1 620 200 V${FLOOR_Y} Z`} fill="url(#glass)" className={styles.glass} />
      <line x1={50} x2={590} y1={RAIL_Y} y2={RAIL_Y} className={styles.rail} />
      <rect x={8} y={FLOOR_Y} width={624} height={64} rx={14} className={styles.plinth} />
      <rect x={8} y={FLOOR_Y} width={624} height={14} className={styles.plinthLip} />

      {BEARS.map((bear) => {
        const x = SLOT_X[bear.slot];
        const winnerCarries = carried === bear.slot;
        const lift = winnerCarries && lifted ? -DROP : 0;
        const won = winnerCarries && scene.kind === "reveal" && scene.step === "done";
        return (
          <g key={bear.slot} transform={`translate(${x} ${FLOOR_Y})`}>
            <g className={styles.slotHit} onClick={onPick ? () => onPick(bear.slot) : undefined} data-pickable={Boolean(onPick)}>
              <rect x={-44} y={-110} width={88} height={130} fill="transparent" />
              <ellipse cx={0} cy={4} rx={40} ry={9} className={`${styles.pedestal} ${picked === bear.slot ? styles.pedestalPicked : ""}`} />
              <g className={styles.bear} style={{ transform: `translateY(${lift}px)` }} data-won={won}>
                <Bear tier={bear.tier} />
              </g>
            </g>
            <text y={36} textAnchor="middle" className={styles.slotNumber}>
              {SLOTS[bear.slot - 1]}
            </text>
          </g>
        );
      })}

      <Claw pose={them} tone="them" label="Opponent's claw" />
      <Claw pose={you} tone="you" label="Your claw" />
    </svg>
  );
}
