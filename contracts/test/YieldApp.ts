/**
 * The web app's own Yield Catcher code, for players and for the server, run against the real contracts with the FHE
 * simulator. It catches any drift between the app's hand-written contract interface and the contracts themselves.
 * Needs the app's dependencies installed at the repository root.
 */
import { time } from "@nomicfoundation/hardhat-network-helpers";
import { expect } from "chai";
import hre, { deployments, fhevm } from "hardhat";

// The app's own ethers, so its classes recognize what they are handed.
import { BrowserProvider, parseEther, Wallet } from "../../node_modules/ethers";
import { readPrivate, readPrivateValues, type PrivateReader } from "../../lib/chain/private";
import { QueuedSigner } from "../../lib/chain/signer";
import { settleWaiting, supplyMachine } from "../../lib/house/yield";
import type { Relayer } from "../../lib/match/relayer";
import { readParts, type Actor } from "../../lib/yield/actions";
import { createLiveYield } from "../../lib/yield/live";
import { priceOf } from "../../lib/yield/types";

const USDC = 1_000_000n;

const relayer: Relayer & PrivateReader = {
  createEncryptedInput: (contract, user) => fhevm.createEncryptedInput(contract, user),
  publicDecrypt: (handles) => fhevm.publicDecrypt(handles),
  generateKeypair: () => fhevm.generateKeypair(),
  createEIP712: (...args) => fhevm.createEIP712(...args),
  userDecrypt: (...args) => fhevm.userDecrypt(...args),
};

describe("the Yield Catcher app against the contracts", function () {
  this.timeout(120_000);

  before(function () {
    if (!fhevm.isMock) this.skip();
  });

  it("supplies the machine, and lets one player catch, care for, collect and sell", async function () {
    const provider = new BrowserProvider(hre.network.provider, undefined, { cacheTimeout: -1 });
    provider.pollingInterval = 50;
    await deployments.run(["Yield"], {
      resetMemory: true,
      deletePreviousDeployments: true,
      writeDeploymentsToFiles: false,
    });
    const catcherAddress = (await deployments.get("YieldCatcher")).address;

    const funder = await provider.getSigner(0);
    const account = async () => {
      const wallet = new Wallet(Wallet.createRandom().privateKey, provider);
      await (await funder.sendTransaction({ to: wallet.address, value: parseEther("10") })).wait();
      return { wallet, signer: new QueuedSigner(wallet) };
    };

    // ── The server fills an empty machine ──
    const sponsor = await account();
    const parts = await readParts(catcherAddress, sponsor.signer);
    const actor: Actor = {
      address: sponsor.wallet.address,
      signer: sponsor.signer,
      parts,
      relayer: async () => relayer,
    };
    const readBalance = async (handle: string) =>
      (await readPrivate(relayer, sponsor.wallet, parts.money, [handle]))[0];
    // Always the highest of everything: claws at 90% accepting any risk, the riskiest bears with a 75% minimum.
    const supply = () => supplyMachine({ actor, readBalance, random: () => 0.999 });
    expect(await supply()).to.deep.eq({ claws: 4, bears: 2 });
    expect(await supply()).to.deep.eq({ claws: 0, bears: 1 });
    expect(await supply()).to.deep.eq({ claws: 0, bears: 0 });

    // ── A player arrives ──
    const player = await account();
    let asked = 0;
    let serverAnswers = true;
    const live = createLiveYield({
      address: player.wallet.address,
      signer: player.signer,
      parts: () => readParts(catcherAddress, player.signer),
      relayer: async () => relayer,
      readPrivate: (wanted) => readPrivateValues(relayer, player.wallet, wanted),
      ensureFunds: async () => undefined,
      askServer: async () => {
        asked++;
        if (serverAnswers) await settleWaiting(actor);
      },
      memory: (() => {
        let kept: string | null = null;
        return { get: () => kept, set: (value: string) => void (kept = value) };
      })(),
      patienceMs: 2_000,
      pollMs: 50,
    });
    const steps: string[] = [];
    const progress = (step: string) => void steps.push(step);

    expect(await live.visits()).to.deep.eq([]); // a first visit has nothing to look back on
    let seen = await live.load();
    expect(seen.money).to.eq(0n);
    expect(seen.slots.filter(Boolean)).to.have.length(4);
    expect(seen.bears.filter(Boolean)).to.have.length(3);
    // Nobody else's percentage or money reaches the player, and the server's claws left its own bears alone.
    for (const claw of seen.slots.filter(Boolean)) expect([claw!.mine, claw!.percent]).to.deep.eq([false, undefined]);

    await expect(live.setClaw(3, 90, 500n * USDC, progress)).to.be.rejectedWith("that much claw money");
    await live.topUp();
    expect((await live.load()).money).to.eq(1_000n * USDC);

    await live.setClaw(3, 90, 800n * USDC, progress);
    seen = await live.load();
    const mine = seen.slots.find((claw) => claw?.mine)!;
    expect([mine.percent, mine.locked, seen.money]).to.deep.eq([90, 800n * USDC, 200n * USDC]);

    // ── Catch a waiting bear ──
    const bear = seen.bears.find(Boolean)!;
    expect([bear.tried, bear.mine, bear.risk]).to.deep.eq([false, false, 3]);
    const outcome = await live.tryBear(bear.id, mine.id, progress);
    const paid = priceOf(bear.worth, 90);
    expect(outcome).to.deep.eq({ kind: "caught", color: bear.color, paid });
    expect(steps).to.include("checking");
    expect(asked).to.eq(1);

    seen = await live.load();
    expect(seen.money).to.eq(1_000n * USDC - paid);
    expect(seen.caught).to.have.length(1);
    expect([seen.caught[0].state, seen.caught[0].paid]).to.deep.eq(["hurt", paid]);
    expect(seen.caught[0].collateral - seen.caught[0].debt).to.eq(bear.worth);

    // ── Care for it, then collect ──
    await live.patch(bear.id);
    expect((await live.load()).caught[0].state).to.eq("resting");
    await time.increaseTo((await live.load()).caught[0].unlockAt);
    expect((await live.load()).caught[0].state).to.eq("ready");
    await live.collect(bear.id);
    expect((await live.load()).caught[0].state).to.eq("collected");

    // ── Sell a position to the server's waiting claws, and this time finish it without the server ──
    serverAnswers = false;
    const sold = await live.sell("edge", 40, progress);
    expect(sold.kind).to.eq("sold");
    seen = await live.load();
    expect(seen.checking).to.eq(null);
    expect(seen.sold.map((sale) => sale.received)).to.deep.eq([172n * USDC]); // 90% of 200, less ClawFi's 8
    serverAnswers = true;

    // ── A minimum nobody meets leaves the bear waiting, and it can be taken back ──
    expect((await live.sell("careful", 100, progress)).kind).to.eq("waiting");
    seen = await live.load();
    const own = seen.bears.find((found) => found?.mine)!;
    expect([own.minimum, own.risk]).to.deep.eq([100, 1]);
    await live.withdrawBear(own.id);
    expect((await live.load()).bears.filter(Boolean)).to.have.length(2);

    // ── A claw that waits gets something new to try for ──
    await supply();
    await live.topUp();
    await live.setClaw(3, 100, 900n * USDC, progress);
    const before = (await live.load()).bears.filter(Boolean).map((found) => found!.id);
    await time.increase(11 * 60);
    expect((await supply()).bears).to.eq(1);
    seen = await live.load();
    expect(seen.caught).to.have.length(2); // the bear that arrived was compared with the waiting claw
    // Coming back shows that bear, the claw going for it and the catch.
    const missed = await live.visits();
    expect(missed.at(-1)).to.deep.include({ lunged: true, caught: true, risk: 3 });
    expect(await live.visits()).to.deep.eq([]);
    expect(seen.album).to.have.length(2);
    expect(await live.record()).to.deep.eq([
      { percent: 90, caught: true },
      { percent: 100, caught: true },
    ]);
    expect(seen.bears.filter(Boolean).map((found) => found!.id)).to.not.deep.eq(before);

    // ── Expired claws are cleared and their money returned ──
    await live.setClaw(1, 70, 50n * USDC, progress);
    const held = (await live.load()).money!;
    await time.increase(24 * 3600);
    await supply();
    expect((await live.load()).money).to.eq(held + 50n * USDC);
  });
});
