import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import clawfiLockup from "../../public/brand/logo-lockup.svg";
import { PracticeGame } from "@/components/game/PracticeGame";
import styles from "@/components/game/game.module.css";

export const metadata: Metadata = {
  title: "Play · ClawFi",
  description: "Pick a bear, split your strength and drop the claw.",
};

export default function PlayPage() {
  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <Link href="/" aria-label="ClawFi home">
          <Image src={clawfiLockup} alt="ClawFi" className={styles.logo} />
        </Link>
      </header>
      <h1 className={styles.visuallyHidden}>Play ClawFi</h1>
      <PracticeGame />
    </main>
  );
}
