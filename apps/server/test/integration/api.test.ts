/** Accounts, profiles, tokens and the test-token contract, over HTTP against a real database. */
import { CITIES, DIETS } from '@twiggy/shared';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { hashToken } from '../../src/auth/mcpTokens.js';
import type { Db } from '../../src/db/client.js';
import { mcpTokens, profiles, users } from '../../src/db/schema.js';
import { CITY_CENTROIDS } from '../../src/seed/cityCentroids.js';
import { testConfig } from '../helpers/config.js';
import { TEST_URL, testDatabase } from '../helpers/database.js';

const PASSWORD = 'a long password';

describe.skipIf(!TEST_URL)('API', () => {
  let db: Db;
  let close: () => Promise<void>;
  const config = testConfig();
  // A new app each time, so one test's requests never count towards another's rate limit.
  const app = () => createApp({ db, config });

  beforeAll(async () => {
    ({ db, close } = await testDatabase('api'));
  }, 60_000);
  afterAll(async () => {
    await close?.();
  });

  async function signUp(email: string) {
    const agent = request.agent(app());
    const res = await agent.post('/api/auth/signup').send({ email, password: PASSWORD });
    expect(res.status).toBe(201);
    return { agent, id: res.body.user.id as string };
  }

  const pune = { diet: 'veg', allergens: ['peanut'], city: 'Pune' };

  async function signUpWithProfile(email: string) {
    const account = await signUp(email);
    expect((await account.agent.put('/api/profile').send(pune)).status).toBe(200);
    return account;
  }

  /** One real MCP request: 200 means the token was taken and the server answered. */
  const mcp = (token: string) =>
    request(app())
      .post('/mcp')
      .set('Authorization', `Bearer ${token}`)
      .set('Accept', 'application/json, text/event-stream')
      .send({ jsonrpc: '2.0', id: 1, method: 'tools/list' });

  describe('signup and login', () => {
    it('creates an account with a protected session cookie', async () => {
      const agent = request.agent(app());
      const res = await agent
        .post('/api/auth/signup')
        .send({ email: ' Asha@Example.test ', password: PASSWORD, name: 'Asha' });

      expect(res.status).toBe(201);
      expect(res.body.user).toEqual({
        id: expect.any(String),
        email: 'asha@example.test',
        name: 'Asha',
      });
      const cookie = res.headers['set-cookie']![0]!;
      expect(cookie).toMatch(/^twiggy_session=/);
      expect(cookie).toContain('HttpOnly');
      expect(cookie).toContain('SameSite=Lax');

      const me = await agent.get('/api/me');
      expect(me.status).toBe(200);
      expect(me.body).toEqual({ user: res.body.user, profile: null });

      const [row] = await db.select().from(users).where(eq(users.id, res.body.user.id));
      expect(row!.passwordHash).toMatch(/^\$argon2id\$/);
    });

    it('marks the cookie Secure in production', async () => {
      const production = createApp({
        db,
        config: testConfig({ NODE_ENV: 'production' }),
      });
      const res = await request(production)
        .post('/api/auth/signup')
        .send({ email: 'secure@example.test', password: PASSWORD });

      expect(res.headers['set-cookie']![0]).toContain('Secure');
    });

    it('keeps one account per email, whatever the case', async () => {
      await signUp('ravi@example.test');
      const res = await request(app())
        .post('/api/auth/signup')
        .send({ email: 'RAVI@example.test', password: PASSWORD });

      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('EMAIL_TAKEN');
      expect(res.headers).not.toHaveProperty('set-cookie');
    });

    it('signs in with the right password only', async () => {
      await signUp('meera@example.test');
      const login = (email: string, password: string) =>
        request(app()).post('/api/auth/login').send({ email, password });

      const wrong = await login('meera@example.test', 'not her password');
      const unknown = await login('nobody@example.test', PASSWORD);
      expect(wrong.status).toBe(401);
      expect(wrong.headers).not.toHaveProperty('set-cookie');
      expect(unknown.status).toBe(401);
      expect(unknown.body).toEqual(wrong.body);

      const right = await login('MEERA@example.test', PASSWORD);
      expect(right.status).toBe(200);
      expect(right.headers['set-cookie']![0]).toMatch(/^twiggy_session=/);
    });

    it('ends every copy of the session on signing out', async () => {
      const email = 'copied@example.test';
      const signup = await request(app())
        .post('/api/auth/signup')
        .send({ email, password: PASSWORD });
      const first = signup.headers['set-cookie']![0]!.split(';')[0]!;
      const me = (cookie: string) => request(app()).get('/api/me').set('Cookie', cookie);
      expect((await me(first)).status).toBe(200);

      expect((await request(app()).post('/api/auth/logout').set('Cookie', first)).status).toBe(204);
      expect((await me(first)).status).toBe(401);

      // Signing in again works, and the old copy cannot end the new session.
      const login = await request(app())
        .post('/api/auth/login')
        .send({ email, password: PASSWORD });
      const second = login.headers['set-cookie']![0]!.split(';')[0]!;
      await request(app()).post('/api/auth/logout').set('Cookie', first);
      expect((await me(second)).status).toBe(200);
      expect((await me(first)).status).toBe(401);
    });

    it('refuses control characters, which the database cannot store', async () => {
      const { agent } = await signUpWithProfile('nul@example.test');
      const signup = await request(app())
        .post('/api/auth/signup')
        .send({ email: 'nul2@example.test', password: PASSWORD, name: 'A\u0000B' });
      const address = await agent.put('/api/profile').send({ ...pune, address_line: 'x\u0000y' });
      const label = await agent.post('/api/mcp-tokens').send({ label: 'a\u0000b' });

      for (const res of [signup, address, label]) {
        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe('VALIDATION_ERROR');
      }
      const lines = await agent
        .put('/api/profile')
        .send({ ...pune, address_line: 'Flat 2\nMG Rd' });
      expect(lines.status).toBe(200);
    });

    it('ignores a cookie sent from a page on another origin', async () => {
      const { agent } = await signUpWithProfile('csrf@example.test');
      const from = (origin: string) =>
        agent.post('/api/mcp-tokens').set('Origin', origin).set('Content-Type', 'text/plain');

      for (const origin of ['http://evil.test', 'http://localhost:9999', 'null']) {
        const res = await from(origin);
        expect(res.status, origin).toBe(403);
        expect(res.body.error.code).toBe('FORBIDDEN_ORIGIN');
      }
      expect((await agent.get('/api/mcp-tokens')).body.tokens).toEqual([]);

      // The listed web app may, and so may the server's own pages.
      expect((await from('http://localhost:5173')).status).toBe(201);
      const own = await agent
        .post('/api/mcp-tokens')
        .set('Host', 'twiggy.example')
        .set('Origin', 'https://twiggy.example');
      expect(own.status).not.toBe(403);
    });

    it('signs out', async () => {
      const { agent } = await signUp('leaving@example.test');

      expect((await agent.post('/api/auth/logout')).status).toBe(204);
      expect((await agent.get('/api/me')).status).toBe(401);
    });

    it('needs a genuine cookie for a user who still exists', async () => {
      const { agent, id } = await signUp('gone@example.test');
      const forged = await request(app())
        .get('/api/me')
        .set('Cookie', 'twiggy_session=eyJhbGciOiJIUzI1NiJ9.e30.x');
      expect(forged.status).toBe(401);

      await db.delete(users).where(eq(users.id, id));
      expect((await agent.get('/api/me')).status).toBe(401);
    });
  });

  describe('profile', () => {
    it('saves a normalized profile and lets it be changed', async () => {
      const { agent } = await signUp('profile@example.test');
      const first = await agent.put('/api/profile').send({
        diet: 'Jain',
        allergens: ['Groundnut', 'nuts'],
        city: 'bangalore',
        budget: 700,
        address_line: '12 MG Road',
      });

      expect(first.status).toBe(200);
      expect(first.body.profile).toEqual({
        diet: 'jain',
        allergens: ['peanut', 'tree_nut'],
        city: 'Bengaluru',
        budget: 700,
        address_line: '12 MG Road',
        ...CITY_CENTROIDS.Bengaluru,
      });
      expect((await agent.get('/api/me')).body.profile).toEqual(first.body.profile);

      await agent.put('/api/profile').send({ diet: 'nonveg', allergens: [], city: 'Mumbai' });
      expect((await agent.get('/api/me')).body.profile).toMatchObject({
        diet: 'nonveg',
        allergens: [],
        city: 'Mumbai',
        budget: 500,
      });
    });

    it.each([
      ['an unknown city', { city: 'Jaipur' }, 'UNKNOWN_CITY'],
      ['an unknown allergen', { allergens: ['lupin'] }, 'UNKNOWN_ALLERGEN'],
      ['no allergen list', { allergens: undefined }, 'VALIDATION_ERROR'],
      ['an unknown diet', { diet: 'vegan' }, 'VALIDATION_ERROR'],
      ['a zero budget', { budget: 0 }, 'VALIDATION_ERROR'],
      ['half a location', { lat: 18.5 }, 'VALIDATION_ERROR'],
      ['another user', { user_id: 'x' }, 'VALIDATION_ERROR'],
    ])('refuses %s and keeps what was saved', async (name, change, code) => {
      const { agent } = await signUpWithProfile(`${name.replaceAll(' ', '-')}@example.test`);
      const res = await agent.put('/api/profile').send({ ...pune, ...change });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe(code);
      expect((await agent.get('/api/me')).body.profile.allergens).toEqual(['peanut']);
    });

    it('needs a session', async () => {
      expect((await request(app()).put('/api/profile').send(pune)).status).toBe(401);
    });
  });

  describe('MCP tokens', () => {
    it('are refused until there is a profile to enforce', async () => {
      const { agent } = await signUp('early@example.test');
      const res = await agent.post('/api/mcp-tokens').send({});

      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('PROFILE_REQUIRED');
    });

    it('are shown once, work on /mcp, and stop working when revoked', async () => {
      const { agent, id } = await signUpWithProfile('tokens@example.test');
      const created = await agent.post('/api/mcp-tokens').send({ label: 'Inspector' });
      expect(created.status).toBe(201);
      expect(created.headers['cache-control']).toBe('no-store');
      const { token, id: tokenId } = created.body;
      expect(token).toMatch(/^twg_[A-Za-z0-9_-]{43}$/);

      const [stored] = await db.select().from(mcpTokens).where(eq(mcpTokens.userId, id));
      expect(stored!.tokenHash).toBe(hashToken(token, config.TOKEN_PEPPER));
      expect(JSON.stringify(stored)).not.toContain(token);
      expect(stored!.lastUsedAt).toBeNull();

      expect((await mcp(token)).body.result.tools).not.toHaveLength(0);

      const listed = await agent.get('/api/mcp-tokens');
      expect(listed.body.tokens).toEqual([
        {
          id: tokenId,
          label: 'Inspector',
          created_at: expect.any(String),
          last_used_at: expect.any(String),
          revoked_at: null,
        },
      ]);
      expect(listed.text).not.toContain(token);

      expect((await agent.delete(`/api/mcp-tokens/${tokenId}`)).status).toBe(204);
      const after = await mcp(token);
      expect(after.status).toBe(401);
      expect(after.headers['www-authenticate']).toBe('Bearer realm="twiggy"');
      expect((await agent.delete(`/api/mcp-tokens/${tokenId}`)).status).toBe(404);
      expect((await agent.delete('/api/mcp-tokens/not-an-id')).status).toBe(404);
    });

    it('cannot be listed or revoked by someone else', async () => {
      const owner = await signUpWithProfile('owner@example.test');
      const other = await signUpWithProfile('other@example.test');
      const { token, id } = (await owner.agent.post('/api/mcp-tokens').send({})).body;

      expect((await other.agent.get('/api/mcp-tokens')).body.tokens).toEqual([]);
      expect((await other.agent.delete(`/api/mcp-tokens/${id}`)).status).toBe(404);
      expect((await mcp(token)).status).toBe(200);
    });

    it('are not replaced by a session cookie on /mcp', async () => {
      const { agent } = await signUpWithProfile('cookie@example.test');

      expect((await agent.post('/mcp')).status).toBe(401);
    });
  });

  describe('POST /api/eval/token', () => {
    const evalToken = (body: object) => request(app()).post('/api/eval/token').send(body);

    /** The stored profile behind a token. */
    async function profileOf(token: string) {
      const [row] = await db
        .select()
        .from(mcpTokens)
        .innerJoin(users, eq(users.id, mcpTokens.userId))
        .innerJoin(profiles, eq(profiles.userId, users.id))
        .where(eq(mcpTokens.tokenHash, hashToken(token, config.TOKEN_PEPPER)));
      return row!;
    }

    it.each(DIETS)('returns a working token for a %s user', async (diet) => {
      const res = await evalToken({ diet, allergens: ['peanut'], city: 'Delhi', budget: 400 });

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ token: expect.stringMatching(/^twg_/) });
      expect((await mcp(res.body.token)).status).toBe(200);

      const stored = await profileOf(res.body.token);
      expect(stored.users.isEval).toBe(true);
      expect(stored.users.passwordHash).toBeNull();
      expect(stored.users.email).toMatch(/^eval\+[0-9a-f-]{36}@twiggy\.test$/);
      expect(stored.profiles).toMatchObject({
        diet,
        allergens: ['peanut'],
        budget: 400,
        city: 'Delhi',
        ...CITY_CENTROIDS.Delhi,
      });
    });

    it('defaults the budget, ignores case and extra keys, and reads aliases', async () => {
      const res = await evalToken({
        diet: 'VEG',
        allergens: ['Nuts', 'groundnut'],
        city: 'BANGALORE',
        note: 'ignored',
      });

      expect(res.status).toBe(200);
      expect((await profileOf(res.body.token)).profiles).toMatchObject({
        diet: 'veg',
        allergens: ['peanut', 'tree_nut'],
        budget: 500,
        city: 'Bengaluru',
      });
    });

    it('makes a new user every time', async () => {
      const body = { diet: 'veg', allergens: [], city: 'Pune' };
      const [a, b] = await Promise.all([evalToken(body), evalToken(body)]);

      expect((await profileOf(a.body.token)).users.id).not.toBe(
        (await profileOf(b.body.token)).users.id,
      );
    });

    it('lists the valid cities for an unknown one, and creates nothing', async () => {
      const before = await db.$count(users);
      const res = await evalToken({ diet: 'veg', allergens: [], city: 'Jaipur' });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('UNKNOWN_CITY');
      expect(res.body.error.details.cities).toEqual([...CITIES]);
      expect(await db.$count(users)).toBe(before);
    });

    it.each([
      [{ diet: 'vegan', allergens: [], city: 'Pune' }, 'VALIDATION_ERROR'],
      [{ diet: 'veg', city: 'Pune' }, 'VALIDATION_ERROR'],
      [{ diet: 'veg', allergies: ['peanut'], city: 'Pune' }, 'VALIDATION_ERROR'],
      [{ diet: 'veg', allergens: ['lupin'], city: 'Pune' }, 'UNKNOWN_ALLERGEN'],
      [{ diet: 'veg', allergens: [], city: 'Pune', budget: -1 }, 'VALIDATION_ERROR'],
    ])('refuses %j', async (body, code) => {
      const res = await evalToken(body);

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe(code);
    });
  });
});
