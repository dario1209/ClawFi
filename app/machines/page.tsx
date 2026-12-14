import type { Metadata } from "next";
import Image from "next/image";
import { MachineDoor } from "@/components/machine/MachineDoor";
import { Atmosphere } from "@/components/site/Atmosphere";
import { SiteHeader } from "@/components/site/SiteHeader";
import { WarmUp } from "@/components/site/WarmUp";
import { ART } from "@/lib/art";
import styles from "./machines.module.css";

export const metadata: Metadata = {
  title: "Choose a machine · ClawFi",
  description:
    "Three claw machines in one painted world. Duel for a bear, outguess an opponent, or set a claw and catch what others let go.",
};

const MACHINES = [
  {
    id: "wager",
    name: "Face-Off",
    line: "Every bluff holds until the claws come down.",
    tag: "Winner takes the pot",
  },
  {
    id: "blind",
    name: "Blind Claw",
    line: "Pick your battles. You can't grip them all.",
    tag: "Every bear counts",
  },
  {
    id: "yield",
    name: "Yield Catcher",
    line: "Follow the clues, seal your offer, and claw in what others gave up.",
    tag: "Your claw, their yield",
  },
] as const;

export default function MachinesPage() {
  return (
    <main className={`page ${styles.world}`}>
      <Image src={ART.cabinet.backdrop} alt="" fill sizes="100vw" className={styles.sky} />
      <Atmosphere />
      <SiteHeader current="/machines" />
      <WarmUp />
      <h1 className={styles.title}>Choose your machine</h1>
      <ul className={styles.machines}>
        {MACHINES.map((machine) => (
          <li key={machine.id}>
            <MachineDoor name={machine.id} className={styles.machine} cabinetClassName={styles.cabinet}>
              <span className={styles.plaque}>
                <span className={styles.tag}>{machine.tag}</span>
                <span className={styles.name}>{machine.name}</span>
                <span className={styles.line}>{machine.line}</span>
                <span className={styles.enter}>Play</span>
              </span>
            </MachineDoor>
          </li>
        ))}
      </ul>
    </main>
  );
}
