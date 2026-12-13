import { FhevmType } from "@fhevm/hardhat-plugin";
import type { ContractTransactionResponse } from "ethers";
import { formatEther, formatUnits, parseEther, parseUnits } from "ethers";
import { task, types } from "hardhat/config";

const COIN_DECIMALS = 6;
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
      if ((await coin.lastClaim(player.address)) === 0n) await (await coin.claimFor(player.address)).wait();
      if ((await registry.agentOf(player.address)) === 0n) {
        await (await registry.registerAgentFor(player.address)).wait();
      }
      agents[name] = await registry.agentOf(player.address);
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

    /** A move, and on a Wager machine the stake with it, sealed under one proof. */
    const seal = async (player: typeof playerA, move: typeof WINNING_MOVE) => {
      const input = fhevm.createEncryptedInput(arenaAddress, player.address);
      if (!isVault) input.add64(wager);
      const sealed = await input.add8(move.slot).add8(move.grip).add8(move.precision).encrypt();
      const [slot, grip, precision] = sealed.handles.slice(-3);
      return { wager: sealed.handles[0], move: { slot, grip, precision }, proof: sealed.inputProof };
    };

    const a = await seal(playerA, WINNING_MOVE);
    const openReceipt = await step(isVault ? "openVault" : "open", () =>
      isVault
        ? asA.getFunction("openVault")(machineId, agents.A, a.move, a.proof)
        : asA.getFunction("open")(machineId, agents.A, 0, a.wager, a.move, a.proof),
    );
    const opened = openReceipt.logs
      .map((l) => arena.interface.parseLog(l))
      .find((parsed) => parsed?.name === "MatchOpened");
    const matchId = opened!.args[0] as bigint;

    const b = await seal(playerB, LOSING_MOVE);
    await step(isVault ? "answerVault" : "answer", () =>
      isVault
        ? asB.getFunction("answerVault")(matchId, agents.B, b.move, b.proof)
        : asB.getFunction("answer")(matchId, agents.B, b.wager, b.move, b.proof),
    );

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
