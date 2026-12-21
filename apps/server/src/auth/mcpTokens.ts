/** Opaque bearer tokens for /mcp. Only a keyed SHA-256 of each is stored. */
import { createHmac, randomBytes } from 'node:crypto';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { mcpTokens } from '../db/schema.js';
import type { Ctx } from '../domain/userData.js';

const PREFIX = 'twg_';
const TOKEN_PATTERN = /^twg_[A-Za-z0-9_-]{43}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const hashToken = (token: string, pepper: string): string =>
  createHmac('sha256', pepper).update(token).digest('hex');

/** The only time the token itself exists outside the caller. */
export async function createMcpToken(
  db: Pick<Db, 'insert'>,
  { userId }: Ctx,
  label: string,
  pepper: string,
) {
  const token = PREFIX + randomBytes(32).toString('base64url');
  const [row] = await db
    .insert(mcpTokens)
    .values({ userId, label, tokenHash: hashToken(token, pepper) })
    .returning({ id: mcpTokens.id, createdAt: mcpTokens.createdAt });
  return { id: row!.id, label, token, createdAt: row!.createdAt };
}

export function listMcpTokens(db: Db, { userId }: Ctx) {
  return db
    .select({
      id: mcpTokens.id,
      label: mcpTokens.label,
      createdAt: mcpTokens.createdAt,
      lastUsedAt: mcpTokens.lastUsedAt,
      revokedAt: mcpTokens.revokedAt,
    })
    .from(mcpTokens)
    .where(eq(mcpTokens.userId, userId))
    .orderBy(desc(mcpTokens.createdAt));
}

/** False if this user has no such live token. */
export async function revokeMcpToken(db: Db, { userId }: Ctx, id: string): Promise<boolean> {
  if (!UUID.test(id)) return false;
  const rows = await db
    .update(mcpTokens)
    .set({ revokedAt: sql`now()` })
    .where(and(eq(mcpTokens.id, id), eq(mcpTokens.userId, userId), isNull(mcpTokens.revokedAt)))
    .returning({ id: mcpTokens.id });
  return rows.length > 0;
}

/** The token's user, noting that it was used; null if unknown or revoked. */
export async function authenticateMcpToken(
  db: Db,
  token: string,
  pepper: string,
): Promise<string | null> {
  if (!TOKEN_PATTERN.test(token)) return null;
  const [row] = await db
    .update(mcpTokens)
    .set({ lastUsedAt: sql`now()` })
    .where(and(eq(mcpTokens.tokenHash, hashToken(token, pepper)), isNull(mcpTokens.revokedAt)))
    .returning({ userId: mcpTokens.userId });
  return row?.userId ?? null;
}
