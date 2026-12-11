import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./", import.meta.url)) } },
  test: {
    environment: "node",
    include: ["lib/**/*.test.ts"],
    // Integration tests need a local chain and are skipped unless one is configured. See chain.integration.test.ts.
    testTimeout: 30_000,
  },
});
