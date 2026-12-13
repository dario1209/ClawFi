import { Contract, Wallet, parseEther } from "ethers";
import { COIN_ABI, REGISTRY_ABI } from "@/lib/chain/abi";
import { readChainConfig } from "@/lib/chain/config";
import { QueuedSigner } from "@/lib/chain/signer";
import { createProvider } from "@/lib/guest/chain";
import { MIN_BALANCE } from "@/lib/guest/onboard";
import { createWelcome } from "@/lib/guest/welcome";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Sets up new guest accounts on the test network. Needs GUEST_FUNDER_PRIVATE_KEY. */
function build() {
  const key = process.env.GUEST_FUNDER_PRIVATE_KEY;
  if (!key) return null;
  const config = readChainConfig();
  const provider = createProvider({ rpcUrl: process.env.RPC_URL || config.rpcUrl, chainId: config.chainId });
  const signer = new QueuedSigner(new Wallet(key, provider));
  const coin = new Contract(config.coin, COIN_ABI, signer);
  const registry = new Contract(config.registry, REGISTRY_ABI, signer);

  return createWelcome(
    {
      getBalance: (address) => provider.getBalance(address),
      lastClaim: async (address) => (await coin.lastClaim(address)) as bigint,
      agentOf: async (address) => (await registry.agentOf(address)) as bigint,
      sendFunds: async (address, amount) => void (await signer.sendTransaction({ to: address, value: amount })),
      claimFor: async (address) => void (await coin.claimFor(address)),
      registerFor: async (address) => void (await registry.registerAgentFor(address)),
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

let welcome: ReturnType<typeof build> | undefined;

export async function POST(request: Request): Promise<Response> {
  let address: unknown;
  try {
    ({ address } = await request.json());
  } catch {
    return Response.json({ status: "invalid" }, { status: 400 });
  }
  if (typeof address !== "string") return Response.json({ status: "invalid" }, { status: 400 });

  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  try {
    welcome ??= build();
    if (!welcome) return Response.json({ status: "unavailable" }, { status: 503 });
    const result = await welcome(address, ip);
    const httpStatus = result.status === "invalid" ? 400 : result.status === "limited" ? 429 : 200;
    return Response.json({ status: result.status }, { status: httpStatus });
  } catch (error) {
    // Details stay in the server logs, never in the response.
    console.error("guest setup failed:", error instanceof Error ? error.message : String(error));
    return Response.json({ status: "unavailable" }, { status: 503 });
  }
}
