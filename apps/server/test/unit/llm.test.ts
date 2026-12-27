/** Throttling, retrying and falling back, with a clock that only moves when asked to sleep. */
import type {
  LanguageModelV4,
  LanguageModelV4CallOptions,
  LanguageModelV4Prompt,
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
  promptFor,
  providerOptionsFor,
  retryAfterMs,
  StalledError,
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
  it('goes to the next model at once', async () => {
    const w = world();
    const first = provider('first', [apiError(429, { headers: { 'retry-after': '7' } })]);

    expect(await ask(w.model(first, provider('second')))).toBe('second');
    expect(w.sleeps).toEqual([]);
    expect(first.doGenerateCalls).toHaveLength(1);
  });

  it('is retried after the time the provider names when there is no other model', async () => {
    const w = world();
    const first = provider('first', [apiError(429, { headers: { 'retry-after': '7' } })]);

    expect(await ask(w.model(first))).toBe('first');
    expect(w.sleeps).toEqual([7000]);
  });

  it('keeps the model out until that time', async () => {
    const w = world();
    const first = provider('first', [apiError(429, { headers: { 'retry-after': '900' } })]);
    const model = w.model(first, provider('second'));

    expect(await ask(model)).toBe('second');
    w.wait(600_000);
    expect(await ask(model)).toBe('second');
    w.wait(301_000);
    expect(await ask(model)).toBe('first');
  });

  it('twice over is not asked a third time', async () => {
    const w = world();
    const limited = apiError(429, { headers: { 'retry-after': '1' } });
    const first = provider('first', [limited, limited, limited]);

    await expect(ask(w.model(first))).rejects.toThrow(BUSY_MESSAGE);
    expect(first.doGenerateCalls).toHaveLength(2);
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
  it('goes to the next model at once when one is overloaded', async () => {
    const w = world();
    const first = provider('first', [apiError(503), apiError(503)]);

    expect(await ask(w.model(first, provider('second')))).toBe('second');
    expect(first.doGenerateCalls).toHaveLength(1);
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
    expect(first.doStreamCalls).toHaveLength(1);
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

describe('a model that breaks off after it has begun', () => {
  it('is passed over for the next request', async () => {
    const chunks: LanguageModelV4StreamPart[] = [
      { type: 'text-start', id: 't' },
      { type: 'text-delta', id: 't', delta: 'Here is' },
      { type: 'error', error: { message: 'overloaded', statusCode: 503 } },
    ];
    const first = new MockLanguageModelV4({
      modelId: 'first',
      doStream: async () => ({ stream: simulateReadableStream({ chunks }) }),
    });
    const second = new MockLanguageModelV4({
      modelId: 'second',
      doStream: async () => ({ stream: simulateReadableStream({ chunks: [] }) }),
    });
    const w = world();
    const model = w.model(first, second);
    const read = async () => {
      const { stream } = await model.doStream({ prompt: [] });
      for await (const part of stream) void part;
    };

    await read();
    await read();

    expect(first.doStreamCalls).toHaveLength(1);
    expect(second.doStreamCalls).toHaveLength(1);
    expect(w.logs.join()).toContain('first broke off');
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

describe('a model that failed lately', () => {
  it('is passed over for a while, twice as long if it fails again', async () => {
    const w = world();
    const first = provider('first', [apiError(503), apiError(503)]);
    const model = w.model(first, provider('second'));
    const calls = () => first.doGenerateCalls.length;

    await ask(model);
    w.wait(59_000);
    await ask(model);
    expect(calls()).toBe(1);

    w.wait(2_000);
    await ask(model);
    expect(calls()).toBe(2);

    w.wait(61_000);
    await ask(model);
    expect(calls()).toBe(2);
    w.wait(60_000);
    expect(await ask(model)).toBe('first');
  });

  it('is still asked when nothing else is left', async () => {
    const w = world();
    const first = provider('first', [apiError(503)]);
    const second = provider('second', [null, apiError(503)]);
    const model = w.model(first, second);

    expect(await ask(model)).toBe('second');
    expect(await ask(model)).toBe('first');
    expect(w.sleeps).toEqual([]);
  });

  it('is one of a chain, asked in order until one answers', async () => {
    const w = world();
    const down = (name: string) => provider(name, [apiError(503)]);
    const models = [down('a'), down('b'), down('c'), provider('d')];

    expect(await ask(w.model(...models))).toBe('d');
    expect(models.map((m) => m.doGenerateCalls.length)).toEqual([1, 1, 1, 1]);
  });
});

describe('the requests per minute', () => {
  it('sends the request to the next model rather than waiting', async () => {
    const w = world(2);
    const model = w.model(provider('first'), provider('second'));

    expect([await ask(model), await ask(model), await ask(model)]).toEqual([
      'first',
      'first',
      'second',
    ]);
    expect(w.sleeps).toEqual([]);
  });

  it('is waited for when there is no other model and it takes a moment', async () => {
    const w = world(2);
    const model = w.model(provider('first'));

    await ask(model);
    w.wait(45_000);
    await ask(model);
    // The first request leaves the window in 15 s: worth waiting.
    await ask(model);
    expect(w.sleeps).toEqual([15_000]);
    // The next does not for 45 s: too long.
    await expect(ask(model)).rejects.toThrow(BUSY_MESSAGE);
  });
});

describe('the conversation as each model reads it', () => {
  const call = (model?: string) => ({
    type: 'tool-call' as const,
    toolCallId: 'c1',
    toolName: 'view_cart',
    input: {},
    ...(model
      ? { providerOptions: { twiggy: { model }, google: { thoughtSignature: 'own' } } }
      : {}),
  });
  const prompt = (part: ReturnType<typeof call>): LanguageModelV4Prompt => [
    {
      role: 'assistant',
      content: [{ type: 'reasoning', text: 'let me think' }, part],
    },
  ];
  const signature = (name: string, model?: string) => {
    const [message] = promptFor(prompt(call(model)), name);
    const parts = message!.content as { type: string; providerOptions?: Record<string, object> }[];
    expect(parts.map((p) => p.type)).toEqual(['tool-call']);
    return parts[0]!.providerOptions?.google;
  };

  it('has no reasoning, and Gemini is told which calls it did not sign', () => {
    const skip = { thoughtSignature: 'skip_thought_signature_validator' };

    expect(signature('google:lite', 'google:lite')).toEqual({ thoughtSignature: 'own' });
    expect(signature('google:lite', 'google:flash')).toEqual(skip);
    expect(signature('google:lite')).toEqual(skip);
    expect(signature('groq:other')).toBeUndefined();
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
  it('are those of the chain that have a key, in its order', () => {
    expect(createLlm(testConfig())).toBeNull();
    expect(createLlm(testConfig({ GROQ_API_KEY: 'x' }))?.modelId).toBe(
      'openai/gpt-oss-120b then qwen/qwen3.8-27b then openai/gpt-oss-20b',
    );
    expect(
      createLlm(testConfig({ GOOGLE_GENERATIVE_AI_API_KEY: 'x', GROQ_API_KEY: 'y' }))?.modelId,
    ).toBe(
      'openai/gpt-oss-120b then qwen/qwen3.8-27b then gemini-3.5-flash-lite then gemini-3.1-flash-lite then gemini-3.8-flash then openai/gpt-oss-20b then gemini-3-flash-preview',
    );
  });

  it('can be named by LLM_CHAIN', () => {
    const chain = testConfig({ LLM_CHAIN: ' groq:a/b , google:c ', GROQ_API_KEY: 'x' });
    expect(chain.LLM_CHAIN).toEqual([
      { provider: 'groq', modelId: 'a/b' },
      { provider: 'google', modelId: 'c' },
    ]);
    expect(() => testConfig({ LLM_CHAIN: 'openai:gpt' })).toThrow();
  });

  it('each get their own reasoning setting', () => {
    expect(providerOptionsFor('google', 'gemini-3.5-flash-lite')).toEqual({
      google: { thinkingConfig: { thinkingLevel: 'minimal' } },
    });
    expect(providerOptionsFor('google', 'gemini-3.8-flash')).toEqual({
      google: { thinkingConfig: { thinkingLevel: 'low' } },
    });
    expect(providerOptionsFor('groq', 'qwen/qwen3.8-27b')).toEqual({
      groq: { reasoningEffort: 'none' },
    });
  });
});

describe('the order by recent health', () => {
  /** Answers after `ms` of the test clock, or fails. */
  function world2() {
    let time = 1_000_000;
    const logs: string[] = [];
    const timed = (name: string, ms: number[]) => {
      let n = 0;
      return new MockLanguageModelV4({
        modelId: name,
        doGenerate: async () => {
          time += ms[n++] ?? 0;
          return answer(name);
        },
      });
    };
    return {
      logs,
      timed,
      wait: (ms: number) => (time += ms),
      chain: (...models: MockLanguageModelV4[]) =>
        createFallbackModel(
          models.map((model) => ({ name: model.modelId, model, rpm: 100 })),
          { now: () => time, log: (line) => logs.push(line) },
        ),
    };
  }

  it('sends a slow model to the back until its cooldown is over', async () => {
    const w = world2();
    const model = w.chain(w.timed('first', [4_500]), w.timed('second', []));

    expect(await ask(model)).toBe('first');
    expect(await ask(model)).toBe('second');
    w.wait(61_000);
    expect(await ask(model)).toBe('first');
    expect(w.logs).toEqual(['LLM first was slow: 4500 ms']);
  });

  it('keeps a quick model where it is', async () => {
    const w = world2();
    const model = w.chain(w.timed('first', [3_900]), w.timed('second', []));

    await ask(model);
    expect(await ask(model)).toBe('first');
  });

  it('asks the one whose cooldown ends first when none is well', async () => {
    const w = world2();
    const model = w.chain(w.timed('first', [0, 5_000]), w.timed('second', [5_000]));
    const failing = w.chain(
      provider('a', [apiError(503), apiError(503)]),
      provider('b', [apiError(503)]),
    );
    await expect(ask(failing)).rejects.toThrow(BUSY_MESSAGE);

    await ask(model); // first, quick
    await ask(model); // first again, now slow
    await ask(model); // second, slow too
    w.wait(1_000);
    // Both are cooling; "first" has waited longer.
    expect(await ask(model)).toBe('first');
  });
});

describe('a reply that goes silent half-way', () => {
  /** Says a few words and then nothing, for ever. */
  const silentAfter = (name: string) =>
    new MockLanguageModelV4({
      modelId: name,
      doStream: async () => ({
        stream: new ReadableStream<LanguageModelV4StreamPart>({
          start(controller) {
            controller.enqueue({ type: 'text-start', id: 't' });
            controller.enqueue({ type: 'text-delta', id: 't', delta: 'Here is' });
          },
        }),
      }),
    });

  it('is dropped, and that model goes to the back', async () => {
    const hung = silentAfter('first');
    const next = new MockLanguageModelV4({
      modelId: 'second',
      doStream: async () => ({ stream: simulateReadableStream({ chunks: [] }) }),
    });
    const logs: string[] = [];
    const model = createFallbackModel(
      [hung, next].map((m) => ({ name: m.modelId, model: m, rpm: 10 })),
      { stallMs: 30, log: (line) => logs.push(line) },
    );
    const read = async () => {
      const { stream } = await model.doStream({ prompt: [] });
      for await (const part of stream) void part;
    };

    await expect(read()).rejects.toBeInstanceOf(StalledError);
    expect(hung.doStreamCalls[0]!.abortSignal?.aborted).toBe(true);
    await read();
    expect(next.doStreamCalls).toHaveLength(1);
    expect(logs).toEqual(['LLM first broke off: StalledError']);
  });
});
