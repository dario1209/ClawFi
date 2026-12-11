import { DeployFunction } from "hardhat-deploy/types";
import { HardhatRuntimeEnvironment } from "hardhat/types";

// Placeholders until timeouts are measured on the test network. See the build spec, "Implementation notes".
const COMMIT_TIMEOUT = 15 * 60;
const DECRYPT_TIMEOUT = 30 * 60;

// Machine 0 (Wager): slots 1-3 Common, slot 4 Rare, slot 5 Legendary.
const PENALTY = [0, 0, 0, 20, 40];
const TIER = [0, 0, 0, 1, 2];
const PRIZE_TYPE_POT = 0;

const func: DeployFunction = async function (hre: HardhatRuntimeEnvironment) {
  const { deployer } = await hre.getNamedAccounts();
  const { deploy, execute } = hre.deployments;

  const registry = await deploy("AgentRegistry", { from: deployer, log: true });
  const coin = await deploy("TCIL", { from: deployer, log: true });
  const arena = await deploy("ClawArena", {
    from: deployer,
    log: true,
    args: [registry.address, coin.address, COMMIT_TIMEOUT, DECRYPT_TIMEOUT],
  });

  // Run only on a first deploy, so a redeploy script does not add a duplicate machine.
  if (arena.newlyDeployed) {
    await execute("ClawArena", { from: deployer, log: true }, "addMachine", PRIZE_TYPE_POT, PENALTY, TIER);
  }

  console.log(`AgentRegistry: ${registry.address}`);
  console.log(`TCIL:      ${coin.address}`);
  console.log(`ClawArena:     ${arena.address}`);
};

export default func;
func.id = "deploy_clawfi";
func.tags = ["ClawFi"];
