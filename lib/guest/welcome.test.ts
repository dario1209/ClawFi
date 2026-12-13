import { describe, expect, it } from "vitest";
import { createWelcome, type WelcomeDeps, type WelcomeLimits } from "./welcome";

const ADDRESS = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
const OTHERS = [
  "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC",
  "0x90F79bf6EB2c4f870365E785982E1f101E93b906",
  "0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65",
  "0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc",
];
const limits: WelcomeLimits = { perAddressPerDay: 2, perIpPerDay: 3, globalPerDay: 4 };

function setup(state: Partial<{ balance: bigint; claimed: bigint; agent: bigint }> = {}) {
  let time = 1_000_000_000;
  const sent: string[] = [];
  const deps: WelcomeDeps = {
    getBalance: async () => state.balance ?? 0n,
    lastClaim: async () => state.claimed ?? 0n,
    agentOf: async () => state.agent ?? 0n,
    sendFunds: async (_, amount) => void sent.push(`funds:${amount}`),
    claimFor: async () => void sent.push("claim"),
    registerFor: async () => void sent.push("register"),
    funding: async () => ({ min: 5n, amount: 30n }),
    now: () => time,
  };
  return { deps, sent, welcome: createWelcome(deps, limits), advance: (ms: number) => (time += ms) };
}

describe("welcoming a new player", () => {
  it("sends funds, coins and an agent together", async () => {
    const { welcome, sent } = setup();
    expect(await welcome(ADDRESS, "1.1.1.1")).toEqual({ status: "sent" });
    expect(sent).toEqual(["funds:30", "claim", "register"]);
  });

  it("sends only what is missing, and nothing to a player who has it all", async () => {
    const some = setup({ balance: 10n, agent: 4n });
    await some.welcome(ADDRESS, "1.1.1.1");
    expect(some.sent).toEqual(["claim"]);

    const all = setup({ balance: 10n, agent: 4n, claimed: 1_000_000n });
    expect(await all.welcome(ADDRESS, "1.1.1.1")).toEqual({ status: "already" });
    expect(all.sent).toEqual([]);
  });

  it("rejects anything that is not an address", async () => {
    const { welcome, sent } = setup();
    expect(await welcome("not an address", "1.1.1.1")).toEqual({ status: "invalid" });
    expect(sent).toEqual([]);
  });

  it("limits one account, then frees it after a day", async () => {
    const { welcome, advance } = setup();
    await welcome(ADDRESS, "1.1.1.1");
    await welcome(ADDRESS, "1.1.1.1");
    expect(await welcome(ADDRESS, "1.1.1.1")).toEqual({ status: "limited" });
    advance(24 * 60 * 60 * 1000 + 1);
    expect(await welcome(ADDRESS, "1.1.1.1")).toEqual({ status: "sent" });
  });

  it("limits how many accounts one visitor can set up, and the total per day", async () => {
    const one = setup();
    const statuses = [];
    for (const account of [ADDRESS, ...OTHERS.slice(0, 3)]) statuses.push((await one.welcome(account, "9.9.9.9")).status);
    expect(statuses).toEqual(["sent", "sent", "sent", "limited"]);

    const many = setup();
    const total = [];
    for (const [i, account] of [ADDRESS, ...OTHERS].entries()) total.push((await many.welcome(account, `10.0.0.${i}`)).status);
    expect(total).toEqual(["sent", "sent", "sent", "sent", "limited"]);
  });

  it("sends once for a burst of simultaneous requests", async () => {
    const { welcome, sent } = setup();
    await Promise.all([welcome(ADDRESS, "1.1.1.1"), welcome(ADDRESS, "1.1.1.1"), welcome(ADDRESS, "1.1.1.1")]);
    expect(sent).toHaveLength(3);
  });

  it("does not count a request where nothing could be sent", async () => {
    const { deps } = setup();
    let fail = true;
    const refuse = async () => {
      if (fail) throw new Error("rpc down");
    };
    const welcome = createWelcome(
      { ...deps, sendFunds: refuse, claimFor: refuse, registerFor: refuse },
      { ...limits, perAddressPerDay: 1 },
    );
    await expect(welcome(ADDRESS, "1.1.1.1")).rejects.toThrow("rpc down");
    fail = false;
    expect(await welcome(ADDRESS, "1.1.1.1")).toEqual({ status: "sent" });
  });
});
