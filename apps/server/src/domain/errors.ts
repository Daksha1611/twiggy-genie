/** A refusal every caller (REST, MCP, Genie) reports the same way. */
import type { ErrorCode } from '@twiggy/shared';

export class DomainError extends Error {
  override readonly name = 'DomainError';
  readonly code: ErrorCode;
  /** What to do next, written for an assistant. */
  readonly hint: string;
  readonly details: Record<string, unknown>;

  constructor(
    code: ErrorCode,
    message: string,
    options: { hint?: string; details?: Record<string, unknown> } = {},
  ) {
    super(message);
    this.code = code;
    this.hint = options.hint ?? '';
    this.details = options.details ?? {};
  }

  toJSON() {
    const { code, message, hint, details } = this;
    return { error: { code, message, hint, details } };
  }
}
