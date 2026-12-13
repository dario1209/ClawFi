import { FhevmType } from "@fhevm/hardhat-plugin";
import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { time } from "@nomicfoundation/hardhat-network-helpers";
import { expect } from "chai";
import { ethers, fhevm } from "hardhat";

import { AgentRegistry, Claw, ClawArena, PrizeShares, TokenFaucet } from "../types";

const DECRYPT_TIMEOUT = 3600;
const COIN = 1_000_000n; // every confidential token here has 6 decimals
const PENALTY: [number, number, number, number, number] = [0, 0, 0, 20, 40];
const TIER: [number, number, number, number, number] = [0, 0, 0, 1, 2];
const Status = { Open: 1, Resolving: 2, Settled: 3, Cancelled: 4 } as const;
const USDC = 1; // position in the arena's token list

const NEVER = { slot: 2, grip: 0, precision: 0 };
const CERTAIN = { slot: 2, grip: 100, precision: 0 };

describe("Wagering other tokens", function () {
  let alice: HardhatEthersSigner;
  let bob: HardhatEthersSigner;
  let operator: HardhatEthersSigner;
  let registry: AgentRegistry;
  let claw: Claw;
  let usdc: PrizeShares;
  let faucet: TokenFaucet;
  let arena: ClawArena;
  let arenaAddress: string;
  let aliceAgent: bigint;
  let bobAgent: bigint;

  beforeEach(async function () {
    if (!fhevm.isMock) this.skip();
    [, alice, bob, operator] = await ethers.getSigners();
    registry = (await (await ethers.getContractFactory("AgentRegistry")).deploy()) as AgentRegistry;
    claw = (await (await ethers.getContractFactory("Claw")).deploy()) as Claw;
    const token = await (await ethers.getContractFactory("MockToken")).deploy("USDC", 6);
    usdc = (await (await ethers.getContractFactory("PrizeShares")).deploy(await token.getAddress())) as PrizeShares;
    faucet = (await (
      await ethers.getContractFactory("TokenFaucet")
    ).deploy(await claw.getAddress(), [await usdc.getAddress()], [1000])) as TokenFaucet;
    arena = (await (
      await ethers.getContractFactory("ClawArena")
    ).deploy(
      await registry.getAddress(),
      await claw.getAddress(),
      [await usdc.getAddress()],
      DECRYPT_TIMEOUT,
    )) as ClawArena;
    arenaAddress = await arena.getAddress();
    await claw.setArena(arenaAddress);
    await arena.addMachine(0, PENALTY, TIER);

    for (const player of [alice, bob]) {
      await faucet.drip(player.address);
      await registry.connect(player).registerAgent();
    }
    aliceAgent = await registry.agentOf(alice.address);
    bobAgent = await registry.agentOf(bob.address);
  });

  async function allow(player: HardhatEthersSigner) {
    await usdc.connect(player).setOperator(arenaAddress, (await time.latest()) + 3600);
  }

  async function sealed(sender: HardhatEthersSigner, wager: bigint, move: typeof NEVER) {
    const input = await fhevm
      .createEncryptedInput(arenaAddress, sender.address)
      .add64(wager)
      .add8(move.slot)
      .add8(move.grip)
      .add8(move.precision)
      .encrypt();
    const [w, slot, grip, precision] = input.handles;
    return { wager: w, move: { slot, grip, precision }, proof: input.inputProof };
  }

  async function open(wager: bigint, move = CERTAIN, token = USDC) {
    const s = await sealed(alice, wager, move);
    await arena.connect(alice).open(0, aliceAgent, token, s.wager, s.move, s.proof);
    return arena.matchCount();
  }

  async function answer(matchId: bigint, wager: bigint, move = NEVER) {
    const s = await sealed(bob, wager, move);
    return (await arena.connect(bob).answer(matchId, bobAgent, s.wager, s.move, s.proof)).wait();
  }

  async function finalize(matchId: bigint) {
    const { outcome, capturedSlot } = await arena.matchHandles(matchId);
    const result = await fhevm.publicDecrypt([outcome, capturedSlot]);
    await arena.finalize(matchId, result.abiEncodedClearValues, result.decryptionProof);
  }

  async function balance(token: PrizeShares | Claw, owner: HardhatEthersSigner): Promise<bigint> {
    const handle = await token.confidentialBalanceOf(owner.address);
    return fhevm.userDecryptEuint(FhevmType.euint64, handle, await token.getAddress(), owner);
  }

  it("lists CLAW first, then the other tokens", async function () {
    expect(await arena.tokens()).to.deep.eq([await claw.getAddress(), await usdc.getAddress()]);
  });

  it("plays and pays a match in the chosen token, leaving CLAW alone", async function () {
    await allow(alice);
    await allow(bob);
    const matchId = await open(30n * COIN);
    expect((await arena.matchInfo(matchId)).token).to.eq(USDC);

    const receipt = (await answer(matchId, 50n * COIN))!;
    const { globalHCU, maxHCUDepth } = fhevm.computeTransactionHCU(receipt);
    expect(globalHCU).to.be.lessThan(20_000_000);
    expect(maxHCUDepth).to.be.lessThan(5_000_000);
    await finalize(matchId);

    expect(await balance(usdc, alice)).to.eq(1030n * COIN);
    expect(await balance(usdc, bob)).to.eq(970n * COIN);
    expect(await balance(claw, alice)).to.eq(1000n * COIN);
    expect(await balance(claw, bob)).to.eq(1000n * COIN);
  });

  it("refunds the chosen token when a challenge is withdrawn", async function () {
    await allow(alice);
    const matchId = await open(30n * COIN);
    await arena.connect(alice).cancel(matchId);
    expect((await arena.matchInfo(matchId)).status).to.eq(Status.Cancelled);
    expect(await balance(usdc, alice)).to.eq(1000n * COIN);
  });

  it("cannot move a token the player has not allowed it to", async function () {
    const s = await sealed(alice, 10n * COIN, CERTAIN);
    await expect(
      arena.connect(alice).open(0, aliceAgent, USDC, s.wager, s.move, s.proof),
    ).to.be.revertedWithCustomError(usdc, "ERC7984UnauthorizedSpender");

    await allow(alice);
    const matchId = await open(10n * COIN);
    const b = await sealed(bob, 10n * COIN, NEVER);
    await expect(arena.connect(bob).answer(matchId, bobAgent, b.wager, b.move, b.proof)).to.be.revertedWithCustomError(
      usdc,
      "ERC7984UnauthorizedSpender",
    );
    expect((await arena.matchInfo(matchId)).status).to.eq(Status.Open);
  });

  it("refuses a token it does not list", async function () {
    const s = await sealed(alice, 10n * COIN, CERTAIN);
    await expect(arena.connect(alice).open(0, aliceAgent, 2, s.wager, s.move, s.proof))
      .to.be.revertedWithCustomError(arena, "UnknownToken")
      .withArgs(2);
  });

  it("keeps autoplay to CLAW", async function () {
    await allow(alice);
    const matchId = await open(10n * COIN);

    const settings = await fhevm
      .createEncryptedInput(arenaAddress, bob.address)
      .add64(10n * COIN)
      .add64(100n * COIN)
      .add8(0)
      .encrypt();
    const [perMatch, budget, style] = settings.handles;
    const until = (await time.latest()) + 3600;
    await arena
      .connect(bob)
      .setAutoplay(bobAgent, operator.address, perMatch, budget, style, settings.inputProof, until);

    const input = await fhevm
      .createEncryptedInput(arenaAddress, operator.address)
      .add8(NEVER.slot)
      .add8(NEVER.grip)
      .add8(NEVER.precision)
      .encrypt();
    const [slot, grip, precision] = input.handles;
    await expect(arena.connect(operator).autoplayAnswer(matchId, bobAgent, { slot, grip, precision }, input.inputProof))
      .to.be.revertedWithCustomError(arena, "ClawOnly")
      .withArgs(USDC);
  });
});
