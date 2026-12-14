import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    include: ["src/**/*.test.ts", "e2e/support/**/*.test.ts"],
    setupFiles: ["./src/features/foundation/test-network.ts"],
  },
});
