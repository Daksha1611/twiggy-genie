import { z } from 'zod';
import { CLOCK_OVERRIDE_PATTERN } from './domain/clock.js';

/** `KEY=` in a .env file means "not set". */
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value === '' ? undefined : value), schema);

/**
 * Genie's models, each with its own free quota. This is the order preferred while all are well;
 * a model that fails or is slow goes to the back for a while (see `agent/llm.ts`).
 */
export const DEFAULT_LLM_CHAIN = [
  'groq:openai/gpt-oss-120b',
  'groq:qwen/qwen3.8-27b',
  'google:gemini-3.5-flash-lite',
  'google:gemini-3.1-flash-lite',
  'google:gemini-3.8-flash',
  // Spares, for when the daily quotas above are used up.
  'groq:openai/gpt-oss-20b',
  'google:gemini-3-flash-preview',
].join(',');

const llmChain = z
  .string()
  .transform((v) =>
    v
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean),
  )
  .pipe(z.array(z.string().regex(/^(google|groq):\S+$/, 'must be google:<id> or groq:<id>')).min(1))
  .transform((entries) =>
    entries.map((entry) => {
      const at = entry.indexOf(':');
      return {
        provider: entry.slice(0, at) as 'google' | 'groq',
        modelId: entry.slice(at + 1),
      };
    }),
  );

const envSchema = z
  .object({
    NODE_ENV: z.string().default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    DATABASE_URL: z.string().min(1),
    /** Signs session cookies. */
    JWT_SECRET: z.string().min(32),
    /** Mixed into the stored hash of every MCP token. Changing it revokes them all. */
    TOKEN_PEPPER: z.string().min(16),
    /** Apply migrations at start, and load the dataset into an empty database. */
    AUTO_SETUP_DB: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),
    /** Turns on POST /api/eval/token. */
    ENABLE_EVAL_TOKEN: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),
    /**
     * Lets the eval read what an eval user's run left behind (GET /api/eval/state). Off unless it
     * is at least 16 characters and not the example value, and ENABLE_EVAL_TOKEN is on.
     */
    EVAL_ADMIN_KEY: z.string().default(''),
    /** Browser origins that may call the API, comma separated. */
    CORS_ORIGINS: z
      .string()
      .default('')
      .transform((v) =>
        v
          .split(',')
          .map((origin) => origin.trim().replace(/\/+$/, ''))
          .filter(Boolean),
      ),
    /** Proxies in front of the server, so rate limits see the caller's address. */
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
    /** Real seconds after placing during which an order can be cancelled. Not scaled. */
    CANCEL_WINDOW_SECONDS: z.coerce.number().positive().max(3600).default(120),
    /** How many simulated seconds of cooking and travel pass in one real second. */
    SIM_SPEED: z.coerce.number().positive().max(100_000).default(10),
    /** Holds business time at this IST time of day, e.g. "13:00". Empty means the real clock. */
    CLOCK_OVERRIDE_IST: z
      .string()
      .trim()
      .refine((v) => v === '' || CLOCK_OVERRIDE_PATTERN.test(v), 'must be HH:MM or empty')
      .default(''),
    /** Genie's models. Without a key for either, only Genie is off; MCP and REST work. */
    /** `provider:model` entries, comma separated. */
    LLM_CHAIN: optional(llmChain.prefault(DEFAULT_LLM_CHAIN)),
    /** Requests per minute to each model. */
    LLM_RPM_LIMIT: optional(z.coerce.number().int().min(1).max(10_000).default(10)),
    /** Chat messages per user per 10 minutes. */
    GENIE_USER_RATE_LIMIT: optional(z.coerce.number().int().min(1).max(10_000).default(20)),
    GOOGLE_GENERATIVE_AI_API_KEY: z.string().default(''),
    GROQ_API_KEY: z.string().default(''),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV !== 'production') return;
    for (const key of ['JWT_SECRET', 'TOKEN_PEPPER'] as const) {
      if (env[key].includes('change-me')) {
        ctx.addIssue({ code: 'custom', path: [key], message: 'is still the example value' });
      }
    }
  });

export type Config = z.infer<typeof envSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return envSchema.parse(env);
}
