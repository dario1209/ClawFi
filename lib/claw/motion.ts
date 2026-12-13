/**
 * How a claw moves: a trolley with weight on a rail, a cable that swings when the trolley speeds up or stops, and
 * prongs that take a moment to close. Plain arithmetic, so it can be tested without a screen. It only ever chases
 * a target; it never decides anything about a match.
 */

export type ClawTarget = {
  /** Where the trolley should be along the rail. */
  x: number;
  /** How far the claw should hang below the rail. */
  length: number;
  /** 0 is wide open, 1 is closed. */
  grip: number;
  /** A small restless shake, 0 to 1, while the claw is waiting. */
  tremble: number;
};

export type ClawState = {
  x: number;
  velocity: number;
  length: number;
  /** Swing of the cable from straight down, in radians. Positive swings toward larger x. */
  angle: number;
  spin: number;
  grip: number;
  time: number;
};

const STIFFNESS = 30;
const DRAG = 9.5;
const GRAVITY = 2200;
const SWING_DRAG = 1.5;
const WINCH_SPEED = 380;
const MAX_SWING = 0.42;
/** Longer steps than this are cut up, so a slow frame cannot throw the claw about. */
const STEP = 1 / 120;

export function restingClaw(x: number, length: number): ClawState {
  return { x, velocity: 0, length, angle: 0, spin: 0, grip: 0, time: 0 };
}

const clamp = (value: number, limit: number) => Math.max(-limit, Math.min(limit, value));

function step(state: ClawState, target: ClawTarget, dt: number): ClawState {
  const acceleration = (target.x - state.x) * STIFFNESS - state.velocity * DRAG;
  const velocity = state.velocity + acceleration * dt;
  const x = state.x + velocity * dt;

  const length = state.length + clamp((target.length - state.length) * 6, WINCH_SPEED) * dt;

  // A pendulum in a moving frame: gravity pulls it straight, the trolley's acceleration leaves it behind.
  const arm = Math.max(length, 90);
  const time = state.time + dt;
  const shake = target.tremble * (Math.sin(time * 23) + Math.sin(time * 9.7)) * 0.55;
  const swing =
    -(GRAVITY / arm) * Math.sin(state.angle) - (acceleration / arm) * Math.cos(state.angle) - SWING_DRAG * state.spin;
  const spin = state.spin + (swing + shake) * dt;
  let angle = state.angle + spin * dt;
  angle = clamp(angle, MAX_SWING);

  const grip = state.grip + (target.grip - state.grip) * Math.min(1, dt * 11);

  return { x, velocity, length, angle, spin, grip, time };
}

export function advance(state: ClawState, target: ClawTarget, seconds: number): ClawState {
  let next = state;
  for (let left = Math.min(seconds, 0.1); left > 0; left -= STEP) {
    next = step(next, target, Math.min(left, STEP));
  }
  return next;
}

/** The point `below` the rail's end of the cable, following the swing. */
export function alongCable(state: ClawState, railY: number, below: number): { x: number; y: number } {
  const reach = state.length + below;
  return { x: state.x + Math.sin(state.angle) * reach, y: railY + Math.cos(state.angle) * reach };
}
