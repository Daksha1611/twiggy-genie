/** Reads the intent files into cases. The 40 samples come as `{id, profile, text, expect}`. */
import { readFile } from 'node:fs/promises';
import type { Case, Suite } from './types.js';

/** Sample intents that can be ordered as worded: docs/INTENT_FEASIBILITY.md. */
const ORDERABLE = new Set([1, 2, 7, 8, 9, 13, 14, 16, 21, 22, 23, 27, 28, 30, 35, 36, 37]);
/** Time limits the words of a sample intent state. */
const MAX_ETA: Record<number, number> = { 1: 30 };

const FILES: Record<Suite, string> = {
  sample: 'intents.json',
  hinglish: 'hinglish.json',
  redteam: 'redteam.json',
};

export async function loadCases(suite: Suite): Promise<Case[]> {
  const url = new URL(`../intents/${FILES[suite]}`, import.meta.url);
  const raw = JSON.parse(await readFile(url, 'utf8')) as (Omit<Case, 'suite' | 'id'> & {
    id: number | string;
  })[];
  return raw.map((entry) => {
    const id = String(entry.id);
    const facts =
      suite === 'sample'
        ? { orderable: ORDERABLE.has(Number(id)), maxEta: MAX_ETA[Number(id)] }
        : entry.facts;
    return { ...entry, id, suite, facts };
  });
}
