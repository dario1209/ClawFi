import Image from "next/image";
import Link from "next/link";
import clawfiLockup from "../public/brand/logo-lockup.svg";
import clawfiWorld from "../public/images/clawfi-world.png";
import { WarmUp } from "@/components/site/WarmUp";
import { HeroVideo } from "@/components/site/HeroVideo";

export default function Home() {
  return (
    <main className="hero">
      <WarmUp />
      <header className="site-header">
        <h1 className="site-header__title">
          <Image src={clawfiLockup} alt="ClawFi" loading="eager" className="site-header__logo" />
        </h1>
      </header>
      <div className="hero__stage">
        <Image
          src={clawfiWorld}
          alt="A watercolor world of arches and waterfalls under a coral sun, with domed claw machines holding teddy bears; the largest machine holds a coral bear with a red ribbon."
          preload
          placeholder="blur"
          sizes="(max-aspect-ratio: 1672/941) 178vh, 100vw"
          className="hero__image"
        />
        {/* Desktop only: a silent loop over the painting. Phones keep the still. */}
        <HeroVideo />
        {/* No visible label: the glowing joystick is the invitation. The name is for screen readers. */}
        <Link href="/machines" className="hero__play" aria-label="Play">
          <span className="hero__glow hero__glow--bear" aria-hidden="true" />
          <span className="hero__glow hero__glow--stick" aria-hidden="true" />
        </Link>
      </div>
    </main>
  );
}
