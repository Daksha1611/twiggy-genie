/**
 * The one way Genie reaches a model. It is itself a model over a chain of free ones, each with its
 * own quota: on a 503, a 429 or silence it asks the next, keeps each under its requests per minute,
 * and says Genie is busy when none is left. The chain is ordered by recent health: a model that
 * failed, timed out or was slow lately goes to the back until its cooldown is over.
 */
import { createGoogle } from '@ai-sdk/google';
import { createGroq } from '@ai-sdk/groq';
import type {
  LanguageModelV4,
  LanguageModelV4CallOptions,
  LanguageModelV4Prompt,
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

/** A reply that went silent half-way. */
export class StalledError extends Error {
  override readonly name = 'StalledError';
  constructor() {
    super('The model stopped in mid-reply.');
  }
  static isInstance(error: unknown): boolean {
    return error instanceof StalledError;
  }
}

export interface ProviderSlot {
  /** `provider:model`, as logged. */
  name: string;
  model: LanguageModelV4;
  /** Requests allowed in any 60 seconds. */
  rpm: number;
  /** Sent with every request to this model, as each takes its own settings. */
  providerOptions?: LanguageModelV4CallOptions['providerOptions'];
}

export interface LlmTiming {
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  /** The longest one request may spend waiting, over all models, before giving up. */
  maxWaitMs: number;
  /** How long a streaming request may stay silent before the next model is asked instead. */
  firstOutputMs: number;
  /** How long a reply that has begun may go silent before it is dropped. */
  stallMs: number;
  /** A first output later than this sends the model to the back of the line for a while. */
  slowMs: number;
  /** The longest a reply asked for in one piece may take. */
  wholeReplyMs: number;
  /** How long a failed model is passed over. It doubles while the model keeps failing. */
  cooldownMs: number;
  log: (message: string) => void;
  /** Told which model answered each request. */
  answered: (name: string) => void;
}

const DEFAULT_TIMING: LlmTiming = {
  now: Date.now,
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  maxWaitMs: 30_000,
  firstOutputMs: 6_000,
  stallMs: 15_000,
  slowMs: 4_000,
  wholeReplyMs: 60_000,
  cooldownMs: 60_000,
  log: (message) => console.warn(message),
  answered: () => {},
};

/** A rate-limited model is asked at most this often for one request. */
const RATE_ATTEMPTS = 2;
const MAX_COOLDOWN_MS = 10 * 60_000;
const WINDOW_MS = 60_000;
/** A used-up daily quota is not worth asking again for this long. */
const DAILY_BLOCK_MS = 60 * 60_000;

/** `down`: overloaded, silent or unreachable. `refused`: it will not take this request. */
type Failure = 'rate' | 'down' | 'bad_call' | 'refused';

function classify(error: unknown): Failure {
  if (!APICallError.isInstance(error)) return 'down';
  const { statusCode: status, message, responseBody = '' } = error;
  if (status === 429) return 'rate';
  // No status: the request never got an answer.
  if (status === undefined || status === 408 || status >= 500) return 'down';
  // Groq refuses a tool call the model wrote badly; the next attempt usually writes it well.
  if (status === 400 && /tool_use_failed|failed to call a function/i.test(message + responseBody)) {
    return 'bad_call';
  }
  return 'refused';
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

/** `next`, unless the provider says nothing for `ms`, when `silent` is told and it fails. */
async function unlessSilent<T>(next: Promise<T>, ms: number, silent: () => void): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const stalled = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new StalledError());
      silent();
    }, ms);
  });
  try {
    return await Promise.race([next, stalled]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * A provider may accept a request and then report a failure as the first thing in the stream.
 * Reading up to the first output turns that into a failure that can still be retried or passed on;
 * what was read is put back. A failure after that is `broke`: too late for this request. So is
 * silence: after `stallMs` without a word the request is dropped and the stream fails.
 */
async function started(
  result: LanguageModelV4StreamResult,
  broke: (error: unknown) => void,
  { stallMs, drop }: { stallMs: number; drop: () => void },
): Promise<LanguageModelV4StreamResult> {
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
      try {
        const { value, done } = await unlessSilent(reader.read(), stallMs, () => {
          drop();
          void reader.cancel().catch(() => {});
        });
        if (done) return controller.close();
        if (value.type === 'error') broke(asCallError(value.error));
        controller.enqueue(value);
      } catch (error) {
        broke(error);
        throw error;
      }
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

/**
 * What is safe to log: never the request, which holds the conversation, and never a header. Groq
 * names the account's organisation in its errors, which is left out.
 */
const describe = (error: unknown) =>
  APICallError.isInstance(error)
    ? `${error.statusCode ?? 'no response'} ${error.message.replace(/\borg_\w+/g, 'org_…').slice(0, 200)}`
    : (error as Error).name;

/** Gemini's documented stand-in for a signature it did not write itself. */
const NO_SIGNATURE = 'skip_thought_signature_validator';

/**
 * The conversation as one model should read it. Reasoning is left out: it costs tokens and no
 * model here can use another's. Gemini refuses a tool call that lacks its own signature, so a call
 * another model made is marked as such.
 */
export function promptFor(prompt: LanguageModelV4Prompt, name: string): LanguageModelV4Prompt {
  const google = name.startsWith('google:');
  return prompt.flatMap((message): LanguageModelV4Prompt => {
    if (message.role !== 'assistant') return [message];
    const content = message.content
      .filter((part) => part.type !== 'reasoning' && part.type !== 'reasoning-file')
      .map((part) => {
        if (!google || part.type !== 'tool-call') return part;
        if (part.providerOptions?.twiggy?.model === name) return part;
        const own = part.providerOptions?.google;
        return {
          ...part,
          providerOptions: {
            ...part.providerOptions,
            google: { ...own, thoughtSignature: NO_SIGNATURE },
          },
        };
      });
    return content.length > 0 ? [{ ...message, content }] : [];
  });
}

/** Writes which model answered into the parts that are kept. */
function signed(result: LanguageModelV4StreamResult, name: string): LanguageModelV4StreamResult {
  const stream = result.stream.pipeThrough(
    new TransformStream<LanguageModelV4StreamPart, LanguageModelV4StreamPart>({
      transform(part, controller) {
        controller.enqueue(
          part.type === 'finish' || part.type === 'tool-call'
            ? { ...part, providerMetadata: { ...part.providerMetadata, twiggy: { model: name } } }
            : part,
        );
      },
    }),
  );
  return { ...result, stream };
}

export function createFallbackModel(
  slots: readonly ProviderSlot[],
  timing: Partial<LlmTiming> = {},
): LanguageModelV4 {
  const {
    now,
    sleep,
    maxWaitMs,
    firstOutputMs,
    stallMs,
    slowMs,
    wholeReplyMs,
    cooldownMs,
    log,
    answered,
  } = { ...DEFAULT_TIMING, ...timing };
  const state = slots.map((slot) => ({
    ...slot,
    sent: [] as number[],
    /** Set by a rate limit: not to be asked before this. */
    limitedUntil: 0,
    /** Set by a failure or a slow reply: at the back of the line until this. */
    coolUntil: 0,
    failures: 0,
  }));
  type Slot = (typeof state)[number];

  function coolOff(slot: Slot): void {
    slot.coolUntil = now() + Math.min(cooldownMs * 2 ** slot.failures, MAX_COOLDOWN_MS);
    slot.failures++;
  }

  /**
   * The healthy models in the order configured; failing that, the one whose cooldown ends first.
   */
  function healthiest(ready: Slot[]): Slot | undefined {
    const t = now();
    return (
      ready.find((s) => s.coolUntil <= t) ?? [...ready].sort((a, b) => a.coolUntil - b.coolUntil)[0]
    );
  }

  /** Time until this model may be asked at all. */
  function hardWait(slot: Slot): number {
    const t = now();
    slot.sent = slot.sent.filter((at) => at > t - WINDOW_MS);
    const throttled = slot.sent.length >= slot.rpm ? slot.sent[0]! + WINDOW_MS - t : 0;
    return Math.max(throttled, slot.limitedUntil - t, 0);
  }

  async function run<T>(
    signal: AbortSignal | undefined,
    send: (slot: Slot) => PromiseLike<T>,
  ): Promise<T> {
    let budget = maxWaitMs;
    let last: unknown;
    const attempts = new Map<Slot, number>();
    /** Not to be asked again for this request. */
    const spent = new Set<Slot>();
    for (;;) {
      const open = state.filter((slot) => !spent.has(slot));
      const ready = open.filter((slot) => hardWait(slot) === 0);
      const slot = healthiest(ready);
      if (!slot) {
        const wait = Math.min(...open.map(hardWait));
        // With nothing open this is Infinity.
        if (wait > budget) throw new GenieBusyError({ cause: last });
        budget -= wait;
        await sleep(wait);
        continue;
      }
      signal?.throwIfAborted();
      const attempt = (attempts.get(slot) ?? 0) + 1;
      attempts.set(slot, attempt);
      const sentAt = now();
      slot.sent.push(sentAt);
      try {
        const result = await send(slot);
        const took = now() - sentAt;
        if (took > slowMs) {
          log(`LLM ${slot.name} was slow: ${took} ms`);
          slot.coolUntil = now() + cooldownMs;
        } else {
          slot.failures = 0;
          slot.coolUntil = 0;
        }
        answered(slot.name);
        return result;
      } catch (error) {
        if (signal?.aborted) throw error;
        last = error;
        const failure = classify(error);
        log(`LLM ${slot.name} failed: ${describe(error)}`);
        if (failure === 'rate') {
          const daily = APICallError.isInstance(error) && /PerDay/.test(error.responseBody ?? '');
          const after = Math.max(retryAfterMs(error, now()) ?? cooldownMs, 1000);
          slot.limitedUntil = now() + (daily ? Math.max(after, DAILY_BLOCK_MS) : after);
          slot.coolUntil = Math.max(slot.coolUntil, now() + cooldownMs);
          if (attempt >= RATE_ATTEMPTS) spent.add(slot);
        } else if (failure !== 'bad_call' || attempt >= 2) {
          spent.add(slot);
          if (failure !== 'bad_call') coolOff(slot);
        }
      }
    }
  }

  const to = (slot: Slot, options: LanguageModelV4CallOptions): LanguageModelV4CallOptions => ({
    ...options,
    ...(options.prompt ? { prompt: promptFor(options.prompt, slot.name) } : {}),
    ...(slot.providerOptions ? { providerOptions: slot.providerOptions } : {}),
  });

  return {
    specificationVersion: 'v4',
    provider: 'genie-fallback',
    modelId: slots.map((s) => s.model.modelId).join(' then '),
    supportedUrls: slots[0]!.model.supportedUrls,
    doGenerate: (options) =>
      run(options.abortSignal, (slot) =>
        within(wholeReplyMs, options.abortSignal, (abortSignal) =>
          slot.model.doGenerate({ ...to(slot, options), abortSignal }),
        ),
      ),
    doStream: (options) =>
      run(options.abortSignal, (slot) =>
        within(firstOutputMs, options.abortSignal, async (abortSignal) => {
          const stalled = new AbortController();
          const broke = (error: unknown) => {
            // The user leaving is not the model's failure.
            if (options.abortSignal?.aborted) return;
            log(`LLM ${slot.name} broke off: ${describe(error)}`);
            coolOff(slot);
          };
          const result = await slot.model.doStream({
            ...to(slot, options),
            abortSignal: AbortSignal.any([abortSignal, stalled.signal]),
          });
          const watch = { stallMs, drop: () => stalled.abort() };
          return signed(await started(result, broke, watch), slot.name);
        }),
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

/** Little thinking: the work is picking tools, and the free quotas are counted in tokens. */
export function providerOptionsFor(
  provider: 'google' | 'groq',
  modelId: string,
): NonNullable<ProviderSlot['providerOptions']> {
  if (provider === 'google') {
    // Only the Lite models accept "minimal".
    const thinkingLevel = modelId.includes('lite') ? 'minimal' : 'low';
    return { google: { thinkingConfig: { thinkingLevel } } };
  }
  // Qwen takes "none" or "default"; gpt-oss takes "low" to "high".
  return { groq: { reasoningEffort: modelId.startsWith('qwen/') ? 'none' : 'low' } };
}

/** The models of LLM_CHAIN whose provider has a key; null if none has, and Genie is then off. */
export function createLlm(config: Config, timing?: Partial<LlmTiming>): LanguageModelV4 | null {
  const slots = config.LLM_CHAIN.flatMap(({ provider, modelId }) => {
    const model = providerModel(provider, modelId, config);
    if (!model) return [];
    const providerOptions = providerOptionsFor(provider, modelId);
    return [{ name: `${provider}:${modelId}`, model, rpm: config.LLM_RPM_LIMIT, providerOptions }];
  });
  return slots.length > 0 ? createFallbackModel(slots, timing) : null;
}
