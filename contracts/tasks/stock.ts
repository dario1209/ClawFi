import { task, types } from "hardhat/config";

const SLOTS = 5;
const DEFAULT_AMOUNTS = "100,200,300,400,500";
// The vault may pull the depositor's prize shares until this many seconds from now. Test network only.
const OPERATOR_SECONDS = 365 * 24 * 60 * 60;

/**
 * Stocks every empty bear of a Sponsored machine. For the submission ClawFi is the depositor, so this runs as the
 * deployer. It turns test assets into vault shares, wraps them as the confidential prize token, lets PrizeVault pull
 * them, then stocks each bear that is empty. Bears that are already stocked are left alone, so it is safe to re-run
 * and doubles as the restock step after a capture.
 */
task("stock-machine", "Stocks every empty bear of a Sponsored machine with test prize shares")
  .addOptionalParam("machine", "The Sponsored machine id", 1, types.int)
  .addOptionalParam(
    "amounts",
    "Prize per bear for slots 1 to 5, in whole prize shares, comma separated",
    DEFAULT_AMOUNTS,
  )
  .setAction(async (args: { machine: number; amounts: string }, hre) => {
    const { ethers, deployments, fhevm } = hre;
    const machineId = args.machine;

    const raw = args.amounts.split(",").map((a) => a.trim());
    if (raw.length !== SLOTS || raw.some((a) => !/^\d+(\.\d+)?$/.test(a) || Number(a) <= 0)) {
      throw new Error(`--amounts needs ${SLOTS} positive numbers, one per bear, for example ${DEFAULT_AMOUNTS}`);
    }

    // From the command line the encrypted-input tooling has to be started before anything else uses it, and
    // even reading `fhevm.isMock` counts as using it. Only the in-process test network is already started.
    if (hre.network.name !== "hardhat") await fhevm.initializeCLIApi();

    const [depositor] = await ethers.getSigners();
    const at = async (name: string) => ethers.getContractAt(name, (await deployments.get(name)).address, depositor);
    const vault = await at("PrizeVault");
    const prize = await at("PrizeShares");
    const shares = await at("MockVaultShares");
    const asset = await at("MockYieldAsset");

    let machineDepositor: string;
    try {
      machineDepositor = await vault.depositorOf(machineId);
    } catch {
      throw new Error(`Machine ${machineId} is not a Sponsored machine`);
    }
    if (machineDepositor.toLowerCase() !== depositor.address.toLowerCase()) {
      throw new Error(
        `Machine ${machineId} is stocked by ${machineDepositor}, but this run is signing as ${depositor.address}`,
      );
    }

    const decimals = Number(await prize.decimals());
    const amounts = raw.map((a) => ethers.parseUnits(a, decimals));
    const stocked: boolean[] = await vault.stockedSlots(machineId);
    const empty = amounts.map((amount, i) => ({ slot: i + 1, amount })).filter(({ slot }) => !stocked[slot - 1]);

    if (empty.length === 0) {
      console.log(`Machine ${machineId} is already fully stocked. Nothing to do.`);
      return { stocked: [] as number[] };
    }

    const total = empty.reduce((sum, { amount }) => sum + amount, 0n);
    const prizeAddress = await prize.getAddress();
    const vaultAddress = await vault.getAddress();

    // Test asset, then vault shares, then the confidential prize token.
    const minted: bigint = await shares.previewDeposit(total);
    await (await asset.mint(depositor.address, total)).wait();
    await (await asset.approve(await shares.getAddress(), total)).wait();
    await (await shares.deposit(total, depositor.address)).wait();
    await (await shares.approve(prizeAddress, minted)).wait();
    await (await prize.wrap(depositor.address, minted)).wait();
    console.log(`Wrapped ${ethers.formatUnits(minted, decimals)} prize shares`);

    const latest = await ethers.provider.getBlock("latest");
    await (await prize.setOperator(vaultAddress, Number(latest!.timestamp) + OPERATOR_SECONDS)).wait();

    for (const { slot, amount } of empty) {
      const input = await fhevm.createEncryptedInput(vaultAddress, depositor.address).add64(amount).encrypt();
      await (await vault.stock(machineId, slot, input.handles[0], input.inputProof)).wait();
      console.log(`Stocked bear ${slot}`);
    }

    console.log(`Machine ${machineId} ready: ${await vault.isReady(machineId)}`);
    return { stocked: empty.map(({ slot }) => slot) };
  });
