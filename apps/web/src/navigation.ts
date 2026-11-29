import {useEffect, useState} from 'react';

export type View = 'overview' | 'architecture' | 'impact' | 'health';

export interface DashboardRoute {
  analysis: string | null;
  view: View;
  file: string | null;
  cycle: number | null;
}

export type Navigate = (
  route: Partial<DashboardRoute>,
  replace?: boolean,
) => void;

function readRoute(): DashboardRoute {
  const query = new URLSearchParams(window.location.search);
  const view = query.get('view');
  const cycle = query.get('cycle');
  return {
    analysis: query.get('analysis'),
    view:
      view === 'architecture' || view === 'impact' || view === 'health'
        ? view
        : 'overview',
    file: query.get('file'),
    cycle: cycle !== null && /^\d{1,8}$/.test(cycle) ? Number(cycle) : null,
  };
}

export function useDashboardRoute(): [DashboardRoute, Navigate] {
  const [route, setRoute] = useState(readRoute);
  useEffect(() => {
    const onPopState = () => setRoute(readRoute());
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  function navigate(updates: Partial<DashboardRoute>, replace = false) {
    const next = {...readRoute(), ...updates};
    const url = new URL(window.location.href);
    for (const key of ['analysis', 'view', 'file', 'cycle'] as const)
      url.searchParams.delete(key);
    if (next.analysis) {
      url.searchParams.set('analysis', next.analysis);
      if (next.view !== 'overview') url.searchParams.set('view', next.view);
      if (next.file) url.searchParams.set('file', next.file);
      if (next.cycle !== null)
        url.searchParams.set('cycle', String(next.cycle));
    }
    if (url.href !== window.location.href)
      window.history[replace ? 'replaceState' : 'pushState'](null, '', url);
    setRoute(readRoute());
  }

  return [route, navigate];
}
