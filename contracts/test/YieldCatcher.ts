import { FhevmType } from "@fhevm/hardhat-plugin";
import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { time } from "@nomicfoundation/hardhat-network-helpers";
import { expect } from "chai";
import { ContractTransactionReceipt } from "ethers";
import { ethers, fhevm } from "hardhat";

import { MockToken, MockYieldAsset, PrizeShares, TestLoan, TestLoanAdapter, YieldCatcher } from "../types";

const USDC = 1_000_000n; // 6 decimals
const CLAW_FEE = 1n * USDC;
const REVEAL_TIMEOUT = 30 * 60;
const DAY = 24 * 3600;
const LOCK = 30 * DAY;
const LOW = 1;
const MEDIUM = 2;
const HIGH = 3;
const Status = { None: 0, Waiting: 1, Sold: 2, Left: 3 } as const;

async function expectRejected(promise: Promise<unknown>) {
  let rejected = false;
  try {
    await promise;
  } catch {
    rejected = true;
  }
  expect(rejected, "expected the promise to reject").to.eq(true);
}

describe("YieldCatcher", function () {
  let owner: HardhatEthersSigner;
  let treasury: HardhatEthersSigner;
  let depositor: HardhatEthersSigner;
  let alice: HardhatEthersSigner;
  let bob: HardhatEthersSigner;
  let carol: HardhatEthersSigner;

  let usdc: MockToken;
  let cusdc: PrizeShares;
  let asset: MockYieldAsset;
  let loans: TestLoan;
  let adapter: TestLoanAdapter;
  let catcher: YieldCatcher;
  let cusdcAddress: string;
  let catcherAddress: string;

  async function deployCatcher(clawSlots: number) {
    catcher = (await (
      await ethers.getContractFactory("YieldCatcher")
    ).deploy(
      cusdcAddress,
      await usdc.getAddress(),
      treasury.address,
      CLAW_FEE,
      clawSlots,
      REVEAL_TIMEOUT,
    )) as YieldCatcher;
    catcherAddress = await catcher.getAddress();
    await catcher.addPositionType(await adapter.getAddress());
  }

  /** Public test dollars for fees, confidential ones to lock, and the two permissions a player gives once. */
  async function fund(player: HardhatEthersSigner, amount = 100_000n * USDC) {
    await usdc.mint(player.address, amount + 100n * USDC);
    await usdc.connect(player).approve(cusdcAddress, amount);
    await cusdc.connect(player).wrap(player.address, amount);
    await cusdc.connect(player).setOperator(catcherAddress, 2n ** 47n);
    await usdc.connect(player).approve(catcherAddress, ethers.MaxUint256);
  }

  async function setClaw(player: HardhatEthersSigner, percent: number, locked: bigint, risk = HIGH) {
    const input = await fhevm
      .createEncryptedInput(catcherAddress, player.address)
      .add8(percent)
      .add64(locked)
      .encrypt();
    const tx = await catcher.connect(player).setClaw(risk, input.handles[0], input.handles[1], input.inputProof);
    const receipt = (await tx.wait())!;
    return { id: await catcher.clawCount(), receipt };
  }

  /** A loan of `collateral` with `debt` against it, approved for the machine. Defaults to the design's example. */
  async function openLoan(collateral = 1000n * USDC, debt = 800n * USDC, who = depositor): Promise<bigint> {
    await asset.mint(who.address, collateral);
    await asset.connect(who).approve(await loans.getAddress(), collateral);
    await loans.connect(who).open(collateral, debt, LOCK);
    const id = await loans.loanCount();
    await loans.connect(who).approve(catcherAddress, id);
    return id;
  }

  async function depositLoan(positionId: bigint, minimum: number, who = depositor) {
    const input = await fhevm.createEncryptedInput(catcherAddress, who.address).add8(minimum).encrypt();
    const tx = await catcher.connect(who).deposit(0, positionId, input.handles[0], input.inputProof);
    const receipt = (await tx.wait())!;
    return { bearId: await catcher.bearCount(), positionId, receipt };
  }

  async function deposit(minimum: number, collateral?: bigint, debt?: bigint, who = depositor) {
    return depositLoan(await openLoan(collateral, debt, who), minimum, who);
  }

  async function decryptPending() {
    const matchId = await catcher.pendingMatch();
    const { winner } = await catcher.comparisonOf(matchId);
    const result = await fhevm.publicDecrypt([winner]);
    return { matchId, winner: Number(result.clearValues[winner as `0x${string}`]), result };
  }

  /** Completes the pending comparison and returns the winning claw's id, or 0. */
  async function settle(): Promise<{ clawId: bigint; receipt: ContractTransactionReceipt }> {
    const { matchId, winner, result } = await decryptPending();
    const { clawIds } = await catcher.comparisonOf(matchId);
    const tx = await catcher.settle(matchId, result.abiEncodedClearValues, result.decryptionProof);
    return { clawId: winner === 0 ? 0n : clawIds[winner - 1], receipt: (await tx.wait())! };
  }

  async function balance(account: HardhatEthersSigner): Promise<bigint> {
    const handle = await cusdc.confidentialBalanceOf(account.address);
    if (handle === ethers.ZeroHash) return 0n;
    return fhevm.userDecryptEuint(FhevmType.euint64, handle, cusdcAddress, account);
  }

  before(async function () {
    [owner, treasury, depositor, alice, bob, carol] = await ethers.getSigners();
  });

  beforeEach(async function () {
    if (!fhevm.isMock) this.skip();
    usdc = (await (await ethers.getContractFactory("MockToken")).deploy("USDC", 6)) as MockToken;
    cusdc = (await (await ethers.getContractFactory("PrizeShares")).deploy(await usdc.getAddress())) as PrizeShares;
    cusdcAddress = await cusdc.getAddress();
    asset = (await (await ethers.getContractFactory("MockYieldAsset")).deploy()) as MockYieldAsset;
    loans = (await (
      await ethers.getContractFactory("TestLoan")
    ).deploy(await asset.getAddress(), await usdc.getAddress())) as TestLoan;
    adapter = (await (
      await ethers.getContractFactory("TestLoanAdapter")
    ).deploy(await loans.getAddress())) as TestLoanAdapter;
    await deployCatcher(10);
    for (const player of [alice, bob, carol]) await fund(player);
  });

  describe("a sale", function () {
    it("plays the design's example: the highest claw above the minimum catches, and pays its own price", async function () {
      const a = await setClaw(alice, 75, 500n * USDC);
      const b = await setClaw(bob, 85, 500n * USDC);
      const c = await setClaw(carol, 60, 500n * USDC);
      const { bearId, positionId } = await deposit(65);
      expect(await catcher.pendingMatch()).to.eq(1n);

      const { clawId } = await settle();
      expect(clawId).to.eq(b.id);
      expect(await loans.ownerOf(positionId)).to.eq(bob.address);
      expect((await catcher.bearOf(bearId)).status).to.eq(Status.Sold);
      expect(await catcher.waitingBears()).to.deep.eq([0n, 0n, 0n, 0n, 0n]);
      expect((await catcher.bearOf(bearId)).clawId).to.eq(b.id);
      expect((await catcher.bearOf(bearId)).worth).to.eq(200n * USDC);
      expect(await catcher.caughtBy(bob.address)).to.deep.eq([bearId]);
      expect(await catcher.depositsOf(depositor.address)).to.deep.eq([bearId]);
      expect(await catcher.clawsOf(alice.address)).to.deep.eq([a.id]);

      // Bob pays 85% of 200 and gets the rest of the 500 back. ClawFi takes 4% of 200.
      expect(await balance(bob)).to.eq(100_000n * USDC - 170n * USDC);
      expect(await balance(depositor)).to.eq(162n * USDC);
      expect(await balance(treasury)).to.eq(8n * USDC);
      expect(await usdc.balanceOf(treasury.address)).to.eq(3n * CLAW_FEE);

      // The other two claws keep waiting with their money still locked.
      const slots = await catcher.slots();
      expect(slots.slice(0, 3)).to.deep.eq([a.id, 0n, c.id]);
      expect(await balance(alice)).to.eq(100_000n * USDC - 500n * USDC);
    });

    it("lets the buyer patch up the position and collect it at a profit", async function () {
      await setClaw(bob, 85, 500n * USDC);
      const { positionId } = await deposit(65);
      await settle();

      await usdc.mint(bob.address, 800n * USDC);
      await usdc.connect(bob).approve(await loans.getAddress(), 800n * USDC);
      await loans.connect(bob).repay(positionId, 800n * USDC);
      await expect(loans.connect(bob).withdraw(positionId)).to.be.revertedWithCustomError(loans, "StillLocked");
      await time.increase(LOCK);
      await loans.connect(bob).withdraw(positionId);
      // Paid 170 and repaid 800 for 1,000 of collateral: 30 ahead.
      expect(await asset.balanceOf(bob.address)).to.eq(1000n * USDC);
    });

    it("shows the price only to the buyer and the depositor", async function () {
      await setClaw(alice, 85, 500n * USDC);
      const { bearId } = await deposit(65);
      await settle();
      const { price } = await catcher.bearOf(bearId);
      expect(await fhevm.userDecryptEuint(FhevmType.euint64, price, catcherAddress, alice)).to.eq(170n * USDC);
      expect(await fhevm.userDecryptEuint(FhevmType.euint64, price, catcherAddress, depositor)).to.eq(170n * USDC);
      await expectRejected(fhevm.userDecryptEuint(FhevmType.euint64, price, catcherAddress, bob));
      await expectRejected(fhevm.userDecryptEuint(FhevmType.euint64, price, catcherAddress, treasury));
    });

    it("keeps each percentage, amount and minimum readable only by its owner", async function () {
      const a = await setClaw(alice, 75, 500n * USDC);
      const { percent, money } = await catcher.clawOf(a.id);
      expect(await fhevm.userDecryptEuint(FhevmType.euint8, percent, catcherAddress, alice)).to.eq(75n);
      expect(await fhevm.userDecryptEuint(FhevmType.euint64, money, catcherAddress, alice)).to.eq(500n * USDC);
      for (const other of [bob, depositor, owner]) {
        await expectRejected(fhevm.userDecryptEuint(FhevmType.euint8, percent, catcherAddress, other));
        await expectRejected(fhevm.userDecryptEuint(FhevmType.euint64, money, catcherAddress, other));
      }
      const { bearId } = await deposit(90);
      const { minimum } = await catcher.bearOf(bearId);
      expect(await fhevm.userDecryptEuint(FhevmType.euint8, minimum, catcherAddress, depositor)).to.eq(90n);
      await expectRejected(fhevm.userDecryptEuint(FhevmType.euint8, minimum, catcherAddress, alice));
    });
  });

  describe("who catches", function () {
    it("passes over a higher claw that has not locked enough money", async function () {
      await setClaw(alice, 90, 179n * USDC); // 90% of 200 is 180
      const b = await setClaw(bob, 70, 140n * USDC); // exactly enough
      await deposit(65);
      expect((await settle()).clawId).to.eq(b.id);
    });

    it("counts only what actually moved, not what a claw claimed to lock", async function () {
      await setClaw(alice, 90, 200_000n * USDC); // more than Alice holds, so nothing moves
      const b = await setClaw(bob, 70, 200n * USDC);
      await deposit(65);
      expect((await settle()).clawId).to.eq(b.id);
    });

    it("leaves the bear waiting when nobody qualifies, and moves no money", async function () {
      await setClaw(alice, 60, 500n * USDC);
      const { bearId } = await deposit(65);
      const { matchId, result } = await decryptPending();
      await expect(catcher.settle(matchId, result.abiEncodedClearValues, result.decryptionProof))
        .to.emit(catcher, "Missed")
        .withArgs(matchId, bearId);
      expect((await catcher.bearOf(bearId)).status).to.eq(Status.Waiting);
      expect(await balance(depositor)).to.eq(0n);
      expect(await balance(treasury)).to.eq(0n);
    });

    it("never lets a percentage outside 4 to 100 catch, even with no minimum", async function () {
      for (const percent of [0, 3, 101, 255]) await setClaw(alice, percent, 500n * USDC);
      await deposit(0);
      expect((await settle()).clawId).to.eq(0n);
    });

    it("treats a minimum under 4 as 4", async function () {
      const a = await setClaw(alice, 4, 500n * USDC);
      await deposit(0);
      expect((await settle()).clawId).to.eq(a.id);
      expect(await balance(depositor)).to.eq(0n); // the whole price of 8 is ClawFi's 4%
      expect(await balance(treasury)).to.eq(8n * USDC);
    });

    it("gives a tie to the older claw, even when it hangs in a later slot", async function () {
      const first = await setClaw(alice, 50, 500n * USDC);
      const older = await setClaw(bob, 80, 500n * USDC);
      await catcher.connect(alice).withdrawClaw(first.id);
      await setClaw(carol, 80, 500n * USDC); // takes slot 1, ahead of the older claw
      await deposit(65);
      expect((await settle()).clawId).to.eq(older.id);
    });

    it("only compares claws that accept the position's risk", async function () {
      // 1,000 with 300 of debt can fall 67%: low. 500 of debt can fall 45%: medium. 800 can fall 12%: high.
      const cautious = await setClaw(alice, 95, 1000n * USDC, LOW);
      const middle = await setClaw(bob, 90, 1000n * USDC, MEDIUM);
      const bold = await setClaw(carol, 70, 1000n * USDC, HIGH);

      await deposit(10, 1000n * USDC, 800n * USDC);
      expect((await settle()).clawId).to.eq(bold.id);
      await deposit(10, 1000n * USDC, 500n * USDC);
      expect((await settle()).clawId).to.eq(middle.id);
      await deposit(10, 1000n * USDC, 300n * USDC);
      expect((await settle()).clawId).to.eq(cautious.id);
    });

    it("never compares a depositor's own claw with their bear", async function () {
      await fund(depositor);
      await setClaw(depositor, 100, 500n * USDC);
      const a = await setClaw(alice, 70, 500n * USDC);
      await deposit(65);
      expect((await settle()).clawId).to.eq(a.id);
    });

    it("cannot be reached by a position type added after a claw was set", async function () {
      await setClaw(alice, 90, 500n * USDC);
      await catcher.addPositionType(await adapter.getAddress());
      const positionId = await openLoan();
      const input = await fhevm.createEncryptedInput(catcherAddress, depositor.address).add8(10).encrypt();
      await catcher.connect(depositor).deposit(1, positionId, input.handles[0], input.inputProof);
      expect(await catcher.pendingMatch()).to.eq(0n);
      await expect(catcher.connect(alice).tryBear(1, 1)).to.be.revertedWithCustomError(catcher, "ClawCannotTake");
    });
  });

  describe("trying a waiting bear", function () {
    it("gives a claw set later one try", async function () {
      const { bearId } = await deposit(65);
      expect(await catcher.pendingMatch()).to.eq(0n); // no claws yet, so nothing to compare
      const a = await setClaw(alice, 70, 500n * USDC);
      await catcher.connect(alice).tryBear(bearId, a.id);
      expect((await settle()).clawId).to.eq(a.id);
    });

    it("allows one try per player per bear, however many claws they hang", async function () {
      const { bearId } = await deposit(65);
      const a = await setClaw(alice, 60, 500n * USDC);
      await catcher.connect(alice).tryBear(bearId, a.id);
      await settle();
      const again = await setClaw(alice, 90, 500n * USDC);
      await expect(catcher.connect(alice).tryBear(bearId, again.id)).to.be.revertedWithCustomError(
        catcher,
        "AlreadyTried",
      );
    });

    it("counts the comparison on arrival as that player's try", async function () {
      await setClaw(alice, 60, 500n * USDC);
      const { bearId } = await deposit(65);
      await settle();
      const again = await setClaw(alice, 90, 500n * USDC);
      await expect(catcher.connect(alice).tryBear(bearId, again.id)).to.be.revertedWithCustomError(
        catcher,
        "AlreadyTried",
      );
    });

    it("needs the caller's own live claw, and not their own bear", async function () {
      await fund(depositor);
      const { bearId } = await deposit(65);
      const mine = await setClaw(depositor, 90, 500n * USDC);
      const a = await setClaw(alice, 90, 500n * USDC);
      await expect(catcher.connect(depositor).tryBear(bearId, mine.id)).to.be.revertedWithCustomError(
        catcher,
        "OwnBear",
      );
      await expect(catcher.connect(bob).tryBear(bearId, a.id)).to.be.revertedWithCustomError(catcher, "NotClawOwner");
      await time.increase(DAY);
      await expect(catcher.connect(alice).tryBear(bearId, a.id)).to.be.revertedWithCustomError(
        catcher,
        "ClawNotInMachine",
      );
    });
  });

  describe("claws", function () {
    it("charges the public fee, and refuses a claw that cannot pay it", async function () {
      await setClaw(alice, 70, 500n * USDC);
      expect(await usdc.balanceOf(treasury.address)).to.eq(CLAW_FEE);
      await usdc.connect(bob).approve(catcherAddress, 0);
      await expect(setClaw(bob, 70, 500n * USDC)).to.be.revertedWithCustomError(usdc, "ERC20InsufficientAllowance");
      expect((await catcher.slots()).filter((id) => id !== 0n)).to.have.length(1);
    });

    it("returns the money on withdrawal, to the owner only until it expires", async function () {
      const a = await setClaw(alice, 70, 500n * USDC);
      await expect(catcher.connect(bob).withdrawClaw(a.id)).to.be.revertedWithCustomError(catcher, "NotClawOwner");
      await catcher.connect(alice).withdrawClaw(a.id);
      expect(await balance(alice)).to.eq(100_000n * USDC);
      await expect(catcher.connect(alice).withdrawClaw(a.id)).to.be.revertedWithCustomError(
        catcher,
        "ClawNotInMachine",
      );

      const b = await setClaw(alice, 70, 500n * USDC);
      await time.increase(DAY);
      await catcher.connect(bob).withdrawClaw(b.id);
      expect(await balance(alice)).to.eq(100_000n * USDC);
    });

    it("leaves expired claws out of a comparison", async function () {
      await setClaw(alice, 90, 500n * USDC);
      await time.increase(DAY);
      await deposit(65);
      expect(await catcher.pendingMatch()).to.eq(0n);
    });

    it("holds ten, and makes room by clearing an expired one and returning its money", async function () {
      const first = await setClaw(alice, 70, 500n * USDC);
      await time.increase(DAY / 2);
      for (let i = 0; i < 9; i++) await setClaw(bob, 70, 10n * USDC);
      await expect(setClaw(carol, 70, 10n * USDC)).to.be.revertedWithCustomError(catcher, "MachineFull");

      await time.increase(DAY / 2);
      const next = await setClaw(carol, 70, 10n * USDC);
      expect((await catcher.slots())[0]).to.eq(next.id);
      expect((await catcher.clawOf(first.id)).slot).to.eq(0n);
      expect(await balance(alice)).to.eq(100_000n * USDC);
    });
  });

  describe("bears", function () {
    it("holds five, one per color", async function () {
      for (let i = 0; i < 5; i++) await deposit(65);
      const ids = await catcher.waitingBears();
      expect(ids).to.deep.eq([1n, 2n, 3n, 4n, 5n]);
      await expect(deposit(65)).to.be.revertedWithCustomError(catcher, "NoFreeColor");
      await catcher.connect(depositor).withdrawBear(3);
      const { bearId } = await deposit(65);
      expect((await catcher.bearOf(bearId)).color).to.eq(2n);
    });

    it("refuses a position that can fall less than 10% before liquidation", async function () {
      // Liquidation is at 880 for 800 of debt. 977 of collateral has 9.9% of room, and 978 has 10.02%.
      await expect(deposit(65, 977n * USDC, 800n * USDC)).to.be.revertedWithCustomError(catcher, "PositionNotAccepted");
      await deposit(65, 978n * USDC, 800n * USDC);
    });

    it("refuses a type that is unknown or closed", async function () {
      await catcher.setPositionTypeOpen(0, false);
      await expect(deposit(65)).to.be.revertedWithCustomError(catcher, "UnknownPositionType");
      await expect(catcher.connect(alice).addPositionType(await adapter.getAddress())).to.be.revertedWithCustomError(
        catcher,
        "OwnableUnauthorizedAccount",
      );
    });

    it("returns a waiting position to its depositor, and to nobody else", async function () {
      const { bearId, positionId } = await deposit(65);
      await expect(catcher.connect(alice).withdrawBear(bearId)).to.be.revertedWithCustomError(catcher, "NotDepositor");
      await catcher.connect(depositor).withdrawBear(bearId);
      expect(await loans.ownerOf(positionId)).to.eq(depositor.address);
      expect((await catcher.bearOf(bearId)).status).to.eq(Status.Left);
    });

    it("lets anyone clear out a position that can no longer be sold, back to its depositor", async function () {
      const { bearId, positionId } = await deposit(65);
      await loans.setPrice(870_000n); // below the liquidation price
      await catcher.connect(alice).withdrawBear(bearId);
      expect(await loans.ownerOf(positionId)).to.eq(depositor.address);

      // Not yet liquidatable, but under the 10% the machine needs, so it cannot be sold either.
      await loans.setPrice(1_000_000n);
      const next = await deposit(65);
      await loans.setPrice(970_000n);
      await catcher.connect(alice).withdrawBear(next.bearId);
      expect(await loans.ownerOf(next.positionId)).to.eq(depositor.address);
    });
  });

  describe("while a comparison is waiting", function () {
    it("holds the compared claws and bear still, and starts no second comparison", async function () {
      const a = await setClaw(alice, 70, 500n * USDC);
      const { bearId } = await deposit(65);
      await time.increase(DAY); // even expiry does not free a claw that is being compared

      await expect(catcher.connect(alice).withdrawClaw(a.id)).to.be.revertedWithCustomError(catcher, "ClawBusy");
      await expect(catcher.connect(depositor).withdrawBear(bearId)).to.be.revertedWithCustomError(catcher, "Busy");
      await expect(deposit(65)).to.be.revertedWithCustomError(catcher, "Busy");
      const b = await setClaw(bob, 90, 500n * USDC); // a new claw can still be hung
      await expect(catcher.connect(bob).tryBear(bearId, b.id)).to.be.revertedWithCustomError(catcher, "Busy");

      expect((await settle()).clawId).to.eq(a.id);
    });

    it("can be cancelled by anyone once the result is overdue, and not before", async function () {
      const a = await setClaw(alice, 70, 500n * USDC);
      const { bearId } = await deposit(65);
      await expect(catcher.cancelComparison(1)).to.be.revertedWithCustomError(catcher, "TooEarly");
      await time.increase(REVEAL_TIMEOUT);
      await catcher.connect(bob).cancelComparison(1);
      await catcher.connect(alice).withdrawClaw(a.id);
      await catcher.connect(depositor).withdrawBear(bearId);
      await expect(catcher.settle(1, "0x", "0x")).to.be.revertedWithCustomError(catcher, "NotPending");
    });

    it("refuses a result the network did not sign", async function () {
      await setClaw(alice, 70, 500n * USDC);
      await setClaw(bob, 60, 500n * USDC);
      await deposit(65);
      const { matchId, result } = await decryptPending();
      const forged = ethers.AbiCoder.defaultAbiCoder().encode(["uint256"], [2]);
      await expectRejected(catcher.settle(matchId, forged, result.decryptionProof));
    });

    it("calls off the sale if the position became unsafe in between", async function () {
      await setClaw(alice, 70, 500n * USDC);
      const { bearId, positionId } = await deposit(65);
      await loans.setPrice(870_000n);
      const { matchId, result } = await decryptPending();
      await expect(catcher.settle(matchId, result.abiEncodedClearValues, result.decryptionProof))
        .to.emit(catcher, "SaleCalledOff")
        .withArgs(matchId, bearId);
      expect(await balance(depositor)).to.eq(0n);
      await catcher.connect(depositor).withdrawBear(bearId);
      expect(await loans.ownerOf(positionId)).to.eq(depositor.address);
    });
  });

  describe("compute cost", function () {
    const TX_LIMIT = 20_000_000;
    const DEPTH_LIMIT = 5_000_000;
    // The most gas one transaction may use since the Fusaka upgrade (EIP-7825).
    const GAS_LIMIT = 16_777_216;

    function cost(label: string, receipt: ContractTransactionReceipt) {
      const { globalHCU, maxHCUDepth } = fhevm.computeTransactionHCU(receipt);
      console.log(
        `        ${label}: ${globalHCU.toLocaleString("en-US")} compute units, ` +
          `depth ${maxHCUDepth.toLocaleString("en-US")}, ${receipt.gasUsed.toLocaleString("en-US")} gas`,
      );
      expect(globalHCU).to.be.lessThan(TX_LIMIT);
      expect(maxHCUDepth).to.be.lessThan(DEPTH_LIMIT);
      expect(Number(receipt.gasUsed)).to.be.lessThan(GAS_LIMIT);
      return globalHCU;
    }

    /** Fills every slot with a qualifying claw. The encrypted work is the same whatever the values are. */
    async function fill(count: number) {
      let last: ContractTransactionReceipt;
      for (let i = 0; i < count; i++) last = (await setClaw(alice, 50 + i, 500n * USDC)).receipt;
      return last!;
    }

    for (const count of [1, 10, 20]) {
      it(`compares ${count} claw(s) in the transaction that deposits a position`, async function () {
        await deployCatcher(count);
        await fund(alice);
        cost("set a claw", await fill(count));
        cost(`deposit and compare ${count}`, (await deposit(40)).receipt);
        const { clawId, receipt } = await settle();
        expect(clawId).to.eq(BigInt(count));
        cost("settle", receipt);
      });
    }

    it("measures a single try, and clearing an expired claw to set a new one", async function () {
      await deployCatcher(20);
      await fund(alice);
      await fund(bob);
      const { bearId } = await deposit(40);
      await fill(20);
      const last = await catcher.clawCount();
      await catcher.connect(alice).tryBear(bearId, last);
      await settle();
      await time.increase(DAY);
      cost("set a claw, clearing an expired one", (await setClaw(bob, 50, 500n * USDC)).receipt);
    });

    it("cannot be deployed with more slots than were measured", async function () {
      await expect(deployCatcher(21)).to.be.revertedWithCustomError(catcher, "InvalidSettings");
    });
  });
});
