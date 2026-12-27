import { defineProject } from 'vitest/config';

export default defineProject({
  test: {
    // Each integration file seeds its own database, all at once; the defaults are too short then.
    testTimeout: 20_000,
    hookTimeout: 60_000,
  },
});
