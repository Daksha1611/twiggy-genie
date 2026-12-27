/** Every REST and MCP refusal has the shape {error: {code, message, hint, details}}. */
import type { ErrorCode } from '@twiggy/shared';
import type { ErrorRequestHandler, Response } from 'express';
import { ZodError } from 'zod';
import { DomainError } from '../domain/errors.js';

export class HttpError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function sendError(
  res: Response,
  status: number,
  code: string,
  message: string,
  extra: { hint?: string; details?: unknown } = {},
): void {
  const { hint = '', details = {} } = extra;
  res.status(status).json({ error: { code, message, hint, details } });
}

const DOMAIN_STATUS: Partial<Record<ErrorCode, number>> = {
  RESTAURANT_NOT_FOUND: 404,
  DISH_NOT_FOUND: 404,
  ORDER_NOT_FOUND: 404,
  CONFIRMATION_NOT_FOUND: 404,
  RESTAURANT_CLOSED: 409,
  CANCEL_NOT_ALLOWED: 409,
  DIFFERENT_RESTAURANT: 409,
  PROFILE_REQUIRED: 409,
  CART_CHANGED: 409,
  CONFIRMATION_ALREADY_USED: 409,
  CONFIRMATION_EXPIRED: 409,
  GROUP_NOT_FOUND: 404,
  GROUP_CLOSED: 409,
  NOT_GROUP_HOST: 403,
};

/** The HTTP status of a domain error's code. */
export const statusOf = (code: string): number => DOMAIN_STATUS[code as ErrorCode] ?? 400;

export const errorHandler: ErrorRequestHandler = (error, _req, res, next) => {
  if (res.headersSent) return next(error);
  if (error instanceof HttpError) return sendError(res, error.status, error.code, error.message);
  if (error instanceof DomainError) {
    const { code, message, hint, details } = error;
    return sendError(res, statusOf(code), code, message, { hint, details });
  }
  if (error instanceof ZodError) {
    // Field names and rules only; the submitted values are never echoed.
    const fields = error.issues.map((i) => ({ field: i.path.join('.'), problem: i.message }));
    return sendError(res, 400, 'VALIDATION_ERROR', 'The request body is not valid.', {
      details: { fields },
    });
  }
  // Errors from reading the body carry their own 4xx status.
  const status = (error as { status?: unknown }).status;
  if (typeof status === 'number' && status >= 400 && status < 500) {
    return sendError(res, status, 'BAD_REQUEST', 'The request could not be read.');
  }
  // Database errors quote their parameters (hashes, emails), so only the kind is logged.
  const { name, cause } = error as { name?: string; cause?: { code?: string; message?: string } };
  console.error('Request failed:', name, cause?.code ?? '', cause?.message ?? '');
  sendError(res, 500, 'INTERNAL_ERROR', 'Something went wrong on the server.');
};
