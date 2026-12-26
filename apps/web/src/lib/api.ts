export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** The request never got an answer: offline, or the server is down. */
export class NetworkError extends Error {}

export async function api<T = void>(method: string, path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method,
      signal: AbortSignal.timeout(15_000),
      ...(body === undefined
        ? {}
        : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }),
    });
  } catch (cause) {
    throw new NetworkError('Could not reach the server. Check your connection.', { cause });
  }
  if (response.status === 204) return undefined as T;
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    // A proxy answering for a server that is down is the same as no answer.
    if (data === null && response.status >= 502)
      throw new NetworkError('The server is unavailable.');
    const message = (data as { message?: string } | null)?.message;
    throw new ApiError(response.status, message ?? 'Something went wrong');
  }
  return data as T;
}

export const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : 'Something went wrong';
