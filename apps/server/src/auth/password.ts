/** Argon2id with the library's defaults, which follow the OWASP minimum. */
import { hash, verify } from '@node-rs/argon2';

export const hashPassword = (password: string): Promise<string> => hash(password);

let dummy: Promise<string> | undefined;

/**
 * With no stored hash (unknown email, or an account without a password) the same work is still
 * done, so the time taken does not say which.
 */
export async function verifyPassword(stored: string | null, password: string): Promise<boolean> {
  dummy ??= hash('no account has this password');
  const matches = await verify(stored ?? (await dummy), password);
  return stored !== null && matches;
}
