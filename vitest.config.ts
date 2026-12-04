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
          testTimeout: 30_000,
        },
      },
    ],
  },
});
