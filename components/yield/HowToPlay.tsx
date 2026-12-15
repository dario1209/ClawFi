/** The whole game in a player's words. Shown on a first visit and kept under the machine after that. */
import styles from "./yield.module.css";

export function HowToPlay() {
  return (
    <ol className={styles.steps}>
      <li>
        <strong>A bear is money someone has locked away</strong>, with a loan on it. Its price tag is what is locked
        minus what is owed.
      </li>
      <li>
        <strong>Both sides keep their number secret.</strong> The seller sets the lowest percentage of the price tag they
        will take. You offer a percentage. If yours is high enough, the bear is yours and you pay your own percentage.
      </li>
      <li>
        <strong>Set a claw</strong> to leave an offer waiting. It tries every new bear. Claws cost more when a great many
        are hung in one day, to keep cheaters out.
      </li>
      <li>
        <strong>No claw took a bear?</strong> Its case opens for 10 minutes. Open a clue portal in the Mind Palace, then
        send one sealed claw. The highest offer that is enough wins, and nobody ever sees a losing one.
      </li>
      <li>
        <strong>Earn from it</strong> in My cabinet: patch the bear by paying off its loan, wait for it to wake, then
        collect everything locked inside. A stormy bear can lose value before you do.
      </li>
    </ol>
  );
}
