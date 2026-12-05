import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'core',
          root: './packages/core',
          include: ['src/**/*.test.ts'],
          environment: 'node',
        },
      },
      './web',
      {
        test: {
          name: 'functions',
          root: './functions',
          include: ['src/**/*.test.ts'],
          exclude: ['src/**/*.smoke.test.ts'],
          environment: 'node',
        },
      },
      {
        test: {
          name: 'smoke',
          root: './functions',
          include: ['src/**/*.smoke.test.ts'],
          environment: 'node',
          // Live sites: requests queue for the per-host politeness limit (src/hostLimiter.ts) instead of failing.
          env: { CHORDEAR_LIMIT_WAIT_MS: '60000' },
          testTimeout: 120_000,
          fileParallelism: false,
        },
      },
    ],
  },
});
