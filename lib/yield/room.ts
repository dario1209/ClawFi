/**
 * The collecting side of Yield Catcher: crystals, keepsakes and the cabinet of your own where rescued bears live. All
 * of it is for looks. It is worked out from what the machine says the player has done and kept in their browser, and none of it
 * changes how a claw catches.
 */
import type { KeyValueStore } from "../guest/storage";
import type { CaughtView, SaleView } from "./types";

/** Small pieces of the machine and its painted world. */
export const KEEPSAKES = [
  "Red button",
  "Joystick knob",
  "Crystal chip",
  "Pressed petal",
  "Rose ribbon",
  "Honey ribbon",
  "Brass prong",
  "Cloud tuft",
] as const;

export type DecorId = "cushion" | "rug" | "button" | "ribbon" | "joystick" | "lamp" | "mobile" | "machine";
export type Decor = { id: DecorId; name: string; price: number };

export const DECOR: readonly Decor[] = [
  { id: "cushion", name: "Cloud cushion", price: 20 },
  { id: "rug", name: "Petal rug", price: 20 },
  { id: "button", name: "Big red button", price: 30 },
  { id: "ribbon", name: "Ribbon bunting", price: 30 },
  { id: "joystick", name: "Play joystick", price: 40 },
  { id: "lamp", name: "Crystal lamp", price: 50 },
  { id: "mobile", name: "Hanging claw", price: 60 },
  { id: "machine", name: "Tiny claw machine", price: 80 },
];

/** Places in the room that can hold one piece each. */
export const SPOTS = 6;
const NAME_LENGTH = 20;

/** How far one bear has got, which decides what has been given for it. */
type Stage = "caught" | "patched" | "shelved" | "sold";
const REWARD: Record<Stage, number> = { caught: 10, patched: 10, shelved: 20, sold: 10 };
const STAGES: Stage[] = ["caught", "patched", "shelved"];

export type Keepsake = { bear: string; kind: number };

export type Room = {
  crystals: number;
  /** Bear number to the last stage rewarded, so nothing is given twice. */
  given: Record<string, Stage>;
  keepsakes: Keepsake[];
  owned: DecorId[];
  /** Spot number to what stands there. */
  placed: Record<number, DecorId>;
  /** Bear number to the name the player gave it. */
  names: Record<string, string>;
  /** Which claw look the player picked: a rank number. */
  look: number;
  /** Bear number to the loan the player paid off, so its gain can be shown when it comes home. */
  repaid: Record<string, string>;
  /** The player has seen how to play. */
  helped: boolean;
};

export const emptyRoom = (): Room => ({
  crystals: 0,
  given: {},
  keepsakes: [],
  owned: [],
  placed: {},
  names: {},
  look: 0,
  repaid: {},
  helped: false,
});

const stageOf = (bear: CaughtView): Stage | null =>
  bear.state === "lost" ? null : bear.state === "collected" ? "shelved" : bear.state === "hurt" ? "caught" : "patched";

/** The same bear always leaves the same keepsake, and each kind is as likely as another. */
export const keepsakeFor = (bear: bigint): number => Number((bear * 2654435761n) % BigInt(KEEPSAKES.length));

/** How a bear carries itself. It shows in the cabinet and the album, and nowhere in the machine's rules. */
export const TEMPERS = [
  { name: "Sleepy", line: "Yawns, then curls up again." },
  { name: "Bouncy", line: "Can't sit still for a moment." },
  { name: "Curious", line: "Looks up every time a claw moves." },
  { name: "Shy", line: "Peeks at you from behind its bow." },
  { name: "Cheerful", line: "So happy to see you." },
] as const;

/** The same bear always has the same temper. */
export const temperOf = (bear: bigint): number => Number((bear * 1597334677n) % BigInt(TEMPERS.length));

/** Gives whatever is newly due. A bear that moved two stages since it was last seen is rewarded for both. */
export function reward(
  room: Room,
  caught: CaughtView[],
  sold: SaleView[],
): { room: Room; gained: number; kept: Keepsake[] } {
  const given = { ...room.given };
  const kept: Keepsake[] = [];
  let gained = 0;
  for (const bear of caught) {
    const stage = stageOf(bear);
    if (!stage) continue;
    const key = String(bear.id);
    const done = STAGES.indexOf(given[key] ?? ("none" as Stage));
    const now = STAGES.indexOf(stage);
    if (now <= done) continue;
    for (const reached of STAGES.slice(done + 1, now + 1)) gained += REWARD[reached];
    given[key] = stage;
    if (stage === "shelved") kept.push({ bear: key, kind: keepsakeFor(bear.id) });
  }
  for (const sale of sold) {
    const key = String(sale.id);
    if (given[key]) continue;
    given[key] = "sold";
    gained += REWARD.sold;
  }
  const next = { ...room, given, crystals: room.crystals + gained, keepsakes: [...room.keepsakes, ...kept] };
  return { room: next, gained, kept };
}

export function buy(room: Room, id: DecorId): Room {
  const item = DECOR.find((d) => d.id === id);
  if (!item || room.owned.includes(id) || room.crystals < item.price) return room;
  return { ...room, crystals: room.crystals - item.price, owned: [...room.owned, id] };
}

/** Puts an owned piece in a spot, moving it from wherever it was. `null` clears the spot. */
export function place(room: Room, spot: number, id: DecorId | null): Room {
  if (spot < 0 || spot >= SPOTS || (id && !room.owned.includes(id))) return room;
  const placed: Record<number, DecorId> = {};
  for (const [at, what] of Object.entries(room.placed)) {
    if (Number(at) !== spot && what !== id) placed[Number(at)] = what;
  }
  if (id) placed[spot] = id;
  return { ...room, placed };
}

export function rename(room: Room, bear: bigint, name: string): Room {
  const names = { ...room.names };
  const clean = name.trim().slice(0, NAME_LENGTH);
  if (clean) names[String(bear)] = clean;
  else delete names[String(bear)];
  return { ...room, names };
}

export const repaid = (room: Room, bear: bigint, loan: bigint): Room => ({
  ...room,
  repaid: { ...room.repaid, [String(bear)]: String(loan) },
});

const key = (owner: string) => `clawfi.yield.room.${owner.toLowerCase()}`;

export function loadRoom(store: KeyValueStore, owner: string): Room {
  try {
    const saved = JSON.parse(store.get(key(owner)) ?? "null") as Partial<Room> | null;
    return saved && typeof saved === "object" ? { ...emptyRoom(), ...saved } : emptyRoom();
  } catch {
    return emptyRoom();
  }
}

export const saveRoom = (store: KeyValueStore, owner: string, room: Room) =>
  store.set(key(owner), JSON.stringify(room));
