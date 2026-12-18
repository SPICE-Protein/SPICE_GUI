import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Opt-in live-model evaluation. Kept separate from vitest.config.ts so the CI
// suite never reaches the network; run it with `pnpm ai:eval`.
export default defineConfig({
  resolve: {
    alias: {
      $lib: fileURLToPath(new URL('./src/lib', import.meta.url))
    }
  },
  test: {
    include: ['tests/**/*.eval.ts'],
    environment: 'node',
    testTimeout: Number(process.env.SPICE_AI_TIMEOUT_MS ?? 180_000),
    hookTimeout: Number(process.env.SPICE_AI_TIMEOUT_MS ?? 180_000),
    fileParallelism: false
  }
});
