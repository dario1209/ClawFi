import { after } from "next/server";
import { settleCatcher } from "@/lib/house/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * Completes the Yield Catcher sale that is waiting. A player's browser asks right after starting one. Safe for anyone
 * to call: it does nothing unless a sale is waiting, and the machine only accepts the network's own result.
 */
export function POST(): Response {
  after(() => settleCatcher().catch((error) => console.error("yield settle failed:", error)));
  return Response.json({ status: "working" }, { status: 202 });
}
