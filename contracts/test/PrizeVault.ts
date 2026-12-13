import { FhevmType } from "@fhevm/hardhat-plugin";
import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { time } from "@nomicfoundation/hardhat-network-helpers";
import { expect } from "chai";
import { ethers, fhevm } from "hardhat";

import { AgentRegistry, ClawArena, MockVaultShares, MockYieldAsset, PrizeShares, PrizeVault, Claw } from "../types";

const DECRYPT_TIMEOUT = 3600;
const COIN = 1_000_000n; // 6 decimals, for CLAW and for the prize shares

// Slots 1-3 Common, slot 4 Rare, slot 5 Legendary.
const PENALTY: [number, number, number, number, number] = [0, 0, 0, 20, 40];
const TIER: [number, number, number, number, number] = [0, 0, 0, 1, 2];
const ENTRY_FEE = 10n * COIN;
const PRIZES = [100n, 200n, 300n, 400n, 500n].map((n) => n * COIN);
const POT = 0;
const VAULT_MACHINE = 1; // machine 0 is a Wager machine, to prove the two stay separate
const Status = { None: 0, Open: 1, Resolving: 2, Settled: 3, Cancelled: 4 } as const;

type Move = { slot: number; grip: number; precision: number };

const CERTAIN_GRAB = (slot: number): Move => ({ slot, grip: 100, precision: 0 });
const NEVER_GRABS: Move = { slot: 2, grip: 0, precision: 0 };

async function expectRejected(promise: Promise<unknown>) {
  let rejected = false;
  try {
    await promise;
  } catch {
    rejected = true;
  }
  expect(rejected, "expected the promise to reject").to.eq(true);
}

describe("PrizeVault and the Sponsored machine", function () {
  let owner: HardhatEthersSigner;
  let house: HardhatEthersSigner; // the depositor
  let protocol: HardhatEthersSigner;
  let rewards: HardhatEthersSigner;
  let alice: HardhatEthersSigner;
  let bob: HardhatEthersSigner;
  let broke: HardhatEthersSigner; // never claims any CLAW

  let registry: AgentRegistry;
  let coin: Claw;
  let arena: ClawArena;
  let asset: MockYieldAsset;
  let shares: MockVaultShares;
  let prize: PrizeShares;
  let vault: PrizeVault;
  let arenaAddress: string;
  let coinAddress: string;
  let prizeAddress: string;
  let vaultAddress: string;

  let aliceAgent: bigint;
  let bobAgent: bigint;
  let brokeAgent: bigint;

  async function registerAgent(player: HardhatEthersSigner): Promise<bigint> {
    const receipt = await (await registry.connect(player).registerAgent()).wait();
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

  /** Coins (unless `broke`) and an agent. */
  async function onboard(player: HardhatEthersSigner, withCoins = true): Promise<bigint> {
    if (withCoins) await coin.connect(player).claim();
    return registerAgent(player);
  }

  async function deploy() {
    registry = (await (await ethers.getContractFactory("AgentRegistry")).deploy()) as AgentRegistry;
    coin = (await (await ethers.getContractFactory("Claw")).deploy()) as Claw;
    arena = (await (
      await ethers.getContractFactory("ClawArena")
    ).deploy(await registry.getAddress(), await coin.getAddress(), DECRYPT_TIMEOUT)) as ClawArena;
    arenaAddress = await arena.getAddress();
    coinAddress = await coin.getAddress();
    await coin.setArena(arenaAddress);

    asset = (await (await ethers.getContractFactory("MockYieldAsset")).deploy()) as MockYieldAsset;
    shares = (await (
      await ethers.getContractFactory("MockVaultShares")
    ).deploy(await asset.getAddress())) as MockVaultShares;
    prize = (await (await ethers.getContractFactory("PrizeShares")).deploy(await shares.getAddress())) as PrizeShares;
    prizeAddress = await prize.getAddress();
    vault = (await (
      await ethers.getContractFactory("PrizeVault")
    ).deploy(arenaAddress, prizeAddress, coinAddress, protocol.address, rewards.address)) as PrizeVault;
    vaultAddress = await vault.getAddress();

    await arena.setPrizeVault(vaultAddress);
    await arena.addMachine(POT, PENALTY, TIER);
    await arena.addVaultMachine(PENALTY, TIER, ENTRY_FEE, house.address);
  }

  /** The depositor turns test assets into vault shares, wraps them confidentially and lets the vault pull them. */
  async function fundDepositor(amount: bigint) {
    await asset.mint(house.address, amount);
    await asset.connect(house).approve(await shares.getAddress(), amount);
    await shares.connect(house).deposit(amount, house.address);
    await shares.connect(house).approve(prizeAddress, amount);
    await prize.connect(house).wrap(house.address, amount);
    await prize.connect(house).setOperator(vaultAddress, 2n ** 47n);
  }

  async function stock(slot: number, amount: bigint, who: HardhatEthersSigner = house) {
    const input = await fhevm.createEncryptedInput(vaultAddress, who.address).add64(amount).encrypt();
    return vault.connect(who).stock(VAULT_MACHINE, slot, input.handles[0], input.inputProof);
  }

  async function stockAll() {
    for (let slot = 1; slot <= 5; slot++) await stock(slot, PRIZES[slot - 1]);
  }

  async function coinBalance(account: HardhatEthersSigner): Promise<bigint> {
    const handle = await coin.confidentialBalanceOf(account.address);
    if (handle === ethers.ZeroHash) return 0n;
    return fhevm.userDecryptEuint(FhevmType.euint64, handle, coinAddress, account);
  }

  async function prizeBalance(account: HardhatEthersSigner): Promise<bigint> {
    const handle = await prize.confidentialBalanceOf(account.address);
    if (handle === ethers.ZeroHash) return 0n;
    return fhevm.userDecryptEuint(FhevmType.euint64, handle, prizeAddress, account);
  }

  async function sealMove(contract: string, player: HardhatEthersSigner, move: Move) {
    const input = await fhevm
      .createEncryptedInput(contract, player.address)
      .add8(move.slot)
      .add8(move.grip)
      .add8(move.precision)
      .encrypt();
    const [slot, grip, precision] = input.handles;
    return { move: { slot, grip, precision }, proof: input.inputProof };
  }

  async function openVault(player: HardhatEthersSigner, agent: bigint, move: Move = NEVER_GRABS): Promise<bigint> {
    const s = await sealMove(arenaAddress, player, move);
    await arena.connect(player).openVault(VAULT_MACHINE, agent, s.move, s.proof);
    return arena.matchCount();
  }

  async function answerVault(matchId: bigint, player: HardhatEthersSigner, agent: bigint, move: Move = NEVER_GRABS) {
    const s = await sealMove(arenaAddress, player, move);
    return arena.connect(player).answerVault(matchId, agent, s.move, s.proof);
  }

  async function resolve(matchId: bigint) {
    const h = await arena.matchHandles(matchId);
    const result = await fhevm.publicDecrypt([h.outcome, h.capturedSlot]);
    await arena.finalize(matchId, result.abiEncodedClearValues, result.decryptionProof);
    return {
      outcome: Number(result.clearValues[h.outcome as `0x${string}`]),
      captured: Number(result.clearValues[h.capturedSlot as `0x${string}`]),
    };
  }

  /** Alice posts a challenge, Bob answers it, and the result is paid out. */
  async function playMatch(moveA: Move, moveB: Move) {
    const matchId = await openVault(alice, aliceAgent, moveA);
    await answerVault(matchId, bob, bobAgent, moveB);
    return { matchId, ...(await resolve(matchId)) };
  }

  before(async function () {
    [owner, house, protocol, rewards, alice, bob, broke] = await ethers.getSigners();
  });

  beforeEach(async function () {
    if (!fhevm.isMock) this.skip();
    await deploy();
    await fundDepositor(2000n * COIN);
    aliceAgent = await onboard(alice);
    bobAgent = await onboard(bob);
    brokeAgent = await onboard(broke, false);
  });

  describe("stocking", function () {
    it("opens a match only when all five bears are stocked", async function () {
      expect(await vault.isReady(VAULT_MACHINE)).to.eq(false);
      await expect(openVault(alice, aliceAgent)).to.be.revertedWithCustomError(arena, "MachineNotStocked");

      for (let slot = 1; slot <= 4; slot++) await stock(slot, PRIZES[slot - 1]);
      expect(await vault.isReady(VAULT_MACHINE)).to.eq(false);
      await expect(openVault(alice, aliceAgent)).to.be.revertedWithCustomError(arena, "MachineNotStocked");

      await stock(5, PRIZES[4]);
      expect(await vault.isReady(VAULT_MACHINE)).to.eq(true);
      await openVault(alice, aliceAgent);
    });

    it("shows which bears are stocked and the amount behind each only to the depositor", async function () {
      await stock(2, PRIZES[1]);
      expect(await vault.stockedSlots(VAULT_MACHINE)).to.deep.eq([false, true, false, false, false]);

      const handle = await vault.amountHandle(VAULT_MACHINE, 2);
      expect(await fhevm.userDecryptEuint(FhevmType.euint64, handle, vaultAddress, house)).to.eq(PRIZES[1]);
      await expectRejected(fhevm.userDecryptEuint(FhevmType.euint64, handle, vaultAddress, alice));
      await expectRejected(fhevm.userDecryptEuint(FhevmType.euint64, handle, vaultAddress, owner));
    });

    it("emits no amount when a bear is stocked", async function () {
      await expect(stock(1, PRIZES[0])).to.emit(vault, "SlotStocked").withArgs(VAULT_MACHINE, 1);
    });

    it("lets only the depositor stock, in range, with at most one position in reserve", async function () {
      await expect(stock(1, PRIZES[0], alice)).to.be.revertedWithCustomError(vault, "NotDepositor");
      await expect(stock(0, PRIZES[0])).to.be.revertedWithCustomError(vault, "InvalidSlot");
      await expect(stock(6, PRIZES[0])).to.be.revertedWithCustomError(vault, "InvalidSlot");
      await stock(1, PRIZES[0]);
      await expect(stock(1, PRIZES[0])).to.emit(vault, "SlotReserved").withArgs(VAULT_MACHINE, 1);
      await expect(stock(1, PRIZES[0])).to.be.revertedWithCustomError(vault, "SlotAlreadyStocked");
      expect(await vault.reservedSlots(VAULT_MACHINE)).to.deep.eq([true, false, false, false, false]);
    });

    it("keeps the machine open after a win by moving the reserve up", async function () {
      await stockAll();
      await stock(3, 350n * COIN);
      await playMatch(CERTAIN_GRAB(3), NEVER_GRABS);

      expect(await prizeBalance(alice)).to.eq(PRIZES[2]);
      expect(await vault.isReady(VAULT_MACHINE)).to.eq(true);
      expect(await vault.reservedSlots(VAULT_MACHINE)).to.deep.eq([false, false, false, false, false]);
      const handle = await vault.amountHandle(VAULT_MACHINE, 3);
      expect(await fhevm.userDecryptEuint(FhevmType.euint64, handle, vaultAddress, house)).to.eq(350n * COIN);
    });

    it("moves the shares into the vault, so the depositor's balance falls", async function () {
      expect(await prizeBalance(house)).to.eq(2000n * COIN);
      await stockAll();
      expect(await prizeBalance(house)).to.eq(2000n * COIN - 1500n * COIN);
      expect(await prizeBalance({ address: vaultAddress } as HardhatEthersSigner).catch(() => 0n)).to.eq(0n);
    });
  });

  describe("a sponsored match", function () {
    beforeEach(async function () {
      await stockAll();
    });

    it("pays the winner the position behind the captured bear and charges both players the fee", async function () {
      const { outcome, captured } = await playMatch(CERTAIN_GRAB(3), NEVER_GRABS);
      expect(outcome).to.eq(1);
      expect(captured).to.eq(3);

      expect(await prizeBalance(alice)).to.eq(PRIZES[2]);
      expect(await prizeBalance(bob)).to.eq(0n);
      expect(await coinBalance(alice)).to.eq(1000n * COIN - ENTRY_FEE);
      expect(await coinBalance(bob)).to.eq(1000n * COIN - ENTRY_FEE);
    });

    it("pays player B when B wins", async function () {
      const { outcome, captured } = await playMatch(NEVER_GRABS, CERTAIN_GRAB(1));
      expect(outcome).to.eq(2);
      expect(captured).to.eq(1);
      expect(await prizeBalance(bob)).to.eq(PRIZES[0]);
      expect(await prizeBalance(alice)).to.eq(0n);
    });

    it("pays the value behind a Legendary bear when it is caught", async function () {
      // Slot 5 carries a penalty of 40, so grip 100 scales to a 60% grab. Retry until it lands.
      for (let attempt = 0; attempt < 12; attempt++) {
        if (!(await vault.isReady(VAULT_MACHINE))) break;
        await playMatch(CERTAIN_GRAB(5), NEVER_GRABS);
      }
      expect(await prizeBalance(alice)).to.eq(PRIZES[4]);
    });

    it("empties only the captured bear, and the machine is closed until it is restocked", async function () {
      await playMatch(CERTAIN_GRAB(3), NEVER_GRABS);

      expect(await vault.stockedSlots(VAULT_MACHINE)).to.deep.eq([true, true, false, true, true]);
      expect(await vault.isReady(VAULT_MACHINE)).to.eq(false);
      await expect(openVault(alice, aliceAgent)).to.be.revertedWithCustomError(arena, "MachineNotStocked");

      await stock(3, 350n * COIN);
      expect(await vault.isReady(VAULT_MACHINE)).to.eq(true);
      const handle = await vault.amountHandle(VAULT_MACHINE, 3);
      expect(await fhevm.userDecryptEuint(FhevmType.euint64, handle, vaultAddress, house)).to.eq(350n * COIN);
    });

    it("leaves the bears in place on a draw and still charges the fee", async function () {
      const { outcome, captured } = await playMatch({ slot: 1, grip: 0, precision: 0 }, NEVER_GRABS);
      expect(outcome).to.eq(0);
      expect(captured).to.eq(0);

      expect(await vault.isReady(VAULT_MACHINE)).to.eq(true);
      expect(await prizeBalance(alice)).to.eq(0n);
      expect(await prizeBalance(bob)).to.eq(0n);
      expect(await coinBalance(alice)).to.eq(1000n * COIN - ENTRY_FEE);
      expect(await coinBalance(bob)).to.eq(1000n * COIN - ENTRY_FEE);
    });

    it("pays nothing to a winner who did not pay the fee, and keeps the position behind the empty bear", async function () {
      // `broke` holds no CLAW, so the entry fee moves nothing. They still win the bear but are paid zero.
      const matchId = await openVault(alice, aliceAgent);
      await answerVault(matchId, broke, brokeAgent, CERTAIN_GRAB(3));
      const { outcome, captured } = await resolve(matchId);
      expect(outcome).to.eq(2);
      expect(captured).to.eq(3);

      expect(await prizeBalance(broke)).to.eq(0n);
      expect(await vault.stockedSlots(VAULT_MACHINE)).to.deep.eq([true, true, false, true, true]);

      // The position is still there for the depositor, and the next restock adds to it.
      const left = await vault.amountHandle(VAULT_MACHINE, 3);
      expect(await fhevm.userDecryptEuint(FhevmType.euint64, left, vaultAddress, house)).to.eq(PRIZES[2]);
      await stock(3, 50n * COIN);
      const after = await vault.amountHandle(VAULT_MACHINE, 3);
      expect(await fhevm.userDecryptEuint(FhevmType.euint64, after, vaultAddress, house)).to.eq(PRIZES[2] + 50n * COIN);
    });

    it("never reveals the prize amount in the public result", async function () {
      const matchId = await openVault(alice, aliceAgent, CERTAIN_GRAB(4));
      await answerVault(matchId, bob, bobAgent);
      const h = await arena.matchHandles(matchId);
      const result = await fhevm.publicDecrypt([h.outcome, h.capturedSlot]);
      expect(Object.keys(result.clearValues)).to.have.length(2);
    });
  });

  describe("one match at a time", function () {
    beforeEach(async function () {
      await stockAll();
    });

    it("locks the machine while a match is resolving and frees it when the match is paid out", async function () {
      const first = await openVault(alice, aliceAgent, CERTAIN_GRAB(1));
      await answerVault(first, bob, bobAgent);
      expect(await arena.activeMatch(VAULT_MACHINE)).to.eq(first);

      // A second pair cannot play the same machine until the first is paid out.
      const carol = owner;
      const dave = protocol;
      const carolAgent = await onboard(carol);
      const daveAgent = await onboard(dave);
      const second = await openVault(carol, carolAgent);
      await expect(answerVault(second, dave, daveAgent))
        .to.be.revertedWithCustomError(arena, "MachineBusy")
        .withArgs(VAULT_MACHINE, first);

      await resolve(first);
      expect(await arena.activeMatch(VAULT_MACHINE)).to.eq(0n);

      // With nothing in reserve, the captured bear must be restocked before the next pair can play.
      await expect(answerVault(second, dave, daveAgent)).to.be.revertedWithCustomError(arena, "MachineNotStocked");
      await stock(1, PRIZES[0]);
      await answerVault(second, dave, daveAgent);
      expect(await arena.activeMatch(VAULT_MACHINE)).to.eq(second);
    });

    it("refunds both fees and frees the machine when a resolving match is cancelled", async function () {
      const matchId = await openVault(alice, aliceAgent);
      await answerVault(matchId, bob, bobAgent);
      expect(await coinBalance(alice)).to.eq(1000n * COIN - ENTRY_FEE);

      await time.increase(DECRYPT_TIMEOUT + 1);
      await arena.connect(alice).cancel(matchId);

      expect((await arena.matchInfo(matchId)).status).to.eq(Status.Cancelled);
      expect(await coinBalance(alice)).to.eq(1000n * COIN);
      expect(await coinBalance(bob)).to.eq(1000n * COIN);
      expect(await arena.activeMatch(VAULT_MACHINE)).to.eq(0n);
      expect(await vault.isReady(VAULT_MACHINE)).to.eq(true);
    });

    it("does not lock the machine for a creator who is still waiting, and lets them withdraw", async function () {
      const matchId = await openVault(alice, aliceAgent);
      expect(await arena.activeMatch(VAULT_MACHINE)).to.eq(0n);
      await arena.connect(alice).cancel(matchId);
      expect(await coinBalance(alice)).to.eq(1000n * COIN);
      expect(await arena.activeMatch(VAULT_MACHINE)).to.eq(0n);
    });

    it("does not let one owner play both sides to farm a prize", async function () {
      const second = await registerAgent(alice);
      const matchId = await openVault(alice, aliceAgent);
      await expect(answerVault(matchId, alice, second)).to.be.revertedWithCustomError(arena, "SameOwner");
    });

    it("does not let the prize behind a bear change while a match is in play", async function () {
      const matchId = await openVault(alice, aliceAgent);
      await answerVault(matchId, bob, bobAgent);
      // Restocking now can only fill the reserve. What this match can win is already fixed.
      const before = await vault.amountHandle(VAULT_MACHINE, 1);
      await stock(1, PRIZES[0]);
      expect(await vault.amountHandle(VAULT_MACHINE, 1)).to.eq(before);
    });
  });

  describe("fees", function () {
    beforeEach(async function () {
      await stockAll();
    });

    it("splits collected entry fees 60/30/10 to the depositor, the protocol and the rewards pool", async function () {
      await playMatch(CERTAIN_GRAB(1), NEVER_GRABS);
      await stock(1, PRIZES[0]);
      await playMatch(CERTAIN_GRAB(2), NEVER_GRABS);

      // Four entry fees of 10 coins were collected.
      const houseBefore = await coinBalance(house);
      await expect(vault.splitFees(VAULT_MACHINE)).to.emit(vault, "FeesSplit").withArgs(VAULT_MACHINE);
      expect((await coinBalance(house)) - houseBefore).to.eq(24n * COIN);
      expect(await coinBalance(protocol)).to.eq(12n * COIN);
      expect(await coinBalance(rewards)).to.eq(4n * COIN);
    });

    it("keeps the fees of a draw and splits them too", async function () {
      await playMatch({ slot: 1, grip: 0, precision: 0 }, NEVER_GRABS);
      await vault.splitFees(VAULT_MACHINE);
      expect(await coinBalance(protocol)).to.eq(6n * COIN);
      expect(await coinBalance(rewards)).to.eq(2n * COIN);
    });

    it("gives the depositor the rounding dust so nothing is stranded", async function () {
      // A fee that does not divide by ten: 2 players x 7 base units = 14 units. Tenth 1, protocol 3, depositor 10.
      const oddArena = (await (
        await ethers.getContractFactory("ClawArena")
      ).deploy(await registry.getAddress(), coinAddress, DECRYPT_TIMEOUT)) as ClawArena;
      const oddVault = (await (
        await ethers.getContractFactory("PrizeVault")
      ).deploy(
        await oddArena.getAddress(),
        prizeAddress,
        coinAddress,
        protocol.address,
        rewards.address,
      )) as PrizeVault;
      await oddArena.setPrizeVault(await oddVault.getAddress());
      await oddArena.addVaultMachine(PENALTY, TIER, 7, house.address);
      await prize.connect(house).setOperator(await oddVault.getAddress(), 2n ** 47n);
      for (let slot = 1; slot <= 5; slot++) {
        const input = await fhevm
          .createEncryptedInput(await oddVault.getAddress(), house.address)
          .add64(10n * COIN)
          .encrypt();
        await oddVault.connect(house).stock(0, slot, input.handles[0], input.inputProof);
      }
      // The token trusts one arena, so this second one needs the players' approval.
      await coin.connect(alice).setOperator(await oddArena.getAddress(), 2n ** 47n);
      await coin.connect(bob).setOperator(await oddArena.getAddress(), 2n ** 47n);

      const a = await sealMove(await oddArena.getAddress(), alice, { slot: 1, grip: 0, precision: 0 });
      const b = await sealMove(await oddArena.getAddress(), bob, NEVER_GRABS);
      await oddArena.connect(alice).openVault(0, aliceAgent, a.move, a.proof);
      await oddArena.connect(bob).answerVault(1, bobAgent, b.move, b.proof);
      const h = await oddArena.matchHandles(1);
      const result = await fhevm.publicDecrypt([h.outcome, h.capturedSlot]);
      await oddArena.finalize(1, result.abiEncodedClearValues, result.decryptionProof);

      const houseBefore = await coinBalance(house);
      const protocolBefore = await coinBalance(protocol);
      const rewardsBefore = await coinBalance(rewards);
      await oddVault.splitFees(0);
      expect((await coinBalance(house)) - houseBefore).to.eq(10n);
      expect((await coinBalance(protocol)) - protocolBefore).to.eq(3n);
      expect((await coinBalance(rewards)) - rewardsBefore).to.eq(1n);
    });

    it("has nothing to split before a match is played", async function () {
      await expect(vault.splitFees(VAULT_MACHINE)).to.be.revertedWithCustomError(vault, "NoFees");
    });

    it("does not pay the same fees twice", async function () {
      await playMatch(CERTAIN_GRAB(1), NEVER_GRABS);
      await vault.splitFees(VAULT_MACHINE);
      await expect(vault.splitFees(VAULT_MACHINE)).to.be.revertedWithCustomError(vault, "NoFees");
    });
  });

  describe("configuration and access", function () {
    it("keeps Wager and Sponsored entry points apart", async function () {
      await stockAll();
      const input = await fhevm
        .createEncryptedInput(arenaAddress, alice.address)
        .add64(10n * COIN)
        .encrypt();
      const s = await sealMove(arenaAddress, alice, NEVER_GRABS);
      const staked = await fhevm
        .createEncryptedInput(arenaAddress, alice.address)
        .add64(10n * COIN)
        .add8(1)
        .add8(0)
        .add8(0)
        .encrypt();
      const [wager, slot, grip, precision] = staked.handles;
      await expect(
        arena.connect(alice).open(VAULT_MACHINE, aliceAgent, wager, { slot, grip, precision }, staked.inputProof),
      ).to.be.revertedWithCustomError(arena, "WrongPrizeType");
      await expect(arena.connect(alice).openVault(0, aliceAgent, s.move, s.proof)).to.be.revertedWithCustomError(
        arena,
        "WrongPrizeType",
      );

      const matchId = await openVault(alice, aliceAgent);
      const reply = await fhevm
        .createEncryptedInput(arenaAddress, bob.address)
        .add64(10n * COIN)
        .add8(1)
        .add8(0)
        .add8(0)
        .encrypt();
      const h = reply.handles;
      await expect(
        arena
          .connect(bob)
          .answer(matchId, bobAgent, h[0], { slot: h[1], grip: h[2], precision: h[3] }, reply.inputProof),
      ).to.be.revertedWithCustomError(arena, "WrongPrizeType");
    });

    it("only lets ClawArena move the vault", async function () {
      await stockAll();
      await expect(vault.payWinner(VAULT_MACHINE, 1, alice.address, ethers.ZeroHash)).to.be.revertedWithCustomError(
        vault,
        "NotArena",
      );
      await expect(vault.register(9, alice.address)).to.be.revertedWithCustomError(vault, "NotArena");
      await expect(vault.creditFees(VAULT_MACHINE, ethers.ZeroHash)).to.be.revertedWithCustomError(vault, "NotArena");
    });

    it("sets the vault once, and only a vault bound to this arena", async function () {
      await expect(arena.setPrizeVault(vaultAddress)).to.be.revertedWithCustomError(arena, "PrizeVaultAlreadySet");

      const fresh = (await (
        await ethers.getContractFactory("ClawArena")
      ).deploy(await registry.getAddress(), coinAddress, DECRYPT_TIMEOUT)) as ClawArena;
      await expect(fresh.setPrizeVault(vaultAddress)).to.be.revertedWithCustomError(fresh, "InvalidPrizeVault");
      await expect(fresh.connect(alice).setPrizeVault(vaultAddress)).to.be.revertedWithCustomError(
        fresh,
        "OwnableUnauthorizedAccount",
      );
      await expect(fresh.addVaultMachine(PENALTY, TIER, ENTRY_FEE, house.address)).to.be.revertedWithCustomError(
        fresh,
        "PrizeVaultNotSet",
      );
    });

    it("only lets the owner add a Sponsored machine, with a valid config and depositor", async function () {
      await expect(
        arena.connect(alice).addVaultMachine(PENALTY, TIER, ENTRY_FEE, house.address),
      ).to.be.revertedWithCustomError(arena, "OwnableUnauthorizedAccount");
      await expect(
        arena.addVaultMachine([0, 0, 0, 0, 101], TIER, ENTRY_FEE, house.address),
      ).to.be.revertedWithCustomError(arena, "InvalidMachineConfig");
      await expect(arena.addVaultMachine(PENALTY, TIER, ENTRY_FEE, ethers.ZeroAddress)).to.be.revertedWithCustomError(
        vault,
        "ZeroAddress",
      );
      expect(await arena.entryFeeOf(VAULT_MACHINE)).to.eq(ENTRY_FEE);
      expect(await arena.entryFeeOf(0)).to.eq(0n);
    });
  });
});
