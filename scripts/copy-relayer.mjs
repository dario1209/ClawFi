// Puts Zama's prebuilt browser SDK and its WebAssembly in public/, from the installed package. The app loads it
// as a plain script in a worker: Turbopack never finishes compiling the SDK's own worker setup.
import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const from = resolve(root, "node_modules/@zama-fhe/relayer-sdk/bundle");

mkdirSync(resolve(root, "public/relayer"), { recursive: true });
for (const [source, target] of [
  ["relayer-sdk-js.umd.cjs", "relayer/relayer-sdk-js.js"], // served as JavaScript only under a .js name
  ["tfhe_bg.wasm", "relayer/tfhe_bg.wasm"],
  ["kms_lib_bg.wasm", "relayer/kms_lib_bg.wasm"],
  ["workerHelpers.js", "workerHelpers.js"], // the SDK asks for its thread script at the site's root
]) {
  copyFileSync(resolve(from, source), resolve(root, "public", target));
}
