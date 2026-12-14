/** What one bear cost and what it brought. */
import { amount } from "./format";
import styles from "./yield.module.css";

type Props = { paid: bigint; loan: bigint | null; brought: bigint | null; gain: bigint | null };

export function Sums({ paid, loan, brought, gain }: Props) {
  return (
    <dl className={styles.sums}>
      {brought !== null && (
        <div>
          <dt>Collected</dt>
          <dd>{amount(brought)}</dd>
        </div>
      )}
      <div>
        <dt>You paid for the bear</dt>
        <dd>{amount(paid)}</dd>
      </div>
      {loan !== null && (
        <div>
          <dt>Loan you paid off</dt>
          <dd>{amount(loan)}</dd>
        </div>
      )}
      {gain !== null && (
        <div data-total="true">
          <dt>{gain < 0n ? "Your loss" : "Your gain"}</dt>
          <dd>{amount(gain < 0n ? -gain : gain)}</dd>
        </div>
      )}
    </dl>
  );
}
