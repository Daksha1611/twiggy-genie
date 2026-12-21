/** Creating accounts and checking passwords. */
import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { profiles, users } from '../db/schema.js';
import type { ProfileValues } from '../domain/profile.service.js';
import { createMcpToken } from './mcpTokens.js';
import { hashPassword, verifyPassword } from './password.js';

export interface Account {
  id: string;
  email: string;
  name: string;
}

const account = { id: users.id, email: users.email, name: users.name };
const signedIn = { ...account, sessionVersion: users.sessionVersion };

/** An account that has just proved itself, ready for a session. */
export interface SignedIn {
  user: Account;
  version: number;
}

/** Null if the email is taken. */
export async function createAccount(
  db: Db,
  input: { email: string; password: string; name: string },
): Promise<SignedIn | null> {
  const passwordHash = await hashPassword(input.password);
  const [row] = await db
    .insert(users)
    .values({ email: input.email, name: input.name, passwordHash })
    .onConflictDoNothing({ target: users.email })
    .returning(signedIn);
  if (!row) return null;
  const { sessionVersion, ...user } = row;
  return { user, version: sessionVersion };
}

export async function findAccount(db: Db, userId: string): Promise<Account | null> {
  const [row] = await db.select(account).from(users).where(eq(users.id, userId));
  return row ?? null;
}

export async function checkLogin(
  db: Db,
  email: string,
  password: string,
): Promise<SignedIn | null> {
  const [row] = await db
    .select({ ...signedIn, passwordHash: users.passwordHash })
    .from(users)
    .where(eq(users.email, email));
  const ok = await verifyPassword(row?.passwordHash ?? null, password);
  if (!ok || !row) return null;
  const { id, name, sessionVersion } = row;
  return { user: { id, email: row.email, name }, version: sessionVersion };
}

/** Ends every session of this user, if the one asking is still current. */
/** True when the cookie was current, so it ended something. */
export async function endSessions(db: Db, userId: string, version: number): Promise<boolean> {
  const ended = await db
    .update(users)
    .set({ sessionVersion: sql`${users.sessionVersion} + 1` })
    .where(and(eq(users.id, userId), eq(users.sessionVersion, version)))
    .returning({ id: users.id });
  return ended.length > 0;
}

/** A throwaway user with this profile, and a token for it. Nobody can sign in as it. */
export async function createEvalUser(
  db: Db,
  profile: ProfileValues,
  pepper: string,
): Promise<string> {
  return db.transaction(async (tx) => {
    const [user] = await tx
      .insert(users)
      .values({ email: `eval+${randomUUID()}@twiggy.test`, name: 'Eval user', isEval: true })
      .returning({ id: users.id });
    await tx.insert(profiles).values({ userId: user!.id, ...profile });
    const { token } = await createMcpToken(tx, { userId: user!.id }, 'eval', pepper);
    return token;
  });
}
