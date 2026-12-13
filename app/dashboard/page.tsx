import type { Metadata } from "next";
import { Dashboard } from "@/components/dashboard/Dashboard";
import { SiteHeader } from "@/components/site/SiteHeader";
import { WarmUp } from "@/components/site/WarmUp";

export const metadata: Metadata = {
  title: "My bears · ClawFi",
  description: "Your CLAW, your match record, your bears and your agent.",
};

export default function DashboardPage() {
  return (
    <main className="page">
      <SiteHeader current="/dashboard" />
      <WarmUp />
      <h1 className="page__title">My bears</h1>
      <Dashboard />
    </main>
  );
}
