/** Both forms of an answer: structured, and the same JSON as text for clients that read only that. */
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { ZodError } from 'zod';
import { DomainError } from '../domain/errors.js';

export function success(value: unknown): CallToolResult {
  return {
    structuredContent: value as Record<string, unknown>,
    content: [{ type: 'text', text: JSON.stringify(value) }],
  };
}

/** No structured content: it would not fit the tool's output schema. */
export function failure(
  code: string,
  message: string,
  hint = '',
  details: Record<string, unknown> = {},
): CallToolResult {
  return {
    isError: true,
    content: [{ type: 'text', text: JSON.stringify({ error: { code, message, hint, details } }) }],
  };
}

/** Field names and rules only; submitted values are not echoed back. */
export function invalidArguments(error: ZodError, hint: string): CallToolResult {
  const fields = error.issues.map((i) => ({ field: i.path.join('.'), problem: i.message }));
  const summary = fields.map((f) => (f.field ? `${f.field}: ${f.problem}` : f.problem)).join('; ');
  return failure('VALIDATION_ERROR', `The arguments are not valid. ${summary}`, hint, { fields });
}

export function fromError(tool: string, error: unknown): CallToolResult {
  if (error instanceof DomainError) {
    return failure(error.code, error.message, error.hint, error.details);
  }
  // Database errors quote their parameters, so only the kind is logged.
  const { name, cause } = error as { name?: string; cause?: { code?: string; message?: string } };
  console.error('Tool failed:', tool, name, cause?.code ?? '', cause?.message ?? '');
  return failure('INTERNAL_ERROR', 'Something went wrong on the server.', 'Try again shortly.');
}
