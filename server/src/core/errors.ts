// Framework-agnostic error carrying an HTTP status + message. Express adapters
// map it to a response; a future Hono adapter maps it the same way.
export class HttpError extends Error {
  readonly status: number;
  readonly field?: string;
  readonly code?: string;

  constructor(
    status: number,
    message: string,
    meta: { field?: string; code?: string } = {}
  ) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.field = meta.field;
    this.code = meta.code;
  }
}

export const badRequest = (message: string, meta?: { field?: string; code?: string }) =>
  new HttpError(400, message, meta);
export const unauthorized = (message: string) => new HttpError(401, message);
export const forbidden = (message: string) => new HttpError(403, message);
export const conflict = (message: string) => new HttpError(409, message);
export const notFound = (message: string) => new HttpError(404, message);

export function isHttpError(err: unknown): err is HttpError {
  return err instanceof HttpError;
}