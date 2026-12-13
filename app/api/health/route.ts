import { checkHealth } from "@/lib/house/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** For monitoring: whether the computer opponent and new-player setup are able to keep going. */
export async function GET(): Promise<Response> {
  try {
    const health = await checkHealth();
    return Response.json(health, { status: health.ok ? 200 : 503 });
  } catch (error) {
    console.error("health check failed:", error instanceof Error ? error.message : String(error));
    return Response.json({ ok: false }, { status: 503 });
  }
}
