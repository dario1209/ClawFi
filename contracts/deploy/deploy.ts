import { ZeroAddress } from "ethers";
import { DeployFunction } from "hardhat-deploy/types";
import { HardhatRuntimeEnvironment } from "hardhat/types";

// Placeholders until timeouts are measured on the test network. See the build spec, "Implementation notes".
const DECRYPT_TIMEOUT = 30 * 60;

// Machine 0 (Wager): slots 1-3 Common, slot 4 Rare, slot 5 Legendary.
const PENALTY = [0, 0, 0, 20, 40];
const TIER = [0, 0, 0, 1, 2];
const PRIZE_TYPE_POT = 0;

// Machine 1 (Sponsored): the same bears, with an entry fee of 10 CLAW (6 decimals) per player per match.
// Starting value. ClawFi stocks this machine itself on the test network, from its own depositor account
// (SPONSOR_ADDRESS), so the web server that restocks it never holds the owner key. Without one, the deployer does.
const SPONSORED_ENTRY_FEE = 10_000_000;

const func: DeployFunction = async function (hre: HardhatRuntimeEnvironment) {
  const { deployer } = await hre.getNamedAccounts();
  const { deploy, execute } = hre.deployments;

  const registry = await deploy("AgentRegistry", { from: deployer, log: true });
  const coin = await deploy("Claw", { from: deployer, log: true });
  const arena = await deploy("ClawArena", {
    from: deployer,
    log: true,
    args: [registry.address, coin.address, DECRYPT_TIMEOUT],
  });

  // The prize token: test vault shares (a mock ERC-4626) wrapped as a confidential ERC-7984 token.
  const asset = await deploy("MockYieldAsset", { from: deployer, log: true });
  const shares = await deploy("MockVaultShares", { from: deployer, log: true, args: [asset.address] });
  const prize = await deploy("PrizeShares", { from: deployer, log: true, args: [shares.address] });

  // For the submission the deployer also receives the protocol and rewards-pool shares of the fees.
  const vault = await deploy("PrizeVault", {
    from: deployer,
    log: true,
    args: [arena.address, prize.address, coin.address, deployer, deployer],
  });

  // Configure from what is on chain, not from whether the arena was just deployed. If an earlier run stopped
  // part-way (a dropped connection, an empty wallet), running this again finishes the job without repeating a step.
  const { read } = hre.deployments;
  if ((await read("Claw", "arena")) === ZeroAddress) {
    await execute("Claw", { from: deployer, log: true }, "setArena", arena.address);
  }
  if ((await read("ClawArena", "prizeVault")) === ZeroAddress) {
    await execute("ClawArena", { from: deployer, log: true }, "setPrizeVault", vault.address);
  }
  let machines = Number(await read("ClawArena", "machineCount"));
  if (machines < 1) {
    await execute("ClawArena", { from: deployer, log: true }, "addMachine", PRIZE_TYPE_POT, PENALTY, TIER);
    machines = 1;
  }
  if (machines < 2) {
    await execute(
      "ClawArena",
      { from: deployer, log: true },
      "addVaultMachine",
      PENALTY,
      TIER,
      SPONSORED_ENTRY_FEE,
      process.env.SPONSOR_ADDRESS || deployer,
    );
  }

  console.log(`AgentRegistry: ${registry.address}`);
  console.log(`Claw:          ${coin.address}`);
  console.log(`ClawArena:     ${arena.address}`);
  console.log(`PrizeVault:    ${vault.address}`);
  console.log(`PrizeShares:   ${prize.address}`);
};

export default func;
func.id = "deploy_clawfi";
func.tags = ["ClawFi"];
