/**
 * The web app's own Blind Claw code, for players and for the computer, run against the real contract with the FHE
 * simulator. It catches any drift between the app's hand-written contract interface and the contract itself.
 * Needs the app's dependencies installed at the repository root.
 */
import { time } from "@nomicfoundation/hardhat-network-helpers";
import { expect } from "chai";
import hre, { deployments, fhevm } from "hardhat";

// The app's own ethers, so its classes recognize what they are handed.
import { BrowserProvider, Contract, parseEther, Wallet, ZeroHash } from "../../node_modules/ethers";
import {
  allowMachine,
  answerSplit,
  postSplit,
  readInfo,
  readTokens,
  sealSplit,
  STATUS,
  type Seat,
} from "../../lib/blind/actions";
import { createLiveBlind } from "../../lib/blind/live";
import { isResult, type Result } from "../../lib/blind/types";
import { readPrivate, type PrivateReader } from "../../lib/chain/private";
import { QueuedSigner } from "../../lib/chain/signer";
import { memoryStore } from "../../lib/guest/storage";
import { answerAsComputer, restockSplits, sweepMatches, type BlindHouseDeps } from "../../lib/house/blind";
import type { Relayer } from "../../lib/match/relayer";

const UNIT = 1_000_000n;
const START = 100n * UNIT;

const relayer: Relayer & PrivateReader = {
  createEncryptedInput: (contract, user) => fhevm.createEncryptedInput(contract, user),
  publicDecrypt: (handles) => fhevm.publicDecrypt(handles),
  generateKeypair: () => fhevm.generateKeypair(),
  createEIP712: (...args) => fhevm.createEIP712(...args),
  userDecrypt: (...args) => fhevm.userDecrypt(...args),
};

describe("the Blind Claw app against the contract", function () {
  this.timeout(120_000);

  before(function () {
    if (!fhevm.isMock) this.skip();
  });

  it("plays the computer and another player, and pays out whether or not anyone stays", async function () {
    const provider = new BrowserProvider(hre.network.provider, undefined, { cacheTimeout: -1 });
    provider.pollingInterval = 50;
    await deployments.run(["Blind"], {
      resetMemory: true,
      deletePreviousDeployments: true,
      writeDeploymentsToFiles: false,
    });
    const machine = (await deployments.get("BlindClaw")).address;
    const dollars = (await deployments.get("BlindMoney")).address;

    const funder = await provider.getSigner(0);
    const account = async () => {
      const wallet = new Wallet(Wallet.createRandom().privateKey, provider);
      await (await funder.sendTransaction({ to: wallet.address, value: parseEther("10") })).wait();
      const signer = new QueuedSigner(wallet);
      const seat: Seat = { machine, address: wallet.address, signer, relayer: async () => relayer };
      return { wallet, signer, seat };
    };

    const house = await account();
    const [coin] = await readTokens(machine, house.signer);
    expect([coin.entry, coin.index]).to.deep.eq([10n * UNIT, 0]);

    const fund = async (holder: Awaited<ReturnType<typeof account>>) => {
      const erc20 = new Contract(
        dollars,
        ["function mint(address,uint256)", "function approve(address,uint256) returns (bool)"],
        holder.signer,
      );
      const wrapper = new Contract(coin.address, ["function wrap(address,uint256)"], holder.signer);
      await (await erc20.mint(holder.wallet.address, START)).wait();
      await (await erc20.approve(coin.address, START)).wait();
      await (await wrapper.wrap(holder.wallet.address, START)).wait();
    };
    const balance = async (holder: Awaited<ReturnType<typeof account>>) => {
      const token = new Contract(
        coin.address,
        ["function confidentialBalanceOf(address) view returns (bytes32)"],
        holder.signer,
      );
      const handle = (await token.confidentialBalanceOf(holder.wallet.address)) as string;
      return handle === ZeroHash ? 0n : (await readPrivate(relayer, holder.wallet, coin.address, [handle]))[0];
    };

    const computer: BlindHouseDeps = {
      ...house.seat,
      // The computer's draws are fixed, so it always fights for three bears.
      random: () => 0.5,
      now: () => Number.MAX_SAFE_INTEGER,
    };
    await fund(house);
    expect(await restockSplits(computer)).to.deep.eq([coin.name]);
    expect(await restockSplits(computer)).to.deep.eq([]); // one waiting split is enough

    let serverPays = true;
    let computerAround = true;
    const player = async () => {
      const holder = await account();
      await fund(holder);
      const source = createLiveBlind({
        ...holder.seat,
        readBalance: async (token, handle) => (await readPrivate(relayer, holder.wallet, token, [handle]))[0],
        ensureFunds: async () => undefined,
        computer: async () => (computerAround ? house.wallet.address : null),
        askComputer: (id) => answerAsComputer(computer, id),
        askServer: async (id) => {
          if (serverPays) await sweepOne(id);
        },
        store: memoryStore(),
        rivalWaitMs: 100,
        patienceMs: 3_000,
        pollMs: 50,
      });
      return { ...holder, source };
    };
    const sweepOne = async (id: bigint) => {
      expect((await sweepMatches(computer)).includes(id)).to.eq(true);
    };
    const steps: string[] = [];
    const progress = (step: string) => void steps.push(step);
    const play = async (who: Awaited<ReturnType<typeof player>>, split: [number, number, number, number, number]) => {
      const outcome = await who.source.play(0, split, progress);
      expect(isResult(outcome)).to.eq(true);
      return outcome as Result;
    };
    const change = (winner: string) => (winner === "you" ? 9n * UNIT : winner === "rival" ? -10n * UNIT : 0n);

    const alice = await player();
    expect(await alice.source.catchUp()).to.deep.eq({ waiting: [], results: [] });

    // ── The computer's waiting split is answered at once ──
    const first = await play(alice, [25, 25, 25, 25, 0]);
    expect([first.rival, first.coin.name]).to.deep.eq(["computer", coin.name]);
    expect(first.takes.filter((take) => take !== "none").length).to.be.greaterThan(0);
    expect(await balance(alice)).to.eq(START + change(first.winner));
    expect(steps).to.include("comparing");

    // ── With none waiting, the player posts one and the computer is asked ──
    const second = await play(alice, [100, 0, 0, 0, 0]);
    expect(second.rival).to.eq("computer");
    expect(second.winner).to.eq("rival"); // one bear against the computer's three or more
    expect(steps).to.include("finding");

    // ── Nobody about: the split waits, and can be taken back ──
    computerAround = false;
    const before = await balance(alice);
    const unanswered = await alice.source.play(0, [20, 20, 20, 20, 20], progress);
    expect(isResult(unanswered)).to.eq(false);
    expect((await alice.source.catchUp()).waiting.map((w) => w.id)).to.deep.eq([unanswered.id]);
    expect(await balance(alice)).to.eq(before - 10n * UNIT);
    await alice.source.withdraw(unanswered.id);
    expect(await balance(alice)).to.eq(before);

    // ── Two players: the one who was away is shown the result on their return ──
    const posted = await alice.source.play(0, [34, 33, 33, 0, 0], progress);
    const bob = await player();
    const answered = await play(bob, [20, 20, 20, 20, 20]);
    expect([answered.id, answered.rival, answered.winner]).to.deep.eq([posted.id, "player", "rival"]);
    const seen = await alice.source.catchUp();
    expect(seen.results.map((r) => [r.id, r.winner, r.rival])).to.deep.eq([[posted.id, "you", "player"]]);
    expect(seen.results[0].takes).to.deep.eq(["you", "you", "you", "rival", "rival"]);
    expect(await alice.source.catchUp()).to.deep.eq({ waiting: [], results: [] }); // shown once
    expect(await balance(bob)).to.eq(START - 10n * UNIT);

    // ── A slow server: the player pays the match out themself ──
    computerAround = true;
    serverPays = false;
    const slow = await play(bob, [30, 30, 30, 10, 0]);
    expect((await readInfo(machine, bob.signer, slow.id)).status).to.eq(STATUS.Settled);

    // ── Both gone after answering: the server's upkeep pays it out ──
    const carol = await player();
    await allowMachine(carol.seat, coin);
    const left = await postSplit(carol.seat, 0, await sealSplit(carol.seat, [50, 50, 0, 0, 0]));
    await answerSplit(bob.seat, left, await sealSplit(bob.seat, [40, 40, 20, 0, 0]));
    await time.increase(60);
    expect(await sweepMatches(computer)).to.deep.eq([left]);
    expect((await readInfo(machine, bob.signer, left)).status).to.eq(STATUS.Settled);
  });
});
