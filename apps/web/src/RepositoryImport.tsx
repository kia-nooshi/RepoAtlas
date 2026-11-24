import {ANALYSES_PATH, RESOLVE_REPOSITORY_PATH} from '@repoatlas/shared';
import type {RepositorySelection, StartAnalysisResult} from '@repoatlas/shared';
import {useState} from 'react';
import type {SubmitEvent} from 'react';

import {describeError, postJson} from './import-api.ts';

export function RepositoryImport({
  onStart,
}: {
  onStart(result: StartAnalysisResult): void;
}) {
  const [url, setUrl] = useState('');
  const [selection, setSelection] = useState<RepositorySelection>();
  const [busy, setBusy] = useState<'check' | 'start'>();
  const [error, setError] = useState('');

  async function inspect(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy('check');
    setError('');
    setSelection(undefined);
    try {
      setSelection(
        await postJson<RepositorySelection>(RESOLVE_REPOSITORY_PATH, {url}),
      );
    } catch (error) {
      setError(describeError(error));
    } finally {
      setBusy(undefined);
    }
  }

  async function start() {
    if (!selection) return;
    setBusy('start');
    setError('');
    try {
      onStart(
        await postJson<StartAnalysisResult>(ANALYSES_PATH, {
          selectionId: selection.selectionId,
        }),
      );
    } catch (error) {
      setError(describeError(error));
    } finally {
      setBusy(undefined);
    }
  }

  return (
    <section className="panel import-panel" aria-labelledby="import-heading">
      <h2 id="import-heading">Import a public GitHub repository</h2>
      <form onSubmit={(event) => void inspect(event)}>
        <label htmlFor="github-url">GitHub repository URL</label>
        <div className="url-input">
          <input
            id="github-url"
            inputMode="url"
            autoCapitalize="none"
            autoComplete="off"
            spellCheck={false}
            maxLength={2048}
            required
            value={url}
            disabled={Boolean(busy)}
            placeholder="https://github.com/expressjs/express"
            aria-invalid={Boolean(error && !selection)}
            aria-describedby={error ? 'import-error' : undefined}
            onChange={(event) => {
              setUrl(event.target.value);
              setSelection(undefined);
              setError('');
            }}
          />
          <button
            className="button"
            type="submit"
            disabled={Boolean(busy) || !url.trim()}
          >
            {busy === 'check' ? 'Checking…' : 'Check repository'}
          </button>
        </div>
      </form>
      {error && (
        <p className="error-text" id="import-error" role="alert">
          {error}
        </p>
      )}
      {selection && (
        <div className="verified-repository">
          <div>
            <strong>
              {selection.repository.owner}/{selection.repository.name}
            </strong>
            <div className="repository-ref">
              <span>{selection.repository.defaultBranch}</span>
              <code title={selection.repository.revision}>
                {selection.repository.revision.slice(0, 12)}
              </code>
            </div>
          </div>
          <button
            className="button primary-button"
            type="button"
            disabled={Boolean(busy)}
            onClick={() => void start()}
          >
            {busy === 'start' ? 'Queueing…' : 'Start analysis'}
          </button>
        </div>
      )}
    </section>
  );
}
