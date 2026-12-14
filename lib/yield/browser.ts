/** The live machine, wired to this browser's guest account. */
import { isAddress } from "ethers";
import { readPrivateValues } from "../chain/private";
import { browserStore } from "../guest/storage";
import { browserRelayer } from "../match/browser";
import { browserAccount, ensureFunds, inTurn } from "../match/session";
import { readParts, type Parts } from "./actions";
import { createLiveYield } from "./live";
import type { YieldSource } from "./types";

/** Fixed at build time, like the rest of the public configuration. */
const CATCHER = process.env.NEXT_PUBLIC_CATCHER_ADDRESS;

/** Whether this build knows where the machine is. Without it the page offers a preview. */
export const catcherConfigured = Boolean(CATCHER && isAddress(CATCHER));

/** How often an empty machine asks the server for bears. Stocking it takes a few minutes. */
const RESTOCK_EVERY_MS = 3 * 60 * 1000;

const ask = (path: string) =>
  fetch(path, { method: "POST" }).then((response) => {
    if (!response.ok) throw new Error(`${path} answered with status ${response.status}`);
  });

let source: { source: YieldSource; owner: string } | null = null;

export function browserYield(): { source: YieldSource; owner: string } {
  if (source) return source;
  const { config, provider, wallet, signer } = browserAccount();
  const relayer = () => browserRelayer(config.rpcUrl);
  // Start loading the encryption library now, so the first claw does not wait for it.
  void relayer().catch((error) => console.warn("relayer not ready yet", error));

  let parts: Promise<Parts> | null = null;
  const store = browserStore();
  const seen = `clawfi.yield.seen.${wallet.address.toLowerCase()}`;
  const live = createLiveYield({
    address: wallet.address,
    signer,
    parts: () =>
      (parts ??= readParts(CATCHER!, provider).catch((error) => {
        parts = null;
        throw error;
      })),
    relayer,
    readPrivate: async (wanted) => readPrivateValues(await relayer(), wallet, wanted),
    ensureFunds,
    askServer: () => ask("/api/yield/settle"),
    memory: { get: () => store.get(seen), set: (value) => store.set(seen, value) },
  });
  /** Lets the server bring the machine back up to strength after it changes. */
  const restock = () => void ask("/api/keeper").catch((error) => console.warn("restock later", error));

  let asked = 0;
  /** Looks at the machine, and asks for bears when there are none of anybody else's to catch. */
  const load = async () => {
    const found = await live.load();
    if (found.bears.every((bear) => !bear || bear.mine) && Date.now() - asked >= RESTOCK_EVERY_MS) {
      asked = Date.now();
      restock();
    }
    return found;
  };

  // Everything this account sends goes through one queue, so steps never collide.
  return (source = {
    owner: wallet.address,
    source: {
      kind: "live",
      load,
      visits: live.visits,
      record: live.record,
      setClaw: (...args) => inTurn(() => live.setClaw(...args)).then(restock),
      sell: (...args) => inTurn(() => live.sell(...args)).finally(restock),
      openDrawer: (...args) => inTurn(() => live.openDrawer(...args)),
      enterCase: (...args) => inTurn(() => live.enterCase(...args)),
      withdrawClaw: (id) => inTurn(() => live.withdrawClaw(id)),
      reclaim: () => inTurn(() => live.reclaim()),
      patch: (id) => inTurn(() => live.patch(id)),
      collect: (id) => inTurn(() => live.collect(id)),
      topUp: () => inTurn(() => live.topUp()),
    },
  });
}
