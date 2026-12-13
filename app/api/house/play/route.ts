import { createDailyLimit } from "@/lib/house/limit";
import { playAsHouse } from "@/lib/house/server";
import { HouseRefusal } from "@/lib/house/turn";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Two confirmed steps and two encryptions, possibly after waiting behind another player's turn.
export const maxDuration = 300;

const allow = createDailyLimit(100, 1000);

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

  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!allow(ip)) return Response.json({ status: "limited" }, { status: 429 });

  try {
    const played = await playAsHouse(BigInt(matchId));
    return played
      ? Response.json({ status: "played" })
      : Response.json({ status: "unavailable" }, { status: 503 });
  } catch (error) {
    if (error instanceof HouseRefusal) return Response.json({ status: "refused" }, { status: 409 });
    // Details stay in the server logs, never in the response.
    const cause = error instanceof Error && error.cause instanceof Error ? ` (${error.cause.message.slice(0, 300)})` : "";
    console.error("house turn failed:", error instanceof Error ? error.message + cause : String(error));
    return Response.json({ status: "unavailable" }, { status: 503 });
  }
}
