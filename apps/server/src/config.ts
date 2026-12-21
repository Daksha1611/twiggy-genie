import { z } from 'zod';
import { CLOCK_OVERRIDE_PATTERN } from './domain/clock.js';

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  /** Holds business time at this IST time of day, e.g. "13:00". Empty means the real clock. */
  CLOCK_OVERRIDE_IST: z
    .string()
    .trim()
    .refine((v) => v === '' || CLOCK_OVERRIDE_PATTERN.test(v), 'must be HH:MM or empty')
    .default(''),
});

export type Config = z.infer<typeof envSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return envSchema.parse(env);
}
