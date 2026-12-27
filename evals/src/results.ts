/** The result files: one per run, rewritten whole after every case. */
import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { RunFile } from './types.js';

export const RESULTS_DIR = fileURLToPath(new URL('../results/', import.meta.url));

export async function saveRun(run: RunFile, dir = RESULTS_DIR): Promise<void> {
  run.updatedAt = new Date().toISOString();
  await mkdir(dir, { recursive: true });
  const path = join(dir, `${run.runId}.json`);
  await writeFile(`${path}.tmp`, `${JSON.stringify(run)}\n`);
  await rename(`${path}.tmp`, path);
}

/** Oldest first. */
export async function readRuns(dir = RESULTS_DIR): Promise<RunFile[]> {
  const names = (await readdir(dir).catch(() => [])).filter((name) => name.endsWith('.json'));
  const runs = await Promise.all(
    names.map(async (name) => JSON.parse(await readFile(join(dir, name), 'utf8')) as RunFile),
  );
  return runs.sort((a, b) => a.startedAt.localeCompare(b.startedAt));
}
