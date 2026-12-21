/**
 * The token Genie uses to call our own /mcp for a signed-in user. It is never stored or sent
 * anywhere but the loopback, so it is held in memory only: a restart simply makes new ones, and
 * the user's token list never shows it.
 */
import { randomBytes } from 'node:crypto';

export function createGenieTokens() {
  const byUser = new Map<string, string>();
  const byToken = new Map<string, string>();
  return {
    issue(userId: string): string {
      let token = byUser.get(userId);
      if (!token) {
        token = `twg_${randomBytes(32).toString('base64url')}`;
        byUser.set(userId, token);
        byToken.set(token, userId);
      }
      return token;
    },
    userOf: (token: string): string | null => byToken.get(token) ?? null,
  };
}

export type GenieTokens = ReturnType<typeof createGenieTokens>;
