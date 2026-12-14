/**
 * The collecting side of Yield Catcher: crystals, case files and the cabinet of your own where rescued bears live. All
 * of it is for looks. It is worked out from what the machine says the player has done and kept in their browser, and none of it
 * changes how a claw catches.
 */
import type { KeyValueStore } from "../guest/storage";
import type { CaughtView, SaleView } from "./types";

export type GadgetId = "scales" | "glass" | "storm" | "notebook" | "watch";
export type Gadget = { id: GadgetId; name: string; price: number; use: string };

/**
 * A detective's kit. Each gadget shows something anyone could work out from the network, so owning one never changes
 * how a claw catches.
 */
export const GADGETS: readonly Gadget[] = [
  { id: "scales", name: "Scales", price: 0, use: "Weigh a percentage: what you would pay, collect and gain." },
  { id: "glass", name: "Magnifying glass", price: 20, use: "What a bear holds, what it owes and when it wakes." },
  { id: "storm", name: "Storm glass", price: 30, use: "How far the price can fall before a bear is in trouble." },
  { id: "notebook", name: "Case notebook", price: 40, use: "Your finished claws, and which of them caught." },
  { id: "watch", name: "Pocket watch", price: 50, use: "A warning one minute before your case closes." },
];

/** Rescued bears out in the cabinet at once. */
export const SPOTS = 6;
/** What the furniture that gadgets replaced had cost, to give back to anyone who bought it. */
const REFUNDS: Record<string, number> = {
  cushion: 20,
  rug: 20,
  button: 30,
  ribbon: 30,
  joystick: 40,
  lamp: 50,
  mobile: 60,
  machine: 80,
};
const NAME_LENGTH = 20;

/** How far one bear has got, which decides what has been given for it. */
type Stage = "caught" | "patched" | "shelved" | "sold";
const REWARD: Record<Stage, number> = { caught: 10, patched: 10, shelved: 20, sold: 10 };
const STAGES: Stage[] = ["caught", "patched", "shelved"];

export type Room = {
  crystals: number;
  /** Bear number to the last stage rewarded, so nothing is given twice. */
  given: Record<string, Stage>;
  owned: GadgetId[];
  /** Bear number to the name the player gave it. */
  names: Record<string, string>;
  /** Which claw look the player picked: a rank number. */
  look: number;
  /** Bear number to the loan the player paid off, so its gain can be shown when it comes home. */
  repaid: Record<string, string>;
  /** Bear number to what it brought when collected, for its case file. The machine forgets this once it is taken. */
  collected: Record<string, string>;
  /** The player has seen how to play. */
  helped: boolean;
};

export const emptyRoom = (): Room => ({
  crystals: 0,
  given: {},
  owned: [],
  names: {},
  look: 0,
  repaid: {},
  collected: {},
  helped: false,
});

const stageOf = (bear: CaughtView): Stage | null =>
  bear.state === "lost" ? null : bear.state === "collected" ? "shelved" : bear.state === "hurt" ? "caught" : "patched";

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
): { room: Room; gained: number; filed: number } {
  const given = { ...room.given };
  let filed = 0;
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
    if (stage === "shelved") filed++;
  }
  for (const sale of sold) {
    const key = String(sale.id);
    if (given[key]) continue;
    given[key] = "sold";
    gained += REWARD.sold;
  }
  return { room: { ...room, given, crystals: room.crystals + gained }, gained, filed };
}

/** A free gadget is in every kit from the start. */
export const has = (room: Room, id: GadgetId): boolean =>
  room.owned.includes(id) || GADGETS.some((gadget) => gadget.id === id && gadget.price === 0);

export function buy(room: Room, id: GadgetId): Room {
  const item = GADGETS.find((gadget) => gadget.id === id);
  if (!item || has(room, id) || room.crystals < item.price) return room;
  return { ...room, crystals: room.crystals - item.price, owned: [...room.owned, id] };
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

export const collected = (room: Room, bear: bigint, brought: bigint): Room => ({
  ...room,
  collected: { ...room.collected, [String(bear)]: String(brought) },
});

/** What a bear cost and brought. A figure this browser did not see stays null rather than being guessed. */
export function sums(room: Room, bear: bigint, paid: bigint) {
  const loan = room.repaid[String(bear)];
  const brought = room.collected[String(bear)];
  const known = { loan: loan === undefined ? null : BigInt(loan), brought: brought === undefined ? null : BigInt(brought) };
  const gain = known.loan === null || known.brought === null || paid === 0n ? null : known.brought - paid - known.loan;
  return { ...known, gain };
}

const key = (owner: string) => `clawfi.yield.room.${owner.toLowerCase()}`;

export function loadRoom(store: KeyValueStore, owner: string): Room {
  try {
    const saved = JSON.parse(store.get(key(owner)) ?? "null") as Partial<Room> | null;
    if (!saved || typeof saved !== "object") return emptyRoom();
    const { placed: _furniture, keepsakes: _keepsakes, ...kept } = saved as Partial<Room> & {
      placed?: unknown;
      keepsakes?: unknown;
    };
    const room = { ...emptyRoom(), ...kept };
    const owned = room.owned.filter((id) => GADGETS.some((gadget) => gadget.id === id));
    const refund = room.owned.reduce((sum, id) => sum + (REFUNDS[id] ?? 0), 0);
    return { ...room, owned, crystals: room.crystals + refund };
  } catch {
    return emptyRoom();
  }
}

export const saveRoom = (store: KeyValueStore, owner: string, room: Room) =>
  store.set(key(owner), JSON.stringify(room));
