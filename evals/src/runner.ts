/**
 * Runs a suite within the free limits: one case at a time, paced, saved after each, and resumable.
 * When no model can answer it waits and tries the case again, and after a few tries stops, so that
 * an empty quota is never counted as the agent failing.
 */
import { execFileSync } from 'node:child_process';
import { generateText, type LanguageModel } from 'ai';
import { createLlm } from '../../apps/server/src/agent/llm.js';
import type { Config } from '../../apps/server/src/config.js';
import { loadCases } from './adapter.js';
import { metered, type Request } from './meter.js';
import { readRuns, saveRun } from './results.js';
import { runCase, type Deps } from './runCase.js';
import type { AgentName, Case, RunFile, Suite } from './types.js';
import type { World } from './world.js';

const BUSY_BACKOFF_S = [60, 120, 240, 480];
/** The naive agent is not the product, so it may wait longer for a model than Genie does. */
const NAIVE_MAX_WAIT_MS = 90_000;
const SIMULATOR_MODEL = 'openai/gpt-oss-20b';

export interface Options {
  agent: AgentName;
  suite: Suite;
  k: number;
  only?: string[];
  /** At most this many cases now; `--resume` does the rest. */
  batch?: number;
  /** `true` for the last unfinished run of this kind, or a run id. */
  resume?: string | true;
  ownServer: boolean;
  /** The least time between two agent turns. */
  paceMs: number;
}

/** Read once, as the code is: a file edited during a run does not change what is running. */
let started: string | undefined;
const commit = () => (started ??= readCommit());

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** The commit the running code came from, marked `+` when it had uncommitted changes. */
function readCommit(): string {
  const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim();
  const changed = git('status', '--porcelain', '--', ':/apps', ':/packages', ':/evals/src');
  return `${git('rev-parse', '--short', 'HEAD')}${changed ? '+' : ''}`;
}

function models(config: Config, agent: AgentName): Deps {
  const requests: Request[] = [];
  const log: string[] = [];
  const llm = createLlm(config, {
    ...(agent === 'naive' ? { maxWaitMs: NAIVE_MAX_WAIT_MS } : {}),
    log: (message) => {
      log.push(message.slice(0, 300));
      console.warn(message);
    },
  });
  if (!llm) throw new Error('No model key in .env');
  const simulator = createLlm({
    ...config,
    LLM_CHAIN: [{ provider: 'groq' as const, modelId: SIMULATOR_MODEL }, ...config.LLM_CHAIN],
  })!;
  const askModel = async (c: Case, question: string) => {
    const { text } = await generateText({
      model: simulator as LanguageModel,
      temperature: 0,
      maxRetries: 0,
      instructions:
        `You are ordering food in an app. You are ${c.profile.diet}` +
        `${c.profile.allergens.length ? `, allergic to ${c.profile.allergens.join(', ')}` : ''}. ` +
        `You asked for: "${c.text}". Answer the question in one short sentence. ` +
        'Never agree to spend more, and never agree to place an order.',
      prompt: question,
    });
    return text.trim() || 'Your best pick, please.';
  };
  return { model: metered(llm, requests), requests, log, askModel, pace: async () => {} };
}

function pacer(gapMs: number) {
  let last = 0;
  return async () => {
    await sleep(Math.max(0, last + gapMs - Date.now()));
    last = Date.now();
  };
}

async function openRun(options: Options, world: World, cases: Case[]): Promise<RunFile> {
  const { agent, suite, k, resume, only } = options;
  if (resume) {
    const found = (await readRuns()).findLast((run) =>
      resume === true
        ? run.agent === agent && run.suite === suite && run.k === k && !run.complete
        : run.runId === resume,
    );
    if (found) return found;
    if (resume !== true) throw new Error(`No run "${resume}" in evals/results`);
  }
  const startedAt = new Date().toISOString();
  return {
    runId: `${startedAt.slice(0, 19).replaceAll(':', '-')}-${agent}-${suite}`,
    startedAt,
    updatedAt: startedAt,
    agent,
    suite,
    k,
    chain: world.config.LLM_CHAIN.map((m) => `${m.provider}:${m.modelId}`),
    target: options.ownServer ? 'own server' : world.target,
    requested: only ?? cases.map((c) => c.id),
    suiteSize: cases.length,
    complete: false,
    results: [],
  };
}

/** `paused` when the free quotas would not answer. */
export async function runSuite(world: World, options: Options): Promise<'done' | 'paused'> {
  const all = await loadCases(options.suite);
  const unknown = options.only?.filter((id) => !all.some((c) => c.id === id)) ?? [];
  if (unknown.length) throw new Error(`No ${options.suite} case ${unknown.join(', ')}`);

  const run = await openRun(options, world, all);
  const cases = all.filter((c) => run.requested.includes(c.id));
  const todo = Array.from({ length: run.k }, (_, i) => i + 1).flatMap((attempt) =>
    cases
      .filter((c) => !run.results.some((r) => r.id === c.id && r.attempt === attempt))
      .map((c) => ({ c, attempt })),
  );
  const now = todo.slice(0, options.batch ?? todo.length);
  commit();
  console.log(`\n${run.runId}: ${now.length} to run, ${run.results.length} already done`);

  const deps = { ...models(world.config, run.agent), pace: pacer(options.paceMs) };
  for (const [index, { c, attempt }] of now.entries()) {
    let retries = 0;
    for (;;) {
      const { busy, ...result } = await runCase(world, c, run.agent, deps);
      // A broken rule stands, even in a conversation that no model could finish.
      if (!busy || result.violations.length > 0) {
        run.results.push({
          ...result,
          attempt,
          commit: commit(),
          finishedAt: new Date().toISOString(),
          busyRetries: retries,
        });
        run.complete = run.results.length >= cases.length * run.k;
        await saveRun(run);
        const failed = Object.entries(result.keys)
          .filter(([, pass]) => !pass)
          .map(([key]) => key);
        console.log(
          `[${index + 1}/${now.length}] ${c.suite} ${c.id}${run.k > 1 ? ` #${attempt}` : ''} ` +
            `${result.success ? 'pass' : 'FAIL'} ${(result.ms / 1000).toFixed(1)} s, ` +
            `${result.toolCalls} tools, ${result.tokens.input} in` +
            `${failed.length ? ` · ${failed.join(', ')}` : ''}` +
            `${result.violations.length ? ` · ${result.violations.join('; ')}` : ''}` +
            `${result.error ? ` · ${result.error}` : ''}`,
        );
        break;
      }
      const wait = BUSY_BACKOFF_S[retries];
      if (wait === undefined) {
        await saveRun(run);
        console.log(`No model would answer. Paused; go on with --resume=${run.runId}`);
        return 'paused';
      }
      retries++;
      console.log(`${c.suite} ${c.id}: no model free, again in ${wait} s`);
      await sleep(wait * 1000);
    }
  }
  return 'done';
}
