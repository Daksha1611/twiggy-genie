import { describe, expect, it } from 'vitest';
import { chosen } from '../src/report.js';
import type { RunFile } from '../src/types.js';

const run = (id: string, cases: number, of = 40): RunFile =>
  ({
    agent: 'genie',
    suite: 'sample',
    k: 3,
    suiteSize: of,
    complete: true,
    results: Array.from({ length: cases }, (_, i) => ({ id: String(i) })),
    requested: cases,
    runId: id,
  }) as unknown as RunFile;

describe('which run the report shows', () => {
  it('is not pushed out by a later recheck of fewer cases', () => {
    expect(chosen([run('ten', 10), run('one', 1)])).toEqual([run('ten', 10)]);
  });

  it('is the latest of two runs of the same cases', () => {
    expect(chosen([run('old', 10), run('new', 10)])).toEqual([run('new', 10)]);
  });
});
