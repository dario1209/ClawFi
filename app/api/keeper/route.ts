import { after } from "next/server";
import { keepUp } from "@/lib/house/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Keeps the game ready. Called by players' browsers after a match and by a scheduler, so autoplay carries on while
 * everyone is away. Safe for anyone to call: it only does what is due, and the arena enforces every limit.
 */
export function POST(): Response {
  after(() => keepUp().catch((error) => console.error("upkeep failed:", error)));
  return Response.json({ status: "working" }, { status: 202 });
}
