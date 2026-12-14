import { ART } from "@/lib/art";
import { BEARS, BUDGET, grabChance, TIER_NAMES, type Slot } from "@/lib/game/rules";
import styles from "./game.module.css";

const HARDNESS: Record<number, string> = { 0: "Easy to grab", 20: "Needs a firm grip", 40: "Needs a very firm grip" };

export function MoveControls({
  slot,
  grip,
  onSlot,
  onGrip,
  onDrop,
  stake,
  short,
}: {
  slot: Slot | null;
  grip: number;
  onSlot: (slot: Slot) => void;
  onGrip: (grip: number) => void;
  onDrop: () => void;
  /** Present when the match is played for a wager. */
  stake?: {
    name: string;
    options: readonly number[];
    value: number;
    onChange: (value: number) => void;
    /** What can be wagered. Missing until it is known, and then only CLAW is offered. */
    tokens?: readonly { index: number; name: string }[];
    token: number;
    onToken: (index: number) => void;
    /** The player's balance, or null while it is not known. */
    held: number | null;
    onTopUp?: () => void;
    toppingUp: boolean;
  };
  /** The name of the token the player does not hold enough of for this wager. */
  short?: string;
}) {
  const precision = BUDGET - grip;
  const chance = slot === null ? null : Math.round(grabChance(slot, grip) * 100);

  return (
    <form
      className={styles.card}
      onSubmit={(event) => {
        event.preventDefault();
        if (slot !== null) onDrop();
      }}
    >
      <fieldset className={styles.field}>
        <legend className={styles.legend}>Pick a bear</legend>
        <div className={styles.bearChoices}>
          {BEARS.map((bear) => (
            <label key={bear.slot} className={styles.choice}>
              <input
                type="radio"
                name="bear"
                value={bear.slot}
                checked={slot === bear.slot}
                onChange={() => onSlot(bear.slot)}
                className={styles.visuallyHidden}
              />
              <span className={styles.face}>
                {/* eslint-disable-next-line @next/next/no-img-element -- a small local cut-out */}
                <img src={ART.bears[bear.tier]} alt="" />
                <small>{TIER_NAMES[bear.tier]}</small>
              </span>
              <span className={styles.visuallyHidden}>
                Bear {bear.slot}. {HARDNESS[bear.penalty]}
              </span>
            </label>
          ))}
        </div>
        <p className={styles.hint}>
          {slot === null
            ? "Drag the claw, use the joystick or the arrow keys. Rarer bears are harder to hold."
            : `Bear ${slot}: ${HARDNESS[BEARS[slot - 1].penalty].toLowerCase()}.`}
        </p>
      </fieldset>

      <fieldset className={styles.field}>
        <legend className={styles.legend}>Split your strength</legend>
        <div className={styles.split}>
          <span>
            <strong>{grip}</strong> Grip
          </span>
          <span>
            Steady hand <strong>{precision}</strong>
          </span>
        </div>
        <input
          type="range"
          min={0}
          max={BUDGET}
          step={5}
          value={grip}
          onChange={(event) => onGrip(Number(event.target.value))}
          className={styles.slider}
          style={{ "--fill": `${grip}%` } as React.CSSProperties}
          aria-label="Strength split between grip and steady hand"
          aria-valuetext={`Grip ${grip}, steady hand ${precision}`}
        />
        <p className={styles.hint}>
          {chance === null
            ? "Grip holds the bear. A steady hand wins when you both reach for the same one."
            : `Your claw holds this bear about ${chance} times in 100.`}
        </p>
      </fieldset>

      {stake && (
        <fieldset className={styles.field}>
          <legend className={styles.legend}>Your secret wager</legend>
          {stake.tokens && stake.tokens.length > 1 && (
            <select
              className={styles.tokenSelect}
              aria-label="Token to wager"
              value={stake.token}
              onChange={(event) => stake.onToken(Number(event.target.value))}
            >
              {stake.tokens.map((token) => (
                <option key={token.index} value={token.index}>
                  {token.name}
                </option>
              ))}
            </select>
          )}
          <div className={styles.stakeChoices}>
            {stake.options.map((option) => (
              <label key={option} className={styles.choice}>
                <input
                  type="radio"
                  name="wager"
                  value={option}
                  checked={stake.value === option}
                  onChange={() => stake.onChange(option)}
                  className={styles.visuallyHidden}
                />
                <span className={styles.face}>
                  <strong>{option}</strong>
                  <small>{stake.name}</small>
                </span>
              </label>
            ))}
          </div>
          {stake.held !== null && (
            <p className={styles.hint}>
              {short ? "Not enough for this wager. " : ""}You hold {stake.held.toLocaleString("en-US", { maximumFractionDigits: 4 })} {stake.name}.
              Only you can see this.
            </p>
          )}
          {short && stake.onTopUp && (
            <button type="button" className={styles.topUp} disabled={stake.toppingUp} onClick={stake.onTopUp}>
              {stake.toppingUp ? "Pouring…" : "Get free test tokens"}
            </button>
          )}
        </fieldset>
      )}

      <button type="submit" className={styles.dropButton} disabled={slot === null || Boolean(short)}>
        {slot === null ? "Pick a bear first" : short ? `Not enough ${short}` : "Drop the claw"}
      </button>
    </form>
  );
}
