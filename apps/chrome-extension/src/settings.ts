export const defaultConnection = {
  backend: 'http://127.0.0.1:8787',
  dashboard: 'http://127.0.0.1:5173',
};
export const settingsKey = 'repoatlas-settings';

export interface Settings {
  pageControl: boolean;
  backend: string;
  dashboard: string;
  key: string;
}

export function loopbackOrigin(input: string) {
  const value = input.trim().replace(/\/$/, '');
  const match = /^http:\/\/127\.0\.0\.1(?::(\d{1,5}))?$/.exec(value);
  if (
    !match ||
    (match[1] !== undefined &&
      (Number(match[1]) < 1 || Number(match[1]) > 65535))
  ) {
    return undefined;
  }
  return new URL(value).origin;
}

export function readSettings(value: unknown): Settings {
  const record = (
    typeof value === 'object' && value ? value : {}
  ) as Partial<Settings>;
  return {
    pageControl: record.pageControl !== false,
    backend:
      typeof record.backend === 'string'
        ? (loopbackOrigin(record.backend) ?? defaultConnection.backend)
        : defaultConnection.backend,
    dashboard:
      typeof record.dashboard === 'string'
        ? (loopbackOrigin(record.dashboard) ?? defaultConnection.dashboard)
        : defaultConnection.dashboard,
    key:
      typeof record.key === 'string' && /^[a-f0-9]{64}$/.test(record.key)
        ? record.key
        : '',
  };
}

export async function loadSettings() {
  const stored = await chrome.storage.local.get(settingsKey);
  return readSettings(stored[settingsKey]);
}
