import { expect } from "chai";
import { deployments, ethers, fhevm } from "hardhat";

// Matches the placeholders in deploy/deploy.ts.
const DECRYPT_TIMEOUT = 30 * 60;

describe("deploy script", function () {
  const fresh = { resetMemory: true, deletePreviousDeployments: true, writeDeploymentsToFiles: false };
  const again = { resetMemory: false, deletePreviousDeployments: false, writeDeploymentsToFiles: false };

  beforeEach(function () {
    if (!fhevm.isMock) this.skip();
  });

  async function arena() {
    return ethers.getContractAt("ClawArena", (await deployments.get("ClawArena")).address);
  }

  it("sets up the vault and both machines on a first run", async function () {
    await deployments.run(["ClawFi"], fresh);
    const a = await arena();
    expect(await a.prizeVault()).to.eq((await deployments.get("PrizeVault")).address);
    expect(await a.machineCount()).to.eq(2n);
    const coin = await ethers.getContractAt("Claw", (await deployments.get("Claw")).address);
    expect(await coin.arena()).to.eq(await a.getAddress());
  });

  it("changes nothing when run again", async function () {
    await deployments.run(["ClawFi"], fresh);
    await deployments.run(["ClawFi"], again);
    const a = await arena();
    expect(await a.machineCount()).to.eq(2n);
  });

  it("finishes the setup when an earlier run stopped after deploying the arena", async function () {
    // Reproduce a run that died right after the contracts went out, before any of the setup calls.
    const [deployer] = await ethers.getSigners();
    await deployments.run(["no-such-tag"], fresh); // clears the saved deployments without deploying anything
    const registry = await deployments.deploy("AgentRegistry", { from: deployer.address });
    const coin = await deployments.deploy("Claw", { from: deployer.address });
    await deployments.deploy("ClawArena", {
      from: deployer.address,
      args: [registry.address, coin.address, [], DECRYPT_TIMEOUT],
    });
    const before = await arena();
    expect(await before.machineCount()).to.eq(0n);

    await deployments.run(["ClawFi"], again);

    const a = await arena();
    expect(await a.prizeVault()).to.eq((await deployments.get("PrizeVault")).address);
    expect(await a.machineCount()).to.eq(2n);
  });

  it("issues a fresh CLAW when the saved one belongs to an earlier arena", async function () {
    // CLAW's code is unchanged between these runs, so only its link to the old arena says it cannot be reused.
    const [deployer, earlierArena] = await ethers.getSigners();
    await deployments.run(["no-such-tag"], fresh);
    const old = await deployments.deploy("Claw", { from: deployer.address });
    await deployments.execute("Claw", { from: deployer.address }, "setArena", earlierArena.address);

    await deployments.run(["ClawFi"], again);

    const coin = await ethers.getContractAt("Claw", (await deployments.get("Claw")).address);
    const a = await arena();
    expect(await coin.getAddress()).to.not.eq(old.address);
    expect(await coin.arena()).to.eq(await a.getAddress());
    expect(await a.stakeToken()).to.eq(await coin.getAddress());
    expect(await a.machineCount()).to.eq(2n);
  });
});
