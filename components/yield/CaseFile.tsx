"use client";

/**
 * One bear's case. The study holds what anyone can see and takes the player's sealed claw. The Mind Palace holds the
 * four clue portals, each of which answers only the player who opens it.
 */
import { useState, type FormEvent } from "react";
import {
  caseClawFeeOf,
  COLOR_NAMES,
  DRAWER_FEE_BPS,
  DRAWERS,
  MAX_PERCENT,
  MIN_PERCENT,
  priceOf,
  rankOf,
  RANKS,
  shareOf,
  type BearView,
  type CaseView,
  type ClawRecord,
} from "@/lib/yield/types";
import { GADGETS, TEMPERS, temperOf, type GadgetId } from "@/lib/yield/room";
import { Bear, Claw } from "./art";
import { amount, timeLeft } from "./format";
import { GadgetArt, GadgetReading } from "./gadgets";
import { Sheet } from "./Sheets";
import styles from "./case.module.css";

type Props = {
  bear: BearView;
  name: string;
  now: number;
  money: bigint | null;
  look: number;
  /** Every bear the player has caught, which sets their rank. */
  caught: number;
  busy: boolean;
  /** The gadgets the player owns. */
  kit: GadgetId[];
  record: ClawRecord[] | null;
  /** The notebook's pages are only read when it is opened. */
  onNotebook: () => void;
  onBack: () => void;
  onName: (name: string) => void;
  onDrawer: (drawer: number) => void;
  onEnter: (percent: number, locked: bigint) => void;
  onTopUp: () => void;
};

const WEATHER = ["Not for sale any more", "Clear skies: low risk", "Cloudy: medium risk", "A storm: high risk"];

const range = (drawer: number) => `${DRAWERS[drawer].low}–${DRAWERS[drawer].high}`;

/** What the portals opened so far say about the seller's number. Empty until one is opened. */
function deduce(drawers: CaseView["drawers"]): string {
  const found = drawers.indexOf(true);
  if (found >= 0) return `Somewhere in ${range(found)}.`;
  const left = drawers.flatMap((answer, i) => (answer === false ? [] : [i]));
  if (left.length === drawers.length) return "";
  return `Somewhere in ${left.map(range).join(" or ")}.`;
}

/** The questions a bear will answer, each with something true. */
function questions(bear: BearView, file: CaseView, now: number): [string, string][] {
  const minutes = Math.floor((now - bear.arrivedAt) / 60);
  return [
    ["How long have you waited?", minutes < 1 ? "I only just got here." : `${minutes} ${minutes === 1 ? "minute" : "minutes"} now.`],
    [
      "Has anyone tried?",
      file.misses === 0
        ? "No waiting claw has reached for me."
        : `${file.misses} ${file.misses === 1 ? "claw has" : "claws have"} missed me.`,
    ],
    [
      "Who is after you?",
      file.claws === 0
        ? "Nobody yet. You could be first."
        : `${file.claws} sealed ${file.claws === 1 ? "claw is" : "claws are"} in. I cannot read them.`,
    ],
  ];
}

export function CaseFile(props: Props) {
  const { bear, now, onBack } = props;
  const [place, setPlace] = useState<"study" | "palace">("study");
  const file = bear.case;
  const open = Boolean(file && file.closesAt > now && bear.risk !== 0);
  const title = `Case ${bear.id} · The ${COLOR_NAMES[bear.color][0].toUpperCase()}${COLOR_NAMES[bear.color].slice(1)} Bear`;

  return (
    <section className={styles.case} data-place={place} aria-label={title}>
      <header className={styles.top}>
        <button type="button" className={styles.back} onClick={place === "study" ? onBack : () => setPlace("study")}>
          ← {place === "study" ? "The machine" : "The study"}
        </button>
        <h2>{place === "study" ? title : "The Mind Palace"}</h2>
        <p className={styles.timer}>
          {!file ? "Being checked" : file.closesAt > now ? `Closes in ${timeLeft(file.closesAt, now)}` : "Time is up"}
        </p>
      </header>
      {file && file.closesAt <= now && (
        <p className={styles.verdict} role="status">
          Checking the claws on the network. This can take a minute or two.
          <span className="play__dot" aria-hidden="true" />
        </p>
      )}

      {!file ? (
        <div className={styles.waiting}>
          <div className={styles.bear}>
            <Bear color={bear.color} />
          </div>
          <p>The waiting claws are looking at this bear. Its case opens if none of them takes it.</p>
        </div>
      ) : place === "study" ? (
        <Study {...props} file={file} open={open} onPalace={() => setPlace("palace")} />
      ) : (
        <Palace {...props} file={file} open={open} onStudy={() => setPlace("study")} />
      )}
    </section>
  );
}

function Study({
  bear,
  file,
  open,
  name,
  now,
  money,
  look,
  caught,
  busy,
  onName,
  onEnter,
  onTopUp,
  onPalace,
  kit,
  record,
  onNotebook,
}: Props & { file: CaseView; open: boolean; onPalace: () => void }) {
  const kitProps = { bear, now, kit, record, onNotebook };
  const [asked, setAsked] = useState<number | null>(null);
  const asks = questions(bear, file, now);
  const temper = TEMPERS[temperOf(bear.id)];
  return (
    <div className={styles.study}>
      <ul className={styles.notes} aria-label="Evidence">
        <li>
          <strong>Price tag</strong>
          Worth {amount(bear.worth)}
        </li>
        <li>
          <strong>Weather</strong>
          {WEATHER[bear.risk]}
        </li>
        {file.myMissed !== undefined && (
          <li>
            <strong>Your old claw</strong>
            At {file.myMissed}% it missed. The number is higher, unless that claw had too little money locked.
          </li>
        )}
        {(bear.mine || deduce(file.drawers)) && (
          <li className={styles.deduction}>
            <strong>Deduction</strong>
            {bear.mine ? `You asked for at least ${bear.minimum ?? "…"}%.` : deduce(file.drawers)}
          </li>
        )}
      </ul>

      <div className={styles.witness}>
        <p className={styles.speech} role="status">
          {asked === null ? `${temper.name}. ${temper.line}` : asks[asked][1]}
        </p>
        <div className={styles.bear}>
          <Bear color={bear.color} />
        </div>
        <div className={styles.asks}>
          {asks.map(([question], i) => (
            <button type="button" key={question} aria-pressed={asked === i} onClick={() => setAsked(i)}>
              {question}
            </button>
          ))}
        </div>
        <input
          className={styles.name}
          defaultValue={name}
          maxLength={20}
          placeholder="Name this bear"
          aria-label="Name this bear. Only you see it."
          onBlur={(event) => onName(event.target.value)}
        />
      </div>

      <div className={styles.side}>
        {bear.mine ? (
          <div className={styles.paper}>
            <h3>Your bear</h3>
            <p>Sealed claws are coming in. If one reaches your number when the case closes, you are paid.</p>
          </div>
        ) : file.myClaw ? (
          <div className={styles.paper}>
            <h3>Your claw is in</h3>
            <span className={styles.hanging}>
              <Claw look={look} />
            </span>
            <p className={styles.big}>{file.myClaw.percent ?? "…"}%</p>
            <p>
              {file.myClaw.locked === undefined ? "…" : amount(file.myClaw.locked)} locked · only you see this. You will
              hear how it went when the case closes.
            </p>
          </div>
        ) : (
          <Sealed bear={bear} money={money} open={open} busy={busy} onEnter={onEnter} onTopUp={onTopUp} />
        )}
        <button type="button" className={styles.door} onClick={onPalace}>
          Enter the Mind Palace
        </button>
        <Kit {...kitProps} />
        <p className={styles.rank}>Your rank: {RANKS[rankOf(caught)].name}</p>
      </div>
    </div>
  );
}

/** The player's gadgets, each opening to what it reads from this bear. */
function Kit({ bear, now, kit, record, onNotebook }: Pick<Props, "bear" | "now" | "kit" | "record" | "onNotebook">) {
  const [using, setUsing] = useState<GadgetId | null>(null);
  // The scales and the price-tag readings are for buying, so a seller's own bear does without the scales.
  const gadgets = GADGETS.filter((gadget) => kit.includes(gadget.id) && !(bear.mine && gadget.id === "scales"));
  const open = gadgets.find((gadget) => gadget.id === using);
  return (
    <div className={styles.kit} aria-label="Your kit">
      {gadgets.map((gadget) => (
        <button
          type="button"
          key={gadget.id}
          onClick={() => {
            if (gadget.id === "notebook") onNotebook();
            setUsing(gadget.id);
          }}
        >
          <span>
            <GadgetArt id={gadget.id} />
          </span>
          {gadget.name}
        </button>
      ))}
      {open && (
        <Sheet title={open.name} onClose={() => setUsing(null)}>
          <div className={styles.reading}>
            <GadgetReading id={open.id} bear={bear} now={now} record={record} />
          </div>
        </Sheet>
      )}
    </div>
  );
}

function Sealed({
  bear,
  money,
  open,
  busy,
  onEnter,
  onTopUp,
}: Pick<Props, "bear" | "money" | "busy" | "onEnter" | "onTopUp"> & { open: boolean }) {
  const [percent, setPercent] = useState("60");
  const share = Number(percent);
  const valid = Number.isInteger(share) && share >= MIN_PERCENT && share <= MAX_PERCENT;
  // The claw locks exactly what it would pay, so one number is all there is to decide.
  const price = valid ? priceOf(bear.worth, share) : 0n;
  const short = money !== null && price > money;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (valid && open && !short && !busy) onEnter(share, price);
  };
  return (
    <form className={styles.paper} onSubmit={submit}>
      <h3>Your sealed claw</h3>
      <label className={styles.percent}>
        <span>Your percentage of its worth</span>
        <span>
          <input inputMode="numeric" value={percent} onChange={(event) => setPercent(event.target.value)} required />%
        </span>
      </label>
      <p>
        {valid
          ? `${amount(price)} locked · only you see this`
          : `Pick a whole percentage from ${MIN_PERCENT} to ${MAX_PERCENT}.`}
      </p>
      {short && (
        <p className={styles.warn}>
          You have {amount(money)}.{" "}
          <button type="button" onClick={onTopUp}>
            Get free test money
          </button>
        </p>
      )}
      <button type="submit" className={styles.send} disabled={!valid || !open || short || busy}>
        {open ? "Seal and send claw" : "Case closed"}
      </button>
      <p className={styles.small}>
        One claw per case. Sending it costs {amount(caseClawFeeOf(bear.worth))}. If it does not win, your locked money
        comes back.
      </p>
    </form>
  );
}

function Palace({
  bear,
  file,
  open,
  busy,
  onDrawer,
  onStudy,
}: Props & { file: CaseView; open: boolean; onStudy: () => void }) {
  const fee = shareOf(bear.worth, DRAWER_FEE_BPS);
  const clues = [
    ["Price tag", amount(bear.worth)],
    ["Weather", WEATHER[bear.risk]],
    ["Memory", `${file.misses} ${file.misses === 1 ? "claw" : "claws"} missed`],
    ["Your old claw", file.myMissed === undefined ? "None tried" : `Missed at ${file.myMissed}%`],
  ];
  return (
    <div className={styles.palace}>
      <ul className={styles.orbs}>
        {clues.map(([label, value], i) => (
          <li key={label} style={{ animationDelay: `-${i * 1.3}s` }}>
            <strong>{label}</strong>
            {value}
          </li>
        ))}
      </ul>
      {(bear.mine || deduce(file.drawers)) && (
        <p className={styles.ribbon}>{bear.mine ? `Your number: ${bear.minimum ?? "…"}%` : deduce(file.drawers)}</p>
      )}
      <ol className={styles.doors}>
        {DRAWERS.map((_, i) => {
          const answer = file.drawers[i];
          return (
            <li key={range(i)}>
              <button
                type="button"
                data-answer={answer === null ? "shut" : answer ? "yes" : "no"}
                disabled={answer !== null || !open || busy || bear.mine}
                onClick={() => onDrawer(i)}
              >
                <strong>{range(i)}%</strong>
                <span>
                  {answer === null ? (bear.mine ? "Yours" : `Open · ${amount(fee)}`) : answer ? "It is in here" : "Not in here"}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
      <p className={styles.whisper}>Open a portal. Only you can see through it.</p>
      <button type="button" className={styles.door} onClick={onStudy}>
        Back to the study
      </button>
    </div>
  );
}
