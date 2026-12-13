"use client";

/** The player's own cabinet: the bears they rescued, being looked after, and the things they have set out. */
import { useState } from "react";
import { ART } from "@/lib/art";
import { DECOR, KEEPSAKES, keepsakeFor, SPOTS, TEMPERS, temperOf, type DecorId, type Room } from "@/lib/yield/room";
import { COLOR_NAMES, type CaughtView } from "@/lib/yield/types";
import { Bear, Crystal, DecorArt, KeepsakeArt, type Mood } from "./art";
import { amount, timeLeft } from "./format";
import { Sheet } from "./Sheets";
import styles from "./yield.module.css";

type Props = {
  caught: CaughtView[];
  room: Room;
  now: number;
  busy: boolean;
  onPatch: (bear: CaughtView) => void;
  onCollect: (bear: CaughtView) => void;
  onBuy: (id: DecorId) => void;
  onPlace: (spot: number, id: DecorId | null) => void;
  onName: (bear: bigint, name: string) => void;
  onMachine: () => void;
};

export function Cabinet({ caught, room, now, busy, onPatch, onCollect, onBuy, onPlace, onName, onMachine }: Props) {
  const [holding, setHolding] = useState<DecorId | null>(null);
  const [visiting, setVisiting] = useState<bigint | null>(null);
  const caring = caught.filter(
    (bear) => bear.state !== "collected" && !(bear.state === "lost" && bear.collateral === 0n),
  );
  const shelf = caught.filter((bear) => bear.state === "collected");
  const spare = room.owned.filter((id) => !Object.values(room.placed).includes(id));
  const name = (bear: CaughtView) => room.names[String(bear.id)] ?? `${COLOR_NAMES[bear.color]} bear`;

  // The newest six rescued bears are out and about. Each makes for a piece of furniture while there is one free.
  const out = shelf.slice(-SPOTS);
  const spots = [3, 4, 5, 0, 1, 2].sort((a, b) => Number(!room.placed[a]) - Number(!room.placed[b]));
  const sitting = new Map(out.map((bear, i) => [spots[i], bear]));
  const friend = visiting === null ? null : shelf.find((bear) => bear.id === visiting);

  const giver = (id: string) => {
    const bear = caught.find((b) => String(b.id) === id);
    return room.names[id] ?? (bear ? `your ${COLOR_NAMES[bear.color]} bear` : "a rescued bear");
  };

  const press = (spot: number) => {
    if (holding) {
      onPlace(spot, holding);
      setHolding(null);
    } else if (room.placed[spot]) {
      onPlace(spot, null);
    }
  };
  /** What a bear is up to depends on what it has found to play with, and on its temper. */
  const doing = (bear: CaughtView, piece: DecorId | undefined): Mood => {
    if (piece === "cushion" || TEMPERS[temperOf(bear.id)].name === "Sleepy") return "asleep";
    if (piece === "button" || piece === "joystick" || TEMPERS[temperOf(bear.id)].name === "Bouncy") return "happy";
    return "calm";
  };

  const patients = (
    <section className={styles.panel}>
      <h2>Bears to look after</h2>
      {caring.length === 0 ? (
        <p className={styles.fine}>
          Nobody needs you right now.{" "}
          <button type="button" className={styles.link} onClick={onMachine}>
            Go catch a bear
          </button>
        </p>
      ) : (
        <ul className={styles.patients}>
          {caring.map((bear) => (
            <li key={bear.id.toString()}>
              <div className={styles.patient}>
                <Bear
                  color={bear.color}
                  mood={
                    bear.state === "hurt" || bear.state === "lost"
                      ? "hurt"
                      : bear.state === "resting"
                        ? "asleep"
                        : "happy"
                  }
                />
              </div>
              <input
                className={styles.nameField}
                defaultValue={room.names[String(bear.id)] ?? ""}
                placeholder={`Name your ${COLOR_NAMES[bear.color]} bear`}
                aria-label="Bear's name"
                maxLength={20}
                onBlur={(e) => onName(bear.id, e.target.value)}
              />
              <p className={styles.fine}>You paid {amount(bear.paid)}</p>
              {bear.state === "hurt" && (
                <>
                  <p>Hurt. Patch it by paying off its loan.</p>
                  <button type="button" className={styles.primary} disabled={busy} onClick={() => onPatch(bear)}>
                    Patch for {amount(bear.debt)}
                  </button>
                </>
              )}
              {bear.state === "resting" && <p>Patched up and resting. Wakes in {timeLeft(bear.unlockAt, now)}.</p>}
              {(bear.state === "ready" || bear.state === "lost") && (
                <>
                  <p>
                    {bear.state === "lost"
                      ? "Its loan was liquidated. You can still collect what is left."
                      : "Healthy again. Bring it home."}
                  </p>
                  <button type="button" className={styles.primary} disabled={busy} onClick={() => onCollect(bear)}>
                    Collect {amount(bear.collateral)}
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );

  return (
    <div className={styles.room}>
      {friend && (
        <Sheet title={name(friend)} onClose={() => setVisiting(null)}>
          <div className={styles.form}>
            <div className={styles.poke}>
              <Bear color={friend.color} mood="happy" />
            </div>
            <p className={styles.temper}>
              <strong>{TEMPERS[temperOf(friend.id)].name}.</strong> {TEMPERS[temperOf(friend.id)].line}
            </p>
            <label>
              <span>Name</span>
              <span className={styles.field}>
                <input
                  defaultValue={room.names[String(friend.id)] ?? ""}
                  maxLength={20}
                  placeholder={`${COLOR_NAMES[friend.color]} bear`}
                  onBlur={(e) => onName(friend.id, e.target.value)}
                />
              </span>
            </label>
            <dl className={styles.facts}>
              <dt>You paid</dt>
              <dd>{amount(friend.paid)}</dd>
              <dt>Left you</dt>
              <dd>{KEEPSAKES[keepsakeFor(friend.id)].toLowerCase()}</dd>
            </dl>
          </div>
        </Sheet>
      )}
      {caring.length > 0 && patients}
      <section className={styles.parlor} style={{ backgroundImage: `url(${ART.cabinet.backdrop})` }}>
        <p className={styles.purse}>
          <Crystal /> {room.crystals} crystals
        </p>
        <ul className={styles.spots}>
          {Array.from({ length: SPOTS }, (_, spot) => {
            const piece = room.placed[spot];
            const decor = DECOR.find((d) => d.id === piece);
            const bear = sitting.get(spot);
            return (
              <li key={spot} data-piece={piece}>
                <button
                  type="button"
                  className={styles.place}
                  data-empty={!piece}
                  data-ready={Boolean(holding)}
                  disabled={!holding && !piece}
                  onClick={() => press(spot)}
                  aria-label={
                    holding
                      ? `Set it in place ${spot + 1}`
                      : decor
                        ? `Put away the ${decor.name}`
                        : `Empty place ${spot + 1}`
                  }
                >
                  {piece && <DecorArt id={piece} />}
                </button>
                {bear && (
                  <button type="button" className={styles.resident} onClick={() => setVisiting(bear.id)}>
                    {/* eslint-disable-next-line @next/next/no-img-element -- a painted cloud to sit on */}
                    {!piece && <img src={`${ART.showpiece}/cloud.webp`} alt="" />}
                    <Bear color={bear.color} delay={spot * 2.3} mood={doing(bear, piece)} />
                    <span>{name(bear)}</span>
                  </button>
                )}
              </li>
            );
          })}
        </ul>
        {shelf.length === 0 && <p className={styles.quiet}>Your rescued bears will live here.</p>}
      </section>

      {caring.length === 0 && patients}

      <section className={styles.panel}>
        <h2>Furniture</h2>
        <p className={styles.fine}>
          {holding
            ? "Now pick a place in your cabinet."
            : "Crystals come from catching, patching, bringing bears home and selling. They are only for looks."}
        </p>
        <ul className={styles.shop}>
          {DECOR.map((item) => {
            const owned = room.owned.includes(item.id);
            const inStore = spare.includes(item.id);
            return (
              <li key={item.id}>
                <span className={styles.shopArt}>
                  <DecorArt id={item.id} />
                </span>
                <strong>{item.name}</strong>
                {!owned ? (
                  <button type="button" disabled={room.crystals < item.price} onClick={() => onBuy(item.id)}>
                    <Crystal /> {item.price}
                  </button>
                ) : inStore ? (
                  <button
                    type="button"
                    aria-pressed={holding === item.id}
                    onClick={() => setHolding(holding === item.id ? null : item.id)}
                  >
                    Set out
                  </button>
                ) : (
                  <span className={styles.fine}>In your cabinet</span>
                )}
              </li>
            );
          })}
        </ul>
      </section>

      <section className={styles.panel}>
        <h2>Keepsakes</h2>
        {room.keepsakes.length === 0 ? (
          <p className={styles.fine}>Every bear you bring home leaves you a little something.</p>
        ) : (
          <ul className={styles.keepsakes}>
            {room.keepsakes.map((keepsake) => (
              <li key={keepsake.bear}>
                <KeepsakeArt kind={keepsake.kind} />
                <span>{KEEPSAKES[keepsake.kind]}</span>
                <small>from {giver(keepsake.bear)}</small>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
