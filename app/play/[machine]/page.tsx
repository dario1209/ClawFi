import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LiveGame } from "@/components/game/LiveGame";
import { SiteHeader } from "@/components/site/SiteHeader";

const MACHINES = ["wager", "sponsored"] as const;
type Machine = (typeof MACHINES)[number];

const isMachine = (value: string): value is Machine => (MACHINES as readonly string[]).includes(value);

export function generateStaticParams() {
  return MACHINES.map((machine) => ({ machine }));
}

export async function generateMetadata({ params }: { params: Promise<{ machine: string }> }): Promise<Metadata> {
  const { machine } = await params;
  return {
    title: `${machine === "sponsored" ? "Sponsored machine" : "Face-Off"} · ClawFi`,
    description: "Pick a bear, split your strength and drop the claw.",
  };
}

export default async function PlayPage({ params }: { params: Promise<{ machine: string }> }) {
  const { machine } = await params;
  if (!isMachine(machine)) notFound();
  return (
    <main className="page">
      <SiteHeader current="/machines" />
      <LiveGame key={machine} machine={machine} />
    </main>
  );
}
