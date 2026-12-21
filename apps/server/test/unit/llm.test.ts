/** Throttling, retrying and falling back, with a clock that only moves when asked to sleep. */
import type {
  LanguageModelV4,
  LanguageModelV4CallOptions,
  LanguageModelV4StreamPart,
} from '@ai-sdk/provider';
import { APICallError, generateText, simulateReadableStream } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { describe, expect, it } from 'vitest';
import {
  BUSY_MESSAGE,
  createFallbackModel,
  createLlm,
  GenieBusyError,
  retryAfterMs,
} from '../../src/agent/llm.js';
import { testConfig } from '../helpers/config.js';

const apiError = (
  statusCode: number,
  over: { headers?: Record<string, string>; body?: string; message?: string } = {},
) =>
  new APICallError({
    message: over.message ?? `status ${statusCode}`,
    url: 'https://llm.invalid',
    requestBodyValues: {},
    statusCode,
    responseHeaders: over.headers,
    responseBody: over.body,
  });

const answer = (text: string) => ({
  content: [{ type: 'text' as const, text }],
  finishReason: { unified: 'stop' as const, raw: undefined },
  usage: {
    inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
    outputTokens: { total: 1, text: 1, reasoning: undefined },
  },
  warnings: [],
});

/** Fails with each of `errors` in turn, then answers with its name. */
function provider(name: string, errors: (Error | null)[] = []) {
  let n = 0;
  return new MockLanguageModelV4({
    modelId: name,
    doGenerate: async () => {
      const error = errors[n++];
      if (error) throw error;
      return answer(name);
    },
  });
}

function world(rpm = 100) {
  let time = 1_000_000;
  const sleeps: number[] = [];
  const logs: string[] = [];
  return {
    sleeps,
    logs,
    wait: (ms: number) => (time += ms),
    model: (...models: MockLanguageModelV4[]) =>
      createFallbackModel(
        models.map((model) => ({ name: model.modelId, model, rpm })),
        {
          now: () => time,
          sleep: async (ms) => {
            sleeps.push(ms);
            time += ms;
          },
          log: (line) => logs.push(line),
        },
      ),
  };
}

const ask = async (model: LanguageModelV4) =>
  (await generateText({ model, prompt: 'hi', maxRetries: 0 })).text;

describe('a 429', () => {
  it('is retried after the time the provider names', async () => {
    const w = world();
    const first = provider('first', [apiError(429, { headers: { 'retry-after': '7' } })]);
    const second = provider('second');

    expect(await ask(w.model(first, second))).toBe('first');
    expect(w.sleeps).toEqual([7000]);
    expect(second.doGenerateCalls).toHaveLength(0);
  });

  it('goes to the fallback at once when the wait named is long', async () => {
    const w = world();
    const first = provider('first', [apiError(429, { headers: { 'retry-after': '900' } })]);

    expect(await ask(w.model(first, provider('second')))).toBe('second');
    expect(w.sleeps).toEqual([]);
  });

  it('goes to the fallback after two retries', async () => {
    const w = world();
    const limited = apiError(429, { headers: { 'retry-after': '1' } });
    const first = provider('first', [limited, limited, limited, limited]);

    expect(await ask(w.model(first, provider('second')))).toBe('second');
    expect(first.doGenerateCalls).toHaveLength(3);
  });

  it('for the day keeps that provider out of the next request too', async () => {
    const w = world();
    const first = provider('first', [
      apiError(429, { body: '{"quotaId":"GenerateRequestsPerDayPerProjectPerModel-FreeTier"}' }),
    ]);
    const model = w.model(first, provider('second'));

    expect(await ask(model)).toBe('second');
    w.wait(10 * 60_000);
    expect(await ask(model)).toBe('second');
    expect(first.doGenerateCalls).toHaveLength(1);
  });

  it('on both providers is Genie being busy, in words for the user', async () => {
    const w = world();
    const limited = apiError(429, { headers: { 'retry-after': '600' } });
    const model = w.model(provider('first', [limited]), provider('second', [limited]));

    const error = await ask(model).catch((e: unknown) => e);
    expect(GenieBusyError.isInstance(error)).toBe(true);
    expect((error as Error).message).toBe(BUSY_MESSAGE);
    expect(BUSY_MESSAGE).toBe('Genie is busy right now, please try again in a minute.');
  });
});

describe('other failures', () => {
  it('retries an overloaded provider once, then falls back', async () => {
    const w = world();
    const first = provider('first', [apiError(503), apiError(503)]);

    expect(await ask(w.model(first, provider('second')))).toBe('second');
    expect(first.doGenerateCalls).toHaveLength(2);
  });

  it('retries a badly written tool call', async () => {
    const w = world();
    const bad = apiError(400, { body: '{"error":{"code":"tool_use_failed"}}' });
    const first = provider('first', [bad]);

    expect(await ask(w.model(first, provider('second')))).toBe('first');
    expect(first.doGenerateCalls).toHaveLength(2);
  });

  it('does not retry a refused key, and never logs the request', async () => {
    const w = world();
    const first = provider('first', [apiError(401), apiError(401)]);

    expect(await ask(w.model(first, provider('second')))).toBe('second');
    expect(first.doGenerateCalls).toHaveLength(1);
    expect(w.logs).toEqual(['LLM first failed: 401 status 401']);
  });

  it('stops when the caller has gone', async () => {
    const w = world();
    const gone = new AbortController();
    gone.abort();
    const first = provider('first');

    await expect(
      w.model(first).doGenerate({ abortSignal: gone.signal } as LanguageModelV4CallOptions),
    ).rejects.toThrow(/abort/i);
    expect(first.doGenerateCalls).toHaveLength(0);
  });
});

describe('a failure reported inside the stream, before any output', () => {
  const streaming = (name: string, parts: LanguageModelV4StreamPart[]) =>
    new MockLanguageModelV4({
      modelId: name,
      doStream: async () => ({ stream: simulateReadableStream({ chunks: parts }) }),
    });
  const hello: LanguageModelV4StreamPart[] = [
    { type: 'stream-start', warnings: [] },
    { type: 'text-start', id: 't' },
    { type: 'text-delta', id: 't', delta: 'hello' },
    { type: 'text-end', id: 't' },
  ];

  it('goes to the fallback, whose whole stream comes through', async () => {
    const w = world();
    const first = streaming('first', [
      { type: 'stream-start', warnings: [] },
      { type: 'error', error: { code: 503, message: 'high demand' } },
    ]);
    const model = w.model(first, streaming('second', hello));

    const { stream } = await model.doStream({} as LanguageModelV4CallOptions);

    const seen: LanguageModelV4StreamPart[] = [];
    for await (const part of stream) seen.push(part);
    expect(seen).toEqual(hello);
    expect(first.doStreamCalls).toHaveLength(2);
    expect(w.logs[0]).toBe('LLM first failed: 503 high demand');
  });

  it('of a rate limit is Genie being busy when there is nowhere to go', async () => {
    const limited = streaming('first', [
      { type: 'error', error: { code: 429, message: 'Please try again in 900s' } },
    ]);

    await expect(
      world()
        .model(limited)
        .doStream({} as LanguageModelV4CallOptions),
    ).rejects.toThrow(BUSY_MESSAGE);
  });
});

describe('a provider that says nothing', () => {
  it('is given up on for the next one, without a retry', async () => {
    const hung = new MockLanguageModelV4({
      modelId: 'first',
      doStream: () => new Promise<never>(() => {}),
    });
    const next = new MockLanguageModelV4({
      modelId: 'second',
      doStream: async () => ({ stream: simulateReadableStream({ chunks: [] }) }),
    });
    const logs: string[] = [];
    const model = createFallbackModel(
      [hung, next].map((m) => ({ name: m.modelId, model: m, rpm: 10 })),
      { firstOutputMs: 20, log: (line) => logs.push(line) },
    );

    await model.doStream({} as LanguageModelV4CallOptions);

    expect(hung.doStreamCalls).toHaveLength(1);
    expect(hung.doStreamCalls[0]!.abortSignal?.aborted).toBe(true);
    expect(next.doStreamCalls).toHaveLength(1);
    expect(logs).toEqual(['LLM first failed: TimeoutError']);
  });
});

describe('the requests per minute', () => {
  it('is waited for when that takes a moment, and passed to the fallback when not', async () => {
    const w = world(2);
    const first = provider('first');
    const model = w.model(first, provider('second'));

    expect(await ask(model)).toBe('first');
    w.wait(45_000);
    expect(await ask(model)).toBe('first');
    // The first request leaves the window in 15 s: worth waiting.
    expect(await ask(model)).toBe('first');
    expect(w.sleeps).toEqual([15_000]);
    // The next does not for 45 s: too long.
    expect(await ask(model)).toBe('second');
    expect(w.sleeps).toEqual([15_000]);
  });
});

describe('the wait a provider names', () => {
  it('is read from the headers or the error text', () => {
    const read = (over: Parameters<typeof apiError>[1]) => retryAfterMs(apiError(429, over), 0);

    expect(read({ headers: { 'retry-after': '2' } })).toBe(2000);
    expect(read({ headers: { 'retry-after-ms': '250' } })).toBe(250);
    expect(read({ body: '{"details":[{"retryDelay": "34s"}]}' })).toBe(34_000);
    expect(read({ message: 'Rate limit reached. Please try again in 7.66s.' })).toBe(7660);
    expect(read({ message: 'Please try again in 2m59.5s.' })).toBe(179_500);
    expect(read({})).toBeUndefined();
  });
});

describe('the configured providers', () => {
  it('are only those with a key', () => {
    expect(createLlm(testConfig())).toBeNull();
    expect(createLlm(testConfig({ GROQ_API_KEY: 'x' }))?.modelId).toBe('openai/gpt-oss-120b');
    expect(
      createLlm(testConfig({ GOOGLE_GENERATIVE_AI_API_KEY: 'x', GROQ_API_KEY: 'y' }))?.modelId,
    ).toBe('gemini-3.5-flash-lite then openai/gpt-oss-120b');
  });
});
