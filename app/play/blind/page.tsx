import type { Metadata } from "next";
import { BlindClaw } from "@/components/blind/BlindClaw";
import { SiteHeader } from "@/components/site/SiteHeader";

export const metadata: Metadata = {
  title: "Blind Claw · ClawFi",
  description: "Share your grip between five bears and take more of them than your opponent.",
};

export default function BlindPage() {
  return (
    <main className="page">
      <SiteHeader current="/machines" />
      <BlindClaw />
    </main>
  );
}
