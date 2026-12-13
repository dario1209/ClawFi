import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { SiteHeader } from "@/components/site/SiteHeader";
import { WarmUp } from "@/components/site/WarmUp";
import { ART } from "@/lib/art";
import styles from "./machines.module.css";

export const metadata: Metadata = {
  title: "Choose a machine · ClawFi",
  description: "Two claw machines in one painted world. Bet CLAW against a rival, or try for the sponsored prizes.",
};

const MACHINES = [
  {
    id: "wager",
    name: "The Wager machine",
    line: "Bet CLAW in secret. Two claws drop, and the winner takes the pot.",
    tag: "Winner takes the pot",
    art: ART.machines.wager,
  },
  {
    id: "sponsored",
    name: "The Sponsored machine",
    line: "A fixed entry, and a hidden prize behind every bear.",
    tag: "A prize behind every bear",
    art: ART.machines.sponsored,
  },
] as const;

export default function MachinesPage() {
  return (
    <main className={`page ${styles.world}`}>
      <Image src={ART.cabinet.backdrop} alt="" fill sizes="100vw" className={styles.sky} />
      <SiteHeader current="/machines" />
      <WarmUp />
      <h1 className={styles.title}>Choose your machine</h1>
      <ul className={styles.machines}>
        {MACHINES.map((machine) => (
          <li key={machine.id}>
            <Link href={`/play/${machine.id}`} className={styles.machine}>
              <span className={styles.cabinet}>
                {/* eslint-disable-next-line @next/next/no-img-element -- a transparent cut-out, already sized */}
                <img src={machine.art} alt="" />
              </span>
              <span className={styles.plaque}>
                <span className={styles.tag}>{machine.tag}</span>
                <span className={styles.name}>{machine.name}</span>
                <span className={styles.line}>{machine.line}</span>
                <span className={styles.enter}>Play</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </main>
  );
}
