import {HEALTH_PATH, isHealthResponse} from '@repoatlas/shared';
import {Button, StatusBadge} from '@repoatlas/ui';
import {
  ChevronRight,
  FolderGit2,
  LayoutDashboard,
  Network,
  Radar,
  Workflow,
} from 'lucide-react';
import {useEffect, useState} from 'react';

import {AnalysisWorkspace} from './analysis/AnalysisWorkspace.tsx';
import {useDashboardRoute} from './navigation.ts';
import {ImportWorkspace} from './ImportWorkspace.tsx';

const healthLabels = {
  checking: {tone: 'pending', label: 'Checking API'},
  online: {tone: 'positive', label: 'API online'},
  offline: {tone: 'negative', label: 'API unavailable'},
} as const;

const views = [
  {id: 'overview', label: 'Overview', icon: LayoutDashboard},
  {id: 'architecture', label: 'Architecture explorer', icon: Network},
  {id: 'impact', label: 'Change impact', icon: Workflow},
  {id: 'health', label: 'Architecture health', icon: Radar},
] as const;

export function App() {
  const [route, navigate] = useDashboardRoute();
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
  const activeView = views.find(({id}) => id === route.view);
  const library = () => navigate({analysis: null, target: null});
  return (
    <div className="dashboard">
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>
      <aside className="dashboard-sidebar">
        <button
          type="button"
          className="brand"
          onClick={library}
          aria-label="RepoAtlas repository library"
        >
          <span className="brand-mark">
            <Network aria-hidden />
          </span>
          <span>RepoAtlas</span>
        </button>
        <nav className="dashboard-nav" aria-label="Dashboard navigation">
          <div className="nav-section">
            <span className="nav-heading">Workspace</span>
            <button
              type="button"
              className="nav-item"
              aria-current={!route.analysis ? 'page' : undefined}
              onClick={library}
            >
              <FolderGit2 aria-hidden />
              Repository library
            </button>
          </div>
          <div className="nav-section">
            <span className="nav-heading">Analysis</span>
            {views.map(({id, label, icon: Icon}) => (
              <button
                key={id}
                type="button"
                className="nav-item"
                disabled={!route.analysis}
                aria-current={
                  route.analysis && route.view === id ? 'page' : undefined
                }
                onClick={() =>
                  navigate({
                    view: id,
                    cycle: null,
                    ...(id === 'overview' && {file: null}),
                  })
                }
              >
                <Icon aria-hidden />
                {label}
              </button>
            ))}
          </div>
        </nav>
        <div className="sidebar-footer">
          <span className="local-dot" />
          Local workspace
        </div>
      </aside>
      <div className="dashboard-content">
        <header className="topbar">
          <div className="breadcrumb">
            {route.analysis ? (
              <>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="-ml-2"
                  onClick={library}
                >
                  Repositories
                </Button>
                <ChevronRight
                  className="size-3.5 shrink-0 text-muted-foreground"
                  aria-hidden
                />
                <span>{activeView?.label}</span>
              </>
            ) : (
              <span>Repositories</span>
            )}
          </div>
          <div className="health-controls">
            <StatusBadge tone={tone}>{label}</StatusBadge>
            {health === 'offline' && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setHealth('checking');
                  setAttempt((previous) => previous + 1);
                }}
              >
                Retry
              </Button>
            )}
          </div>
        </header>
        <main className="main-content" id="main-content" tabIndex={-1}>
          {route.analysis ? (
            <AnalysisWorkspace
              key={route.analysis}
              id={route.analysis}
              route={route}
              navigate={navigate}
            />
          ) : (
            <ImportWorkspace
              key={(route.target?.url ?? '') + (route.target?.ref?.value ?? '')}
              {...(route.target && {target: route.target})}
              onOpen={(analysis) =>
                navigate({analysis, view: 'overview', file: null, cycle: null})
              }
            />
          )}
        </main>
      </div>
    </div>
  );
}
