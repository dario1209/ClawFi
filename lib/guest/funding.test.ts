import { describe, expect, it } from "vitest";
import { createFunder, type FunderLimits } from "./funding";

const ADDRESS = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
const OTHER = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC";
const limits: FunderLimits = {
  amount: 30n,
  minBalance: 10n,
  perAddressPerDay: 2,
  perIpPerDay: 3,
  globalPerDay: 4,
};

function setup(balances: Record<string, bigint> = {}) {
  let time = 1_000_000;
  const sent: Array<{ to: string; amount: bigint }> = [];
  const fund = createFunder(
    {
      getBalance: async (address) => balances[address] ?? 0n,
      send: async (to, amount) => {
        sent.push({ to, amount });
        return `0x${sent.length}`;
      },
      now: () => time,
    },
    limits,
  );
  return { fund, sent, advance: (ms: number) => (time += ms) };
}

describe("createFunder", () => {
  it("funds an empty account", async () => {
    const { fund, sent } = setup();
    expect(await fund(ADDRESS, "1.1.1.1")).toEqual({ status: "funded", txHash: "0x1" });
    expect(sent).toEqual([{ to: ADDRESS, amount: 30n }]);
  });

  it("leaves an account that already has enough alone", async () => {
    const { fund, sent } = setup({ [ADDRESS]: 10n });
    expect(await fund(ADDRESS, "1.1.1.1")).toEqual({ status: "already" });
    expect(sent).toEqual([]);
  });

  it("rejects anything that is not an address", async () => {
    const { fund, sent } = setup();
    expect(await fund("not an address", "1.1.1.1")).toEqual({ status: "invalid" });
    expect(sent).toEqual([]);
  });

  it("limits how often one account can be topped up, and frees it after a day", async () => {
    const { fund, sent, advance } = setup();
    await fund(ADDRESS, "1.1.1.1");
    await fund(ADDRESS, "1.1.1.1");
    expect(await fund(ADDRESS, "1.1.1.1")).toEqual({ status: "limited" });
    expect(sent).toHaveLength(2);

    advance(24 * 60 * 60 * 1000 + 1);
    expect((await fund(ADDRESS, "1.1.1.1")).status).toBe("funded");
  });

  it("limits how many accounts one address can create", async () => {
    const { fund } = setup();
    const accounts = [ADDRESS, OTHER, "0x90F79bf6EB2c4f870365E785982E1f101E93b906", "0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65"];
    expect((await fund(accounts[0], "9.9.9.9")).status).toBe("funded");
    expect((await fund(accounts[1], "9.9.9.9")).status).toBe("funded");
    expect((await fund(accounts[2], "9.9.9.9")).status).toBe("funded");
    expect((await fund(accounts[3], "9.9.9.9")).status).toBe("limited");
  });

  it("limits the total per day", async () => {
    const { fund } = setup();
    const accounts = [
      "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
      "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC",
      "0x90F79bf6EB2c4f870365E785982E1f101E93b906",
      "0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65",
      "0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc",
    ];
    const statuses = [];
    for (const [i, account] of accounts.entries()) statuses.push((await fund(account, `10.0.0.${i}`)).status);
    expect(statuses).toEqual(["funded", "funded", "funded", "funded", "limited"]);
  });

  it("sends once for a burst of simultaneous requests", async () => {
    const { fund, sent } = setup();
    const results = await Promise.all([fund(ADDRESS, "1.1.1.1"), fund(ADDRESS, "1.1.1.1"), fund(ADDRESS, "1.1.1.1")]);
    expect(sent).toHaveLength(1);
    expect(results.every((r) => r.status === "funded")).toBe(true);
  });

  it("sends to different accounts one at a time", async () => {
    let active = 0;
    let overlapped = false;
    const fund = createFunder(
      {
        getBalance: async () => 0n,
        send: async (to) => {
          active++;
          if (active > 1) overlapped = true;
          await new Promise((resolve) => setTimeout(resolve, 5));
          active--;
          return `0x${to.slice(2, 6)}`;
        },
      },
      limits,
    );
    const results = await Promise.all([fund(ADDRESS, "1.1.1.1"), fund(OTHER, "2.2.2.2")]);
    expect(results.map((r) => r.status)).toEqual(["funded", "funded"]);
    expect(overlapped).toBe(false);
  });

  it("does not count a send that failed", async () => {
    let fail = true;
    const sent: string[] = [];
    const fund = createFunder(
      {
        getBalance: async () => 0n,
        send: async (to) => {
          if (fail) throw new Error("rpc down");
          sent.push(to);
          return "0xok";
        },
      },
      { ...limits, perAddressPerDay: 1 },
    );
    await expect(fund(ADDRESS, "1.1.1.1")).rejects.toThrow("rpc down");
    fail = false;
    expect((await fund(ADDRESS, "1.1.1.1")).status).toBe("funded");
    expect(sent).toEqual([ADDRESS]);
  });
});
