import type { Relayer } from "./relayer";

/** What the prebuilt SDK script puts on `window`. */
type RelayerScript = {
  initSDK(options: { tfheParams: string; kmsParams: string }): Promise<boolean>;
  createInstance(config: object): Promise<Relayer>;
  SepoliaConfig: object;
};

declare global {
  interface Window {
    relayerSDK?: RelayerScript;
  }
}

/** Copied from the installed package by scripts/copy-relayer.mjs. */
const FILES = "/relayer";

function loadScript(): Promise<RelayerScript> {
  return new Promise((done, fail) => {
    if (window.relayerSDK) return done(window.relayerSDK);
    const script = document.createElement("script");
    script.src = `${FILES}/relayer-sdk-js.js`;
    script.onload = () => (window.relayerSDK ? done(window.relayerSDK) : fail(new Error("The SDK did not start")));
    script.onerror = () => {
      script.remove();
      fail(new Error("The SDK could not be loaded"));
    };
    document.head.append(script);
  });
}

let instance: Promise<Relayer> | null = null;

/**
 * Zama's relayer SDK in the browser. Loading it fetches its WebAssembly and the network's public key, so it is
 * started once, as early as possible, and reused.
 */
export function browserRelayer(rpcUrl: string): Promise<Relayer> {
  instance ??= (async () => {
    const sdk = await loadScript();
    await sdk.initSDK({ tfheParams: `${FILES}/tfhe_bg.wasm`, kmsParams: `${FILES}/kms_lib_bg.wasm` });
    return sdk.createInstance({ ...sdk.SepoliaConfig, network: rpcUrl });
  })().catch((error) => {
    instance = null; // let the next match try again
    throw error;
  });
  return instance;
}
