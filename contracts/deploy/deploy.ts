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

// The Zama Protocol's mock confidential tokens on the test network, from its wrappers registry: what a Wager match
// can be played with besides CLAW, and how many of each the faucet gives. Their underlying tokens can be minted by anyone.
const FAUCET_TOKENS: [name: string, wrapper: string, amount: number][] = [
  ["ZAMA", "0xf2D628d2598aF4eAF94CB76a437Ff86CA78FfbFB", 1000],
  ["USDC", "0x7c5BF43B851c1dff1a4feE8dB225b87f2C223639", 1000],
  ["USDT", "0x4E7B06D78965594eB5EF5414c357ca21E1554491", 1000],
  ["WETH", "0x46208622DA27d91db4f0393733C8BA082ed83158", 10],
];

const func: DeployFunction = async function (hre: HardhatRuntimeEnvironment) {
  const { deployer } = await hre.getNamedAccounts();
  const { deploy, execute } = hre.deployments;

  const registry = await deploy("AgentRegistry", { from: deployer, log: true });
  let coin = await deploy("Claw", { from: deployer, log: true });
  // The other tokens a Wager match can be played with only exist on the test network.
  const onTestNetwork = hre.network.name === "sepolia";
  const others = onTestNetwork ? FAUCET_TOKENS.map((t) => t[1]) : [];
  const deployArena = () =>
    deploy("ClawArena", {
      from: deployer,
      log: true,
      args: [registry.address, coin.address, others, DECRYPT_TIMEOUT],
    });
  let arena = await deployArena();

  // CLAW names its arena once. When the arena has changed and CLAW has not, the saved CLAW still belongs to the old
  // one, so a fresh CLAW is needed, and then an arena that stakes it.
  const bound = await hre.deployments.read("Claw", "arena");
  if (bound !== ZeroAddress && bound !== arena.address) {
    await hre.deployments.delete("Claw");
    coin = await deploy("Claw", { from: deployer, log: true });
    arena = await deployArena();
  }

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
  const house = process.env.HOUSE_ADDRESS;
  if (house && (await read("Claw", "house")) === ZeroAddress) {
    await execute("Claw", { from: deployer, log: true }, "setHouse", house);
  }
  if (onTestNetwork) {
    const faucet = await deploy("TokenFaucet", {
      from: deployer,
      log: true,
      args: [coin.address, FAUCET_TOKENS.map((t) => t[1]), FAUCET_TOKENS.map((t) => t[2])],
    });
    console.log(`TokenFaucet:   ${faucet.address}`);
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
