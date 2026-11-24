import type {AnalysisGraph} from '@repoatlas/graph';
import {analysisPath} from '@repoatlas/shared';
import type {AnalysisFindings, StoredAnalysis} from '@repoatlas/shared';
import {lazy, Suspense, useEffect, useMemo, useState} from 'react';

import {describeError, requestJson} from './import-api.ts';

const GraphPreview = lazy(() => import('./GraphPreview.tsx'));
const graphDisplayLimit = 250;

interface StoredResult {
  analysis: StoredAnalysis;
  graph: AnalysisGraph;
  findings: AnalysisFindings;
}

export function StoredAnalysisView({
  id,
  repositoryName,
}: {
  id: string;
  repositoryName: string | undefined;
}) {
  const [result, setResult] = useState<StoredResult>();
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    const path = analysisPath(id);
    const request = {signal: controller.signal};
    void Promise.all([
      requestJson<StoredAnalysis>(path, request),
      requestJson<AnalysisGraph>(path + '/graph', request),
      requestJson<AnalysisFindings>(path + '/findings', request),
    ])
      .then(([analysis, graph, findings]) => {
        if (!controller.signal.aborted) setResult({analysis, graph, findings});
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setError(describeError(error));
      });
    return () => controller.abort();
  }, [id]);

  const visible = useMemo(() => {
    if (!result) return undefined;
    const pathFilter = filter.trim().toLowerCase();
    const matches = result.graph.files.filter(({path}) =>
      path.toLowerCase().includes(pathFilter),
    );
    const files = matches.slice(0, graphDisplayLimit);
    const ids = new Set(files.map(({id}) => id));
    const edges = new Map(
      result.graph.edges
        .filter(
          ({sourceId, targetId, status, category}) =>
            category === 'dependency' &&
            (status === 'resolved' || status === 'inferred') &&
            ids.has(sourceId) &&
            ids.has(targetId),
        )
        .map((edge) => [JSON.stringify([edge.sourceId, edge.targetId]), edge]),
    );
    return {files, edges: [...edges.values()], matchCount: matches.length};
  }, [filter, result]);

  if (error)
    return (
      <p className="error-text" role="alert">
        {error}
      </p>
    );
  if (!result || !visible)
    return (
      <p className="muted" aria-live="polite">
        Loading stored analysis…
      </p>
    );

  const {analysis, findings} = result;
  return (
    <section className="analysis-result" aria-labelledby="analysis-heading">
      <div className="panel result-heading">
        <div>
          <h2 id="analysis-heading">{repositoryName ?? 'Stored analysis'}</h2>
          <p className="muted">
            {analysis.branch} ·{' '}
            <code title={analysis.revision}>
              {analysis.revision.slice(0, 12)}
            </code>
          </p>
        </div>
        <dl className="result-metrics">
          <div>
            <dt>Files</dt>
            <dd>{analysis.metrics.fileCount}</dd>
          </div>
          <div>
            <dt>Relationships</dt>
            <dd>{analysis.metrics.edgeCount}</dd>
          </div>
          <div>
            <dt>Cycles</dt>
            <dd>{analysis.metrics.cycleCount}</dd>
          </div>
          <div>
            <dt>Unresolved</dt>
            <dd>{analysis.metrics.unresolvedCount}</dd>
          </div>
        </dl>
      </div>
      <div className="graph-controls">
        <label>
          Filter file paths
          <input
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            placeholder="e.g. src/"
          />
        </label>
        <span className="muted">
          Showing {visible.files.length} of {visible.matchCount} matching files
        </span>
      </div>
      {visible.files.length ? (
        <Suspense fallback={<p className="muted">Loading dependency graph…</p>}>
          <GraphPreview graph={visible} title="Stored dependency graph" />
        </Suspense>
      ) : (
        <p className="muted">
          {filter
            ? 'No files match the filter.'
            : 'This analysis contains no supported source files.'}
        </p>
      )}
      <details className="panel findings">
        <summary>
          Findings · {findings.diagnostics.length}{' '}
          {findings.diagnostics.length === 1 ? 'diagnostic' : 'diagnostics'} ·{' '}
          {findings.cycles.length}{' '}
          {findings.cycles.length === 1 ? 'cycle' : 'cycles'}
        </summary>
        {findings.cycles.length > 0 && (
          <>
            <h3>Dependency cycles</h3>
            <ul>
              {findings.cycles.slice(0, 25).map((cycle) => (
                <li key={cycle[0]}>{cycle.join(', ')}</li>
              ))}
            </ul>
          </>
        )}
        {findings.diagnostics.length > 0 && (
          <>
            <h3>Scan diagnostics</h3>
            <ul>
              {findings.diagnostics.slice(0, 50).map((item, index) => (
                <li key={index}>
                  {item.fileId && (
                    <code>
                      {item.fileId}
                      {item.location && `:${item.location.line}`}
                    </code>
                  )}{' '}
                  {item.message}
                </li>
              ))}
            </ul>
          </>
        )}
        {findings.diagnostics.length === 0 && findings.cycles.length === 0 && (
          <p className="muted">No diagnostics or cycles.</p>
        )}
        <a
          href={analysisPath(id) + '/findings'}
          target="_blank"
          rel="noreferrer"
        >
          View full findings JSON
        </a>
      </details>
    </section>
  );
}
