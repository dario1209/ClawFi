import { after } from "next/server";
import { settleBlind } from "@/lib/house/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * Pays out an answered Blind Claw match. A player's browser asks right after playing. Safe for anyone to call: it does
 * nothing unless that match is waiting for its result, and the machine only accepts the network's own.
 */
export async function POST(request: Request): Promise<Response> {
  let matchId: unknown;
  try {
    ({ matchId } = await request.json());
  } catch {
    return Response.json({ status: "invalid" }, { status: 400 });
  }
  if (typeof matchId !== "string" || !/^[1-9]\d{0,17}$/.test(matchId)) {
    return Response.json({ status: "invalid" }, { status: 400 });
  }
  const id = BigInt(matchId);
  after(() => settleBlind(id).catch((error) => console.error("blind settle failed:", error)));
  return Response.json({ status: "working" }, { status: 202 });
}
