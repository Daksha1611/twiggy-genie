import { loadConfig } from '../../src/config.js';

export const TEST_ENV = {
  NODE_ENV: 'test',
  DATABASE_URL: 'postgres://nobody:nothing@127.0.0.1:1/unused',
  JWT_SECRET: 'test-jwt-secret-that-is-long-enough-0000',
  TOKEN_PEPPER: 'test-pepper-0000000000',
  ENABLE_EVAL_TOKEN: 'true',
  CORS_ORIGINS: 'http://localhost:5173',
};

export const testConfig = (over: Record<string, string> = {}) =>
  loadConfig({ ...TEST_ENV, ...over });
