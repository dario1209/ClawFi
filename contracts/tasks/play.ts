import { FhevmType } from "@fhevm/hardhat-plugin";
import type { ContractTransactionResponse } from "ethers";
import { formatEther, formatUnits, parseEther, parseUnits } from "ethers";
import { task, types } from "hardhat/config";

const COIN_DECIMALS = 6;
const OPERATOR_UNTIL = 2n ** 47n;
const LOG_WINDOW = 9_000;
// A test player below this balance is topped up by the deployer.
const MIN_PLAYER_BALANCE = parseEther("0.005");
const PLAYER_TOP_UP = parseEther("0.01");

// Slot 3 is a Common bear on both machines, so a grip of 100 always catches it. Player B never grabs.
const WINNING_MOVE = { slot: 3, grip: 100, precision: 0 };
const LOSING_MOVE = { slot: 2, grip: 0, precision: 0 };

type Row = { step: string; gas: bigint; fee: bigint; seconds: number };

/**
 * Plays one full match on a deployed machine between two test players and reports what every step cost. It is
 * the scripted end-to-end match the build plan asks for, and the quickest way to learn how the contracts behave
 * on a real network: gas per step, how long the relayer takes, and whether the payout lands.
 *
 * It uses the deployer as the depositor and the next two accounts from the same wallet as the players, topping
 * them up with a little gas if they are low. Player A always wins the bear in slot 3.
 */
task("play-match", "Plays one full match between two test players and reports what each step cost")
  .addOptionalParam("machine", "The machine to play on", 1, types.int)
  .addOptionalParam("wager", "Wager per player in whole CLAW (Wager machines only)", "10")
  .addFlag("noRestock", "Do not restock the Sponsored machine afterwards")
  .setAction(async (args: { machine: number; wager: string; noRestock: boolean }, hre) => {
    const { ethers, deployments, fhevm } = hre;
    const machineId = args.machine;

    // From the command line the plugin must be started first. Only the in-process test network already is.
    if (hre.network.name !== "hardhat") await fhevm.initializeCLIApi();

    const [deployer, playerA, playerB] = await ethers.getSigners();
    const at = async (name: string) => ethers.getContractAt(name, (await deployments.get(name)).address, deployer);
    const arena = await at("ClawArena");
    const registry = await at("AgentRegistry");
    const coin = await at("Claw");
    const arenaAddress = await arena.getAddress();
    const coinAddress = await coin.getAddress();
    const registryBlock = (await deployments.get("AgentRegistry")).receipt?.blockNumber ?? 0;

    const rows: Row[] = [];
    const step = async (label: string, send: () => Promise<ContractTransactionResponse>) => {
      const started = Date.now();
      const receipt = (await (await send()).wait())!;
      const row = {
        step: label,
        gas: receipt.gasUsed,
        fee: receipt.gasUsed * receipt.gasPrice,
        seconds: (Date.now() - started) / 1000,
      };
      rows.push(row);
      console.log(`  ${label.padEnd(26)} gas ${row.gas.toString().padStart(10)}   ${row.seconds.toFixed(1)}s`);
      return receipt;
    };

    // ── What kind of machine is this, and can it be played right now? ──
    let machine;
    try {
      machine = await arena.machineOf(machineId);
    } catch {
      throw new Error(`Machine ${machineId} does not exist`);
    }
    const isVault = machine[0] === 1n;
    let vault;
    if (isVault) {
      vault = await at("PrizeVault");
      if (!(await vault.isReady(machineId))) {
        throw new Error(
          `Machine ${machineId} is not fully stocked. Run: npx hardhat stock-machine --network ${hre.network.name}`,
        );
      }
    }
    const busy = await arena.activeMatch(machineId);
    if (busy !== 0n) {
      throw new Error(
        `Machine ${machineId} is in use by match ${busy}. It frees up after the match is paid out or cancelled.`,
      );
    }

    // ── Get both players ready ──
    console.log(`Machine ${machineId} (${isVault ? "Sponsored" : "Wager"}) on ${hre.network.name}`);
    console.log("Setting up the players");
    const agents: Record<string, bigint> = {};
    for (const [name, player] of [
      ["A", playerA],
      ["B", playerB],
    ] as const) {
      if ((await ethers.provider.getBalance(player.address)) < MIN_PLAYER_BALANCE) {
        await (await deployer.sendTransaction({ to: player.address, value: PLAYER_TOP_UP })).wait();
      }
      const asPlayer = coin.connect(player);
      if ((await coin.lastClaim(player.address)) === 0n) await (await asPlayer.getFunction("claim")()).wait();
      if (!(await coin.isOperator(player.address, arenaAddress))) {
        await (await asPlayer.getFunction("setOperator")(arenaAddress, OPERATOR_UNTIL)).wait();
      }
      // Nodes limit how many blocks one event search may cover, so search backwards a window at a time.
      let existing;
      if ((await registry.getFunction("balanceOf")(player.address)) > 0n) {
        const mine = registry.filters.AgentRegistered(null, player.address);
        for (let to = await ethers.provider.getBlockNumber(); !existing && to >= registryBlock; to -= LOG_WINDOW) {
          const from = Math.max(registryBlock, to - LOG_WINDOW + 1);
          existing = (await registry.queryFilter(mine, from, to))[0];
        }
      }
      if (existing && "args" in existing) {
        agents[name] = existing.args[0] as bigint;
      } else {
        const receipt = (await (await registry.connect(player).getFunction("registerAgent")()).wait())!;
        const log = receipt.logs
          .map((l) => registry.interface.parseLog(l))
          .find((parsed) => parsed?.name === "AgentRegistered");
        agents[name] = log!.args[0] as bigint;
      }
      console.log(`  player ${name} ${player.address}  agent ${agents[name]}`);
    }

    // Balances are encrypted: reading one asks the network to decrypt it for its owner.
    const readBalance = async (token: string, handle: string, owner: typeof playerA): Promise<bigint | null> => {
      if (handle === ethers.ZeroHash) return 0n;
      try {
        return await fhevm.userDecryptEuint(FhevmType.euint64, handle, token, owner);
      } catch {
        return null;
      }
    };
    const coinOf = async (player: typeof playerA) =>
      readBalance(coinAddress, await coin.confidentialBalanceOf(player.address), player);
    const before = { A: await coinOf(playerA), B: await coinOf(playerB) };

    // ── Play ──
    console.log("Playing the match");
    const wager = parseUnits(args.wager, COIN_DECIMALS);
    const asA = arena.connect(playerA);
    const asB = arena.connect(playerB);

    let createReceipt;
    if (isVault) {
      createReceipt = await step("createVaultMatch", () => asA.getFunction("createVaultMatch")(machineId, agents.A));
    } else {
      const input = await fhevm.createEncryptedInput(arenaAddress, playerA.address).add64(wager).encrypt();
      createReceipt = await step("createMatch", () =>
        asA.getFunction("createMatch")(machineId, agents.A, input.handles[0], input.inputProof),
      );
    }
    const created = createReceipt.logs
      .map((l) => arena.interface.parseLog(l))
      .find((parsed) => parsed?.name === "MatchCreated");
    const matchId = created!.args[0] as bigint;

    if (isVault) {
      await step("joinVaultMatch", () => asB.getFunction("joinVaultMatch")(matchId, agents.B));
    } else {
      const input = await fhevm.createEncryptedInput(arenaAddress, playerB.address).add64(wager).encrypt();
      await step("joinMatch", () =>
        asB.getFunction("joinMatch")(matchId, agents.B, input.handles[0], input.inputProof),
      );
    }

    for (const [name, player, contract, move] of [
      ["A", playerA, asA, WINNING_MOVE],
      ["B", playerB, asB, LOSING_MOVE],
    ] as const) {
      const input = await fhevm
        .createEncryptedInput(arenaAddress, player.address)
        .add8(move.slot)
        .add8(move.grip)
        .add8(move.precision)
        .encrypt();
      await step(`commitMove ${name}`, () =>
        contract.getFunction("commitMove")(
          matchId,
          agents[name],
          input.handles[0],
          input.handles[1],
          input.handles[2],
          input.inputProof,
        ),
      );
    }

    await step("settle", () => arena.getFunction("settle")(matchId));

    const handles = await arena.matchHandles(matchId);
    const decryptStarted = Date.now();
    const result = await fhevm.publicDecrypt([handles.outcome, handles.capturedSlot]);
    const decryptSeconds = (Date.now() - decryptStarted) / 1000;
    console.log(`  ${"publicDecrypt".padEnd(26)} (off-chain)   ${decryptSeconds.toFixed(1)}s`);

    await step("finalize", () =>
      arena.getFunction("finalize")(matchId, result.abiEncodedClearValues, result.decryptionProof),
    );

    const outcome = Number(result.clearValues[handles.outcome as `0x${string}`]);
    const captured = Number(result.clearValues[handles.capturedSlot as `0x${string}`]);

    // ── What happened ──
    const after = { A: await coinOf(playerA), B: await coinOf(playerB) };
    const change = (was: bigint | null, now: bigint | null) =>
      was === null || now === null ? "unreadable" : `${formatUnits(now - was, COIN_DECIMALS)} CLAW`;
    console.log("\nResult");
    console.log(`  outcome ${outcome} (1 = player A wins), bear ${captured}`);
    console.log(`  CLAW change   A: ${change(before.A, after.A)}   B: ${change(before.B, after.B)}`);

    let prizeReceived: bigint | null = null;
    if (isVault) {
      const prize = await ethers.getContractAt("PrizeShares", await vault!.prizeToken(), playerA);
      prizeReceived = await readBalance(
        await prize.getAddress(),
        await prize.confidentialBalanceOf(playerA.address),
        playerA,
      );
      console.log(
        `  prize shares held by A: ${prizeReceived === null ? "unreadable" : formatUnits(prizeReceived, COIN_DECIMALS)}`,
      );
    }

    const totalGas = rows.reduce((sum, r) => sum + r.gas, 0n);
    const totalFee = rows.reduce((sum, r) => sum + r.fee, 0n);
    console.log(`\nTotal ${totalGas} gas, ${formatEther(totalFee)} ETH across ${rows.length} transactions`);

    if (outcome !== 1 || captured !== WINNING_MOVE.slot) {
      throw new Error(`Unexpected result: outcome ${outcome}, bear ${captured}. Expected player A to win bear 3.`);
    }
    if (isVault && !args.noRestock) {
      console.log("\nRestocking the emptied bear");
      await hre.run("stock-machine", { machine: machineId });
    }

    return { matchId, outcome, captured, totalGas, prizeReceived };
  });
