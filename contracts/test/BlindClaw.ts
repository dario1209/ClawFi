import { FhevmType } from "@fhevm/hardhat-plugin";
import type { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { time } from "@nomicfoundation/hardhat-network-helpers";
import { expect } from "chai";
import { ethers, fhevm } from "hardhat";

import type { BlindClaw, MockToken, PrizeShares } from "../types";

const UNIT = 1_000_000n;
const ENTRY = 10n * UNIT;
const START = 1_000n * UNIT;
const TIMEOUT = 30 * 60;
const FOREVER = 2n ** 48n - 1n;

/** Grip on the orange, yellow, green, blue and pink bears. */
type Split = [number, number, number, number, number];
const EVEN: Split = [20, 20, 20, 20, 20];
const THREE: Split = [34, 33, 33, 0, 0];

describe("BlindClaw", function () {
  let claw: BlindClaw;
  let clawAddress: string;
  let money: PrizeShares[];
  let dollars: MockToken[];
  let alice: HardhatEthersSigner;
  let bob: HardhatEthersSigner;
  let carol: HardhatEthersSigner;
  let treasury: HardhatEthersSigner;

  beforeEach(async function () {
    if (!fhevm.isMock) this.skip();
    [, alice, bob, carol, treasury] = await ethers.getSigners();

    const MockTokenFactory = await ethers.getContractFactory("MockToken");
    const WrapperFactory = await ethers.getContractFactory("PrizeShares");
    dollars = [];
    money = [];
    for (const symbol of ["USDC", "ZAMA"]) {
      const token = await MockTokenFactory.deploy(symbol, 6);
      dollars.push(token);
      money.push(await WrapperFactory.deploy(token));
    }
    claw = await (
      await ethers.getContractFactory("BlindClaw")
    ).deploy(money, [ENTRY, 2n * ENTRY], treasury.address, TIMEOUT);
    clawAddress = await claw.getAddress();

    for (const player of [alice, bob, carol]) {
      for (const index of [0, 1]) await join(player, index, START);
    }
  });

  async function join(player: HardhatEthersSigner, index: number, amount: bigint) {
    await dollars[index].mint(player.address, amount);
    await dollars[index].connect(player).approve(money[index], amount);
    await money[index].connect(player).wrap(player.address, amount);
    await money[index].connect(player).setOperator(clawAddress, FOREVER);
  }

  async function balance(player: HardhatEthersSigner, index = 0): Promise<bigint> {
    const handle = await money[index].confidentialBalanceOf(player.address);
    if (handle === ethers.ZeroHash) return 0n;
    return fhevm.userDecryptEuint(FhevmType.euint64, handle, await money[index].getAddress(), player);
  }

  async function seal(player: HardhatEthersSigner, split: Split) {
    const input = fhevm.createEncryptedInput(clawAddress, player.address);
    for (const grip of split) input.add8(grip);
    const { handles, inputProof } = await input.encrypt();
    return { grip: handles as [Uint8Array, Uint8Array, Uint8Array, Uint8Array, Uint8Array], proof: inputProof };
  }

  async function open(player: HardhatEthersSigner, split: Split, token = 0) {
    const { grip, proof } = await seal(player, split);
    const receipt = await (await claw.connect(player).open(token, grip, proof)).wait();
    return { id: await claw.matchCount(), receipt: receipt! };
  }

  async function answer(player: HardhatEthersSigner, id: bigint, split: Split) {
    const { grip, proof } = await seal(player, split);
    return (await (await claw.connect(player).answer(id, grip, proof)).wait())!;
  }

  async function settle(id: bigint) {
    const [takenA, takenB] = await claw.takenHandles(id);
    const result = await fhevm.publicDecrypt([takenA, takenB]);
    await claw.finalize(id, result.abiEncodedClearValues, result.decryptionProof);
    const info = await claw.matchInfo(id);
    return { takenA: Number(info.takenA), takenB: Number(info.takenB) };
  }

  async function play(a: Split, b: Split, token = 0) {
    const { id } = await open(alice, a, token);
    await answer(bob, id, b);
    return { id, ...(await settle(id)) };
  }

  describe("a match", function () {
    it("gives each bear to the bigger grip, and the pot to whoever takes more, less the fee", async function () {
      const { takenA, takenB } = await play(THREE, EVEN);
      expect(takenA).to.eq(0b00111);
      expect(takenB).to.eq(0b11000);
      expect(await balance(alice)).to.eq(START - ENTRY + 19n * UNIT);
      expect(await balance(bob)).to.eq(START - ENTRY);
      expect(await balance(treasury)).to.eq(UNIT);
    });

    it("pays the second player the same way", async function () {
      await play(EVEN, THREE);
      expect(await balance(alice)).to.eq(START - ENTRY);
      expect(await balance(bob)).to.eq(START - ENTRY + 19n * UNIT);
    });

    it("returns both entries, with no fee, when the bears are split evenly", async function () {
      const { takenA, takenB } = await play([40, 40, 0, 0, 20], [0, 0, 40, 40, 20]);
      expect(takenA).to.eq(0b00011);
      expect(takenB).to.eq(0b01100);
      expect(await balance(alice)).to.eq(START);
      expect(await balance(bob)).to.eq(START);
      expect(await balance(treasury)).to.eq(0n);
    });

    it("leaves a bear where it is on equal grip", async function () {
      const { takenA, takenB } = await play(EVEN, EVEN);
      expect([takenA, takenB]).to.deep.eq([0, 0]);
      expect(await balance(alice)).to.eq(START);
    });

    it("replaces a split that spends more than 100 with no grip at all", async function () {
      // 255 five times would wrap around an 8-bit total; it must still count as too much.
      const { takenA, takenB } = await play([255, 255, 255, 255, 255], [1, 1, 1, 0, 0]);
      expect([takenA, takenB]).to.deep.eq([0, 0b00111]);
      expect(await balance(bob)).to.eq(START - ENTRY + 19n * UNIT);
    });

    it("accepts a split that spends less than 100", async function () {
      const { takenA } = await play([1, 1, 1, 0, 0], [100, 0, 0, 0, 0]);
      expect(takenA).to.eq(0b00110);
    });

    it("takes nothing and returns what was paid when one side could not pay", async function () {
      const [, , , , , poor] = await ethers.getSigners();
      await join(poor, 0, ENTRY - 1n);
      const { id } = await open(alice, [1, 0, 0, 0, 0]);
      await answer(poor, id, THREE);
      const { takenA, takenB } = await settle(id);
      expect([takenA, takenB]).to.deep.eq([0, 0]);
      expect(await balance(alice)).to.eq(START);
      expect(await balance(poor)).to.eq(ENTRY - 1n);
    });

    it("is played in the token and entry the first player chose", async function () {
      await play(THREE, EVEN, 1);
      expect(await balance(alice, 1)).to.eq(START - 2n * ENTRY + 38n * UNIT);
      expect(await balance(treasury, 1)).to.eq(2n * UNIT);
      expect(await balance(alice, 0)).to.eq(START);
    });
  });

  describe("secrets", function () {
    it("lets each player read their own grip, and nobody else's", async function () {
      const { id } = await play(THREE, EVEN);
      const handles = await claw.gripsOf(id, alice.address);
      // One at a time: the simulator cannot take several reads at once.
      const read: number[] = [];
      for (const handle of handles) {
        read.push(Number(await fhevm.userDecryptEuint(FhevmType.euint8, handle, clawAddress, alice)));
      }
      expect(read).to.deep.eq(THREE);
      await expect(fhevm.userDecryptEuint(FhevmType.euint8, handles[0], clawAddress, bob)).to.be.rejected;
      await expect(claw.gripsOf(id, carol.address)).to.be.revertedWithCustomError(claw, "NotYours");
    });

    it("refuses a result the network did not sign", async function () {
      const { id } = await open(alice, THREE);
      await answer(bob, id, EVEN);
      const [takenA, takenB] = await claw.takenHandles(id);
      const result = await fhevm.publicDecrypt([takenA, takenB]);
      const forged = ethers.AbiCoder.defaultAbiCoder().encode(["uint8", "uint8"], [0, 31]);
      await expect(claw.finalize(id, forged, result.decryptionProof)).to.be.reverted;
    });
  });

  describe("waiting and cancelling", function () {
    it("lists what is waiting in each token, and removes it once answered or taken back", async function () {
      const first = (await open(alice, THREE)).id;
      const second = (await open(carol, EVEN)).id;
      const other = (await open(alice, EVEN, 1)).id;
      expect(await claw.openMatches(0)).to.deep.eq([first, second]);
      expect(await claw.openMatches(1)).to.deep.eq([other]);
      await answer(bob, first, EVEN);
      expect(await claw.openMatches(0)).to.deep.eq([second]);
      await claw.connect(carol).cancel(second);
      expect(await claw.openMatches(0)).to.deep.eq([]);
      expect(await claw.matchesOf(alice.address)).to.deep.eq([first, other]);
    });

    it("lets only the first player take back an unanswered split, and returns the entry", async function () {
      const { id } = await open(alice, THREE);
      await expect(claw.connect(bob).cancel(id)).to.be.revertedWithCustomError(claw, "NotYours");
      await claw.connect(alice).cancel(id);
      expect(await balance(alice)).to.eq(START);
      await expect(claw.connect(alice).cancel(id)).to.be.revertedWithCustomError(claw, "WrongStatus");
    });

    it("cannot be answered by its own player, or twice", async function () {
      const { id } = await open(alice, THREE);
      const { grip, proof } = await seal(alice, EVEN);
      await expect(claw.connect(alice).answer(id, grip, proof)).to.be.revertedWithCustomError(claw, "OwnMatch");
      await answer(bob, id, EVEN);
      const again = await seal(carol, EVEN);
      await expect(claw.connect(carol).answer(id, again.grip, again.proof)).to.be.revertedWithCustomError(
        claw,
        "WrongStatus",
      );
    });

    it("can be cancelled by either side once the result is overdue, returning both entries", async function () {
      const { id } = await open(alice, THREE);
      await answer(bob, id, EVEN);
      await expect(claw.connect(bob).cancel(id)).to.be.revertedWithCustomError(claw, "TooEarly");
      await time.increase(TIMEOUT);
      await expect(claw.connect(carol).cancel(id)).to.be.revertedWithCustomError(claw, "NotYours");
      await claw.connect(bob).cancel(id);
      expect(await balance(alice)).to.eq(START);
      expect(await balance(bob)).to.eq(START);
    });

    it("cannot be set up without an entry for every token", async function () {
      const factory = await ethers.getContractFactory("BlindClaw");
      await expect(factory.deploy(money, [ENTRY], treasury.address, TIMEOUT)).to.be.revertedWithCustomError(
        claw,
        "InvalidSetup",
      );
    });
  });

  it("measures the compute cost of each step", async function () {
    const opened = await open(alice, THREE);
    const answered = await answer(bob, opened.id, EVEN);
    for (const [name, receipt] of [
      ["post a split", opened.receipt],
      ["answer and compare", answered],
    ] as const) {
      const cost = fhevm.computeTransactionHCU(receipt);
      console.log(
        `        ${name}: ${cost.globalHCU.toLocaleString()} compute units, depth ${cost.maxHCUDepth.toLocaleString()}, ${receipt.gasUsed.toLocaleString()} gas`,
      );
      expect(cost.globalHCU).to.be.lessThan(20_000_000);
      expect(cost.maxHCUDepth).to.be.lessThan(5_000_000);
    }
  });
});
