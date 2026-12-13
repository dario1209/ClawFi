import { createDailyLimit } from "@/lib/house/limit";
import { answerBlindAsHouse } from "@/lib/house/server";
import { HouseRefusal } from "@/lib/house/turn";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// One encryption and one confirmed step.
export const maxDuration = 120;

const allow = createDailyLimit(100, 1000);

/** The computer takes the other side of a Blind Claw split a player posted. */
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
    const answered = await answerBlindAsHouse(BigInt(matchId));
    return answered ? Response.json({ status: "answered" }) : Response.json({ status: "unavailable" }, { status: 503 });
  } catch (error) {
    if (error instanceof HouseRefusal) return Response.json({ status: "refused" }, { status: 409 });
    // Details stay in the server logs, never in the response.
    console.error("blind answer failed:", error instanceof Error ? error.message : String(error));
    return Response.json({ status: "unavailable" }, { status: 503 });
  }
}
