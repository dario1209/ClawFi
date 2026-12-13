import { NonceManager, Wallet, parseEther } from "ethers";
import { createProvider } from "@/lib/guest/chain";
import { MIN_BALANCE } from "@/lib/guest/onboard";
import { createFunder } from "@/lib/guest/funding";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Test-network funds for new guest accounts. Needs GUEST_FUNDER_PRIVATE_KEY and NEXT_PUBLIC_RPC_URL. */
function buildFunder() {
  const key = process.env.GUEST_FUNDER_PRIVATE_KEY;
  const rpcUrl = process.env.NEXT_PUBLIC_RPC_URL;
  const chainId = Number(process.env.NEXT_PUBLIC_CHAIN_ID);
  if (!key || !rpcUrl || !Number.isInteger(chainId)) return null;

  const provider = createProvider({ rpcUrl, chainId });
  // The nonce is tracked here rather than read from the node before each send, so back-to-back sends do not
  // reuse one. `createFunder` sends one at a time; a failed send resets the count from the node.
  const funder = new NonceManager(new Wallet(key, provider));
  return createFunder(
    {
      getBalance: (address) => provider.getBalance(address),
      send: async (address, amount) => {
        try {
          return (await funder.sendTransaction({ to: address, value: amount })).hash;
        } catch (error) {
          funder.reset();
          throw error;
        }
      },
    },
    {
      amount: parseEther(process.env.GUEST_FUND_AMOUNT_ETH ?? "0.002"),
      minBalance: MIN_BALANCE,
      perAddressPerDay: 3,
      perIpPerDay: 10,
      globalPerDay: 500,
    },
  );
}

let fund: ReturnType<typeof buildFunder> | undefined;

export async function POST(request: Request): Promise<Response> {
  fund ??= buildFunder();
  if (!fund) return Response.json({ status: "unavailable" }, { status: 503 });

  let address: unknown;
  try {
    ({ address } = await request.json());
  } catch {
    return Response.json({ status: "invalid" }, { status: 400 });
  }
  if (typeof address !== "string") return Response.json({ status: "invalid" }, { status: 400 });

  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  try {
    const result = await fund(address, ip);
    const httpStatus = result.status === "invalid" ? 400 : result.status === "limited" ? 429 : 200;
    return Response.json({ status: result.status }, { status: httpStatus });
  } catch (error) {
    // Details stay in the server logs, never in the response.
    console.error("guest funding failed:", error instanceof Error ? error.message : String(error));
    return Response.json({ status: "unavailable" }, { status: 503 });
  }
}
