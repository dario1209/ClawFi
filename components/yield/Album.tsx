/** What the player has collected: the bears by color and risk, their rank with its claw looks, and their record. */
import { COLOR_NAMES, rankOf, RANKS, RISK_NAMES, type ClawRecord, type Snapshot } from "@/lib/yield/types";
import { Bear, Claw, CLAW_LOOKS } from "./art";
import { amount } from "./format";
import styles from "./yield.module.css";

type Props = {
  snapshot: Snapshot;
  record: ClawRecord[] | null;
  look: number;
  onLook: (look: number) => void;
};

export function Album({ snapshot, record, look, onLook }: Props) {
  const total = snapshot.album.length;
  const rank = rankOf(total);
  const next = RANKS[rank + 1];
  const count = (color: number, risk: number) =>
    snapshot.album.filter((b) => b.color === color && b.risk === risk).length;
  const found = new Set(snapshot.album.map((b) => `${b.color}-${b.risk}`)).size;

  const byPercent = new Map<number, { catches: number; misses: number }>();
  for (const { percent, caught } of record ?? []) {
    const row = byPercent.get(percent) ?? { catches: 0, misses: 0 };
    if (caught) row.catches++;
    else row.misses++;
    byPercent.set(percent, row);
  }

  return (
    <div className={styles.room}>
      <section className={styles.panel}>
        <h2>Collection</h2>
        <p className={styles.fine}>{found} of 15 bears rescued at least once.</p>
        <table className={styles.album}>
          <thead>
            <tr>
              <th scope="col">
                <span className={styles.hidden}>Color</span>
              </th>
              {([1, 2, 3] as const).map((risk) => (
                <th scope="col" key={risk}>
                  {RISK_NAMES[risk]} risk
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {COLOR_NAMES.map((name, color) => (
              <tr key={name}>
                <th scope="row">{name}</th>
                {[1, 2, 3].map((risk) => {
                  const rescued = count(color, risk);
                  return (
                    <td key={risk} data-found={rescued > 0}>
                      <Bear color={color} mood={rescued ? "calm" : "asleep"} delay={color + risk} />
                      <span>{rescued ? `×${rescued}` : "not yet"}</span>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className={styles.panel}>
        <h2>{RANKS[rank].name}</h2>
        <p className={styles.fine}>
          {total} {total === 1 ? "bear" : "bears"} rescued.
          {next ? ` ${next.from - total} more to reach ${next.name}.` : " The highest rank there is."} Ranks change how
          your claw looks, never how it catches.
        </p>
        <ul className={styles.looks}>
          {CLAW_LOOKS.map((claw, i) => (
            <li key={claw.name}>
              <button type="button" aria-pressed={look === i} disabled={i > rank} onClick={() => onLook(i)}>
                <Claw look={i} />
                <strong>{claw.name}</strong>
                <span>{i > rank ? `at ${RANKS[i].from} bears` : look === i ? "on your claws" : "use"}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section className={styles.panel}>
        <h2>Your record</h2>
        <p className={styles.fine}>What your finished claws did at each percentage. Only you can read this.</p>
        {!record ? (
          <p className={styles.fine}>Opening your record…</p>
        ) : byPercent.size === 0 ? (
          <p className={styles.fine}>No claw of yours has finished yet.</p>
        ) : (
          <table className={styles.record}>
            <thead>
              <tr>
                <th scope="col">Percentage</th>
                <th scope="col">Caught</th>
                <th scope="col">Came back empty</th>
              </tr>
            </thead>
            <tbody>
              {[...byPercent]
                .sort(([a], [b]) => a - b)
                .map(([percent, row]) => (
                  <tr key={percent}>
                    <th scope="row">{percent}%</th>
                    <td>{row.catches}</td>
                    <td>{row.misses}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        )}
        {snapshot.sold.length > 0 && (
          <>
            <h3>Bears you sold</h3>
            <ul className={styles.soldList}>
              {snapshot.sold.map((sale) => (
                <li key={sale.id.toString()}>
                  The {COLOR_NAMES[sale.color]} bear, for {amount(sale.received)} after the fee
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
    </div>
  );
}
