import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import clawfiLockup from "../../public/brand/logo-lockup.svg";
import { GuestGate } from "@/components/GuestGate";

export const metadata: Metadata = {
  title: "Play · ClawFi",
};

export default function Play() {
  return (
    <main className="play">
      <header className="play__header">
        <Link href="/" aria-label="ClawFi home">
          <Image src={clawfiLockup} alt="ClawFi" loading="eager" className="site-header__logo" />
        </Link>
      </header>
      <GuestGate />
    </main>
  );
}
