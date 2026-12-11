import { expect } from "chai";
import hre, { deployments, fhevm } from "hardhat";

describe("play-match task", function () {
  beforeEach(async function () {
    if (!fhevm.isMock) this.skip();
    await deployments.run(["ClawFi"], {
      resetMemory: true,
      deletePreviousDeployments: true,
      writeDeploymentsToFiles: false,
    });
  });

  it("plays a full Sponsored match: player A wins bear 3 and is paid its prize", async function () {
    await hre.run("stock-machine");
    const result = await hre.run("play-match", { machine: 1, noRestock: true });
    expect(result.outcome).to.eq(1);
    expect(result.captured).to.eq(3);
    expect(result.prizeReceived).to.eq(300n * 1_000_000n);
  });

  it("restocks the emptied bear so the machine can be played again straight away", async function () {
    await hre.run("stock-machine");
    await hre.run("play-match", { machine: 1 });
    const second = await hre.run("play-match", { machine: 1 });
    expect(second.outcome).to.eq(1);
    expect(second.prizeReceived).to.eq(600n * 1_000_000n); // A holds both bear-3 prizes
  });

  it("plays a full Wager match", async function () {
    const result = await hre.run("play-match", { machine: 0, wager: "25" });
    expect(result.outcome).to.eq(1);
    expect(result.captured).to.eq(3);
  });

  it("refuses a Sponsored machine that is not stocked, and a machine that does not exist", async function () {
    let message = "";
    await hre.run("play-match", { machine: 1 }).catch((e: Error) => (message = e.message));
    expect(message).to.contain("not fully stocked");

    message = "";
    await hre.run("play-match", { machine: 9 }).catch((e: Error) => (message = e.message));
    expect(message).to.contain("does not exist");
  });
});
