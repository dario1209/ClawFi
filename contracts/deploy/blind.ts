import { DeployFunction } from "hardhat-deploy/types";
import { HardhatRuntimeEnvironment } from "hardhat/types";

const DECRYPT_TIMEOUT = 30 * 60;
const UNIT = 1_000_000n;

/**
 * The Zama Protocol's mock confidential tokens on the test network, and the fixed entry in each. CLAW is added first,
 * from this repository's own deployment. Every one counts in millionths.
 *
 * Each entry is worth about $10, counting 1 CLAW as 1 USDC, at the prices of 2026-12-14: ZAMA $0.046, ETH $1,470. The
 * test tokens themselves have no value, and the amounts do not follow the market.
 */
const OTHERS: [name: string, wrapper: string, entry: bigint][] = [
  ["ZAMA", "0xf2D628d2598aF4eAF94CB76a437Ff86CA78FfbFB", 220n * UNIT],
  ["USDC", "0x7c5BF43B851c1dff1a4feE8dB225b87f2C223639", 10n * UNIT],
  ["USDT", "0x4E7B06D78965594eB5EF5414c357ca21E1554491", 10n * UNIT],
  ["WETH", "0x46208622DA27d91db4f0393733C8BA082ed83158", (7n * UNIT) / 1000n],
];

/** Blind Claw stands on its own: it can be deployed without touching Face-Off, CLAW or Yield Catcher. */
const func: DeployFunction = async function (hre: HardhatRuntimeEnvironment) {
  const { deployer } = await hre.getNamedAccounts();
  const { deploy } = hre.deployments;

  const onTestNetwork = hre.network.name === "sepolia";
  let tokens: string[];
  let entries: bigint[];
  if (onTestNetwork) {
    const coin = await hre.deployments.get("Claw");
    tokens = [coin.address, ...OTHERS.map((t) => t[1])];
    entries = [10n * UNIT, ...OTHERS.map((t) => t[2])];
  } else {
    const money = await deploy("BlindMoney", { contract: "MockToken", from: deployer, args: ["USDC", 6], log: true });
    const wrapped = await deploy("BlindConfidentialMoney", {
      contract: "PrizeShares",
      from: deployer,
      args: [money.address],
      log: true,
    });
    tokens = [wrapped.address];
    entries = [10n * UNIT];
  }

  const machine = await deploy("BlindClaw", {
    from: deployer,
    log: true,
    // The deployer collects the fee on the test network.
    args: [tokens, entries, deployer, DECRYPT_TIMEOUT],
  });
  console.log(`BlindClaw: ${machine.address}`);
};

export default func;
func.id = "deploy_blind_claw";
func.tags = ["Blind"];
// It reads CLAW's address, so when everything is deployed together it goes last.
func.runAtTheEnd = true;
