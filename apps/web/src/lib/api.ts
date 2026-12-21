/** Calls to our own server, with its one error shape. */

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: Record<string, unknown>;

  constructor(
    status: number,
    code: string,
    message: string,
    details: Record<string, unknown> = {},
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export async function errorOf(res: Response): Promise<ApiError> {
  const body = (await res.json().catch(() => null)) as {
    error?: { code: string; message: string; details?: Record<string, unknown> };
  } | null;
  const { code = 'HTTP_ERROR', message = 'Something went wrong.', details } = body?.error ?? {};
  return new ApiError(res.status, code, message, details);
}

export async function request(
  path: string,
  { method = 'GET', body }: { method?: string; body?: unknown } = {},
): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      ...(body === undefined
        ? {}
        : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    });
  } catch {
    throw new ApiError(0, 'OFFLINE', 'Cannot reach the server. Check your connection.');
  }
  if (!res.ok) throw await errorOf(res);
  return res;
}

export async function api<T>(
  path: string,
  options?: { method?: string; body?: unknown },
): Promise<T> {
  const res = await request(path, options);
  return (res.status === 204 ? undefined : await res.json()) as T;
}

/** What to show for any failure. */
export function messageOf(error: unknown): string {
  if (!(error instanceof ApiError)) return 'Something went wrong. Please try again.';
  const fields = error.details.fields as { field: string; problem: string }[] | undefined;
  return fields?.length
    ? fields.map((f) => `${f.field.replace(/_/g, ' ')}: ${f.problem}`).join('. ')
    : error.message;
}
