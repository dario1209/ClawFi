import type { Metadata } from "next";
import { Faucet } from "@/components/faucet/Faucet";
import { SiteHeader } from "@/components/site/SiteHeader";
import { WarmUp } from "@/components/site/WarmUp";

export const metadata: Metadata = {
  title: "Faucet · ClawFi",
  description: "Free confidential test tokens on the Zama Protocol test network: CLAW, ZAMA, USDC, USDT and WETH.",
};

export default function FaucetPage() {
  return (
    <main className="page">
      <SiteHeader current="/faucet" />
      <WarmUp />
      <h1 className="page__title">Faucet</h1>
      <Faucet />
    </main>
  );
}
