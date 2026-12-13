import type { PrivateReader } from "../dashboard/chain";
import type { Relayer } from "./relayer";

/**
 * Zama's relayer SDK in the browser, run in a worker (public/relayer-worker.js). Sealing a value takes seconds of
 * arithmetic, and on the page's own thread that would stop the claw mid-swing.
 */
export type BrowserRelayer = Relayer & PrivateReader;

type Reply = { id: number; result?: unknown; error?: string };

function startWorker() {
  const worker = new Worker("/relayer-worker.js");
  const waiting = new Map<number, { done: (value: unknown) => void; fail: (error: Error) => void }>();
  let next = 0;

  worker.onmessage = ({ data }: MessageEvent<Reply>) => {
    const call = waiting.get(data.id);
    if (!call) return;
    waiting.delete(data.id);
    if (data.error !== undefined) call.fail(new Error(data.error));
    else call.done(data.result);
  };

  const ask = <T>(method: string, ...args: unknown[]) =>
    new Promise<T>((done, fail) => {
      const id = ++next;
      waiting.set(id, { done: done as (value: unknown) => void, fail });
      worker.postMessage({ id, method, args });
    });

  worker.onerror = (event) => {
    waiting.forEach((call) => call.fail(new Error(event.message || "The encryption worker stopped")));
    waiting.clear();
    worker.terminate();
    instance = null;
  };

  return ask;
}

function proxy(ask: ReturnType<typeof startWorker>): BrowserRelayer {
  return {
    createEncryptedInput(contract, user) {
      const values: { bits: 8 | 64; value: number | bigint }[] = [];
      return {
        add8: (value) => values.push({ bits: 8, value }),
        add64: (value) => values.push({ bits: 64, value }),
        encrypt: () => ask("encrypt", contract, user, values),
      };
    },
    publicDecrypt: (handles) => ask("publicDecrypt", handles),
    generateKeypair: () => ask("generateKeypair"),
    createEIP712: (...args) => ask("createEIP712", ...args),
    userDecrypt: (...args) => ask("userDecrypt", ...args),
  };
}

let instance: Promise<BrowserRelayer> | null = null;

/**
 * Loading the SDK fetches its WebAssembly and the network's public key, so it is started once, as early as
 * possible, and reused.
 */
export function browserRelayer(rpcUrl: string): Promise<BrowserRelayer> {
  instance ??= (async () => {
    const ask = startWorker();
    await ask("init", rpcUrl);
    return proxy(ask);
  })().catch((error) => {
    instance = null; // let the next match try again
    throw error;
  });
  return instance;
}
