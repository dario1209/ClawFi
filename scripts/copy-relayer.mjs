// Puts Zama's prebuilt browser SDK and its WebAssembly in public/, from the installed package. The app loads it
// as a plain script: Turbopack never finishes compiling the SDK's own worker setup.
import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const from = resolve(root, "node_modules/@zama-fhe/relayer-sdk/bundle");
const to = resolve(root, "public/relayer");

mkdirSync(to, { recursive: true });
for (const [source, target] of [
  ["relayer-sdk-js.umd.cjs", "relayer-sdk-js.js"], // served as JavaScript only under a .js name
  ["tfhe_bg.wasm", "tfhe_bg.wasm"],
  ["kms_lib_bg.wasm", "kms_lib_bg.wasm"],
]) {
  copyFileSync(resolve(from, source), resolve(to, target));
}
