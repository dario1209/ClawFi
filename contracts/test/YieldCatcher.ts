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
const CASE = 10 * 60;
const LOCK = 30 * DAY;
const LOW = 1;
const MEDIUM = 2;
const HIGH = 3;
const Status = { None: 0, Arriving: 1, Open: 2, Closing: 3, Sold: 4, Left: 5 } as const;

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

  async function deployCatcher(batchSize: number) {
    catcher = (await (
      await ethers.getContractFactory("YieldCatcher")
    ).deploy(
      cusdcAddress,
      await usdc.getAddress(),
      treasury.address,
      CLAW_FEE,
      batchSize,
      REVEAL_TIMEOUT,
      CASE,
    )) as YieldCatcher;
    catcherAddress = await catcher.getAddress();
    await catcher.addPositionType(await adapter.getAddress());
    // A depositor needs only public dollars, for the listing fee.
    await usdc.connect(depositor).approve(catcherAddress, ethers.MaxUint256);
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
    const tx = await catcher
      .connect(player)
      .setClaw(risk, input.handles[0], input.handles[1], input.inputProof, ethers.MaxUint256);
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

  async function enter(player: HardhatEthersSigner, bearId: bigint, percent: number, locked: bigint) {
    const input = await fhevm
      .createEncryptedInput(catcherAddress, player.address)
      .add8(percent)
      .add64(locked)
      .encrypt();
    const tx = await catcher.connect(player).enterCase(bearId, input.handles[0], input.handles[1], input.inputProof);
    const receipt = (await tx.wait())!;
    return { id: await catcher.clawCount(), receipt };
  }

  /** Waits out a case and compares its claws. */
  async function close(bearId: bigint): Promise<ContractTransactionReceipt> {
    await time.increase(CASE);
    return (await (await catcher.closeCase(bearId)).wait())!;
  }

  /** Settles a bear's latest comparison, whichever kind it is. */
  async function settleBear(bearId: bigint) {
    const { matchId } = await catcher.bearOf(bearId);
    const { winner, clawIds } = await catcher.comparisonOf(matchId);
    const result = await fhevm.publicDecrypt([winner]);
    const index = Number(result.clearValues[winner as `0x${string}`]);
    const tx = await catcher.settle(matchId, result.abiEncodedClearValues, result.decryptionProof);
    return { clawId: index === 0 ? 0n : clawIds[index - 1], receipt: (await tx.wait())! };
  }

  async function drawer(player: HardhatEthersSigner, bearId: bigint, index: number): Promise<boolean> {
    await catcher.connect(player).openDrawer(bearId, index);
    const answer = await catcher.clueOf(bearId, player.address, index);
    return fhevm.userDecryptEbool(answer, catcherAddress, player);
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
    await usdc.mint(depositor.address, 1_000n * USDC);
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
      expect(await usdc.balanceOf(treasury.address)).to.eq(3n * CLAW_FEE + 2n * USDC);

      // The other two claws keep waiting with their money still locked.
      expect(await catcher.waitingClaws()).to.deep.eq([a.id, c.id]);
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

    it("opens a case when no waiting claw qualifies, and moves no money", async function () {
      await setClaw(alice, 60, 500n * USDC);
      const { bearId } = await deposit(65);
      const { matchId, result } = await decryptPending();
      await expect(catcher.settle(matchId, result.abiEncodedClearValues, result.decryptionProof))
        .to.emit(catcher, "Missed")
        .withArgs(matchId, bearId);
      expect((await catcher.bearOf(bearId)).status).to.eq(Status.Open);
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

    it("gives a tie to the older claw", async function () {
      const first = await setClaw(alice, 50, 500n * USDC);
      const older = await setClaw(bob, 80, 500n * USDC);
      await catcher.connect(alice).withdrawClaw(first.id);
      await setClaw(carol, 80, 500n * USDC);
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
      expect((await catcher.bearOf(1)).status).to.eq(Status.Open);
    });
  });

  describe("a case", function () {
    it("opens at once when no claw is waiting, and sells to the highest sealed claw", async function () {
      const { bearId, positionId } = await deposit(65);
      expect((await catcher.bearOf(bearId)).status).to.eq(Status.Open);
      await enter(alice, bearId, 70, 500n * USDC);
      const b = await enter(bob, bearId, 90, 500n * USDC);
      const c = await enter(carol, bearId, 40, 500n * USDC);
      expect(await catcher.caseClaws(bearId)).to.have.length(3);

      await close(bearId);
      expect((await settleBear(bearId)).clawId).to.eq(b.id);
      expect(await loans.ownerOf(positionId)).to.eq(bob.address);
      expect(await balance(bob)).to.eq(100_000n * USDC - 180n * USDC);
      expect(await balance(depositor)).to.eq(172n * USDC);

      // The others take their money back, which anyone may do for them. The winner cannot.
      await catcher.connect(carol).withdrawClaw(c.id);
      expect(await balance(carol)).to.eq(100_000n * USDC);
      await expect(catcher.connect(bob).withdrawClaw(b.id)).to.be.revertedWithCustomError(catcher, "ClawNotInMachine");
      await expect(catcher.withdrawClaw(c.id)).to.be.revertedWithCustomError(catcher, "ClawNotInMachine");
    });

    it("sends the bear home when nobody reaches the minimum", async function () {
      const { bearId, positionId } = await deposit(65);
      const a = await enter(alice, bearId, 60, 500n * USDC);
      await close(bearId);
      expect((await settleBear(bearId)).clawId).to.eq(0n);
      expect((await catcher.bearOf(bearId)).status).to.eq(Status.Left);
      expect(await loans.ownerOf(positionId)).to.eq(depositor.address);
      await catcher.withdrawClaw(a.id);
      expect(await balance(alice)).to.eq(100_000n * USDC);
    });

    it("sends the bear home when nobody comes", async function () {
      const { bearId, positionId } = await deposit(65);
      await close(bearId);
      expect((await catcher.bearOf(bearId)).status).to.eq(Status.Left);
      expect(await loans.ownerOf(positionId)).to.eq(depositor.address);
    });

    it("charges the listing, drawer and claw fees from the position's worth", async function () {
      // Worth 350: listing 3.50, a drawer 0.875, a case claw 1.75.
      const { bearId } = await deposit(65, 500n * USDC, 150n * USDC);
      expect(await usdc.balanceOf(treasury.address)).to.eq(3_500_000n);
      await catcher.connect(alice).openDrawer(bearId, 2);
      expect(await usdc.balanceOf(treasury.address)).to.eq(3_500_000n + 875_000n);
      expect(await catcher.caseClawFee(bearId)).to.eq(1_750_000n);
      await enter(alice, bearId, 70, 500n * USDC);
      expect(await usdc.balanceOf(treasury.address)).to.eq(3_500_000n + 875_000n + 1_750_000n);
      // A small position pays the flat claw fee.
      const small = await deposit(65);
      expect(await catcher.caseClawFee(small.bearId)).to.eq(CLAW_FEE);
    });

    it("tells each drawer's opener, and only them, whether the minimum is in its range", async function () {
      const { bearId } = await deposit(65);
      expect([
        await drawer(alice, bearId, 0),
        await drawer(alice, bearId, 1),
        await drawer(alice, bearId, 2),
        await drawer(alice, bearId, 3),
      ]).to.deep.eq([false, false, true, false]);
      const answer = await catcher.clueOf(bearId, alice.address, 2);
      for (const other of [bob, depositor, owner]) {
        await expectRejected(fhevm.userDecryptEbool(answer, catcherAddress, other));
      }
      await expect(catcher.connect(alice).openDrawer(bearId, 2)).to.be.revertedWithCustomError(
        catcher,
        "DrawerAlreadyOpen",
      );
      await expect(catcher.connect(alice).openDrawer(bearId, 4)).to.be.revertedWithCustomError(
        catcher,
        "UnknownDrawer",
      );
    });

    it("puts each edge of a range in exactly one drawer", async function () {
      for (const [minimum, expected] of [
        [0, 0],
        [25, 0],
        [26, 1],
        [50, 1],
        [51, 2],
        [75, 2],
        [76, 3],
        [255, 3],
      ]) {
        const { bearId } = await deposit(minimum);
        const answers = [];
        for (let i = 0; i < 4; i++) answers.push(await drawer(alice, bearId, i));
        expect(
          answers.map((yes, i) => (yes ? i : -1)).filter((i) => i >= 0),
          `minimum ${minimum}`,
        ).to.deep.eq([expected]);
        await close(bearId);
      }
    });

    it("takes nothing once its time is up, and cannot be closed before", async function () {
      const { bearId } = await deposit(65);
      await expect(catcher.closeCase(bearId)).to.be.revertedWithCustomError(catcher, "CaseStillOpen");
      await time.increase(CASE);
      await expect(enter(alice, bearId, 90, 500n * USDC)).to.be.revertedWithCustomError(catcher, "CaseNotOpen");
      await expect(catcher.connect(alice).openDrawer(bearId, 0)).to.be.revertedWithCustomError(catcher, "CaseNotOpen");
    });
  });

  describe("playing the cheater", function () {
    it("gives many wallets no way to creep up on the minimum", async function () {
      const { bearId } = await deposit(65);
      await enter(alice, bearId, 64, 500n * USDC);
      await enter(bob, bearId, 65, 500n * USDC);
      const c = await enter(carol, bearId, 80, 500n * USDC);
      // Nothing is answered while the case is open: there is no comparison to read.
      expect((await catcher.bearOf(bearId)).matchId).to.eq(0n);
      await close(bearId);
      // All at once, so the highest of the cheater's own claws is the price they pay.
      expect((await settleBear(bearId)).clawId).to.eq(c.id);
    });

    it("allows one claw per player in a case", async function () {
      const { bearId } = await deposit(65);
      await enter(alice, bearId, 40, 500n * USDC);
      await expect(enter(alice, bearId, 90, 500n * USDC)).to.be.revertedWithCustomError(catcher, "AlreadyEntered");
    });

    it("does not let a claw be pulled out of an open or closing case", async function () {
      const { bearId } = await deposit(65);
      const a = await enter(alice, bearId, 90, 500n * USDC);
      await expect(catcher.connect(alice).withdrawClaw(a.id)).to.be.revertedWithCustomError(catcher, "ClawBusy");
      await time.increase(DAY); // expiry does not free it either
      await expect(catcher.connect(alice).withdrawClaw(a.id)).to.be.revertedWithCustomError(catcher, "ClawBusy");
      await catcher.closeCase(bearId);
      await expect(catcher.connect(alice).withdrawClaw(a.id)).to.be.revertedWithCustomError(catcher, "ClawBusy");
    });

    it("does not let an empty wallet win, or push out a paying claw", async function () {
      const { bearId } = await deposit(65);
      await enter(alice, bearId, 100, 200_000n * USDC); // more than Alice holds, so nothing moves
      const b = await enter(bob, bearId, 70, 500n * USDC);
      await close(bearId);
      expect((await settleBear(bearId)).clawId).to.eq(b.id);
    });

    it("keeps the depositor out of their own case", async function () {
      await fund(depositor);
      const { bearId } = await deposit(65);
      await expect(enter(depositor, bearId, 90, 500n * USDC)).to.be.revertedWithCustomError(catcher, "OwnBear");
      await expect(catcher.connect(depositor).openDrawer(bearId, 0)).to.be.revertedWithCustomError(catcher, "OwnBear");
    });

    it("keeps an unsold position away for a day, under any type, so no claw meets it twice", async function () {
      await setClaw(alice, 60, 500n * USDC);
      const { bearId, positionId } = await deposit(90);
      await settle();
      await close(bearId);
      await catcher.addPositionType(await adapter.getAddress());
      await loans.connect(depositor).approve(catcherAddress, positionId);
      await expect(depositLoan(positionId, 50)).to.be.revertedWithCustomError(catcher, "TooSoon");
      const input = await fhevm.createEncryptedInput(catcherAddress, depositor.address).add8(50).encrypt();
      await expect(
        catcher.connect(depositor).deposit(1, positionId, input.handles[0], input.inputProof),
      ).to.be.revertedWithCustomError(catcher, "TooSoon");

      await time.increase(DAY);
      await depositLoan(positionId, 50);
      expect(await catcher.pendingMatch()).to.eq(0n); // the old claw has expired
    });

    it("makes filling all five places cost a fee each", async function () {
      for (let i = 0; i < 5; i++) await deposit(100);
      expect(await usdc.balanceOf(treasury.address)).to.eq(5n * 2n * USDC);
    });

    it("cannot settle an old comparison a second time", async function () {
      await setClaw(alice, 60, 500n * USDC);
      const { bearId } = await deposit(65);
      const { result } = await decryptPending();
      await catcher.settle(1, result.abiEncodedClearValues, result.decryptionProof);
      const again = () => catcher.settle(1, result.abiEncodedClearValues, result.decryptionProof);
      await expect(again()).to.be.revertedWithCustomError(catcher, "NotPending");
      await enter(bob, bearId, 90, 500n * USDC);
      await close(bearId);
      await expect(again()).to.be.revertedWithCustomError(catcher, "NotPending");
      await expect(catcher.cancelComparison(1)).to.be.revertedWithCustomError(catcher, "NotPending");
    });

    it("shuts nobody out: a case takes any number of claws and compares them in batches", async function () {
      await deployCatcher(2);
      for (const player of [alice, bob, carol]) await fund(player);
      const { bearId } = await deposit(65);
      const squatters = (await ethers.getSigners()).slice(6, 10);
      for (const player of squatters) {
        await fund(player);
        await enter(player, bearId, 66, 500n * USDC);
      }
      const late = await enter(alice, bearId, 90, 500n * USDC);
      expect(await catcher.caseClaws(bearId)).to.have.length(5);

      await close(bearId);
      // Part way through there is nothing to decrypt or settle, and no claw can leave.
      const { matchId } = await catcher.bearOf(bearId);
      const part = await catcher.comparisonOf(matchId);
      expect(part.deadline).to.eq(0n);
      await expectRejected(fhevm.publicDecrypt([part.winner]));
      await expect(catcher.settle(matchId, "0x", "0x")).to.be.revertedWithCustomError(catcher, "NotPending");
      await expect(catcher.cancelComparison(matchId)).to.be.revertedWithCustomError(catcher, "NotPending");
      await expect(catcher.connect(alice).withdrawClaw(late.id)).to.be.revertedWithCustomError(catcher, "ClawBusy");

      await catcher.closeCase(bearId);
      await catcher.closeCase(bearId);
      await expect(catcher.closeCase(bearId)).to.be.revertedWithCustomError(catcher, "CaseNotOpen");
      expect((await settleBear(bearId)).clawId).to.eq(late.id);
    });

    it("gives a tie across batches to the earlier claw", async function () {
      await deployCatcher(1);
      for (const player of [alice, bob]) await fund(player);
      const { bearId } = await deposit(65);
      const first = await enter(alice, bearId, 80, 500n * USDC);
      await enter(bob, bearId, 80, 500n * USDC);
      await close(bearId);
      await catcher.closeCase(bearId);
      expect((await settleBear(bearId)).clawId).to.eq(first.id);
    });
  });

  describe("claws", function () {
    it("charges the public fee, and refuses a claw that cannot pay it", async function () {
      await setClaw(alice, 70, 500n * USDC);
      expect(await usdc.balanceOf(treasury.address)).to.eq(CLAW_FEE);
      await usdc.connect(bob).approve(catcherAddress, 0);
      await expect(setClaw(bob, 70, 500n * USDC)).to.be.revertedWithCustomError(usdc, "ERC20InsufficientAllowance");
      expect(await catcher.waitingClaws()).to.have.length(1);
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

    it("leaves expired claws off the rail, their money still theirs to take back", async function () {
      const a = await setClaw(alice, 70, 500n * USDC);
      await time.increase(DAY);
      const b = await setClaw(bob, 70, 500n * USDC);
      expect(await catcher.waitingClaws()).to.deep.eq([b.id]);
      await catcher.connect(carol).withdrawClaw(a.id);
      expect(await balance(alice)).to.eq(100_000n * USDC);
    });
  });

  describe("an unlimited rail", function () {
    /** Five squatters' claws, then an honest, higher one, on a machine that compares two at a time. */
    async function crowd() {
      await deployCatcher(2);
      for (const player of [alice, bob]) await fund(player);
      const squatters = [];
      for (let i = 0; i < 5; i++) squatters.push((await setClaw(alice, 66, 500n * USDC)).id);
      const honest = await setClaw(bob, 80, 500n * USDC);
      return { squatters, honest: honest.id };
    }

    async function finishArrival(bearId: bigint): Promise<number> {
      let calls = 0;
      while ((await catcher.comparisonOf((await catcher.bearOf(bearId)).matchId)).deadline === 0n) {
        await catcher.continueArrival(bearId);
        calls++;
      }
      return calls;
    }

    it("shuts nobody out: the highest claw wins however many came first", async function () {
      const { honest } = await crowd();
      const { bearId } = await deposit(60);
      expect(await finishArrival(bearId)).to.eq(2);
      expect((await settleBear(bearId)).clawId).to.eq(honest);
      await expect(catcher.continueArrival(bearId)).to.be.revertedWithCustomError(catcher, "NotComparing");
    });

    it("reveals nothing and lets no claw out part way through", async function () {
      const { squatters, honest } = await crowd();
      const { bearId } = await deposit(60);
      const { matchId } = await catcher.bearOf(bearId);
      const part = await catcher.comparisonOf(matchId);
      expect(part.deadline).to.eq(0n);
      await expectRejected(fhevm.publicDecrypt([part.winner]));
      await expect(catcher.settle(matchId, "0x", "0x")).to.be.revertedWithCustomError(catcher, "NotPending");
      await expect(catcher.cancelComparison(matchId)).to.be.revertedWithCustomError(catcher, "NotPending");
      // Neither a claw already compared nor one still to come.
      await expect(catcher.connect(alice).withdrawClaw(squatters[0])).to.be.revertedWithCustomError(
        catcher,
        "ClawBusy",
      );
      await expect(catcher.connect(bob).withdrawClaw(honest)).to.be.revertedWithCustomError(catcher, "ClawBusy");
      await expect(deposit(60)).to.be.revertedWithCustomError(catcher, "Busy");
    });

    it("counts the claws waiting at arrival, and only those, however long the batches take", async function () {
      const { honest } = await crowd();
      const { bearId } = await deposit(60);
      const late = await setClaw(bob, 99, 500n * USDC);
      await time.increase(DAY); // every earlier claw has now expired
      await expect(catcher.connect(alice).withdrawClaw(honest)).to.be.revertedWithCustomError(catcher, "ClawBusy");
      await finishArrival(bearId);
      expect((await settleBear(bearId)).clawId).to.eq(honest);
      await catcher.connect(bob).withdrawClaw(late.id);
    });

    it("opens a case when nothing on a crowded rail can take the bear", async function () {
      await deployCatcher(2);
      await fund(alice);
      for (let i = 0; i < 5; i++) await setClaw(alice, 90, 500n * USDC, LOW);
      const { bearId } = await deposit(60); // high risk, which none of them accept
      expect((await catcher.bearOf(bearId)).status).to.eq(Status.Open);
      expect(await catcher.pendingMatch()).to.eq(0n);
    });

    it("walks past claws that have left, a stretch at a time", async function () {
      await fund(alice);
      await usdc.mint(alice.address, 1_000n * USDC); // past 50 claws the fee rises
      for (let i = 0; i < 105; i++) {
        const { id } = await setClaw(alice, 70, 1n);
        await catcher.connect(alice).withdrawClaw(id);
      }
      const last = await setClaw(alice, 70, 500n * USDC);
      const { bearId } = await deposit(60);
      expect((await catcher.bearOf(bearId)).status).to.eq(Status.Arriving);
      expect(await finishArrival(bearId)).to.eq(1);
      expect((await settleBear(bearId)).clawId).to.eq(last.id);
    });
  });

  describe("the bonding curve", function () {
    /** A flooder with plenty of public dollars for fees. */
    async function flooder() {
      await fund(alice);
      await usdc.mint(alice.address, 10_000n * USDC);
    }

    /** Hangs claws until `count` have been hung. They lock next to nothing, as a flood would. */
    async function flood(count: number) {
      for (let i = Number(await catcher.clawCount()); i < count; i++) await setClaw(alice, 70, 1n);
    }

    async function paid(): Promise<bigint> {
      const before = await usdc.balanceOf(treasury.address);
      await setClaw(alice, 70, 1n);
      return (await usdc.balanceOf(treasury.address)) - before;
    }

    it("stays flat for 50 claws and then rises by a tenth of the fee each", async function () {
      await flooder();
      await flood(49);
      expect(await catcher.nextClawFee()).to.eq(CLAW_FEE);
      expect(await paid()).to.eq(CLAW_FEE); // the 50th
      expect(await paid()).to.eq(1_100_000n); // the 51st
      await flood(99);
      expect(await paid()).to.eq(6n * USDC); // the 100th
      // 228 USDC for the hundred, where a flat fee would have been 100.
      expect(await usdc.balanceOf(treasury.address)).to.eq(227_500_000n);
    });

    it("does not come down when claws are taken out, and resets after a day", async function () {
      await flooder();
      await flood(120);
      const high = await catcher.nextClawFee();
      for (let id = 1; id <= 120; id++) await catcher.connect(alice).withdrawClaw(id);
      expect(await catcher.nextClawFee()).to.eq(high);
      await time.increase(DAY);
      expect(await catcher.nextClawFee()).to.eq(CLAW_FEE);
      expect(await paid()).to.eq(CLAW_FEE);
    });

    it("refuses a claw rather than charge more than the player allowed", async function () {
      await flooder();
      await flood(50);
      const input = await fhevm.createEncryptedInput(catcherAddress, alice.address).add8(70).add64(1n).encrypt();
      await expect(catcher.connect(alice).setClaw(HIGH, input.handles[0], input.handles[1], input.inputProof, CLAW_FEE))
        .to.be.revertedWithCustomError(catcher, "FeeAboveLimit")
        .withArgs(1_100_000n);
    });
  });

  describe("bears", function () {
    it("holds five, one per color", async function () {
      for (let i = 0; i < 5; i++) await deposit(65);
      const ids = await catcher.waitingBears();
      expect(ids).to.deep.eq([1n, 2n, 3n, 4n, 5n]);
      await expect(deposit(65)).to.be.revertedWithCustomError(catcher, "NoFreeColor");
      await close(3n);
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

    it("sends home a position that can no longer be sold, without comparing", async function () {
      const { bearId, positionId } = await deposit(65);
      await enter(alice, bearId, 90, 500n * USDC);
      await loans.setPrice(870_000n); // below the liquidation price
      await close(bearId);
      expect((await catcher.bearOf(bearId)).matchId).to.eq(0n);
      expect(await loans.ownerOf(positionId)).to.eq(depositor.address);
    });
  });

  describe("while a comparison is waiting", function () {
    it("holds the compared claws still, and starts no second arrival comparison", async function () {
      const a = await setClaw(alice, 70, 500n * USDC);
      const { bearId } = await deposit(65);
      await time.increase(DAY); // even expiry does not free a claw that is being compared

      await expect(catcher.connect(alice).withdrawClaw(a.id)).to.be.revertedWithCustomError(catcher, "ClawBusy");
      await expect(deposit(65)).to.be.revertedWithCustomError(catcher, "Busy");
      await expect(catcher.closeCase(bearId)).to.be.revertedWithCustomError(catcher, "CaseNotOpen");
      await setClaw(bob, 90, 500n * USDC); // a new claw can still be hung

      expect((await settle()).clawId).to.eq(a.id);
    });

    it("lets a case close while an arrival is being compared", async function () {
      const first = await deposit(65);
      await enter(bob, first.bearId, 80, 500n * USDC);
      await setClaw(alice, 70, 500n * USDC);
      const second = await deposit(65);
      await close(first.bearId);
      await settleBear(first.bearId);
      expect(await catcher.pendingMatch()).to.eq((await catcher.bearOf(second.bearId)).matchId);
      await settle();
      expect((await catcher.bearOf(second.bearId)).status).to.eq(Status.Sold);
    });

    it("can be cancelled once overdue, which sends the bear home and frees the claws", async function () {
      const a = await setClaw(alice, 70, 500n * USDC);
      const { bearId, positionId } = await deposit(65);
      await expect(catcher.cancelComparison(1)).to.be.revertedWithCustomError(catcher, "TooEarly");
      await time.increase(REVEAL_TIMEOUT);
      await catcher.connect(bob).cancelComparison(1);
      expect((await catcher.bearOf(bearId)).status).to.eq(Status.Left);
      expect(await loans.ownerOf(positionId)).to.eq(depositor.address);
      await catcher.connect(alice).withdrawClaw(a.id);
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

    it("measures a case with ten claws: a drawer, an entry, the close and the sale", async function () {
      await fund(alice);
      const players = (await ethers.getSigners()).slice(6, 16);
      for (const player of players) await fund(player);
      const { bearId } = await deposit(40);
      cost("open a drawer", (await (await catcher.connect(alice).openDrawer(bearId, 1)).wait())!);
      let entry: ContractTransactionReceipt;
      for (let i = 0; i < 10; i++) entry = (await enter(players[i], bearId, 50 + i, 500n * USDC)).receipt;
      cost("enter a case", entry!);
      cost("close and compare a batch of 10", await close(bearId));
      cost("settle", (await settleBear(bearId)).receipt);
      const claws = await catcher.caseClaws(bearId);
      cost("return a losing claw's money", (await (await catcher.withdrawClaw(claws[0])).wait())!);
    });

    it("measures a later batch of an arrival", async function () {
      await fund(alice);
      for (let i = 0; i < 25; i++) await setClaw(alice, 50 + i, 500n * USDC);
      const { bearId, receipt } = await deposit(40);
      cost("deposit and compare the first 10", receipt);
      for (const label of ["the next 10", "the last 5"]) {
        cost(`compare ${label}`, (await (await catcher.continueArrival(bearId)).wait())!);
      }
      cost("settle", (await settleBear(bearId)).receipt);
    });

    it("cannot be deployed with a larger batch than was measured", async function () {
      await expect(deployCatcher(21)).to.be.revertedWithCustomError(catcher, "InvalidSettings");
    });
  });
});
