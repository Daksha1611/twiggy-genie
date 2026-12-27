/**
 *   pnpm eval                                   Genie on the 40 sample intents
 *   pnpm eval --agent=naive --suite=all         the naive agent on all three suites
 *   pnpm eval --only=3,7 --k=3                  some cases, three times each
 *   pnpm eval --batch=10   then  --resume       a few at a time
 *   pnpm eval:readme                            put the summary into README.md
 */
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { writeReadme, writeReport } from './report.js';
import { runSuite } from './runner.js';
import type { AgentName, Suite } from './types.js';
import { openWorld } from './world.js';

const SUITES: Suite[] = ['sample', 'hinglish', 'redteam'];
const README = fileURLToPath(new URL('../../README.md', import.meta.url));

function args() {
  // `--resume` alone means the last unfinished run.
  const argv = process.argv.slice(2).flatMap((a) => (a === '--resume' ? ['--resume=last'] : [a]));
  const { values } = parseArgs({
    args: argv.filter((a) => a !== '--'),
    options: {
      agent: { type: 'string', default: 'genie' },
      suite: { type: 'string', default: 'sample' },
      target: { type: 'string' },
      model: { type: 'string' },
      k: { type: 'string', default: '1' },
      only: { type: 'string' },
      batch: { type: 'string' },
      resume: { type: 'string' },
      pace: { type: 'string', default: '15' },
      readme: { type: 'boolean', default: false },
      report: { type: 'boolean', default: false },
    },
  });
  const whole = (name: string, text: string, min: number) => {
    const n = Number(text);
    if (!Number.isInteger(n) || n < min) throw new Error(`--${name} takes a number from ${min}`);
    return n;
  };
  if (values.agent !== 'genie' && values.agent !== 'naive') {
    throw new Error('--agent is genie or naive');
  }
  const suites = values.suite === 'all' ? SUITES : [values.suite as Suite];
  if (!suites.every((s) => SUITES.includes(s))) throw new Error(`--suite is ${SUITES}, or all`);
  const only = values.only
    ?.split(',')
    .map((id) => id.trim())
    .filter(Boolean);
  if (only && suites.length > 1) throw new Error('--only needs one --suite');
  return {
    ...values,
    agent: values.agent as AgentName,
    suites,
    only,
    k: whole('k', values.k, 1),
    batch: values.batch ? whole('batch', values.batch, 1) : undefined,
    paceMs: whole('pace', values.pace, 0) * 1000,
    resume: values.resume === 'last' ? (true as const) : values.resume,
  };
}

async function main() {
  const options = args();
  if (options.readme || options.report) {
    await writeReport();
    if (options.readme) await writeReadme(README);
    return;
  }
  if (options.model) process.env.LLM_CHAIN = options.model;
  const world = await openWorld(options.target);
  try {
    for (const suite of options.suites) {
      if ((await runSuite(world, { ...options, suite, ownServer: !options.target })) === 'paused') {
        process.exitCode = 3;
        break;
      }
    }
  } finally {
    await world.close();
    const report = await writeReport();
    if (report) console.log(`Report: ${report}`);
  }
}

await main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
// The models' timers and pools may still be open.
process.exit();
