import { jwtVerify, SignJWT, UnsecuredJWT } from 'jose';
import { describe, expect, it } from 'vitest';
import { hashToken } from '../../src/auth/mcpTokens.js';
import { hashPassword, verifyPassword } from '../../src/auth/password.js';
import { readSession } from '../../src/auth/session.js';
import { DomainError } from '../../src/domain/errors.js';
import { profileValues } from '../../src/domain/profile.service.js';
import { CITY_CENTROIDS } from '../../src/seed/cityCentroids.js';
import { testConfig } from '../helpers/config.js';

describe('passwords', () => {
  it('are stored as salted Argon2id and checked', async () => {
    const stored = await hashPassword('correct horse');

    expect(stored).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(await hashPassword('correct horse')).not.toBe(stored);
    expect(await verifyPassword(stored, 'correct horse')).toBe(true);
    expect(await verifyPassword(stored, 'correct horsf')).toBe(false);
  });

  it('never match an account without one', async () => {
    expect(await verifyPassword(null, 'no account has this password')).toBe(false);
  });
});

describe('session cookie', () => {
  const config = testConfig();
  const key = new TextEncoder().encode(config.JWT_SECRET);
  const sign = (secret: Uint8Array, expires = '1h', claims: object = { ver: 3 }) =>
    new SignJWT({ ...claims })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject('user-1')
      .setExpirationTime(expires)
      .sign(secret);

  it('names its user and session version', async () => {
    const token = await sign(key);
    expect(await readSession(config, token)).toEqual({ userId: 'user-1', version: 3 });
    expect((await jwtVerify(token, key)).payload.sub).toBe('user-1');
  });

  it('is rejected when forged, unsigned, expired or missing', async () => {
    const unsigned = new UnsecuredJWT().setSubject('user-1').setExpirationTime('1h').encode();
    const forged = await sign(new TextEncoder().encode('another-secret-of-enough-length-00'));
    const expired = await sign(key, '-1s');
    const unversioned = await sign(key, '1h', {});
    for (const token of [forged, unsigned, expired, unversioned, 'junk', undefined, 7]) {
      expect(await readSession(config, token), String(token)).toBeNull();
    }
  });
});

describe('token hash', () => {
  it('depends on the token and the pepper', () => {
    expect(hashToken('twg_a', 'pepper')).toMatch(/^[0-9a-f]{64}$/);
    expect(hashToken('twg_a', 'pepper')).toBe(hashToken('twg_a', 'pepper'));
    expect(hashToken('twg_a', 'pepper')).not.toBe(hashToken('twg_b', 'pepper'));
    expect(hashToken('twg_a', 'pepper')).not.toBe(hashToken('twg_a', 'salt'));
  });
});

describe('profile values', () => {
  const input = { diet: 'veg' as const, allergens: [], city: 'Pune', budget: 500 };
  const code = (over: object) => {
    try {
      profileValues({ ...input, ...over });
    } catch (error) {
      if (error instanceof DomainError) return error.code;
      throw error;
    }
    return 'accepted';
  };

  it('reads city aliases and allergen synonyms', () => {
    const values = profileValues({
      ...input,
      city: ' bangalore ',
      allergens: ['Groundnut', 'nuts', 'kaju'],
    });
    expect(values.city).toBe('Bengaluru');
    expect(values.allergens).toEqual(['peanut', 'tree_nut']);
    expect(values).toMatchObject(CITY_CENTROIDS.Bengaluru);
  });

  it('refuses what it cannot be sure of', () => {
    expect(code({ city: 'Jaipur' })).toBe('UNKNOWN_CITY');
    expect(code({ allergens: ['peanut', 'lupin'] })).toBe('UNKNOWN_ALLERGEN');
    expect(code(CITY_CENTROIDS.Mumbai)).toBe('LOCATION_OUTSIDE_CITY');
    expect(code({ lat: 18.6, lng: 73.9 })).toBe('accepted');
  });
});
