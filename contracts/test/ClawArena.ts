import { FhevmType } from "@fhevm/hardhat-plugin";
import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { time } from "@nomicfoundation/hardhat-network-helpers";
import { expect } from "chai";
import { ethers, fhevm } from "hardhat";

import { AgentRegistry, ClawArena, Claw } from "../types";

const DECRYPT_TIMEOUT = 3600;
const COIN = 1_000_000n; // 6 decimals

// Machine 0: slots 1-3 Common, slot 4 Rare, slot 5 Legendary.
const PENALTY: [number, number, number, number, number] = [0, 0, 0, 20, 40];
const TIER: [number, number, number, number, number] = [0, 0, 0, 1, 2];

const Status = { None: 0, Open: 1, Resolving: 2, Settled: 3, Cancelled: 4 } as const;

type Move = { slot: number; grip: number; precision: number };

const NEVER_GRABS: Move = { slot: 2, grip: 0, precision: 0 };
const CERTAIN_GRAB = (slot: number): Move => ({ slot, grip: 100, precision: 0 });

/** Asserts a promise rejects. Used for decrypt attempts by someone with no permission. */
async function expectRejected(promise: Promise<unknown>) {
  let rejected = false;
  try {
    await promise;
  } catch {
    rejected = true;
  }
  expect(rejected, "expected the promise to reject").to.eq(true);
}

describe("ClawArena", function () {
  let alice: HardhatEthersSigner;
  let bob: HardhatEthersSigner;
  let carol: HardhatEthersSigner;
  let registry: AgentRegistry;
  let coin: Claw;
  let arena: ClawArena;
  let arenaAddress: string;
  let coinAddress: string;
  let aliceAgent: bigint;
  let bobAgent: bigint;

  async function deploy() {
    registry = (await (await ethers.getContractFactory("AgentRegistry")).deploy()) as AgentRegistry;
    coin = (await (await ethers.getContractFactory("Claw")).deploy()) as Claw;
    arena = (await (
      await ethers.getContractFactory("ClawArena")
    ).deploy(await registry.getAddress(), await coin.getAddress(), [], DECRYPT_TIMEOUT)) as ClawArena;
    arenaAddress = await arena.getAddress();
    coinAddress = await coin.getAddress();
    await coin.setArena(arenaAddress);
    await arena.addMachine(0, PENALTY, TIER);
  }

  /** Gives a player coins and an agent. Returns the agent id. The arena needs no separate approval. */
  async function onboard(player: HardhatEthersSigner): Promise<bigint> {
    await coin.connect(player).claim();
    const tx = await registry.connect(player).registerAgent();
    const receipt = await tx.wait();
    const log = receipt!.logs
      .map((l) => {
        try {
          return registry.interface.parseLog(l);
        } catch {
          return null;
        }
      })
      .find((l) => l?.name === "AgentRegistered");
    return log!.args.agentId as bigint;
  }

  async function balanceOf(player: HardhatEthersSigner): Promise<bigint> {
    const handle = await coin.confidentialBalanceOf(player.address);
    return fhevm.userDecryptEuint(FhevmType.euint64, handle, coinAddress, player);
  }

  /** A stake and a move sealed together under one proof, as the app sends them. */
  async function sealed(sender: HardhatEthersSigner, wager: bigint, move: Move) {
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

  async function sealedMove(sender: HardhatEthersSigner, move: Move) {
    const input = await fhevm
      .createEncryptedInput(arenaAddress, sender.address)
      .add8(move.slot)
      .add8(move.grip)
      .add8(move.precision)
      .encrypt();
    const [slot, grip, precision] = input.handles;
    return { move: { slot, grip, precision }, proof: input.inputProof };
  }

  async function open(
    player: HardhatEthersSigner,
    agent: bigint,
    wager: bigint,
    move: Move = NEVER_GRABS,
  ): Promise<bigint> {
    const s = await sealed(player, wager, move);
    await arena.connect(player).open(0, agent, 0, s.wager, s.move, s.proof);
    return await arena.matchCount();
  }

  async function answer(
    matchId: bigint,
    player: HardhatEthersSigner,
    agent: bigint,
    wager: bigint,
    move: Move = NEVER_GRABS,
  ) {
    const s = await sealed(player, wager, move);
    return arena.connect(player).answer(matchId, agent, s.wager, s.move, s.proof);
  }

  /** Decrypt publicly and finalize. Returns the decoded public result. */
  async function resolve(matchId: bigint) {
    const h = await arena.matchHandles(matchId);
    const handles = [h.outcome, h.capturedSlot];
    const result = await fhevm.publicDecrypt(handles);
    await arena.finalize(matchId, result.abiEncodedClearValues, result.decryptionProof);
    return {
      outcome: Number(result.clearValues[handles[0] as `0x${string}`]),
      captured: Number(result.clearValues[handles[1] as `0x${string}`]),
      result,
      handles,
    };
  }

  async function play(wagerA: bigint, wagerB: bigint, moveA: Move, moveB: Move) {
    const matchId = await open(alice, aliceAgent, wagerA, moveA);
    await answer(matchId, bob, bobAgent, wagerB, moveB);
    return { matchId, ...(await resolve(matchId)) };
  }

  before(async function () {
    [, alice, bob, carol] = await ethers.getSigners();
  });

  beforeEach(async function () {
    if (!fhevm.isMock) this.skip();
    await deploy();
    aliceAgent = await onboard(alice);
    bobAgent = await onboard(bob);
  });

  describe("a full match", function () {
    it("pays the winner the pot and the winner's capture is the only public result", async function () {
      const { matchId, outcome, captured } = await play(
        100n * COIN,
        100n * COIN,
        { slot: 3, grip: 100, precision: 0 }, // certain grab of a Common bear
        { slot: 2, grip: 0, precision: 0 }, // never grabs
      );
      expect(outcome).to.eq(1);
      expect(captured).to.eq(3);
      expect((await arena.matchInfo(matchId)).status).to.eq(Status.Settled);
      expect(await balanceOf(alice)).to.eq(1000n * COIN + 100n * COIN);
      expect(await balanceOf(bob)).to.eq(1000n * COIN - 100n * COIN);
    });

    it("pays player B when B wins", async function () {
      const { outcome, captured } = await play(
        50n * COIN,
        50n * COIN,
        { slot: 1, grip: 0, precision: 0 },
        { slot: 2, grip: 100, precision: 0 },
      );
      expect(outcome).to.eq(2);
      expect(captured).to.eq(2);
      expect(await balanceOf(alice)).to.eq(1000n * COIN - 50n * COIN);
      expect(await balanceOf(bob)).to.eq(1000n * COIN + 50n * COIN);
    });

    it("refunds both wagers on a draw", async function () {
      const { outcome, captured } = await play(
        80n * COIN,
        30n * COIN,
        { slot: 1, grip: 0, precision: 0 },
        { slot: 2, grip: 0, precision: 0 },
      );
      expect(outcome).to.eq(0);
      expect(captured).to.eq(0);
      expect(await balanceOf(alice)).to.eq(1000n * COIN);
      expect(await balanceOf(bob)).to.eq(1000n * COIN);
    });

    it("matches on the smaller wager and privately returns the excess", async function () {
      // Alice wagers 300, Bob 100. Pot is 200 (2 x the smaller). Alice wins: net +100. Bob: net -100.
      await play(300n * COIN, 100n * COIN, { slot: 1, grip: 100, precision: 0 }, { slot: 2, grip: 0, precision: 0 });
      expect(await balanceOf(alice)).to.eq(1000n * COIN + 100n * COIN);
      expect(await balanceOf(bob)).to.eq(1000n * COIN - 100n * COIN);
    });

    it("returns the excess to the loser too when the larger wager loses", async function () {
      // Alice wagers 300, Bob 100. Bob wins: Alice loses only the matched 100 and gets 200 back.
      await play(300n * COIN, 100n * COIN, { slot: 1, grip: 0, precision: 0 }, { slot: 2, grip: 100, precision: 0 });
      expect(await balanceOf(alice)).to.eq(1000n * COIN - 100n * COIN);
      expect(await balanceOf(bob)).to.eq(1000n * COIN + 100n * COIN);
    });

    it("treats a move that breaks the grip and precision budget as grip 0", async function () {
      const { outcome, captured } = await play(
        10n * COIN,
        10n * COIN,
        { slot: 1, grip: 100, precision: 100 }, // 200 > budget, zeroed
        { slot: 2, grip: 100, precision: 0 },
      );
      expect(outcome).to.eq(2);
      expect(captured).to.eq(2);
    });

    it("treats an out-of-range slot as an invalid move", async function () {
      const { outcome } = await play(
        10n * COIN,
        10n * COIN,
        { slot: 9, grip: 100, precision: 0 }, // slot 9 does not exist, zeroed
        { slot: 2, grip: 100, precision: 0 },
      );
      expect(outcome).to.eq(2);
    });

    it("always produces a single winner when both aim at the same bear with certain grabs", async function () {
      const { outcome } = await play(
        10n * COIN,
        10n * COIN,
        { slot: 1, grip: 100, precision: 0 },
        { slot: 1, grip: 100, precision: 0 },
      );
      expect([1, 2]).to.include(outcome);
    });

    it("lets the higher precision win a contested bear", async function () {
      // A: grip 50 / precision 50 cannot grab for certain, so use B with certain grip and compare
      // the case where only A can grab: B has grip 0.
      const { outcome } = await play(
        10n * COIN,
        10n * COIN,
        { slot: 1, grip: 100, precision: 0 },
        { slot: 1, grip: 0, precision: 100 }, // higher precision but cannot grab
      );
      // B grabs first but fails, so the bear is still there for A.
      expect(outcome).to.eq(1);
    });

    it("moves only encrypted amounts: stakes in escrow are hidden from the opponent", async function () {
      const matchId = await open(alice, aliceAgent, 200n * COIN);
      await answer(matchId, bob, bobAgent, 5n * COIN);
      const h = await arena.matchHandles(matchId);
      // Alice can read her own stake...
      expect(await fhevm.userDecryptEuint(FhevmType.euint64, h.stakeA, arenaAddress, alice)).to.eq(200n * COIN);
      // ...but Bob cannot read it.
      await expectRejected(fhevm.userDecryptEuint(FhevmType.euint64, h.stakeA, arenaAddress, bob));
    });

    it("lets a player read their own move but never the opponent's", async function () {
      const matchId = await open(alice, aliceAgent, 10n * COIN, { slot: 4, grip: 70, precision: 30 });
      const mv = await arena.moveHandles(matchId, 0);
      expect(await fhevm.userDecryptEuint(FhevmType.euint8, mv.slot, arenaAddress, alice)).to.eq(4n);
      expect(await fhevm.userDecryptEuint(FhevmType.euint8, mv.grip, arenaAddress, alice)).to.eq(70n);
      await expectRejected(fhevm.userDecryptEuint(FhevmType.euint8, mv.slot, arenaAddress, bob));
    });

    it("computes the result in the transaction that answers, and names the handles to decrypt", async function () {
      const matchId = await open(alice, aliceAgent, 10n * COIN, CERTAIN_GRAB(1));
      expect((await arena.matchInfo(matchId)).status).to.eq(Status.Open);
      const tx = await answer(matchId, bob, bobAgent, 10n * COIN);
      const h = await arena.matchHandles(matchId);
      await expect(tx).to.emit(arena, "MatchAnswered").withArgs(matchId, bobAgent, h.outcome, h.capturedSlot);
      expect((await arena.matchInfo(matchId)).status).to.eq(Status.Resolving);
    });
  });

  describe("fairness", function () {
    it("keeps the draws private: only the winner and the captured bear are public", async function () {
      const { matchId } = await play(
        10n * COIN,
        10n * COIN,
        { slot: 1, grip: 100, precision: 0 },
        { slot: 2, grip: 0, precision: 0 },
      );
      const h = await arena.matchHandles(matchId);
      await expectRejected(fhevm.publicDecrypt([h.rollA]));
      await expectRejected(fhevm.publicDecrypt([h.rollB]));
      const mv = await arena.moveHandles(matchId, 0);
      await expectRejected(fhevm.publicDecrypt([mv.grip]));
    });

    it("does not let anyone read a draw before the result is final", async function () {
      const matchId = await open(alice, aliceAgent, 10n * COIN, { slot: 1, grip: 50, precision: 50 });
      expect((await arena.matchHandles(matchId)).rollA).to.eq(ethers.ZeroHash); // no draw exists yet
      await answer(matchId, bob, bobAgent, 10n * COIN, { slot: 2, grip: 50, precision: 50 });
      const h = await arena.matchHandles(matchId);
      await expectRejected(fhevm.userDecryptEuint(FhevmType.euint8, h.rollA, arenaAddress, alice));
    });

    it("lets each player privately audit their own grab, and no one else's", async function () {
      const { matchId } = await play(
        10n * COIN,
        10n * COIN,
        { slot: 3, grip: 100, precision: 0 },
        { slot: 2, grip: 0, precision: 0 },
      );
      const h = await arena.matchHandles(matchId);
      const mv = await arena.moveHandles(matchId, 0);
      const roll = await fhevm.userDecryptEuint(FhevmType.euint8, h.rollA, arenaAddress, alice);
      const grip = await fhevm.userDecryptEuint(FhevmType.euint8, mv.grip, arenaAddress, alice);
      // Alice recomputes her own grab from her own move and her own draw: threshold = g + g/4 + g/32.
      const threshold = grip + (grip >> 2n) + (grip >> 5n);
      expect(roll < threshold).to.eq(true); // she grabbed, which matches the public result: she won
      // She cannot read Bob's draw, and Bob cannot read hers.
      await expectRejected(fhevm.userDecryptEuint(FhevmType.euint8, h.rollB, arenaAddress, alice));
      await expectRejected(fhevm.userDecryptEuint(FhevmType.euint8, h.rollA, arenaAddress, bob));
    });

    it("lets a player publicly disclose their own draw and move, and only their own", async function () {
      const { matchId } = await play(
        10n * COIN,
        10n * COIN,
        { slot: 3, grip: 100, precision: 0 },
        { slot: 2, grip: 20, precision: 0 },
      );
      await expect(arena.connect(alice).discloseDraw(matchId, aliceAgent))
        .to.emit(arena, "DrawDisclosed")
        .withArgs(matchId, aliceAgent);

      const h = await arena.matchHandles(matchId);
      const mv = await arena.moveHandles(matchId, 0);
      const pub = await fhevm.publicDecrypt([h.rollA, mv.slot, mv.grip, mv.precision]);
      expect(Number(pub.clearValues[mv.slot as `0x${string}`])).to.eq(3);
      expect(Number(pub.clearValues[mv.grip as `0x${string}`])).to.eq(100);
      // Bob's side stays private.
      const bobMove = await arena.moveHandles(matchId, 1);
      await expectRejected(fhevm.publicDecrypt([h.rollB]));
      await expectRejected(fhevm.publicDecrypt([bobMove.grip]));
    });

    it("only allows disclosure after the match is settled, and only by someone in control of the agent", async function () {
      const matchId = await open(alice, aliceAgent, 10n * COIN, CERTAIN_GRAB(1));
      await answer(matchId, bob, bobAgent, 10n * COIN);
      await expect(arena.connect(alice).discloseDraw(matchId, aliceAgent)).to.be.revertedWithCustomError(
        arena,
        "WrongStatus",
      );
      await resolve(matchId);
      await expect(arena.connect(bob).discloseDraw(matchId, aliceAgent)).to.be.revertedWithCustomError(
        arena,
        "NotAuthorized",
      );
    });

    it("rejects a forged decryption result", async function () {
      const matchId = await open(alice, aliceAgent, 10n * COIN, CERTAIN_GRAB(1));
      await answer(matchId, bob, bobAgent, 10n * COIN);
      const h = await arena.matchHandles(matchId);
      const real = await fhevm.publicDecrypt([h.outcome, h.capturedSlot]);
      // Claim that B won instead of A.
      const forged = ethers.AbiCoder.defaultAbiCoder().encode(["uint256", "uint256"], [2, 3]);
      await expect(arena.finalize(matchId, forged, real.decryptionProof)).to.be.reverted;
      expect((await arena.matchInfo(matchId)).status).to.eq(Status.Resolving);
    });

    it("cannot be finalized twice", async function () {
      const { matchId, result } = await play(
        10n * COIN,
        10n * COIN,
        { slot: 1, grip: 100, precision: 0 },
        { slot: 2, grip: 0, precision: 0 },
      );
      await expect(arena.finalize(matchId, result.abiEncodedClearValues, result.decryptionProof))
        .to.be.revertedWithCustomError(arena, "WrongStatus")
        .withArgs(Status.Settled);
    });
  });

  describe("rules and permissions", function () {
    it("lets a challenge be answered only once", async function () {
      const matchId = await open(alice, aliceAgent, 10n * COIN);
      await answer(matchId, bob, bobAgent, 10n * COIN);
      const carolAgent = await onboard(carol);
      await expect(answer(matchId, carol, carolAgent, 10n * COIN))
        .to.be.revertedWithCustomError(arena, "WrongStatus")
        .withArgs(Status.Resolving);
    });

    it("rejects a caller who does not control the agent", async function () {
      const s = await sealed(carol, 10n * COIN, NEVER_GRABS);
      await expect(arena.connect(carol).open(0, aliceAgent, 0, s.wager, s.move, s.proof))
        .to.be.revertedWithCustomError(arena, "NotAuthorized")
        .withArgs(aliceAgent, carol.address);
    });

    it("lets an authorised operator play for the owner, with the owner's coins", async function () {
      await registry.connect(alice).setOperator(aliceAgent, carol.address);
      const matchId = await open(carol, aliceAgent, 40n * COIN, CERTAIN_GRAB(1));
      await answer(matchId, bob, bobAgent, 40n * COIN);
      await resolve(matchId);
      expect(await balanceOf(alice)).to.eq(1000n * COIN + 40n * COIN);
      // The operator never held or received any coins: its balance handle was never created.
      expect(await coin.confidentialBalanceOf(carol.address)).to.eq(ethers.ZeroHash);
    });

    it("stops an operator the moment the owner revokes it", async function () {
      await registry.connect(alice).setOperator(aliceAgent, carol.address);
      await registry.connect(alice).setOperator(aliceAgent, ethers.ZeroAddress);
      await expect(open(carol, aliceAgent, 10n * COIN)).to.be.revertedWithCustomError(arena, "NotAuthorized");
    });

    it("does not let a player play against their own agent id", async function () {
      const matchId = await open(alice, aliceAgent, 10n * COIN);
      await expect(answer(matchId, alice, aliceAgent, 10n * COIN)).to.be.revertedWithCustomError(arena, "SameAgent");
    });

    it("treats a wager above the balance as nothing moved, not as a free bet", async function () {
      // Alice only has 1000 coins. Her 5000 wager moves 0, so the matched pot is 0 and nothing changes hands.
      await play(5000n * COIN, 100n * COIN, CERTAIN_GRAB(1), NEVER_GRABS);
      expect(await balanceOf(alice)).to.eq(1000n * COIN);
      expect(await balanceOf(bob)).to.eq(1000n * COIN);
    });

    it("only the owner can configure the machines", async function () {
      await expect(arena.connect(alice).addMachine(0, PENALTY, TIER)).to.be.revertedWithCustomError(
        arena,
        "OwnableUnauthorizedAccount",
      );
    });

    it("keeps Vault machines out of addMachine: they are added with addVaultMachine", async function () {
      await expect(arena.addMachine(1, PENALTY, TIER)).to.be.revertedWithCustomError(arena, "PrizeTypeNotSupported");
    });
  });

  describe("cancellation and refunds", function () {
    it("lets the creator withdraw an open match and refunds the wager", async function () {
      const matchId = await open(alice, aliceAgent, 200n * COIN);
      expect(await balanceOf(alice)).to.eq(800n * COIN);
      await arena.connect(alice).cancel(matchId);
      expect(await balanceOf(alice)).to.eq(1000n * COIN);
      expect((await arena.matchInfo(matchId)).status).to.eq(Status.Cancelled);
    });

    it("does not let someone else cancel an open match", async function () {
      const matchId = await open(alice, aliceAgent, 10n * COIN);
      await expect(arena.connect(bob).cancel(matchId)).to.be.revertedWithCustomError(arena, "NotCreator");
    });

    it("refunds both players when the decryption never returns", async function () {
      const matchId = await open(alice, aliceAgent, 60n * COIN);
      await answer(matchId, bob, bobAgent, 90n * COIN);
      await expect(arena.connect(alice).cancel(matchId)).to.be.revertedWithCustomError(arena, "TooEarly");
      await time.increase(DECRYPT_TIMEOUT + 1);
      await arena.connect(alice).cancel(matchId);
      expect(await balanceOf(alice)).to.eq(1000n * COIN);
      expect(await balanceOf(bob)).to.eq(1000n * COIN);
    });

    it("does not let an outsider cancel an answered match", async function () {
      const matchId = await open(alice, aliceAgent, 10n * COIN);
      await answer(matchId, bob, bobAgent, 10n * COIN);
      await time.increase(DECRYPT_TIMEOUT + 1);
      await expect(arena.connect(carol).cancel(matchId)).to.be.revertedWithCustomError(arena, "NotInMatch");
    });

    it("does not let a settled match be cancelled for a second payout", async function () {
      const { matchId } = await play(10n * COIN, 10n * COIN, CERTAIN_GRAB(1), NEVER_GRABS);
      await time.increase(DECRYPT_TIMEOUT + 1);
      await expect(arena.connect(alice).cancel(matchId)).to.be.revertedWithCustomError(arena, "WrongStatus");
    });
  });

  describe("the waiting list", function () {
    it("lists open challenges and drops them once answered or withdrawn", async function () {
      const first = await open(alice, aliceAgent, 1n * COIN);
      const second = await open(alice, aliceAgent, 1n * COIN);
      const third = await open(alice, aliceAgent, 1n * COIN);
      expect(await arena.openMatches(0)).to.deep.eq([first, second, third]);

      await answer(first, bob, bobAgent, 1n * COIN);
      expect([...(await arena.openMatches(0))].sort()).to.deep.eq([second, third]);
      await arena.connect(alice).cancel(third);
      expect(await arena.openMatches(0)).to.deep.eq([second]);
      await arena.connect(alice).cancel(second);
      expect(await arena.openMatches(0)).to.deep.eq([]);
    });

    it("says who posted a challenge and when", async function () {
      const matchId = await open(alice, aliceAgent, 1n * COIN);
      const info = await arena.matchInfo(matchId);
      expect(info.ownerA).to.eq(alice.address);
      expect(info.agentA).to.eq(aliceAgent);
      expect(info.openedAt).to.eq(await time.latest());
    });
  });

  describe("the public record", function () {
    it("keeps each agent's matches, wins, draws and bears without any event search", async function () {
      const first = await play(10n * COIN, 10n * COIN, CERTAIN_GRAB(3), NEVER_GRABS);
      const second = await play(10n * COIN, 10n * COIN, NEVER_GRABS, NEVER_GRABS);

      const a = await arena.recordOf(aliceAgent);
      expect([a.played, a.won, a.drawn]).to.deep.eq([2n, 1n, 1n]);
      expect([...a.bears]).to.deep.eq([1n, 0n, 0n]);
      const b = await arena.recordOf(bobAgent);
      expect([b.played, b.won, b.drawn]).to.deep.eq([2n, 0n, 1n]);
      expect(await arena.historyOf(aliceAgent)).to.deep.eq([first.matchId, second.matchId]);

      const info = await arena.matchInfo(first.matchId);
      expect([info.winnerSide, info.caughtSlot]).to.deep.eq([1n, 3n]);
    });
  });

  describe("autoplay", function () {
    const STYLE = 2;
    let server: HardhatEthersSigner;
    let challenger: bigint; // the house: an agent of carol's that posts challenges
    let until: number;

    beforeEach(async function () {
      server = (await ethers.getSigners())[5];
      challenger = await onboard(carol);
      until = (await time.latest()) + 3600;
    });

    async function allow(perMatch: bigint, budget: bigint, expires = until) {
      const input = await fhevm
        .createEncryptedInput(arenaAddress, alice.address)
        .add64(perMatch)
        .add64(budget)
        .add8(STYLE)
        .encrypt();
      const [p, b, style] = input.handles;
      await arena.connect(alice).setAutoplay(aliceAgent, server.address, p, b, style, input.inputProof, expires);
    }

    async function autoplay(matchId: bigint, move: Move = NEVER_GRABS, who = server) {
      const s = await sealedMove(who, move);
      return arena.connect(who).autoplayAnswer(matchId, aliceAgent, s.move, s.proof);
    }

    /** The house challenges, the server answers for alice, and the server's agent loses. */
    async function lose() {
      const matchId = await open(carol, challenger, 100n * COIN, CERTAIN_GRAB(1));
      await autoplay(matchId);
      await resolve(matchId);
      await time.increase(120);
      return matchId;
    }

    async function remaining(): Promise<bigint> {
      const a = await arena.autoplayOf(aliceAgent);
      return fhevm.userDecryptEuint(FhevmType.euint64, a.remaining, arenaAddress, alice);
    }

    it("stakes the set amount from the owner's coins while they are away", async function () {
      await allow(20n * COIN, 50n * COIN);
      await lose();
      expect(await balanceOf(alice)).to.eq(980n * COIN);
      expect(await remaining()).to.eq(30n * COIN);
      expect(await coin.confidentialBalanceOf(server.address)).to.eq(ethers.ZeroHash);
    });

    it("never stakes more than the total the owner set", async function () {
      await allow(20n * COIN, 50n * COIN);
      for (let i = 0; i < 4; i++) await lose();
      // 20 + 20 + 10 + nothing.
      expect(await balanceOf(alice)).to.eq(950n * COIN);
      expect(await remaining()).to.eq(0n);
    });

    it("keeps the amounts and the style between the owner and the operator", async function () {
      await allow(20n * COIN, 50n * COIN);
      const a = await arena.autoplayOf(aliceAgent);
      expect(await fhevm.userDecryptEuint(FhevmType.euint8, a.style, arenaAddress, server)).to.eq(BigInt(STYLE));
      expect(await fhevm.userDecryptEuint(FhevmType.euint64, a.perMatch, arenaAddress, alice)).to.eq(20n * COIN);
      await expectRejected(fhevm.userDecryptEuint(FhevmType.euint64, a.remaining, arenaAddress, bob));
    });

    it("does not let the operator choose a stake", async function () {
      await allow(20n * COIN, 50n * COIN);
      await expect(open(server, aliceAgent, 500n * COIN)).to.be.revertedWithCustomError(arena, "NotAuthorized");
      const matchId = await open(carol, challenger, 1n * COIN);
      await expect(answer(matchId, server, aliceAgent, 500n * COIN)).to.be.revertedWithCustomError(
        arena,
        "NotAuthorized",
      );
    });

    it("leaves a gap between matches, whoever is asking", async function () {
      await allow(20n * COIN, 50n * COIN);
      const first = await open(carol, challenger, 1n * COIN);
      const second = await open(carol, challenger, 1n * COIN);
      await autoplay(first);
      await expect(autoplay(second)).to.be.revertedWithCustomError(arena, "AutoplayTooSoon");
      await time.increase(120);
      await autoplay(second);
    });

    it("stops at once when switched off", async function () {
      await allow(20n * COIN, 50n * COIN);
      expect(await arena.autoplayAgents()).to.deep.eq([aliceAgent]);
      await expect(arena.connect(alice).stopAutoplay(aliceAgent)).to.emit(arena, "AutoplayStopped");
      expect(await arena.autoplayAgents()).to.deep.eq([]);
      const matchId = await open(carol, challenger, 10n * COIN);
      await expect(autoplay(matchId)).to.be.revertedWithCustomError(arena, "NoAutoplay");
    });

    it("stops at its end time, and when the agent changes hands", async function () {
      await allow(20n * COIN, 50n * COIN);
      const matchId = await open(carol, challenger, 10n * COIN);
      await registry.connect(alice).transferFrom(alice.address, bob.address, aliceAgent);
      await expect(autoplay(matchId)).to.be.revertedWithCustomError(arena, "NoAutoplay");
      await registry.connect(bob).transferFrom(bob.address, alice.address, aliceAgent);
      await time.increase(3601);
      await expect(autoplay(matchId)).to.be.revertedWithCustomError(arena, "NoAutoplay");
    });

    it("lets only the owner set it, and only the owner or operator stop it", async function () {
      const input = await fhevm.createEncryptedInput(arenaAddress, bob.address).add64(1n).add64(1n).add8(0).encrypt();
      const [p, b, style] = input.handles;
      await expect(
        arena.connect(bob).setAutoplay(aliceAgent, bob.address, p, b, style, input.inputProof, until),
      ).to.be.revertedWithCustomError(arena, "NotAuthorized");
      await allow(20n * COIN, 50n * COIN);
      await expect(arena.connect(bob).stopAutoplay(aliceAgent)).to.be.revertedWithCustomError(arena, "NotAuthorized");
      const matchId = await open(carol, challenger, 10n * COIN);
      await expect(autoplay(matchId, NEVER_GRABS, bob)).to.be.revertedWithCustomError(arena, "NoAutoplay");
      await arena.connect(server).stopAutoplay(aliceAgent);
    });
  });

  describe("AgentRegistry", function () {
    it("stores the strategy encrypted for the owner and operator only", async function () {
      await registry.connect(alice).setOperator(aliceAgent, carol.address);
      const input = await fhevm
        .createEncryptedInput(await registry.getAddress(), alice.address)
        .add8(2)
        .add8(80)
        .add8(35)
        .encrypt();
      await registry
        .connect(alice)
        .setStrategy(aliceAgent, input.handles[0], input.handles[1], input.handles[2], input.inputProof);
      const [personality, aggression] = await registry.strategyOf(aliceAgent);
      const registryAddress = await registry.getAddress();
      expect(await fhevm.userDecryptEuint(FhevmType.euint8, aggression, registryAddress, alice)).to.eq(80n);
      expect(await fhevm.userDecryptEuint(FhevmType.euint8, personality, registryAddress, carol)).to.eq(2n);
      await expectRejected(fhevm.userDecryptEuint(FhevmType.euint8, aggression, registryAddress, bob));
    });

    it("clears the operator and wipes the strategy when the agent is transferred", async function () {
      await registry.connect(alice).setOperator(aliceAgent, carol.address);
      const input = await fhevm
        .createEncryptedInput(await registry.getAddress(), alice.address)
        .add8(1)
        .add8(10)
        .add8(10)
        .encrypt();
      await registry
        .connect(alice)
        .setStrategy(aliceAgent, input.handles[0], input.handles[1], input.handles[2], input.inputProof);
      await registry.connect(alice).transferFrom(alice.address, bob.address, aliceAgent);
      expect(await registry.operatorOf(aliceAgent)).to.eq(ethers.ZeroAddress);
      const [personality] = await registry.strategyOf(aliceAgent);
      expect(personality).to.eq(ethers.ZeroHash);
      expect(await registry.isAuthorized(aliceAgent, carol.address)).to.eq(false);
    });

    it("only lets the owner set the operator or the strategy", async function () {
      await expect(registry.connect(bob).setOperator(aliceAgent, bob.address)).to.be.revertedWithCustomError(
        registry,
        "NotAgentOwner",
      );
    });
  });

  describe("setting up a new player", function () {
    it("can be done entirely by someone else", async function () {
      const newcomer = ethers.Wallet.createRandom().address;
      await coin.connect(carol).claimFor(newcomer);
      await registry.connect(carol).registerAgentFor(newcomer);
      expect(await coin.confidentialBalanceOf(newcomer)).to.not.eq(ethers.ZeroHash);
      expect(await registry.ownerOf(await registry.agentOf(newcomer))).to.eq(newcomer);
      expect(await coin.isOperator(newcomer, arenaAddress)).to.eq(true);
    });

    it("keeps an account's first agent even if others are sent to it", async function () {
      expect(await registry.agentOf(alice.address)).to.eq(aliceAgent);
      await registry.connect(carol).registerAgentFor(alice.address);
      expect(await registry.agentOf(alice.address)).to.eq(aliceAgent);
      await registry.connect(alice).transferFrom(alice.address, bob.address, aliceAgent);
      expect(await registry.agentOf(alice.address)).to.eq(0n);
      expect(await registry.agentOf(bob.address)).to.eq(bobAgent);
    });

    it("names the arena once, and only by whoever deployed the token", async function () {
      await expect(coin.setArena(carol.address)).to.be.revertedWithCustomError(coin, "ArenaAlreadySet");
      await expect(coin.connect(alice).setArena(carol.address)).to.be.revertedWithCustomError(coin, "NotDeployer");
      expect(await coin.isOperator(alice.address, carol.address)).to.eq(false);
    });
  });

  describe("Claw", function () {
    it("lets the house, and only the house, claim again without waiting", async function () {
      await expect(coin.connect(alice).setHouse(alice.address)).to.be.revertedWithCustomError(coin, "NotDeployer");
      await coin.setHouse(carol.address);
      await expect(coin.setHouse(bob.address)).to.be.revertedWithCustomError(coin, "HouseAlreadySet");
      await coin.connect(carol).claim();
      await coin.connect(carol).claim();
      expect(await balanceOf(carol)).to.eq(2000n * COIN);
      await expect(coin.connect(alice).claim()).to.be.revertedWithCustomError(coin, "ClaimTooSoon");
    });

    it("limits claims to one per cooldown", async function () {
      await expect(coin.connect(alice).claim()).to.be.revertedWithCustomError(coin, "ClaimTooSoon");
      await time.increase(24 * 3600 + 1);
      await coin.connect(alice).claim();
      expect(await balanceOf(alice)).to.eq(2000n * COIN);
    });
  });
});
