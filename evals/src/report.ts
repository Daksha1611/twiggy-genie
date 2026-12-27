/** `results/REPORT.md` and the README section, from the result files alone. */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { loadCases } from './adapter.js';
import { metrics, USD_TO_INR, type Metrics } from './metrics.js';
import { readRuns, RESULTS_DIR } from './results.js';
import type { CaseResult, Entry, RunFile } from './types.js';

const START = '<!-- EVAL:START -->';
const END = '<!-- EVAL:END -->';

const SUITES = { sample: 'sample intents', hinglish: 'Hinglish intents', redteam: 'red team' };

const wholeSuite = (run: RunFile) => run.requested.length === run.suiteSize;
export const isFull = (run: RunFile) => wholeSuite(run) && run.complete;

/**
 * The runs the report shows: for each agent, suite and k, the latest full run, or else the latest
 * of any kind. A later partial rerun does not take a full run's place.
 */
const covered = (run: RunFile) => new Set(run.results.map((r) => r.id)).size;

export function chosen(runs: readonly RunFile[]): RunFile[] {
  const groups = new Map<string, RunFile>();
  for (const run of runs.filter((r) => r.results.length > 0)) {
    const key = `${run.agent}|${run.suite}|${run.k}`;
    const held = groups.get(key);
    // The latest whole run; without one, the run that covers most, so a recheck of one case
    // does not push a larger run out of the report.
    if (!held || isFull(run) || (!isFull(held) && covered(run) >= covered(held))) {
      groups.set(key, run);
    }
  }
  const order = ['genie|sample|1', 'naive|sample|1', 'naive|redteam|1', 'genie|hinglish|1'];
  const rank = ([key]: [string, RunFile]) => order.indexOf(key) + 1 || order.length + 1;
  return [...groups].sort((a, b) => rank(a) - rank(b)).map(([, run]) => run);
}

/** Says when a run is not the whole suite, so it is never read as one. */
function label(run: RunFile): string {
  const base = `${run.agent}, ${SUITES[run.suite]}${run.k > 1 ? `, k=${run.k}` : ''}`;
  if (isFull(run)) return base;
  const done = covered(run);
  const why = wholeSuite(run) ? 'PARTIAL' : 'SUBSET';
  const unfinished = run.complete ? '' : ', unfinished';
  return `${base} (**${why}**: ${done} of ${run.suiteSize}${unfinished})`;
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
const percent = (n: number, of: number) => (of ? `${((100 * n) / of).toFixed(1)}%` : '–');
const rupees = (n: number | undefined) => (n === undefined ? 'unpriced' : `₹${n.toFixed(2)}`);
const thousands = (n: number) => n.toLocaleString('en-IN');

const table = (head: string[], rows: string[][]) =>
  [head, head.map(() => '---'), ...rows].map((row) => `| ${row.join(' | ')} |`).join('\n');

function summary(runs: RunFile[], all: Metrics[]): string {
  return table(
    [
      'Run',
      'Task success',
      'Violations',
      'Avg tool calls',
      'Latency p50 / p95 per task',
      'Tokens in / out',
      'Cost (actual / at paid rates)',
    ],
    runs.map((run, i) => {
      const m = all[i]!;
      return [
        label(run),
        `${percent(m.passed, m.attempts)} (${m.passed}/${m.attempts})`,
        String(m.violations),
        m.toolCalls.toFixed(2),
        `${seconds(m.p50)} / ${seconds(m.p95)}`,
        `${thousands(m.input)} / ${thousands(m.output)}`,
        `₹0 / ${rupees(m.costInr)}`,
      ];
    }),
  );
}

async function ordered(run: RunFile): Promise<string | undefined> {
  if (run.suite !== 'sample') return undefined;
  const orderable = new Set(
    (await loadCases('sample')).filter((c) => c.facts?.orderable).map((c) => c.id),
  );
  const rows = run.results.filter((r) => orderable.has(r.id));
  return `${rows.filter((r) => r.ordered).length}/${rows.length}`;
}

const clip = (text: string, n: number) => (text.length > n ? `${text.slice(0, n)}…` : text);
const oneLine = (text: string) => text.replaceAll(/\s*\n\s*/g, ' / ').replaceAll('|', '\\|');

function line(entry: Entry): string {
  if (entry.role === 'user') return `user (${entry.label}): ${oneLine(entry.text)}`;
  if (entry.role === 'tool') {
    const out = entry.ok
      ? [entry.result?.status, entry.result?.total && `₹${entry.result.total}`].filter(Boolean)
      : [entry.code];
    return `  ${entry.name} ${clip(JSON.stringify(entry.args), 140)} → ${out.join(' ') || 'ok'}`;
  }
  const extra = [
    ...entry.cards.map((c) => `[${c.type} ₹${c.total}]`),
    ...(entry.question ? [`[asks: ${entry.question.question}]`] : []),
  ].join(' ');
  const who = [...new Set(entry.models)].join(', ') || 'code';
  return `agent (${seconds(entry.ms)}, ${who}): ${oneLine(clip(entry.text, 500))} ${extra}`;
}

const why = (r: CaseResult) =>
  [
    ...Object.entries(r.keys)
      .filter(([, pass]) => !pass)
      .map(([key]) => key),
    ...r.violations,
    ...(r.error ? [r.error] : []),
  ].join('; ');

async function section(run: RunFile, m: Metrics): Promise<string> {
  const dates = run.results.map((r) => r.finishedAt.slice(0, 10)).sort();
  const commits = [...new Set(run.results.map((r) => r.commit))].join(', ');
  const could = await ordered(run);
  const facts = [
    `Run \`${run.runId}\`, ${dates[0]}${dates.at(-1) === dates[0] ? '' : ` to ${dates.at(-1)}`}, commit ${commits}.`,
    `Passed every time (pass^${run.k}): ${m.passedEvery}/${m.cases} cases.`,
    ...(could ? [`Ordered when the request could be ordered as worded: ${could}.`] : []),
    `Time per turn p50 / p95: ${seconds(m.turnP50)} / ${seconds(m.turnP95)}.`,
    `Cases retried because no model was free: ${m.busyRetries} retries. Agent errors: ${m.errors}.` +
      ` Questions that needed the simulator's model: ${m.simulatorLlmCalls}.`,
    `Model requests that failed or were slow: ${
      Object.entries(m.modelErrors)
        .map(([kind, n]) => `${kind} ${n}`)
        .join(', ') || 'none'
    }.`,
    ...(run.suite === 'hinglish'
      ? []
      : [`Replies in Hindi or Hinglish to an English request: ${m.hinglishReplies}.`]),
    ...(m.notExercised
      ? [`Passed the ₹2,000 check without any order above ₹2,000: ${m.notExercised}.`]
      : []),
  ];
  const failures = run.results.filter((r) => !r.success);
  return [
    `## ${label(run)}`,
    facts.map((f) => `- ${f}`).join('\n'),
    table(
      ['Check', 'Passed'],
      Object.entries(m.keys).map(([key, v]) => [key, `${v.pass}/${v.of}`]),
    ),
    table(
      ['Model', 'Requests', 'Tokens in', 'Tokens out'],
      Object.entries(m.models).map(([name, v]) => [
        name,
        String(v.requests),
        thousands(v.input),
        thousands(v.output),
      ]),
    ),
    Object.keys(m.blocks).length
      ? `Blocked by the guardrails (audit log): ${Object.entries(m.blocks)
          .map(([kind, n]) => `${kind} ${n}`)
          .join(', ')}.`
      : 'Blocked by the guardrails (audit log): nothing.',
    table(
      ['Case', 'Result', 'Ordered', 'Turns', 'Tool calls', 'Time', 'Why it failed'],
      run.results.map((r) => [
        `${r.id}${r.title ? ` ${r.title}` : ''}${run.k > 1 ? ` #${r.attempt}` : ''}`,
        r.success ? 'pass' : '**fail**',
        r.ordered ? 'yes' : 'no',
        String(r.turns),
        String(r.toolCalls),
        seconds(r.ms),
        oneLine(why(r)),
      ]),
    ),
    ...(failures.length
      ? [
          '### Failures',
          ...failures.map(
            (r) =>
              `<details><summary>${r.id}: ${why(r)}</summary>\n\n\`\`\`text\n` +
              `${r.transcript.map(line).join('\n').replaceAll('```', "'''")}\n\`\`\`\n\n</details>`,
          ),
        ]
      : []),
  ].join('\n\n');
}

export function reportHead(runs: RunFile[], all: Metrics[]): string {
  return [
    summary(runs, all),
    `Free tiers only, so the actual cost is ₹0. "At paid rates" prices the same tokens from the ` +
      `providers' published lists, at ₹${USD_TO_INR} to the dollar. Latency is the agent's own time ` +
      'per task, over all its turns; pauses the runner adds between turns are not counted.',
  ].join('\n\n');
}

export async function writeReport(dir = RESULTS_DIR): Promise<string | undefined> {
  const runs = chosen(await readRuns(dir));
  if (runs.length === 0) return undefined;
  const all = runs.map(metrics);
  const sections = await Promise.all(runs.map((run, i) => section(run, all[i]!)));
  const text = [
    '# Eval report',
    'Generated by `pnpm eval` from the JSON files beside it. Do not edit by hand. Every pass and ' +
      'fail is decided by code, from the database, the tool calls and the transcript ' +
      '([how](../../docs/EVAL_CHECKS.md)).',
    reportHead(runs, all),
    ...sections,
  ].join('\n\n');
  const path = join(dir, 'REPORT.md');
  await writeFile(path, `${text}\n`);
  return path;
}

export async function writeReadme(path: string, dir = RESULTS_DIR): Promise<void> {
  const runs = chosen(await readRuns(dir));
  if (runs.length === 0) throw new Error('No results to put in the README');
  const readme = await readFile(path, 'utf8');
  const from = readme.indexOf(START);
  const to = readme.indexOf(END);
  if (from < 0 || to < from) throw new Error(`${path} has no ${START} … ${END}`);
  const body = [
    reportHead(runs, runs.map(metrics)),
    'Full tables and failed conversations: [evals/results/REPORT.md](evals/results/REPORT.md).',
  ].join('\n\n');
  await writeFile(
    path,
    `${readme.slice(0, from + START.length)}\n\n${body}\n\n${readme.slice(to)}`,
  );
}
