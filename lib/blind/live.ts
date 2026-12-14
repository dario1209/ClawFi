/** Blind Claw on the network, seen and played by one account. */
import { Contract, ZeroHash } from "ethers";
import { COIN_ABI } from "../chain/abi";
import type { KeyValueStore } from "../guest/storage";
import {
  allowMachine,
  answerSplit,
  cancelMatch,
  finishMatch,
  matchesOf,
  postSplit,
  readInfo,
  readTokens,
  sealSplit,
  STATUS,
  Taken,
  waitingSplits,
  type Info,
  type Seat,
  type Token,
} from "./actions";
import { takesFrom, winnerOf, type Split } from "./rules";
import { BlindError, UNIT, type BlindSource, type Coin, type Progress, type Result, type Waiting } from "./types";

export type LiveBlindDeps = Seat & {
  /** Reads the account's private balance of a token, from its handle. */
  readBalance: (token: string, handle: string) => Promise<bigint>;
  ensureFunds: () => Promise<void>;
  /** The computer player's address, or null when there is none. */
  computer: () => Promise<string | null>;
  /** Asks the server for the computer to answer a split. */
  askComputer: (matchId: bigint) => Promise<void>;
  /** Asks the server to pay out an answered match. */
  askServer: (matchId: bigint) => Promise<void>;
  /** Where the splits still to be shown are kept. */
  store: KeyValueStore;
  /** How long another player is given before the computer is asked. */
  rivalWaitMs?: number;
  /** How long the computer is given to answer. */
  answerWaitMs?: number;
  /** How long the server is given to pay out before this account does it itself. */
  patienceMs?: number;
  pollMs?: number;
};

/** A split that has been sent and whose result the player has not seen. */
type Kept = { id: string; split: Split };
/** How many waiting splits are tried before posting one instead. */
const TRIES = 3;
/** How far back an account looks for a split the browser lost track of. */
const LOOK_BACK = 5;

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function createLiveBlind(deps: LiveBlindDeps): BlindSource {
  const { address, machine, signer } = deps;
  // Short: a split the computer was not asked about yet can still be answered by a player while it gets ready.
  const rivalWaitMs = deps.rivalWaitMs ?? 2_000;
  const answerWaitMs = deps.answerWaitMs ?? 60_000;
  const patienceMs = deps.patienceMs ?? 15_000;
  const pollMs = deps.pollMs ?? 1500;
  const key = `clawfi.blind.pending.${address.toLowerCase()}`;

  let tokens: Promise<Token[]> | null = null;
  const readAll = () =>
    (tokens ??= readTokens(machine, signer).catch((error) => {
      tokens = null;
      throw error;
    }));
  const coinOf = ({ index, name, entry }: Token): Coin => ({ index, name, entry });
  const allowed = new Set<number>();

  const kept = (): Kept[] => {
    try {
      const saved = JSON.parse(deps.store.get(key) ?? "[]") as Kept[];
      return Array.isArray(saved) ? saved : [];
    } catch {
      return [];
    }
  };
  const keep = (id: bigint, split: Split) =>
    deps.store.set(key, JSON.stringify([...kept().filter((k) => k.id !== String(id)), { id: String(id), split }]));
  const forget = (id: bigint) => deps.store.set(key, JSON.stringify(kept().filter((k) => k.id !== String(id))));

  async function balanceOf(token: Token): Promise<bigint> {
    const handle = (await new Contract(token.address, COIN_ABI, signer).confidentialBalanceOf(address)) as string;
    return handle === ZeroHash ? 0n : deps.readBalance(token.address, handle);
  }

  async function resultOf(id: bigint, info: Info, split: Split): Promise<Result> {
    const first = same(info.ownerA, address);
    const takes = takesFrom(first ? info.takenA : info.takenB, first ? info.takenB : info.takenA);
    const computer = await deps.computer().catch(() => null);
    const other = first ? info.ownerB : info.ownerA;
    return {
      id,
      coin: coinOf((await readAll())[info.token]),
      split,
      takes,
      winner: winnerOf(takes),
      rival: computer && same(other, computer) ? "computer" : "player",
    };
  }

  /** Waits for an answered match to be paid out: by the server, or by this account if the server is slow. */
  async function settle(id: bigint): Promise<Info> {
    void deps.askServer(id).catch((error) => console.warn("the server was not reached", error));
    const patient = Date.now() + patienceMs;
    for (;;) {
      const info = await readInfo(machine, signer, id);
      if (info.status === STATUS.Settled) return info;
      if (info.status !== STATUS.Resolving) throw new BlindError("That match was cancelled, and your entry is back.");
      if (Date.now() >= patient) {
        try {
          await finishMatch(deps, id);
        } catch (error) {
          if (Date.now() / 1000 < info.deadline) throw error;
          await cancelMatch(deps, id);
        }
      } else {
        await sleep(pollMs);
      }
    }
  }

  async function finished(id: bigint, split: Split): Promise<Result> {
    const result = await resultOf(id, await settle(id), split);
    forget(id);
    return result;
  }

  /** Answers a split that is already waiting, a real player's before the computer's. */
  async function takeWaiting(token: number, split: Split, progress: Progress): Promise<bigint | null> {
    const computer = await deps.computer().catch(() => null);
    const open = await Promise.all(
      (await waitingSplits(machine, signer, token)).map(async (id) => ({
        id,
        info: await readInfo(machine, signer, id),
      })),
    );
    const others = open
      .filter(({ info }) => info.status === STATUS.Open && !same(info.ownerA, address))
      .sort(
        (a, b) =>
          Number(Boolean(computer && same(a.info.ownerA, computer))) -
            Number(Boolean(computer && same(b.info.ownerA, computer))) || Number(a.id - b.id),
      );
    if (others.length === 0) return null;
    progress("sealing");
    const sealed = await sealSplit(deps, split);
    progress("sending");
    for (const { id } of others.slice(0, TRIES)) {
      try {
        await answerSplit(deps, id, sealed);
        return id;
      } catch (error) {
        if (!(error instanceof Taken)) throw error;
      }
    }
    return null;
  }

  /** Waits for someone to answer a posted split: another player for a while, then the computer. */
  async function awaitRival(id: bigint): Promise<boolean> {
    const started = Date.now();
    let asked = false;
    for (;;) {
      const info = await readInfo(machine, signer, id);
      if (info.status !== STATUS.Open) return true;
      const waited = Date.now() - started;
      if (!asked && waited >= rivalWaitMs) {
        asked = true;
        const computer = await deps.computer().catch(() => null);
        if (!computer) return false;
        void deps.askComputer(id).catch((error) => console.warn("the computer was not reached", error));
      }
      if (waited >= rivalWaitMs + answerWaitMs) return false;
      await sleep(pollMs);
    }
  }

  return {
    kind: "live",

    coins: async () => (await readAll()).map(coinOf),

    async balance(index) {
      try {
        return await balanceOf((await readAll())[index]);
      } catch (error) {
        console.warn("balance unavailable", error);
        return null;
      }
    },

    async play(index, split, progress) {
      progress("preparing");
      const token = (await readAll())[index];
      await deps.ensureFunds();
      if (!allowed.has(index)) {
        await allowMachine(deps, token);
        allowed.add(index);
      }
      // An entry that cannot be paid moves nothing and says nothing, so it is checked before sending.
      if ((await balanceOf(token)) < token.entry) {
        const entry = Number(token.entry) / Number(UNIT);
        throw new BlindError(`You need ${entry} ${token.name} to play. Get free test coins first.`);
      }

      const answered = await takeWaiting(index, split, progress);
      if (answered !== null) {
        keep(answered, split);
        progress("comparing");
        return finished(answered, split);
      }

      progress("sealing");
      const sealed = await sealSplit(deps, split);
      progress("sending");
      const id = await postSplit(deps, index, sealed);
      keep(id, split);
      progress("finding");
      if (!(await awaitRival(id))) return { id, coin: coinOf(token), split };
      progress("comparing");
      return finished(id, split);
    },

    async catchUp() {
      const waiting: Waiting[] = [];
      const results: Result[] = [];
      const saved = new Map(kept().map((k) => [k.id, k.split]));
      // Looked up on the machine too, in case the browser closed before it could note one.
      const recent = (await matchesOf(machine, signer, address)).slice(-LOOK_BACK).map(String);
      const all = await readAll();
      for (const id of new Set([...saved.keys(), ...recent])) {
        const matchId = BigInt(id);
        const info = await readInfo(machine, signer, matchId);
        const split = saved.get(id);
        if (info.status === STATUS.Open && same(info.ownerA, address)) {
          waiting.push({ id: matchId, coin: coinOf(all[info.token]), split: split ?? [0, 0, 0, 0, 0] });
        } else if (info.status === STATUS.Resolving) {
          results.push(await finished(matchId, split ?? [0, 0, 0, 0, 0]));
        } else if (split) {
          if (info.status === STATUS.Settled) results.push(await resultOf(matchId, info, split));
          forget(matchId);
        }
      }
      return { waiting, results };
    },

    async withdraw(id) {
      await deps.ensureFunds();
      await cancelMatch(deps, id);
      forget(id);
    },
  };
}
