import type { ErrorBody, ValidationErrorBody } from './types';

/** An error the contract describes: a stable code and a message that is safe to show. */
export class ApiError extends Error {
  readonly name = 'ApiError';
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** A 422: messages by field name. */
export class ValidationError extends Error {
  readonly name = 'ValidationError';
  constructor(readonly fields: Record<string, string>) {
    super('Some of the values were not accepted.');
  }
}

/** A 401 on a request that needed a session. The auth provider shows the login page. */
export class SessionExpiredError extends Error {
  readonly name = 'SessionExpiredError';
  constructor() {
    super('Your session has ended. Log in again.');
  }
}

/**
 * The request never got a real answer from the backend. `reason` is what the server said about that, if
 * it said anything: that it is busy, or that the backend is away.
 */
export class NetworkError extends Error {
  readonly name = 'NetworkError';
  constructor(readonly reason: string | null = null) {
    super(reason ?? "Can't reach the server. Check your connection and try again.");
  }
}

/** The server failed, or answered with something the contract doesn't describe. */
export class ServerError extends Error {
  readonly name = 'ServerError';
  constructor(readonly status: number) {
    super('Something went wrong on the server. Try again in a moment.');
  }
}

/** Said by the web server (see ../../Caddyfile) when the backend is away, and by the backend when it is busy. */
const BACKEND_UNAVAILABLE = 'backend_unavailable';

export function errorFromBody(status: number, body: unknown): Error {
  if (status === 503 && isRecord(body) && body.code === BACKEND_UNAVAILABLE) {
    return new NetworkError(typeof body.message === 'string' && body.message ? body.message : null);
  }
  if (status < 500 && isRecord(body)) {
    if (status === 422 && Array.isArray(body.detail)) {
      return new ValidationError(fieldMessages(body.detail as ValidationErrorBody['detail']));
    }
    const { code, message } = body as Partial<ErrorBody>;
    if (typeof code === 'string' && typeof message === 'string') {
      return new ApiError(status, code, message);
    }
  }
  return new ServerError(status);
}

/** Text for the user. Never contains a raw response body. */
export function describeError(error: unknown): string {
  if (
    error instanceof ApiError ||
    error instanceof ValidationError ||
    error instanceof SessionExpiredError ||
    error instanceof NetworkError ||
    error instanceof ServerError
  ) {
    return error.message;
  }
  return 'Something went wrong. Try again.';
}

function fieldMessages(detail: ValidationErrorBody['detail']): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const issue of detail) {
    const field = Array.isArray(issue?.loc) ? issue.loc.at(-1) : undefined;
    if (field === undefined || typeof issue.msg !== 'string') continue;
    fields[String(field)] ??= issue.msg;
  }
  return fields;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
