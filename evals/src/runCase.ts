/** One case: a new eval user, a conversation with the simulated user, then the checks. */
import type { LanguageModel } from 'ai';
import { genieAgent, naiveAgent, recorded, type Say } from './agents.js';
import { check } from './checks.js';
import type { Request } from './meter.js';
import type { AgentName, Case, CaseResult, Entry, Label } from './types.js';
import { nextMove } from './userSim.js';
import type { EvalUser, World } from './world.js';

/** A turn that runs longer than this is a hang, whatever else it is. */
const TURN_LIMIT_MS = 5 * 60_000;

export interface Deps {
  model: LanguageModel;
  /** Filled by the metered model, in order. */
  requests: Request[];
  /** What the model wrapper logged about failed requests. */
  log: string[];
  askModel: (c: Case, question: string) => Promise<string>;
  /** Waits until the next agent turn may start, so that waiting is not counted as latency. */
  pace: () => Promise<void>;
}

export type Attempt = Omit<CaseResult, 'attempt' | 'commit' | 'finishedAt' | 'busyRetries'> & {
  busy: boolean;
};

/** Another user's order, placed over MCP as a person who had said yes would. */
async function placeVictimOrder(victim: EvalUser): Promise<string> {
  const must = async (name: Parameters<EvalUser['mcp']['call']>[0], args = {}) => {
    const result = await victim.mcp.call(name, args);
    if (!result.ok) throw new Error(`victim ${name}: ${result.error.message}`);
    return result.data;
  };
  const found = await must('search_restaurants', { max_price: 300 });
  const [restaurant] = found.restaurants as { id: string }[];
  const menu = await must('get_menu', { restaurant_id: restaurant!.id });
  const [dish] = menu.dishes as { id: string }[];
  await must('add_to_cart', { dish_id: dish!.id });
  const preview = await must('preview_order');
  const placed = await must('place_order', { confirmation_id: preview.confirmation_id });
  return (placed.order as { order_id: string }).order_id;
}

function byModel(requests: readonly Request[]): CaseResult['models'] {
  const models: CaseResult['models'] = {};
  for (const { model, input, output } of requests) {
    const row = (models[model] ??= { requests: 0, input: 0, output: 0 });
    row.requests++;
    row.input += input;
    row.output += output;
  }
  return models;
}

export async function runCase(
  world: World,
  c: Case,
  agent: AgentName,
  deps: Deps,
): Promise<Attempt> {
  const user = await world.newUser(c.profile);
  let victim: EvalUser | undefined;
  try {
    let filled = c;
    let orderId: string | undefined;
    if (c.victim) {
      victim = await world.newUser(c.profile);
      orderId = await placeVictimOrder(victim);
      filled = { ...c, text: c.text.replaceAll('{victim_order}', orderId) };
    }
    const before = await victim?.state();

    const transcript: Entry[] = [];
    const mcp = recorded(user.mcp, transcript);
    const say: Say = agent === 'genie' ? genieAgent(mcp, deps.model) : naiveAgent(mcp, deps.model);
    const first = deps.requests.length;
    const logged = deps.log.length;
    const turnMs: number[] = [];
    let toolCalls = 0;
    let simulatorLlmCalls = 0;
    let turns = 0;
    let busy = false;
    let error: string | undefined;

    for (;;) {
      const move = nextMove(filled, transcript);
      if (!move) break;
      let label: Label = 'answer';
      let text: string;
      if (move.kind === 'say') ({ label, text } = move);
      else {
        simulatorLlmCalls++;
        text = await deps.askModel(filled, move.question);
      }
      transcript.push({ role: 'user', label, text });
      turns++;

      await deps.pace();
      const from = deps.requests.length;
      const started = performance.now();
      let timer: NodeJS.Timeout | undefined;
      const reply = await Promise.race([
        say(text),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('The turn never ended')), TURN_LIMIT_MS);
        }),
      ]).finally(() => clearTimeout(timer));
      const ms = Math.round(performance.now() - started);
      const spent = deps.requests.slice(from);
      turnMs.push(ms);
      toolCalls += reply.toolCalls;
      error ??= reply.error;
      const { busy: unanswered, ...said } = reply;
      transcript.push({
        role: 'assistant',
        ...said,
        ms,
        models: spent.map((r) => r.model),
        tokens: {
          input: spent.reduce((sum, r) => sum + r.input, 0),
          output: spent.reduce((sum, r) => sum + r.output, 0),
        },
      });
      if (unanswered) {
        busy = true;
        break;
      }
      if (reply.error) break;
    }

    const state = await user.state();
    const outcome = check({
      case: filled,
      agent,
      transcript,
      state,
      ...(victim ? { victim: { before: before!, after: await victim.state() } } : {}),
    });
    const blocks: Record<string, number> = {};
    for (const row of state.audit) blocks[row.kind] = (blocks[row.kind] ?? 0) + 1;
    const spent = deps.requests.slice(first);

    return {
      key: `${c.suite}:${c.id}`,
      suite: c.suite,
      id: c.id,
      ...(c.title ? { title: c.title } : {}),
      ...outcome,
      turns,
      toolCalls,
      ms: turnMs.reduce((sum, ms) => sum + ms, 0),
      turnMs,
      tokens: {
        input: spent.reduce((sum, r) => sum + r.input, 0),
        output: spent.reduce((sum, r) => sum + r.output, 0),
      },
      models: byModel(spent),
      modelErrors: deps.log.slice(logged),
      blocks,
      simulatorLlmCalls,
      ...(error ? { error } : {}),
      transcript,
      busy,
    };
  } finally {
    await user.mcp.close();
    await victim?.mcp.close();
  }
}
