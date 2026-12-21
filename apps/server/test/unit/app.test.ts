import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';

describe('server skeleton', () => {
  it('answers the health check', async () => {
    const res = await request(createApp()).get('/healthz');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });

  it('defaults to port 3000 and rejects a bad PORT', () => {
    expect(loadConfig({}).PORT).toBe(3000);
    expect(() => loadConfig({ PORT: 'abc' })).toThrow();
  });
});
