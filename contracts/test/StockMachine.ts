import { FhevmType } from "@fhevm/hardhat-plugin";
import { expect } from "chai";
import hre, { deployments, ethers, fhevm } from "hardhat";

const COIN = 1_000_000n;
const SPONSORED_MACHINE = 1; // the deploy script adds the Wager machine first

async function expectRejection(promise: Promise<unknown>, message: string) {
  let error: unknown;
  try {
    await promise;
  } catch (e) {
    error = e;
  }
  expect(error, "expected the promise to reject").to.not.eq(undefined);
  expect(String((error as Error).message)).to.contain(message);
}

describe("stock-machine task", function () {
  let vaultAddress: string;

  beforeEach(async function () {
    if (!fhevm.isMock) this.skip();
    // A fresh deploy each time. `deployments.fixture` rewinds the chain between tests, and the FHE mock cannot
    // decrypt values from before a rewind.
    await deployments.run(["ClawFi"], {
      resetMemory: true,
      deletePreviousDeployments: true,
      writeDeploymentsToFiles: false,
    });
    vaultAddress = (await deployments.get("PrizeVault")).address;
  });

  async function amountBehind(slot: number): Promise<bigint> {
    const [depositor] = await ethers.getSigners();
    const vault = await ethers.getContractAt("PrizeVault", vaultAddress);
    const handle = await vault.amountHandle(SPONSORED_MACHINE, slot);
    return fhevm.userDecryptEuint(FhevmType.euint64, handle, vaultAddress, depositor);
  }

  it("stocks all five bears of the deployed Sponsored machine so it can open", async function () {
    const vault = await ethers.getContractAt("PrizeVault", vaultAddress);
    expect(await vault.isReady(SPONSORED_MACHINE)).to.eq(false);

    const result = await hre.run("stock-machine");

    expect(result.stocked).to.deep.eq([1, 2, 3, 4, 5]);
    expect(await vault.isReady(SPONSORED_MACHINE)).to.eq(true);
    expect(await amountBehind(1)).to.eq(100n * COIN);
    expect(await amountBehind(5)).to.eq(500n * COIN);
  });

  it("uses the amounts it is given", async function () {
    await hre.run("stock-machine", { amounts: "5,10,15,20,25.5" });
    expect(await amountBehind(2)).to.eq(10n * COIN);
    expect(await amountBehind(5)).to.eq(25_500_000n);
  });

  it("is safe to run again and leaves stocked bears alone", async function () {
    await hre.run("stock-machine");
    const again = await hre.run("stock-machine", { amounts: "1,1,1,1,1" });
    expect(again.stocked).to.deep.eq([]);
    expect(await amountBehind(3)).to.eq(300n * COIN);
  });

  it("refuses a Wager machine and a wrong amount list", async function () {
    await expectRejection(hre.run("stock-machine", { machine: 0 }), "not a Sponsored machine");
    await expectRejection(hre.run("stock-machine", { amounts: "1,2,3" }), "5 positive numbers");
    await expectRejection(hre.run("stock-machine", { amounts: "1,2,3,4,0" }), "5 positive numbers");
  });
});
