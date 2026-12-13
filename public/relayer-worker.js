// Runs Zama's relayer SDK off the page's main thread, so sealing a move never freezes the claw.
// lib/match/browser.ts is the other end. The SDK itself is copied here by scripts/copy-relayer.mjs.
importScripts("/relayer/relayer-sdk-js.js");

let instance = null;

async function start(rpcUrl) {
  const sdk = self.relayerSDK;
  const files = { tfheParams: "/relayer/tfhe_bg.wasm", kmsParams: "/relayer/kms_lib_bg.wasm" };
  // Several threads need an isolated page (see next.config.ts). Without one, a single thread still works.
  const threads = self.crossOriginIsolated ? Math.min(self.navigator.hardwareConcurrency || 1, 8) : undefined;
  await sdk.initSDK({ ...files, thread: threads });
  return sdk.createInstance({ ...sdk.SepoliaConfig, network: rpcUrl });
}

const methods = {
  async encrypt(relayer, contract, user, values) {
    const input = relayer.createEncryptedInput(contract, user);
    for (const { bits, value } of values) input[`add${bits}`](value);
    return input.encrypt();
  },
  publicDecrypt: (relayer, handles) => relayer.publicDecrypt(handles),
  generateKeypair: (relayer) => relayer.generateKeypair(),
  createEIP712: (relayer, ...args) => relayer.createEIP712(...args),
  userDecrypt: (relayer, ...args) => relayer.userDecrypt(...args),
};

self.onmessage = async ({ data: { id, method, args } }) => {
  try {
    if (method === "init") {
      instance ??= start(args[0]);
      await instance;
      return self.postMessage({ id, result: true });
    }
    self.postMessage({ id, result: await methods[method](await instance, ...args) });
  } catch (error) {
    instance = method === "init" ? null : instance; // let the next match try to start again
    self.postMessage({ id, error: String(error?.message ?? error) });
  }
};
