/**
 * The web app's own match, house, autoplay and restock code, run against the real contracts with the FHE
 * simulator. It catches any drift between the app's hand-written contract interface and the contracts themselves.
 * Needs the app's dependencies installed at the repository root.
 */
import { expect } from "chai";
import hre, { deployments, fhevm } from "hardhat";

// The app's own ethers, so its classes recognize what they are handed.
import { BrowserProvider, Contract, Wallet } from "../../node_modules/ethers";
import { ARENA_ABI, COIN_ABI, REGISTRY_ABI } from "../../lib/chain/abi";
import { readFunding } from "../../lib/chain/funding";
import { readPrivate, type PrivateReader } from "../../lib/chain/private";
import { QueuedSigner } from "../../lib/chain/signer";
import { prizeTokenOf, readBalance, readStanding } from "../../lib/dashboard/chain";
import { ethersGuestChain } from "../../lib/guest/chain";
import { onboardGuest } from "../../lib/guest/onboard";
import { createWelcome } from "../../lib/guest/welcome";
import { playAutoplayRound } from "../../lib/house/autoplay";
import { restockSponsor } from "../../lib/house/sponsor";
import { answerChallenge, restockPool, type HouseDeps } from "../../lib/house/turn";
import { AUTOPLAY_GAP, ethersArena, Status } from "../../lib/match/arena";
import { createLiveSource } from "../../lib/match/live";
import { pendingMatches } from "../../lib/match/pending";
import { sealAutoplay, type Relayer } from "../../lib/match/relayer";
import { memoryStore } from "../../lib/guest/storage";

const COIN = 1_000_000n;

const relayer: Relayer & PrivateReader = {
  createEncryptedInput: (contract, user) => fhevm.createEncryptedInput(contract, user),
  publicDecrypt: (handles) => fhevm.publicDecrypt(handles),
  generateKeypair: () => fhevm.generateKeypair(),
  createEIP712: (...args) => fhevm.createEIP712(...args),
  userDecrypt: (...args) => fhevm.userDecrypt(...args),
};

const move = { slot: 3, grip: 100, precision: 0 } as const;

describe("the app against the contracts", function () {
  this.timeout(120_000);

  before(function () {
    if (!fhevm.isMock) this.skip();
  });

  it("sets up players, plays every kind of match, and keeps itself stocked", async function () {
    const provider = new BrowserProvider(hre.network.provider, undefined, { cacheTimeout: -1 });
    provider.pollingInterval = 50;
    const signerFor = async (index: number) => new QueuedSigner(await provider.getSigner(index));
    const [houseSigner, sponsorSigner, funder] = [await signerFor(5), await signerFor(6), await signerFor(7)];
    const house = await houseSigner.getAddress();
    const sponsor = await sponsorSigner.getAddress();

    process.env.SPONSOR_ADDRESS = sponsor;
    await deployments.run(["ClawFi"], {
      resetMemory: true,
      deletePreviousDeployments: true,
      writeDeploymentsToFiles: false,
    });
    delete process.env.SPONSOR_ADDRESS;
    const address = async (name: string) => (await deployments.get(name)).address;
    const config = {
      chainId: 31337,
      rpcUrl: "",
      registry: await address("AgentRegistry"),
      coin: await address("Claw"),
      arena: await address("ClawArena"),
    };

    // ── Setup: the player sends nothing ──
    const coin = new Contract(config.coin, COIN_ABI, funder);
    const registry = new Contract(config.registry, REGISTRY_ABI, funder);
    const welcome = createWelcome(
      {
        getBalance: (a) => provider.getBalance(a),
        lastClaim: async (a) => (await coin.lastClaim(a)) as bigint,
        agentOf: async (a) => (await registry.agentOf(a)) as bigint,
        sendFunds: async (to, value) => void (await (await funder.sendTransaction({ to, value })).wait()),
        claimFor: async (a) => void (await (await coin.claimFor(a)).wait()),
        registerFor: async (a) => void (await (await registry.registerAgentFor(a)).wait()),
        funding: async () => ({ min: (await readFunding(provider)).min, amount: 10n ** 18n }),
      },
      { perAddressPerDay: 9, perIpPerDay: 99, globalPerDay: 99 },
    );
    const join = async () => {
      const wallet = new Wallet(Wallet.createRandom().privateKey, provider);
      const { agentId } = await onboardGuest({
        chain: ethersGuestChain(wallet.address, provider as never, config),
        setUp: async (a) => void (await welcome(a, "test")),
        pollMs: 20,
      });
      return { wallet, agentId, signer: new QueuedSigner(wallet) };
    };

    // The house and the sponsor are funded accounts; the house is a player too.
    await welcome(house, "house");
    const houseDeps: HouseDeps = {
      address: house,
      agentId: (await registry.agentOf(house)) as bigint,
      arenaAddress: config.arena,
      arena: ethersArena(houseSigner, config.arena),
      relayer,
      wager: () => 25n * COIN,
      pickMove: () => ({ slot: 1, grip: 0, precision: 0 }), // never grabs, so results are certain
    };
    expect(await restockPool(houseDeps, 0, 3)).to.eq(3);

    const player = (who: Awaited<ReturnType<typeof join>>, machineId: number) =>
      createLiveSource({
        player: who.wallet.address,
        agentId: who.agentId,
        machineId,
        arenaAddress: config.arena,
        arena: ethersArena(who.signer, config.arena),
        relayer: async () => relayer,
        pending: pendingMatches(memoryStore()),
        ensureFunds: async () => {},
        house: { address: house, answer: (id) => answerChallenge(houseDeps, id), restock: () => {} },
        pollMs: 50,
        rivalWaitMs: 20_000,
        payoutGraceMs: 50,
        answerTimeoutMs: 20_000,
      });
    const nothing = () => {};
    const stay = new AbortController().signal;
    const arenaRead = new Contract(config.arena, ARENA_ABI, provider);
    const settled = async (matchId: bigint) => {
      for (let i = 0; i < 200; i++) {
        if (Number((await arenaRead.matchInfo(matchId)).status) === Status.Settled) return;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error(`match ${matchId} was never paid out`);
    };

    // ── A first player takes one of the house's waiting challenges ──
    const alice = await join();
    const first = await player(alice, 0).play(move, nothing, stay, 10);
    expect(first).to.deep.eq({ winner: "you", capturedSlot: 3, rival: "computer" });
    for (let id = 1n; id <= 3n; id++) {
      if (Number((await arenaRead.matchInfo(id)).status) !== Status.Open) await settled(id);
    }

    // ── A second player sees that someone is around, posts, and the first answers ──
    const bob = await join();
    const posting = player(bob, 0).play({ slot: 2, grip: 0, precision: 100 }, nothing, stay, 5);
    for (let i = 0; i < 200 && (await arenaRead.matchCount()) < 4n; i++) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const answering = player(alice, 0).play(move, nothing, stay, 5);
    expect((await answering).winner).to.eq("you");
    expect((await posting).winner).to.eq("opponent");
    expect([(await answering).rival, (await posting).rival]).to.deep.eq(["player", "player"]);
    await settled(4n);

    const standing = await readStanding(arenaRead, alice.agentId);
    expect([standing.played, standing.wins, standing.bears[0]]).to.deep.eq([2, 2, 2]);
    expect(standing.recent[0]).to.deep.include({ matchId: 4n, result: "won" });
    // 1,000 to start, plus 10 from the house and 5 from bob.
    expect(await readBalance(relayer, alice.wallet, provider, config.coin)).to.eq(1015n * COIN);

    // ── Autoplay: switched on by the player, played by the house's account ──
    const sealed = await sealAutoplay(relayer, config.arena, alice.wallet.address, 10n * COIN, 15n * COIN, 0);
    const own = new Contract(config.arena, ARENA_ABI, alice.signer);
    const [perMatch, budget, style] = sealed.handles;
    const until = Math.floor(Date.now() / 1000) + 3600;
    await (await own.setAutoplay(alice.agentId, house, perMatch, budget, style, sealed.proof, until)).wait();
    const arenaHouse = new Contract(config.arena, ARENA_ABI, houseSigner);
    const rounds = () =>
      playAutoplayRound({
        address: house,
        arenaAddress: config.arena,
        arena: houseDeps.arena,
        relayer,
        agents: async () => [...((await arenaHouse.autoplayAgents()) as bigint[])],
        settings: async (id) => {
          const set = await arenaHouse.autoplayOf(id);
          return {
            owner: set.owner,
            operator: set.operator,
            until: Number(set.until),
            nextAt: Number(set.nextAt),
            remaining: set.remaining,
            style: set.style,
          };
        },
        readPrivate: (handles) => readPrivate(relayer, houseSigner.signer as never, config.arena, handles),
      });
    expect(await rounds()).to.eq(1);
    expect((await readStanding(arenaRead, alice.agentId)).played).to.eq(3);
    // The app tells an agent from a person by this: autoplay books the next turn from the moment it answered.
    const autoplayed = (await readStanding(arenaRead, alice.agentId)).recent[0].matchId;
    const answered =
      Number((await arenaRead.matchInfo(autoplayed)).deadline) - Number(await arenaRead.decryptTimeout());
    expect((await houseDeps.arena.autoplayClock(alice.agentId)).nextAt).to.eq(answered + AUTOPLAY_GAP);
    await (await own.stopAutoplay(alice.agentId)).wait();
    expect(await arenaHouse.autoplayAgents()).to.deep.eq([]);

    // ── The Sponsored machine: stock it, wait on it, win a prize, and top it up again ──
    const sponsorDeps = async () => ({
      runner: sponsorSigner,
      address: sponsor,
      vaultAddress: await address("PrizeVault"),
      relayer,
      machineId: 1,
    });
    expect(await restockSponsor(await sponsorDeps())).to.deep.eq([1, 2, 3, 4, 5]);
    expect(await restockSponsor(await sponsorDeps())).to.deep.eq([1, 2, 3, 4, 5]); // the reserves
    expect(await restockPool(houseDeps, 1, 2)).to.eq(2);

    const carol = await join();
    const prize = await player(carol, 1).play(move, nothing, stay);
    expect(prize).to.deep.eq({ winner: "you", capturedSlot: 3, rival: "computer" });
    for (let i = 0; i < 200 && (await arenaRead.activeMatch(1)) !== 0n; i++) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const token = await prizeTokenOf(arenaRead);
    expect(await readBalance(relayer, carol.wallet, provider, token)).to.eq(300n * COIN);
    expect(await restockSponsor(await sponsorDeps())).to.deep.eq([3]); // bear 3's reserve
  });
});
