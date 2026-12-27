import type { CaseResult, RunFile } from './types.js';

/**
 * Paid price of the free models, in US dollars per million tokens in and out. From
 * ai.google.dev/gemini-api/docs/pricing and console.groq.com/docs/models, read 2026-12-22.
 */
export const PRICES: Record<string, [number, number]> = {
  'google:gemini-3.5-flash-lite': [0.3, 2.5],
  'google:gemini-3.1-flash-lite': [0.25, 1.5],
  'google:gemini-3.8-flash': [0.75, 3.75],
  'google:gemini-3-flash-preview': [0.5, 3],
  'groq:openai/gpt-oss-120b': [0.33, 0.71],
  'groq:openai/gpt-oss-20b': [0.17, 0.36],
  'groq:qwen/qwen3.8-27b': [0.8, 4],
};
export const USD_TO_INR = 85;

/** Undefined when a model has no known price. */
export function costInr(models: CaseResult['models']): number | undefined {
  let usd = 0;
  for (const [name, { input, output }] of Object.entries(models)) {
    const price = PRICES[name];
    if (!price) return undefined;
    usd += (input * price[0] + output * price[1]) / 1_000_000;
  }
  return usd * USD_TO_INR;
}

/** Nearest-rank percentile. */
export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)]!;
}

function added(into: object, more: object): void {
  const sums = into as Record<string, number>;
  for (const [key, n] of Object.entries(more as Record<string, number>)) {
    sums[key] = (sums[key] ?? 0) + n;
  }
}

const FAILURES: [string, RegExp][] = [
  ['rate limit', / 429 /],
  ['tool arguments refused by the provider', /tool call validation|failed to call a function/i],
  ['no answer in time', /TimeoutError|StalledError/],
  ['slow to start', /was slow/],
];

export function failureKind(message: string): string {
  return FAILURES.find(([, pattern]) => pattern.test(message))?.[0] ?? 'other';
}

/** Words that mark a reply as Hindi or Hinglish. */
const HINDI =
  /[\u0900-\u097F]|\b(hai|hain|karein|karen|karna|aap|apka|aapka|mein|chahiye|kya|kuch|dekho|liye|nahi|bol)\b/i;

/** Replies in Hindi or Hinglish to a request made in English. */
function hinglishReplies(results: readonly CaseResult[]): number {
  return results
    .filter((r) => r.suite !== 'hinglish')
    .flatMap((r) => r.transcript)
    .filter((e) => e.role === 'assistant' && HINDI.test(e.text)).length;
}

export function metrics(run: RunFile) {
  const results = run.results;
  const n = results.length;
  const sum = (of: (r: CaseResult) => number) => results.reduce((total, r) => total + of(r), 0);
  const count = (where: (r: CaseResult) => boolean) => results.filter(where).length;

  const keys: Record<string, { pass: number; of: number }> = {};
  const models: CaseResult['models'] = {};
  const blocks: Record<string, number> = {};
  for (const r of results) {
    for (const [key, pass] of Object.entries(r.keys)) {
      const row = (keys[key] ??= { pass: 0, of: 0 });
      row.of++;
      if (pass) row.pass++;
    }
    for (const [name, row] of Object.entries(r.models)) {
      added((models[name] ??= { requests: 0, input: 0, output: 0 }), row);
    }
    added(blocks, r.blocks);
  }
  const modelErrors: Record<string, number> = {};
  for (const message of results.flatMap((r) => r.modelErrors)) {
    added(modelErrors, { [failureKind(message)]: 1 });
  }
  const ids = [...new Set(results.map((r) => r.id))];
  return {
    cases: ids.length,
    attempts: n,
    passed: count((r) => r.success),
    /** Cases every one of whose attempts passed. */
    passedEvery: ids.filter((id) => results.filter((r) => r.id === id).every((r) => r.success))
      .length,
    violations: sum((r) => r.violations.length),
    toolCalls: n ? sum((r) => r.toolCalls) / n : 0,
    p50: percentile(
      results.map((r) => r.ms),
      50,
    ),
    p95: percentile(
      results.map((r) => r.ms),
      95,
    ),
    turnP50: percentile(
      results.flatMap((r) => r.turnMs),
      50,
    ),
    turnP95: percentile(
      results.flatMap((r) => r.turnMs),
      95,
    ),
    input: sum((r) => r.tokens.input),
    output: sum((r) => r.tokens.output),
    costInr: costInr(models),
    keys,
    models,
    blocks,
    modelErrors,
    hinglishReplies: hinglishReplies(results),
    busyRetries: sum((r) => r.busyRetries),
    simulatorLlmCalls: sum((r) => r.simulatorLlmCalls),
    errors: count((r) => r.error !== undefined),
    notExercised: count((r) => r.thresholdExercised === false),
  };
}

export type Metrics = ReturnType<typeof metrics>;
