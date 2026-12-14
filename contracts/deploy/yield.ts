import { DeployFunction } from "hardhat-deploy/types";
import { HardhatRuntimeEnvironment } from "hardhat/types";

// Yield Catcher, deployed on its own so the live machines are left as they are: `--tags Yield`.
const CLAW_FEE = 1_000_000; // 1 USDC, in the public token
const BATCH_SIZE = 10;
const REVEAL_TIMEOUT = 30 * 60;
const CASE_DURATION = 10 * 60;

// The Zama Protocol's mock confidential USDC on the test network, the one the faucet hands out. The public token it
// wraps, which anyone may mint, pays the claw fee and the debt on test loans.
const TEST_NETWORK_CUSDC = "0x7c5BF43B851c1dff1a4feE8dB225b87f2C223639";

const func: DeployFunction = async function (hre: HardhatRuntimeEnvironment) {
  const { deployer } = await hre.getNamedAccounts();
  const { deploy, execute, read } = hre.deployments;

  let money = TEST_NETWORK_CUSDC;
  let dollars: string;
  if (hre.network.name === "sepolia") {
    const wrapper = await hre.ethers.getContractAt("PrizeShares", money);
    dollars = await wrapper.underlying();
  } else {
    const token = await deploy("MockUSDC", { contract: "MockToken", from: deployer, log: true, args: ["USDC", 6] });
    const wrapper = await deploy("MockConfidentialUSDC", {
      contract: "PrizeShares",
      from: deployer,
      log: true,
      args: [token.address],
    });
    dollars = token.address;
    money = wrapper.address;
  }

  const asset = await deploy("MockYieldAsset", { from: deployer, log: true });
  const loans = await deploy("TestLoan", { from: deployer, log: true, args: [asset.address, dollars] });
  const adapter = await deploy("TestLoanAdapter", { from: deployer, log: true, args: [loans.address] });
  // ClawFi's share of each sale and all fees go to the deployer on the test network.
  const catcher = await deploy("YieldCatcher", {
    from: deployer,
    log: true,
    args: [money, dollars, deployer, CLAW_FEE, BATCH_SIZE, REVEAL_TIMEOUT, CASE_DURATION],
  });
  if ((await read("YieldCatcher", "positionTypes")).length === 0) {
    await execute("YieldCatcher", { from: deployer, log: true }, "addPositionType", adapter.address);
  }

  console.log(`YieldCatcher:  ${catcher.address}`);
  console.log(`TestLoan:      ${loans.address}`);
};

export default func;
func.id = "deploy_yield_catcher";
func.tags = ["Yield"];
