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
    "Three claw machines in one painted world. Duel for a bear, outguess a rival, or set a claw and catch what others let go.",
};

const MACHINES = [
  {
    id: "wager",
    name: "Face-Off",
    line: "Bet CLAW in secret. Two claws drop, and the winner takes the pot.",
    tag: "Winner takes the pot",
  },
  {
    id: "blind",
    name: "Blind Claw",
    line: "Share 100 grip between five bears in secret. Take more of them than your rival.",
    tag: "Outguess your rival",
  },
  {
    id: "yield",
    name: "Yield Catcher",
    line: "Hang your claw with a secret offer, and catch the bears others let go.",
    tag: "Set it and come back",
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
