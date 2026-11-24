import {HEALTH_PATH, isHealthResponse} from '@repoatlas/shared';
import {StatusBadge} from '@repoatlas/ui';
import {useEffect, useState} from 'react';

import {ImportWorkspace} from './ImportWorkspace.tsx';

const healthLabels = {
  checking: {tone: 'pending', label: 'Checking API'},
  online: {tone: 'positive', label: 'API online'},
  offline: {tone: 'negative', label: 'API unavailable'},
} as const;

export function App() {
  const [health, setHealth] = useState<keyof typeof healthLabels>('checking');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();

    async function checkHealth() {
      try {
        const response = await fetch(HEALTH_PATH, {
          signal: controller.signal,
          cache: 'no-store',
        });
        const payload: unknown = response.ok
          ? await response.json()
          : undefined;

        if (!controller.signal.aborted) {
          setHealth(isHealthResponse(payload) ? 'online' : 'offline');
        }
      } catch {
        if (!controller.signal.aborted) {
          setHealth('offline');
        }
      }
    }

    void checkHealth();
    return () => controller.abort();
  }, [attempt]);

  const {tone, label} = healthLabels[health];

  return (
    <>
      <header className="topbar">
        <div className="shell topbar-content">
          <div className="wordmark">
            <span className="brand-mark" aria-hidden="true">
              RA
            </span>
            RepoAtlas
          </div>
          <div className="health-controls">
            <StatusBadge tone={tone}>{label}</StatusBadge>
            {health === 'offline' && (
              <button
                className="button"
                type="button"
                onClick={() => {
                  setHealth('checking');
                  setAttempt((previous) => previous + 1);
                }}
              >
                Retry
              </button>
            )}
          </div>
        </div>
      </header>
      <main className="shell">
        <h1>Dependency explorer</h1>
        <ImportWorkspace />
      </main>
    </>
  );
}
