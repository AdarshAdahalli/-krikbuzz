import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    globals: false,
    // Serialize test files in a single thread to prevent Neon pool contention and IPC Channel closed errors.
    fileParallelism: false,
    pool: 'threads',
    poolOptions: {
      threads: {
        singleThread: true,
      },
    },
    hookTimeout: 30_000,
    testTimeout: 30_000,
  },
});
