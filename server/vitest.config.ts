import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    {
      name: "resolve-ts-source-from-js-imports",
      enforce: "pre",
      resolveId(source, importer) {
        if (!importer || !source.startsWith(".") || !source.endsWith(".js")) return null;
        const jsPath = resolve(dirname(importer), source);
        if (existsSync(jsPath)) return null;
        const tsPath = jsPath.slice(0, -3) + ".ts";
        return existsSync(tsPath) ? tsPath : null;
      },
    },
  ],
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
    pool: "forks",
    fileParallelism: false,
    // Miniflare's synchronous D1 bridge (Atomics.wait proxy) intermittently
    // loses a response id under rapid calls (cloudflare/miniflare sync-fetch
    // race). It's an infra quirk, not a parity divergence; retrying a failed
    // test is safe because each attempt starts from a reset() database.
    retry: 3,
    hookTimeout: 30000,
    testTimeout: 30000,
  },
});
