import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const envFile = fileURLToPath(new URL('../../../.env', import.meta.url));

/** Reads the repo's `.env` if there is one. Variables already set win. */
export function loadDotEnv(): void {
  if (existsSync(envFile)) process.loadEnvFile(envFile);
}

export function requireDatabaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  if (!env.DATABASE_URL) {
    throw new Error('DATABASE_URL is not set. Copy .env.example to .env and edit it.');
  }
  return env.DATABASE_URL;
}
