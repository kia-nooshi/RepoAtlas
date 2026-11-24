export const HEALTH_PATH = '/api/health';

export interface HealthResponse {
  service: 'repoatlas-api';
  status: 'ok';
}

export interface ApiErrorResponse {
  error: {
    code: string;
    message: string;
    requestId: string;
    retryAfterSeconds?: number;
  };
}

export * from './imports.ts';

export function isHealthResponse(value: unknown): value is HealthResponse {
  return (
    typeof value === 'object' &&
    value !== null &&
    'service' in value &&
    value.service === 'repoatlas-api' &&
    'status' in value &&
    value.status === 'ok'
  );
}
