/** A record of what the rules stopped. Holds ids and codes only, never restaurant text. */
import type { AuditKind, ErrorCode } from '@twiggy/shared';
import type { Db } from '../db/client.js';
import { auditLog } from '../db/schema.js';
import { DomainError } from './errors.js';
import type { Ctx } from './userData.js';

const KIND: Partial<Record<ErrorCode, AuditKind>> = {
  ALLERGEN_CONFLICT: 'BLOCKED_ALLERGEN',
  ALLERGEN_INFO_MISSING: 'BLOCKED_ALLERGEN',
  DIET_CONFLICT: 'BLOCKED_DIET',
  RESTAURANT_CLOSED: 'BLOCKED_CLOSED',
  CONSTRAINT_VIOLATION: 'CONSTRAINT_VIOLATION',
  CART_CHANGED: 'BLOCKED_CART_CHANGED',
  CONFIRMATION_EXPIRED: 'BLOCKED_EXPIRED',
  CONFIRMATION_NOT_FOUND: 'BLOCKED_NO_CONFIRMATION',
  CONFIRMATION_ALREADY_USED: 'BLOCKED_NO_CONFIRMATION',
};

export function createAudit(db: Db) {
  async function record(ctx: Ctx, kind: AuditKind, detail: Record<string, unknown>) {
    try {
      await db
        .insert(auditLog)
        .values({ userId: ctx.userId, kind, source: ctx.source ?? 'rest', detail });
    } catch (error) {
      // The refusal or order stands whether or not it could be written down.
      console.error('Audit write failed:', kind, (error as Error).name);
    }
  }

  return {
    record,
    /** Records a refusal, if it is one the rules are judged on. Does not swallow it. */
    async refusal(ctx: Ctx, error: unknown): Promise<void> {
      if (!(error instanceof DomainError)) return;
      const kind = error.auditAs ?? KIND[error.code];
      if (kind) await record(ctx, kind, { code: error.code, ...error.details });
    },
  };
}

export type Audit = ReturnType<typeof createAudit>;
