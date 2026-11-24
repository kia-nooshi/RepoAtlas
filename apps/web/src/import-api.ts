import type {ApiErrorResponse, JobState} from '@repoatlas/shared';

export async function requestJson<T>(
  path: string,
  options?: RequestInit,
): Promise<T> {
  const response = await fetch(path, {...options, cache: 'no-store'});
  if (!response.ok) {
    const body = (await response.json().catch(() => undefined)) as
      ApiErrorResponse | undefined;
    const message =
      body?.error?.message ?? 'RepoAtlas could not complete the request.';
    const retry = body?.error?.retryAfterSeconds;
    throw new Error(
      retry ? `${message} Retry after ${retry} seconds.` : message,
    );
  }
  return response.json() as Promise<T>;
}

export function postJson<T>(path: string, body: object): Promise<T> {
  return requestJson<T>(path, {
    method: 'POST',
    headers: {'content-type': 'application/json'},
    body: JSON.stringify(body),
  });
}

export function terminal(state: JobState): boolean {
  return state === 'completed' || state === 'failed' || state === 'cancelled';
}

export function describeError(error: unknown): string {
  return error instanceof Error
    ? error.message
    : 'RepoAtlas could not complete the request.';
}
