"use client";

import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from "react";
import { ART } from "@/lib/art";
import type { Take } from "@/lib/blind/rules";
import {
  LAYOUT,
  nearestSlot,
  parkFor,
  RAIL_MAX,
  RAIL_MIN,
  revealFrame,
  revealLength,
  type Frame,
  type Outcome,
  type Side,
} from "@/lib/claw/choreography";
import { contestFrame, contestLength, type ContestFrame } from "@/lib/claw/contest";
import { advance, alongCable, restingClaw, type ClawState, type ClawTarget } from "@/lib/claw/motion";
import { BEARS, SLOTS, TIER_NAMES, type Slot } from "@/lib/game/rules";
import styles from "./machine.module.css";

/** What the machine is doing. A reveal only displays a result that is already settled. */
export type Scene =
  | { kind: "aim"; slot: Slot | null }
  | { kind: "locked"; slot: Slot }
  | ({ kind: "reveal" } & Outcome)
  /** Blind Claw's reveal: who took each of the five bears. */
  | { kind: "contest"; takes: readonly Take[] };

/** How one bear is painted and labelled, for a game whose bears are not ranked. */
export type BearLook = { image: string; tint?: string; tag: string; tone?: Take };

const RANKED: readonly BearLook[] = BEARS.map((bear) => ({
  image: ART.bears[bear.tier],
  tag: `${bear.slot} · ${TIER_NAMES[bear.tier]}`,
}));

export type MachineTheme = "wager" | "sponsored";

const { railY, floorY, slotX } = LAYOUT;
const BEAR = { width: 158, height: 179 };
/** The claw's parts share one canvas of 512 by 480, drawn this wide. */
const CLAW_WIDTH = 176;
const SCALE = CLAW_WIDTH / 512;
const CLAW_BOX = { x: -254 * SCALE, y: -5 * SCALE, width: CLAW_WIDTH, height: 480 * SCALE };
const PIVOT = { left: [-76 * SCALE, 157 * SCALE], right: [88 * SCALE, 157 * SCALE] } as const;
/** The painted base starts this far below the chamber floor, so the controls sit clear of the bears. */
const BASE_Y = floorY + 58;
const JOYSTICK = { x: 203, y: BASE_Y - 60, width: 72, height: 131, pivotX: 239, pivotY: BASE_Y + 59 };
const BUTTON = { x: 364, y: BASE_Y + 24, width: 82, height: 48 };

const degrees = (radians: number) => (radians * 180) / Math.PI;

export function Machine({
  scene,
  theme,
  onPick,
  onDrop,
  onRevealed,
  onDecided,
  looks = RANKED,
  celebrate = false,
}: {
  scene: Scene;
  theme: MachineTheme;
  /** Present while the player may aim. */
  onPick?: (slot: Slot) => void;
  /** Present while the red button does something. */
  onDrop?: () => void;
  onRevealed?: () => void;
  /** Told, during a contest, which bears can now be shown as taken. */
  onDecided?: (slots: Slot[]) => void;
  /** Left to right. The ranked bears unless a game says otherwise. */
  looks?: readonly BearLook[];
  celebrate?: boolean;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const parts = useRef(new Map<string, SVGElement>());
  const part = (name: string) => (node: SVGElement | null) => {
    if (node) parts.current.set(name, node);
    else parts.current.delete(name);
  };

  // The animation loop reads the latest scene from here, so it never restarts when the scene changes.
  const live = useRef({ scene, onRevealed, onDecided, onPick, onDrop });
  useEffect(() => {
    live.current = { scene, onRevealed, onDecided, onPick, onDrop };
  });
  /** Where the player is dragging the claw to, or null when it snaps to the chosen bear. */
  const aim = useRef<number | null>(null);
  const drag = useRef<{ startX: number; fromX: number } | null>(null);

  useEffect(() => {
    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    const claws: Record<Side, ClawState> = {
      you: restingClaw(slotX[3], LAYOUT.rest),
      them: restingClaw(parkFor(null), LAYOUT.rest),
    };
    let revealStart: number | null = null;
    let announced = false;
    let contest: readonly Take[] | null = null;
    let shown = 0;
    let previous = performance.now();
    let request = 0;

    const set = (name: string, attribute: string, value: string) => parts.current.get(name)?.setAttribute(attribute, value);

    function targets(now: number): Frame | ContestFrame {
      const current = live.current.scene;
      if (current.kind === "contest") {
        if (contest !== current.takes) {
          contest = current.takes;
          revealStart = now;
          announced = false;
          shown = 0;
        }
        const seconds = still.matches ? contestLength(contest) : (now - revealStart!) / 1000;
        const frame = contestFrame(contest, seconds);
        if (frame.decided.length !== shown) {
          shown = frame.decided.length;
          live.current.onDecided?.(frame.decided);
        }
        if (!announced && seconds >= contestLength(contest)) {
          announced = true;
          live.current.onRevealed?.();
        }
        return frame;
      }
      if (contest) {
        contest = null;
        revealStart = null;
      }
      const yours = current.kind === "reveal" ? current.yourSlot : current.slot;
      const park: ClawTarget = { x: parkFor(yours), length: LAYOUT.rest, grip: 0, tremble: 0.04 };
      if (current.kind === "reveal") {
        revealStart ??= now;
        const seconds = still.matches ? revealLength(current) : (now - revealStart) / 1000;
        if (!announced && seconds >= revealLength(current)) {
          announced = true;
          live.current.onRevealed?.();
        }
        return revealFrame(current, seconds);
      }
      revealStart = null;
      announced = false;
      if (current.kind === "locked") {
        // Waiting on the result: the claw bobs over its bear and the cable trembles.
        const bob = Math.sin(now / 620) * 16;
        return {
          you: { x: slotX[current.slot], length: LAYOUT.hover + bob, grip: 0.15 + Math.sin(now / 480) * 0.12, tremble: 0.45 },
          them: { ...park, length: LAYOUT.rest + 26 + Math.sin(now / 900) * 22, tremble: 0.3 },
          held: null,
        };
      }
      const x = aim.current ?? slotX[current.slot ?? 3];
      return { you: { x, length: LAYOUT.rest, grip: 0, tremble: 0.04 }, them: park, held: null };
    }

    /** A claw as drawn. A contest moves fast, so its swing is calmed to keep the bears inside the cabinet. */
    const swung = (side: Side): ClawState =>
      live.current.scene.kind === "contest" ? { ...claws[side], angle: claws[side].angle * 0.3 } : claws[side];

    function draw(now: number) {
      const seconds = (now - previous) / 1000;
      previous = now;
      const frame = targets(now);

      for (const side of ["you", "them"] as const) {
        const target = frame[side];
        claws[side] = still.matches
          ? { ...restingClaw(target.x, target.length), grip: target.grip }
          : advance(claws[side], target, seconds);
        const state = swung(side);
        const end = alongCable(state, railY, 0);
        set(`${side}.trolley`, "transform", `translate(${state.x} ${railY})`);
        for (const rod of ["rod", "shine"]) {
          set(`${side}.${rod}`, "x1", String(state.x));
          set(`${side}.${rod}`, "x2", String(end.x));
          set(`${side}.${rod}`, "y2", String(end.y + 4));
        }
        set(`${side}.head`, "transform", `translate(${end.x} ${end.y}) rotate(${-degrees(state.angle)})`);
        set(`${side}.left`, "transform", `rotate(${7 - 27 * state.grip} ${PIVOT.left[0]} ${PIVOT.left[1]})`);
        set(`${side}.right`, "transform", `rotate(${-7 + 27 * state.grip} ${PIVOT.right[0]} ${PIVOT.right[1]})`);
      }

      const current = live.current.scene;
      // The rival is not there while you aim, a shadow while you both wait, and solid when it takes a bear.
      const solid = current.kind === "contest" || (current.kind === "reveal" && current.winner === "opponent");
      const rival = current.kind === "aim" ? "0" : solid ? "1" : "0.38";
      set("them", "opacity", rival);

      for (const slot of SLOTS) {
        const holder = "holds" in frame ? frame.holds[slot] : frame.held?.slot === slot ? frame.held.by : undefined;
        if (holder) {
          const state = swung(holder);
          const grip = alongCable(state, railY, LAYOUT.holdAt);
          set(
            `bear.${slot}`,
            "transform",
            `translate(${grip.x} ${grip.y}) rotate(${-degrees(state.angle) * 1.5}) translate(0 ${BEAR.height - LAYOUT.holdDepth})`,
          );
        } else {
          set(`bear.${slot}`, "transform", `translate(${slotX[slot]} ${floorY})`);
        }
      }

      // The joystick leans the way the trolley is being pulled.
      const lean = Math.max(-24, Math.min(24, (frame.you.x - claws.you.x) / 5));
      set("joystick", "transform", `rotate(${current.kind === "aim" ? lean : 0} ${JOYSTICK.pivotX} ${JOYSTICK.pivotY})`);

      request = requestAnimationFrame(draw);
    }

    request = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(request);
  }, []);

  // Arrow keys and A/D move the claw from anywhere on the page, except while another control has the keys.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const { scene: current, onPick: pick } = live.current;
      if (current.kind !== "aim" || !pick || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
      const move = event.key === "ArrowLeft" || event.key === "a" ? -1 : event.key === "ArrowRight" || event.key === "d" ? 1 : 0;
      if (move === 0) return;
      event.preventDefault();
      aim.current = null;
      pick(SLOTS[Math.max(0, Math.min(SLOTS.length - 1, SLOTS.indexOf(current.slot ?? 3) + (current.slot ? move : 0)))]);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  function pointerX(event: ReactPointerEvent): number {
    const matrix = svg.current!.getScreenCTM()!.inverse();
    return new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix).x;
  }

  function steer(x: number) {
    const clamped = Math.max(RAIL_MIN, Math.min(RAIL_MAX, x));
    aim.current = clamped;
    live.current.onPick?.(nearestSlot(clamped));
  }

  /** Drag in the chamber to carry the claw there, or drag the joystick to push it along. */
  const steering = (from: "chamber" | "joystick") => ({
    onPointerDown: (event: ReactPointerEvent<SVGElement>) => {
      if (!live.current.onPick) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      const x = pointerX(event);
      const current = live.current.scene;
      const at = current.kind === "aim" ? slotX[current.slot ?? 3] : slotX[3];
      drag.current = { startX: x, fromX: at };
      if (from === "chamber") steer(x);
    },
    onPointerMove: (event: ReactPointerEvent<SVGElement>) => {
      if (!drag.current) return;
      const x = pointerX(event);
      steer(from === "chamber" ? x : drag.current.fromX + (x - drag.current.startX) * 4);
    },
    onPointerUp: () => {
      drag.current = null;
      aim.current = null;
    },
    onPointerCancel: () => {
      drag.current = null;
      aim.current = null;
    },
  });

  const picked = scene.kind === "contest" ? null : scene.kind === "reveal" ? scene.yourSlot : scene.slot;
  const won = celebrate || (scene.kind === "reveal" && scene.winner === "you");

  const claw = (side: Side) => (
    <g ref={part(side)} className={side === "them" ? styles.rival : undefined}>
      <line ref={part(`${side}.rod`)} y1={railY} className={styles.rod} />
      <line ref={part(`${side}.shine`)} y1={railY} className={styles.rodShine} />
      <g ref={part(`${side}.trolley`)}>
        <image href={ART.claw.trolley} x={-31} y={-28} width={62} height={56} />
      </g>
      <g ref={part(`${side}.head`)}>
        <image href={ART.claw.middle} {...CLAW_BOX} />
        <g ref={part(`${side}.left`)}>
          <image href={ART.claw.left} {...CLAW_BOX} />
        </g>
        <g ref={part(`${side}.right`)}>
          <image href={ART.claw.right} {...CLAW_BOX} />
        </g>
        <image href={ART.claw.hub} {...CLAW_BOX} />
      </g>
    </g>
  );

  return (
    <svg
      ref={svg}
      viewBox={`0 0 ${LAYOUT.width} ${LAYOUT.height}`}
      className={styles.machine}
      data-theme={theme}
      role="img"
      aria-label="A painted claw machine with five teddy bears in a row."
    >
      <defs>
        <clipPath id="chamber">
          <path d={`M40 ${floorY} V360 C60 160 280 60 500 60 S940 160 960 360 V${floorY} Z`} />
        </clipPath>
        <radialGradient id="wash" cx="50%" cy="42%" r="70%">
          <stop offset="0" stopColor="#fffaf6" />
          <stop offset="1" stopColor={theme === "wager" ? "#f9dcd6" : "#e9dcef"} />
        </radialGradient>
        <radialGradient id="bloom">
          <stop offset="0" stopColor="#ffd98a" stopOpacity="0.95" />
          <stop offset="0.45" stopColor="#f58b7c" stopOpacity="0.45" />
          <stop offset="1" stopColor="#f58b7c" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="fade" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0.82" stopColor="#fff" />
          <stop offset="1" stopColor="#000" />
        </linearGradient>
        <mask id="baseFade">
          <rect x="0" y={BASE_Y - 40} width={LAYOUT.width} height={LAYOUT.height - BASE_Y + 40} fill="url(#fade)" />
        </mask>
      </defs>

      <g className={styles.building}>
        <g clipPath="url(#chamber)">
          <rect width={LAYOUT.width} height={floorY} fill="url(#wash)" />
          <image href={ART.cabinet.backdrop} x={0} y={170} width={1000} height={710} preserveAspectRatio="xMidYMid slice" opacity={0.32} />
          <image href={ART.cabinet.column} x={592} y={382} width={54} height={492} preserveAspectRatio="none" opacity={0.4} />
          <image href={ART.cabinet.crystal} x={190} y={652} width={96} height={228} opacity={0.7} />
          <image href={ART.cabinet.crystal} x={-868} y={610} width={112} height={266} opacity={0.7} transform="scale(-1 1)" />
        </g>

        <image href={ART.cabinet.dome} x={0} y={0} width={1000} height={430} preserveAspectRatio="none" />
        <image href={ART.cabinet.column} x={18} y={396} width={58} height={480} preserveAspectRatio="none" />
        <image href={ART.cabinet.column} x={-984} y={322} width={58} height={554} preserveAspectRatio="none" transform="scale(-1 1)" />
      </g>

      {[
        [112, 250],
        [888, 232],
      ].map(([x, length]) => (
        <g key={x} className={styles.lanterns}>
          <line x1={x} y1={200} x2={x} y2={200 + length} />
          {[0.45, 0.75, 1].map((at) => (
            <circle key={at} cx={x} cy={200 + length * at} r={at === 1 ? 9 : 6} />
          ))}
        </g>
      ))}
      <line x1={60} x2={944} y1={railY - 6} y2={railY - 6} className={styles.rail} />
      <line x1={60} x2={944} y1={railY - 8} y2={railY - 8} className={styles.railShine} />

      {/* The floor of the chamber, then what stands on it. */}
      <path d={`M24 ${floorY - 8} H976 L984 ${BASE_Y + 8} H16 Z`} className={styles.floor} />

      {BEARS.map((bear) => (
        <g key={bear.slot}>
          <ellipse
            cx={slotX[bear.slot]}
            cy={floorY - 4}
            rx={66}
            ry={13}
            className={styles.shadow}
            data-picked={picked === bear.slot}
          />
        </g>
      ))}

      {won && (
        <circle
          cx={slotX[3]}
          cy={610}
          r={260}
          fill="url(#bloom)"
          className={styles.bloom}
          // A contest is already over when it is won, so there is nothing to wait for.
          style={celebrate ? { animationDelay: "0s" } : undefined}
        />
      )}

      {BEARS.map((bear) => (
        <g key={bear.slot} ref={part(`bear.${bear.slot}`)} transform={`translate(${slotX[bear.slot]} ${floorY})`}>
          <g
            className={styles.bear}
            data-picked={picked === bear.slot}
            data-tone={looks[bear.slot - 1].tone}
            style={{ animationDelay: `${bear.slot * -0.7}s` }}
          >
            <image
              href={looks[bear.slot - 1].image}
              x={-BEAR.width / 2}
              y={-BEAR.height}
              width={BEAR.width}
              height={BEAR.height}
              style={{ filter: looks[bear.slot - 1].tint }}
            />
          </g>
        </g>
      ))}

      <image
        href={ART.cabinet.base}
        x={30}
        y={BASE_Y}
        width={940}
        height={493}
        preserveAspectRatio="none"
        mask="url(#baseFade)"
        className={styles.building}
      />

      {BEARS.map((bear) => (
        <g key={bear.slot} className={styles.tag} data-picked={picked === bear.slot} data-tone={looks[bear.slot - 1].tone}>
          <rect x={slotX[bear.slot] - 66} y={floorY - 2} width={132} height={32} rx={16} />
          <text x={slotX[bear.slot]} y={floorY + 20} textAnchor="middle">
            {looks[bear.slot - 1].tag}
          </text>
        </g>
      ))}

      {claw("them")}
      {claw("you")}

      {/* Glass: two soft streaks of light across the front. */}
      <g className={styles.glass} aria-hidden="true">
        <path d="M120 470 L215 300 L245 300 L150 470 Z" />
        <path d="M150 560 L300 300 L312 300 L162 560 Z" />
        <path d="M790 840 L880 690 L900 690 L810 840 Z" />
      </g>

      <rect x={60} y={300} width={880} height={floorY - 300} fill="transparent" className={styles.steer} data-on={Boolean(onPick)} {...steering("chamber")} />

      <g className={styles.joystick} data-on={Boolean(onPick)} {...steering("joystick")}>
        <g ref={part("joystick")}>
          <image href={ART.cabinet.joystick} x={JOYSTICK.x} y={JOYSTICK.y} width={JOYSTICK.width} height={JOYSTICK.height} />
        </g>
        <circle cx={JOYSTICK.pivotX} cy={JOYSTICK.y + 38} r={62} fill="transparent" />
      </g>

      <g className={styles.button} data-on={Boolean(onDrop)} onClick={() => onDrop?.()}>
        <ellipse cx={BUTTON.x + BUTTON.width / 2} cy={BUTTON.y + 24} rx={66} ry={40} className={styles.buttonGlow} />
        <image href={ART.cabinet.button} {...BUTTON} className={styles.buttonCap} />
        <ellipse cx={BUTTON.x + BUTTON.width / 2} cy={BUTTON.y + 24} rx={60} ry={40} fill="transparent" />
      </g>
    </svg>
  );
}
