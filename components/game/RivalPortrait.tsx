import { ART } from "@/lib/art";
import type { Rival } from "@/lib/game/source";
import styles from "./game.module.css";

/** Heard by screen readers. Everyone else gets the picture alone. */
const WHO: Record<Rival, string> = {
  computer: "the computer",
  player: "another player",
  agent: "an agent on autoplay",
};

/** Who is on the other claw. */
export function RivalPortrait({ rival }: { rival: Rival }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- a small local drawing
    <img className={styles.rival} src={ART.rivals[rival]} alt={`Your opponent is ${WHO[rival]}`} width={96} height={96} />
  );
}
