import type { BearLook } from "@/components/machine/Machine";
import game from "@/components/game/game.module.css";
import { amount } from "@/components/yield/format";
import { BEAR_NAMES, BUDGET, emptySplit, evenSplit, prizeOf, setGrip, spent, type Split } from "@/lib/blind/rules";
import type { Coin } from "@/lib/blind/types";
import type { Slot } from "@/lib/game/rules";
import styles from "./blind.module.css";

type Props = {
  looks: readonly BearLook[];
  split: Split;
  onSplit: (split: Split) => void;
  picked: Slot | null;
  onPicked: (slot: Slot) => void;
  coins: readonly Coin[];
  coin: Coin;
  onCoin: (index: number) => void;
  /** The player's balance, or null while it is not known. */
  held: bigint | null;
  onTopUp?: () => void;
  toppingUp: boolean;
  onDrop: () => void;
};

export function GripControls(props: Props) {
  const { looks, split, onSplit, picked, onPicked, coins, coin, onCoin, held, onTopUp, toppingUp, onDrop } = props;
  const left = BUDGET - spent(split);
  const empty = left === BUDGET;
  const short = held !== null && held < coin.entry;

  return (
    <form
      className={game.card}
      onSubmit={(event) => {
        event.preventDefault();
        if (!empty && !short) onDrop();
      }}
    >
      <fieldset className={game.field}>
        <legend className={game.legend}>Share your grip</legend>
        <ol className={styles.rows}>
          {BEAR_NAMES.map((name, bear) => {
            const put = (value: number) => onSplit(setGrip(split, bear, value));
            return (
              <li
                key={name}
                className={styles.row}
                data-picked={picked === bear + 1}
                onPointerDown={() => onPicked((bear + 1) as Slot)}
                onFocus={() => onPicked((bear + 1) as Slot)}
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- a small local cut-out */}
                <img src={looks[bear].image} alt="" style={{ filter: looks[bear].tint }} />
                <input
                  type="range"
                  min={0}
                  max={BUDGET}
                  step={1}
                  value={split[bear]}
                  onChange={(event) => put(Number(event.target.value))}
                  className={game.slider}
                  style={{ "--fill": `${split[bear]}%` } as React.CSSProperties}
                  aria-label={`Grip on the ${name.toLowerCase()} bear`}
                />
                <input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={BUDGET}
                  value={String(split[bear])}
                  onFocus={(event) => event.target.select()}
                  onChange={(event) => put(Number(event.target.value))}
                  className={styles.number}
                  aria-label={`Grip on the ${name.toLowerCase()} bear, as a number`}
                />
              </li>
            );
          })}
        </ol>
        <p className={styles.left}>
          <span>
            <strong>{left}</strong> of {BUDGET} grip left
          </span>
          <button type="button" className={game.practiceLink} onClick={() => onSplit(evenSplit())}>
            Even split
          </button>
          <button type="button" className={game.practiceLink} onClick={() => onSplit(emptySplit())}>
            Clear
          </button>
        </p>
      </fieldset>

      <fieldset className={game.field}>
        <legend className={game.legend}>Your entry</legend>
        <select
          className={game.tokenSelect}
          aria-label="Token to play with"
          value={coin.index}
          onChange={(event) => onCoin(Number(event.target.value))}
        >
          {coins.map((option) => (
            <option key={option.index} value={option.index}>
              {amount(option.entry)} {option.name}
            </option>
          ))}
        </select>
        <p className={game.hint}>
          The winner takes {amount(prizeOf(coin.entry))} {coin.name}. A draw returns both entries.
          {held !== null && ` You hold ${amount(held)} ${coin.name}.`}
        </p>
        {short && onTopUp && (
          <button type="button" className={game.topUp} disabled={toppingUp} onClick={onTopUp}>
            {toppingUp ? "Pouring…" : "Get free test tokens"}
          </button>
        )}
      </fieldset>

      <button type="submit" className={game.dropButton} disabled={empty || short}>
        {empty ? "Share your grip first" : short ? `Not enough ${coin.name}` : "Drop the claws"}
      </button>
    </form>
  );
}
