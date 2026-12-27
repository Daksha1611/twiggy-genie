import { availableParallelism } from 'node:os';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: ['apps/*', 'packages/*', 'evals'],
    // More files at once than this stalls the database they all seed.
    maxWorkers: Math.min(6, availableParallelism()),
  },
});
