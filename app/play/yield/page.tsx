import type { Metadata } from "next";
import { Atmosphere } from "@/components/site/Atmosphere";
import { SiteHeader } from "@/components/site/SiteHeader";
import { YieldCatcher } from "@/components/yield/YieldCatcher";

export const metadata: Metadata = {
  title: "Yield Catcher · ClawFi",
  description: "Set your claw with a secret offer and catch the bears others let go.",
};

export default function YieldPage() {
  return (
    <main className="page">
      <Atmosphere />
      <SiteHeader current="/machines" />
      <YieldCatcher />
    </main>
  );
}
