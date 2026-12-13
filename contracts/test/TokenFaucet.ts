import { FhevmType } from "@fhevm/hardhat-plugin";
import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { time } from "@nomicfoundation/hardhat-network-helpers";
import { expect } from "chai";
import { ethers, fhevm } from "hardhat";

import { Claw, TokenFaucet } from "../types";

describe("TokenFaucet", function () {
  let alice: HardhatEthersSigner;
  let carol: HardhatEthersSigner;
  let claw: Claw;
  let faucet: TokenFaucet;
  let wrappers: string[];

  beforeEach(async function () {
    if (!fhevm.isMock) this.skip();
    [, alice, , carol] = await ethers.getSigners();
    claw = (await (await ethers.getContractFactory("Claw")).deploy()) as Claw;
    // The four tokens the faucet serves, with the decimals their test versions have.
    wrappers = [];
    for (const [symbol, decimals] of [
      ["ZAMA", 18],
      ["USDC", 6],
      ["USDT", 6],
      ["WETH", 18],
    ] as const) {
      const token = await (await ethers.getContractFactory("MockToken")).deploy(symbol, decimals);
      const wrapper = await (await ethers.getContractFactory("PrizeShares")).deploy(await token.getAddress());
      wrappers.push(await wrapper.getAddress());
    }
    faucet = (await (
      await ethers.getContractFactory("TokenFaucet")
    ).deploy(await claw.getAddress(), wrappers, [1000, 1000, 1000, 10])) as TokenFaucet;
  });

  async function balance(token: string, owner: HardhatEthersSigner): Promise<bigint> {
    const contract = await ethers.getContractAt("PrizeShares", token);
    const handle = await contract.confidentialBalanceOf(owner.address);
    if (handle === ethers.ZeroHash) return 0n;
    return fhevm.userDecryptEuint(FhevmType.euint64, handle, token, owner);
  }

  it("gives an account every token and its CLAW in one call, sent by anyone", async function () {
    await expect(faucet.connect(carol).drip(alice.address)).to.emit(faucet, "Dripped").withArgs(alice.address);
    expect(await balance(wrappers[0], alice)).to.eq(1000_000000n);
    expect(await balance(wrappers[1], alice)).to.eq(1000_000000n);
    expect(await balance(wrappers[2], alice)).to.eq(1000_000000n);
    expect(await balance(wrappers[3], alice)).to.eq(10_000000n);
    expect(await balance(await claw.getAddress(), alice)).to.eq(1000_000000n);
  });

  it("can be used again at once, with CLAW only once a day", async function () {
    await faucet.drip(alice.address);
    await faucet.drip(alice.address);
    expect(await balance(wrappers[1], alice)).to.eq(2000_000000n);
    expect(await balance(await claw.getAddress(), alice)).to.eq(1000_000000n);
    await time.increase(24 * 3600);
    await faucet.drip(alice.address);
    expect(await balance(await claw.getAddress(), alice)).to.eq(2000_000000n);
  });

  it("lists its tokens and stays within the encrypted compute limit", async function () {
    expect(await faucet.wrappers()).to.deep.eq(wrappers);
    const receipt = (await (await faucet.drip(alice.address)).wait())!;
    const { globalHCU, maxHCUDepth } = fhevm.computeTransactionHCU(receipt);
    expect(globalHCU).to.be.lessThan(20_000_000);
    expect(maxHCUDepth).to.be.lessThan(5_000_000);
    console.log(`        drip: ${globalHCU} compute units, depth ${maxHCUDepth}, ${receipt.gasUsed} gas`);
  });
});
