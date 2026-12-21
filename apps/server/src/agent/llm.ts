/**
 * The one way Genie reaches a model. It is itself a model: it keeps each provider under its
 * requests per minute, retries a 429 after the time the provider names, moves to the next provider
 * when one is used up or down, and says Genie is busy when none is left.
 */
import { createGoogle } from '@ai-sdk/google';
import { createGroq } from '@ai-sdk/groq';
import type {
  LanguageModelV4,
  LanguageModelV4CallOptions,
  LanguageModelV4StreamPart,
  LanguageModelV4StreamResult,
} from '@ai-sdk/provider';
import { APICallError } from 'ai';
import type { Config } from '../config.js';

export const BUSY_MESSAGE = 'Genie is busy right now, please try again in a minute.';

export class GenieBusyError extends Error {
  override readonly name = 'GenieBusyError';
  constructor(options?: ErrorOptions) {
    super(BUSY_MESSAGE, options);
  }
  static isInstance(error: unknown): boolean {
    return error instanceof GenieBusyError;
  }
}

export interface ProviderSlot {
  name: string;
  model: LanguageModelV4;
  /** Requests allowed in any 60 seconds. */
  rpm: number;
}

export interface LlmTiming {
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  /** The longest one request may spend waiting, over all providers, before giving up. */
  maxWaitMs: number;
  /** How long a streaming request may stay silent before the next provider is asked instead. */
  firstOutputMs: number;
  log: (message: string) => void;
  /** Told which provider answered each request. */
  answered: (provider: string) => void;
}

const DEFAULT_TIMING: LlmTiming = {
  now: Date.now,
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  maxWaitMs: 30_000,
  firstOutputMs: 20_000,
  log: (message) => console.warn(message),
  answered: () => {},
};

const RATE_RETRIES = 2;
const WINDOW_MS = 60_000;
/** A used-up daily quota is not worth asking again for this long. */
const DAILY_BLOCK_MS = 60 * 60_000;

type Failure = 'rate' | 'transient' | 'bad_call' | 'other';

function classify(error: unknown): Failure {
  // A provider that hangs is not worth a second wait.
  if ((error as Error).name === 'TimeoutError') return 'other';
  if (!APICallError.isInstance(error)) return 'transient';
  const { statusCode: status, message, responseBody = '' } = error;
  if (status === 429) return 'rate';
  // No status: the request never got an answer.
  if (status === undefined || status === 408 || status >= 500) return 'transient';
  // Groq refuses a tool call the model wrote badly; the next attempt usually writes it well.
  if (status === 400 && /tool_use_failed|failed to call a function/i.test(message + responseBody)) {
    return 'bad_call';
  }
  return 'other';
}

/** `7.66s`, `2m59.5s` or `1h2m3s`, in milliseconds. */
function duration(text: string): number | undefined {
  const match = /^(?:(\d+)h)?(?:(\d+)m(?!s))?(?:([\d.]+)s)?/.exec(text);
  if (!match?.[0]) return undefined;
  const [, h = 0, m = 0, s = 0] = match;
  return (Number(h) * 3600 + Number(m) * 60 + Number(s)) * 1000;
}

/** How long the provider asks to wait, from its headers or, failing that, its error text. */
export function retryAfterMs(error: unknown, now: number): number | undefined {
  if (!APICallError.isInstance(error)) return undefined;
  const headers = error.responseHeaders ?? {};
  const ms = Number(headers['retry-after-ms']);
  if (headers['retry-after-ms'] && Number.isFinite(ms)) return Math.max(0, ms);
  const after = headers['retry-after'];
  if (after) {
    const seconds = Number(after);
    if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
    const date = Date.parse(after);
    if (Number.isFinite(date)) return Math.max(0, date - now);
  }
  const text = `${error.responseBody ?? ''} ${error.message}`;
  // Gemini: "retryDelay": "34s". Groq: "Please try again in 2m59.5s".
  const named = /retryDelay"?\s*:\s*"([\dhms.]+)"|try again in ([\dhms.]+)/i.exec(text);
  return named ? duration((named[1] ?? named[2])!) : undefined;
}

/** An error a provider sends inside a stream, in the shape of a refused request. */
function asCallError(error: unknown): APICallError {
  if (APICallError.isInstance(error)) return error;
  const { message, statusCode, code } = (error ?? {}) as Record<string, unknown>;
  const status = [statusCode, code].find((v): v is number => typeof v === 'number');
  return new APICallError({
    message: typeof message === 'string' ? message : 'The provider reported an error.',
    url: 'stream',
    requestBodyValues: {},
    statusCode: status,
    responseBody: JSON.stringify(error),
  });
}

const PREAMBLE = ['stream-start', 'response-metadata', 'raw'];

/**
 * A provider may accept a request and then report a failure as the first thing in the stream.
 * Reading up to the first output turns that into a failure that can still be retried or passed on;
 * what was read is put back.
 */
async function started(result: LanguageModelV4StreamResult): Promise<LanguageModelV4StreamResult> {
  const reader = result.stream.getReader();
  const head: LanguageModelV4StreamPart[] = [];
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    if (value.type === 'error') {
      await reader.cancel().catch(() => {});
      throw asCallError(value.error);
    }
    head.push(value);
    if (!PREAMBLE.includes(value.type)) break;
  }
  const stream = new ReadableStream<LanguageModelV4StreamPart>({
    start: (controller) => head.forEach((part) => controller.enqueue(part)),
    async pull(controller) {
      const { value, done } = await reader.read();
      if (done) controller.close();
      else controller.enqueue(value);
    },
    cancel: (reason) => reader.cancel(reason),
  });
  return { ...result, stream };
}

/** `work`, given up on (and aborted) if it has not settled in `ms`. */
async function within<T>(
  ms: number,
  signal: AbortSignal | undefined,
  work: (signal: AbortSignal) => PromiseLike<T>,
): Promise<T> {
  const slow = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const error = new DOMException('No output in time.', 'TimeoutError');
      slow.abort(error);
      reject(error);
    }, ms);
  });
  try {
    const combined = signal ? AbortSignal.any([signal, slow.signal]) : slow.signal;
    return await Promise.race([work(combined), expired]);
  } finally {
    clearTimeout(timer);
  }
}

/** What is safe to log: never the request, which holds the conversation, and never a header. */
const describe = (error: unknown) =>
  APICallError.isInstance(error)
    ? `${error.statusCode ?? 'no response'} ${error.message.slice(0, 200)}`
    : (error as Error).name;

export function createFallbackModel(
  slots: readonly ProviderSlot[],
  timing: Partial<LlmTiming> = {},
): LanguageModelV4 {
  const { now, sleep, maxWaitMs, firstOutputMs, log, answered } = { ...DEFAULT_TIMING, ...timing };
  const state = slots.map((slot) => ({ ...slot, sent: [] as number[], blockedUntil: 0 }));

  /** Time until this provider may be asked again. */
  function waitFor(slot: (typeof state)[number]): number {
    const t = now();
    slot.sent = slot.sent.filter((at) => at > t - WINDOW_MS);
    const throttled = slot.sent.length >= slot.rpm ? slot.sent[0]! + WINDOW_MS - t : 0;
    return Math.max(throttled, slot.blockedUntil - t, 0);
  }

  async function run<T>(
    signal: AbortSignal | undefined,
    send: (model: LanguageModelV4) => PromiseLike<T>,
  ): Promise<T> {
    let budget = maxWaitMs;
    let last: unknown;
    for (const slot of state) {
      let rateRetries = 0;
      let otherRetries = 0;
      for (;;) {
        const wait = waitFor(slot);
        if (wait > budget) break;
        if (wait > 0) {
          budget -= wait;
          await sleep(wait);
        }
        signal?.throwIfAborted();
        slot.sent.push(now());
        try {
          const result = await send(slot.model);
          answered(slot.name);
          return result;
        } catch (error) {
          if (signal?.aborted) throw error;
          last = error;
          const failure = classify(error);
          log(`LLM ${slot.name} failed: ${describe(error)}`);
          if (failure === 'rate') {
            const daily = APICallError.isInstance(error) && /PerDay/.test(error.responseBody ?? '');
            const after = retryAfterMs(error, now()) ?? 2000 * 2 ** rateRetries;
            slot.blockedUntil = now() + (daily ? Math.max(after, DAILY_BLOCK_MS) : after);
            if (rateRetries++ < RATE_RETRIES) continue;
          } else if (failure !== 'other' && otherRetries++ < 1) {
            continue;
          }
          break;
        }
      }
    }
    throw new GenieBusyError({ cause: last });
  }

  const call = <T>(
    options: LanguageModelV4CallOptions,
    send: (model: LanguageModelV4) => PromiseLike<T>,
  ) => run(options.abortSignal, send);

  const first = slots[0]!.model;
  return {
    specificationVersion: 'v4',
    provider: 'genie-fallback',
    modelId: slots.map((s) => s.model.modelId).join(' then '),
    supportedUrls: first.supportedUrls,
    doGenerate: (options) => call(options, (model) => model.doGenerate(options)),
    doStream: (options) =>
      call(options, (model) =>
        within(firstOutputMs, options.abortSignal, async (abortSignal) =>
          started(await model.doStream({ ...options, abortSignal })),
        ),
      ),
  };
}

function providerModel(
  provider: 'google' | 'groq',
  modelId: string,
  config: Config,
): LanguageModelV4 | null {
  if (provider === 'google') {
    const apiKey = config.GOOGLE_GENERATIVE_AI_API_KEY;
    return apiKey ? createGoogle({ apiKey })(modelId) : null;
  }
  const apiKey = config.GROQ_API_KEY;
  return apiKey ? createGroq({ apiKey })(modelId) : null;
}

/** The configured providers that have a key; null if none has, and Genie is then off. */
export function createLlm(config: Config, timing?: Partial<LlmTiming>): LanguageModelV4 | null {
  const wanted = [
    { name: config.LLM_PROVIDER, id: config.LLM_MODEL },
    { name: config.LLM_FALLBACK_PROVIDER, id: config.LLM_FALLBACK_MODEL },
  ];
  const slots = wanted.flatMap(({ name, id }) => {
    const model = name ? providerModel(name, id, config) : null;
    return model ? [{ name: `${name}:${id}`, model, rpm: config.LLM_RPM_LIMIT }] : [];
  });
  return slots.length > 0 ? createFallbackModel(slots, timing) : null;
}

/** Little thinking: the work is picking tools, and the free quotas are counted in tokens. */
export const PROVIDER_OPTIONS = {
  google: { thinkingConfig: { thinkingLevel: 'minimal' } },
  groq: { reasoningEffort: 'low' },
};
