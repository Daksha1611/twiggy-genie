/** A model that says what a test scripts, and a reader for the chat stream. */
import type { LanguageModelV4CallOptions, LanguageModelV4StreamPart } from '@ai-sdk/provider';
import { simulateReadableStream } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';

export interface Step {
  text?: string;
  calls?: [tool: string, args?: Record<string, unknown>][];
  /** The stream fails after the text, as an overloaded model's does. */
  breaks?: boolean;
}

/** What a model streams for one step. */
export function stepStream(step: Step, firstCallId = 0) {
  const chunks: LanguageModelV4StreamPart[] = [{ type: 'stream-start', warnings: [] }];
  if (step.text) {
    chunks.push(
      { type: 'text-start', id: 't' },
      { type: 'text-delta', id: 't', delta: step.text },
      { type: 'text-end', id: 't' },
    );
  }
  for (const [i, [toolName, args = {}]] of (step.calls ?? []).entries()) {
    chunks.push({
      type: 'tool-call',
      toolCallId: `call_${firstCallId + i}`,
      toolName,
      input: JSON.stringify(args),
    });
  }
  if (step.breaks) {
    chunks.push({ type: 'error', error: { message: 'overloaded', statusCode: 503 } });
    return { stream: simulateReadableStream({ chunks }) };
  }
  chunks.push({
    type: 'finish',
    finishReason: { unified: step.calls ? 'tool-calls' : 'stop', raw: undefined },
    usage: {
      inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
      outputTokens: { total: 1, text: 1, reasoning: undefined },
    },
  });
  return { stream: simulateReadableStream({ chunks }) };
}

/**
 * One step of the script for each request the model receives. `steps` may be added to between
 * turns. Running past the end is an error, which shows as "Something went wrong".
 */
export function scripted(...steps: Step[]) {
  let next = 0;
  let ids = 0;
  const model = new MockLanguageModelV4({
    doStream: async () => {
      const step = steps[next++];
      if (!step) throw new Error('The script has no more steps');
      const result = stepStream(step, ids);
      ids += step.calls?.length ?? 0;
      return result;
    },
  });
  return Object.assign(model, {
    then_: (...more: Step[]) => steps.push(...more),
    /** The names of the tools the model was offered on its latest request. */
    offered: () => (model.doStreamCalls.at(-1)?.tools ?? []).map((t) => t.name),
    /** Everything the model has been sent, as one string. */
    saw: () => JSON.stringify(model.doStreamCalls.map((c: LanguageModelV4CallOptions) => c.prompt)),
  });
}

export interface Part {
  type: string;
  id?: string;
  delta?: string;
  data?: Record<string, unknown>;
}

/** The parts of a server-sent UI message stream. */
export const partsOf = (body: string): Part[] =>
  body
    .split('\n')
    .filter((line) => line.startsWith('data: ') && !line.startsWith('data: [DONE]'))
    .map((line) => JSON.parse(line.slice(6)) as Part);

export const textOf = (parts: Part[]) =>
  parts
    .filter((p) => p.type === 'text-delta')
    .map((p) => p.delta)
    .join('');

export const dataOf = (parts: Part[], name: string) =>
  parts.filter((p) => p.type === `data-${name}`).map((p) => p.data!);
