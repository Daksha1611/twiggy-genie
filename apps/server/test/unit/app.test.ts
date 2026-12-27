/** What the server does before any database is involved. */
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp, RATE_LIMITS } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
import { createDb } from '../../src/db/client.js';
import { TEST_ENV, testConfig } from '../helpers/config.js';

// The pool connects only when a query runs, and none of these should.
const app = (over: Record<string, string> = {}) => {
  const config = testConfig(over);
  return createApp({ db: createDb(config.DATABASE_URL).db, config });
};

describe('server', () => {
  it('answers the health check, with security headers', async () => {
    const res = await request(app()).get('/healthz');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok', ready: false });
    expect(res.headers['content-security-policy']).toContain("default-src 'self'");
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers).not.toHaveProperty('x-powered-by');
  });

  it('allows only the listed browser origins', async () => {
    const preflight = (origin: string) => request(app()).options('/api/me').set('Origin', origin);

    const listed = await preflight('http://localhost:5173');
    expect(listed.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    expect(listed.headers['access-control-allow-credentials']).toBe('true');

    for (const origin of ['https://evil.example', 'http://localhost:5173.evil.example', 'null']) {
      const other = await preflight(origin);
      expect(other.headers, origin).not.toHaveProperty('access-control-allow-origin');
    }
  });

  it('refuses a change requested by a page on another origin', async () => {
    const res = await request(app())
      .post('/api/auth/login')
      .set('Origin', 'https://evil.example')
      .send({ email: 'a@b.co', password: 'hunter2hunter2' });

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN_ORIGIN');
  });

  it('refuses /mcp without a bearer token', async () => {
    for (const header of [undefined, 'Basic abc', 'Bearer not-a-token']) {
      const req = request(app()).post('/mcp');
      const res = await (header ? req.set('Authorization', header) : req);

      expect(res.status, header).toBe(401);
      expect(res.headers['www-authenticate']).toBe('Bearer realm="twiggy"');
      expect(res.body.error.code).toBe('UNAUTHORIZED');
    }
  });

  it('answers unknown API routes and unreadable bodies in the error shape', async () => {
    const missing = await request(app()).get('/api/nothing');
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('NOT_FOUND');

    const broken = await request(app())
      .post('/api/auth/login')
      .set('Content-Type', 'application/json')
      .send('{"email": "a@b.co", "password": "hunter2hunter2"');
    expect(broken.status).toBe(400);
    expect(broken.body.error.code).toBe('BAD_REQUEST');
    expect(broken.text).not.toContain('hunter2');
  });

  it('names the bad fields without repeating what was sent', async () => {
    const res = await request(app())
      .post('/api/auth/signup')
      .send({ email: 'not-an-email', password: 'short-1' });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details.fields.map((f: { field: string }) => f.field)).toEqual([
      'email',
      'password',
    ]);
    expect(res.text).not.toContain('short-1');
  });

  it('has no eval token route unless it is enabled', async () => {
    const res = await request(app({ ENABLE_EVAL_TOKEN: 'false' }))
      .post('/api/eval/token')
      .send({ diet: 'veg', allergens: [], city: 'Pune' });

    expect(res.status).toBe(404);
  });

  it.each([
    ['/api/auth/login', RATE_LIMITS.auth.limit],
    ['/api/eval/token', RATE_LIMITS.eval.limit],
  ])('limits %s', async (path, limit) => {
    const server = app();
    for (let i = 0; i < limit; i++) {
      expect((await request(server).post(path).send({})).status).toBe(400);
    }
    const res = await request(server).post(path).send({});

    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('RATE_LIMITED');
  });

  it('allows the judges sixty test tokens a minute', () => {
    expect(RATE_LIMITS.eval).toEqual({ windowMs: 60_000, limit: 60 });
  });
});

describe('configuration', () => {
  it('needs the database and both secrets', () => {
    for (const key of ['DATABASE_URL', 'JWT_SECRET', 'TOKEN_PEPPER'] as const) {
      expect(() => testConfig({ [key]: '' }), key).toThrow();
    }
    expect(() => testConfig({ JWT_SECRET: 'too-short' })).toThrow();
  });

  it('defaults to port 3000, no eval tokens and no proxy', () => {
    const bare = loadConfig({
      DATABASE_URL: TEST_ENV.DATABASE_URL,
      JWT_SECRET: TEST_ENV.JWT_SECRET,
      TOKEN_PEPPER: TEST_ENV.TOKEN_PEPPER,
    });
    expect(bare).toMatchObject({
      PORT: 3000,
      ENABLE_EVAL_TOKEN: false,
      TRUST_PROXY_HOPS: 0,
      CORS_ORIGINS: [],
    });
    expect(() => testConfig({ PORT: 'abc' })).toThrow();
    expect(testConfig({ CORS_ORIGINS: ' https://a.example/ ,, ' }).CORS_ORIGINS).toEqual([
      'https://a.example',
    ]);
  });

  it('refuses the example secrets in production', () => {
    const example = { JWT_SECRET: 'change-me-local-only-jwt-secret-0000' };
    expect(() => testConfig(example)).not.toThrow();
    expect(() => testConfig({ ...example, NODE_ENV: 'production' })).toThrow();
  });
});
