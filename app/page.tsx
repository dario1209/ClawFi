import Image from "next/image";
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
      <Image
        src={clawfiWorld}
        alt="A watercolor world of arches and waterfalls under a coral sun, with domed claw machines holding teddy bears; the largest machine holds a coral bear with a red ribbon."
        fill
        preload
        placeholder="blur"
        sizes="100vw"
        className="hero__image"
      />
    </main>
  );
}
