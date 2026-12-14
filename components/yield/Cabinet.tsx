"use client";

/** The player's own cabinet: the bears they rescued, being looked after, and the things they have set out. */
import { useState } from "react";
import { ART } from "@/lib/art";
import { GADGETS, has, SPOTS, sums, TEMPERS, temperOf, type GadgetId, type Room } from "@/lib/yield/room";
import { COLOR_NAMES, type CaughtView } from "@/lib/yield/types";
import { Bear, Crystal, type Mood } from "./art";
import { amount, timeLeft } from "./format";
import { GadgetArt } from "./gadgets";
import { Sheet } from "./Sheets";
import { Sums } from "./Sums";
import styles from "./yield.module.css";

type Props = {
  caught: CaughtView[];
  room: Room;
  now: number;
  busy: boolean;
  onPatch: (bear: CaughtView) => void;
  onCollect: (bear: CaughtView) => void;
  onBuy: (id: GadgetId) => void;
  onName: (bear: bigint, name: string) => void;
  onMachine: () => void;
};

export function Cabinet({ caught, room, now, busy, onPatch, onCollect, onBuy, onName, onMachine }: Props) {
  const [visiting, setVisiting] = useState<bigint | null>(null);
  const caring = caught.filter(
    (bear) => bear.state !== "collected" && !(bear.state === "lost" && bear.collateral === 0n),
  );
  const shelf = caught.filter((bear) => bear.state === "collected");
  const name = (bear: CaughtView) => room.names[String(bear.id)] ?? `${COLOR_NAMES[bear.color]} bear`;
  // The newest few rescued bears are out and about.
  const out = shelf.slice(-SPOTS);
  const friend = visiting === null ? null : shelf.find((bear) => bear.id === visiting);

  /** What a bear is up to depends on its temper. */
  const doing = (bear: CaughtView): Mood => {
    if (TEMPERS[temperOf(bear.id)].name === "Sleepy") return "asleep";
    return TEMPERS[temperOf(bear.id)].name === "Bouncy" ? "happy" : "calm";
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
            </dl>
          </div>
        </Sheet>
      )}
      {caring.length > 0 && patients}
      <section className={styles.parlor}>
        <p className={styles.purse}>
          <Crystal /> {room.crystals} crystals
        </p>
        <ul className={styles.residents}>
          {out.map((bear, i) => (
            <li key={bear.id.toString()}>
              <button type="button" className={styles.resident} onClick={() => setVisiting(bear.id)}>
                {/* eslint-disable-next-line @next/next/no-img-element -- a painted cloud to sit on */}
                <img src={`${ART.showpiece}/cloud.webp`} alt="" />
                <Bear color={bear.color} delay={i * 2.3} mood={doing(bear)} />
                <span>{name(bear)}</span>
              </button>
            </li>
          ))}
        </ul>
        {shelf.length === 0 && <p className={styles.quiet}>Your rescued bears will live here.</p>}
      </section>

      {caring.length === 0 && patients}

      <section className={styles.panel}>
        <h2>Detective&apos;s desk</h2>
        <p className={styles.fine}>
          Crystals come from catching, patching, bringing bears home and selling. Spend them on gadgets, then use them
          from any case.
        </p>
        <ul className={styles.shop}>
          {GADGETS.map((gadget) => (
            <li key={gadget.id}>
              <span className={styles.shopArt}>
                <GadgetArt id={gadget.id} />
              </span>
              <strong>{gadget.name}</strong>
              <span className={styles.use}>{gadget.use}</span>
              {has(room, gadget.id) ? (
                <span className={styles.fine}>In your kit</span>
              ) : (
                <button type="button" disabled={room.crystals < gadget.price} onClick={() => onBuy(gadget.id)}>
                  <Crystal /> {gadget.price}
                </button>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section className={styles.panel}>
        <h2>Case files</h2>
        {shelf.length === 0 ? (
          <p className={styles.fine}>Every bear you bring home closes a case, and its file is kept here.</p>
        ) : (
          <ul className={styles.files}>
            {[...shelf].reverse().map((bear) => (
              <li key={bear.id.toString()}>
                <h3>Case {bear.id.toString()}</h3>
                <p>{name(bear)}</p>
                <Sums paid={bear.paid} {...sums(room, bear.id, bear.paid)} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
