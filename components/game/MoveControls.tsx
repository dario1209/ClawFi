import { BEARS, BUDGET, grabChance, TIER_NAMES, type Slot } from "@/lib/game/rules";
import styles from "./game.module.css";

const HARDNESS: Record<number, string> = { 0: "Easy to grab", 20: "Needs a firm grip", 40: "Needs a very firm grip" };

export function MoveControls({
  slot,
  grip,
  disabled,
  onSlot,
  onGrip,
  onDrop,
  stake,
}: {
  slot: Slot | null;
  grip: number;
  disabled: boolean;
  onSlot: (slot: Slot) => void;
  onGrip: (grip: number) => void;
  onDrop: () => void;
  /** Present when the match is played for a wager. */
  stake?: { options: readonly number[]; value: number; onChange: (value: number) => void };
}) {
  const precision = BUDGET - grip;
  const chance = slot === null ? null : Math.round(grabChance(slot, grip) * 100);

  return (
    <form
      className={styles.controls}
      onSubmit={(event) => {
        event.preventDefault();
        if (slot !== null && !disabled) onDrop();
      }}
    >
      <fieldset className={styles.field} disabled={disabled}>
        <legend className={styles.legend}>Pick a bear</legend>
        <div className={styles.bearChoices}>
          {BEARS.map((bear) => (
            <label key={bear.slot} className={styles.bearChoice}>
              <input
                type="radio"
                name="bear"
                value={bear.slot}
                checked={slot === bear.slot}
                onChange={() => onSlot(bear.slot)}
                className={styles.visuallyHidden}
              />
              <span className={styles.bearChoiceFace} data-tier={bear.tier}>
                <strong>{bear.slot}</strong>
                <small>{TIER_NAMES[bear.tier]}</small>
              </span>
              <span className={styles.visuallyHidden}>{HARDNESS[bear.penalty]}</span>
            </label>
          ))}
        </div>
        <p className={styles.hint}>
          {slot === null ? "Rarer bears are worth more, and harder to hold." : `${HARDNESS[BEARS[slot - 1].penalty]}.`}
        </p>
      </fieldset>

      <fieldset className={styles.field} disabled={disabled}>
        <legend className={styles.legend}>Split your strength</legend>
        <div className={styles.split}>
          <span>
            Grip <strong>{grip}</strong>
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
          aria-label="Strength split between grip and steady hand"
          aria-valuetext={`Grip ${grip}, steady hand ${precision}`}
        />
        <p className={styles.hint}>
          {chance === null
            ? "Grip holds the bear. A steady hand wins when you both reach for the same one."
            : `Your claw holds bear ${slot} about ${chance} times in 100. A steady hand only matters if you both reach for the same bear.`}
        </p>
      </fieldset>

      {stake && (
        <fieldset className={styles.field} disabled={disabled}>
          <legend className={styles.legend}>Your wager</legend>
          <div className={styles.stakeChoices}>
            {stake.options.map((option) => (
              <label key={option} className={styles.bearChoice}>
                <input
                  type="radio"
                  name="wager"
                  value={option}
                  checked={stake.value === option}
                  onChange={() => stake.onChange(option)}
                  className={styles.visuallyHidden}
                />
                <span className={styles.bearChoiceFace}>
                  <strong>{option}</strong>
                  <small>CLAW</small>
                </span>
              </label>
            ))}
          </div>
          <p className={styles.hint}>Your wager stays secret. The winner takes it from the loser.</p>
        </fieldset>
      )}

      <button type="submit" className={styles.dropButton} disabled={disabled || slot === null}>
        Drop the claw
      </button>
    </form>
  );
}
