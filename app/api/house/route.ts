import { houseAddress } from "@/lib/house/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The house's public address, so a player's browser can tell its challenges from real players'. */
export function GET(): Response {
  const address = houseAddress();
  return address ? Response.json({ address }) : Response.json({ status: "unavailable" }, { status: 503 });
}
