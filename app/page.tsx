import Image from "next/image";
import Link from "next/link";
import clawfiLockup from "../public/brand/logo-lockup.svg";
import clawfiWorld from "../public/images/clawfi-world.png";

export default function Home() {
  return (
    <main className="hero">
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
        <Link href="/play" className="hero__play">
          <span className="hero__glow hero__glow--bear" aria-hidden="true" />
          <span className="hero__glow hero__glow--stick" aria-hidden="true" />
          <span className="hero__glow hero__glow--button" aria-hidden="true" />
          <span className="hero__tag">Press to play</span>
        </Link>
      </div>
    </main>
  );
}
