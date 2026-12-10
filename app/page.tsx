import Image from "next/image";
import clawfiWorld from "../public/images/clawfi-world.png";

export default function Home() {
  return (
    <main className="hero">
      <h1 className="visually-hidden">ClawFi</h1>
      <Image
        src={clawfiWorld}
        alt="A watercolor world of arches and waterfalls under a coral sun, with domed claw machines holding teddy bears; the largest machine holds a coral bear with a red ribbon."
        fill
        priority
        placeholder="blur"
        sizes="100vw"
        className="hero__image"
      />
    </main>
  );
}
