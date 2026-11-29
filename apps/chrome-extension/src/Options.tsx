import {CHROME_CONNECTION_PATH} from '@repoatlas/shared';
import {Button, Card, Input} from '@repoatlas/ui';
import {useState} from 'react';

import {apiRequest, describeError, metadataKey} from './api.ts';
import {loopbackOrigin, settingsKey} from './settings.ts';
import type {Settings} from './settings.ts';

export function Options({initial}: {initial: Settings}) {
  const [draft, setDraft] = useState(initial);
  const [result, setResult] = useState<{error: boolean; message: string}>();
  const [busy, setBusy] = useState(false);

  async function save() {
    setResult(undefined);
    const backend = loopbackOrigin(draft.backend);
    const dashboard = loopbackOrigin(draft.dashboard);
    const key = draft.key.trim();
    if (!backend || !dashboard || (key && !/^[a-f0-9]{64}$/.test(key))) {
      setResult({
        error: true,
        message:
          'Enter loopback HTTP addresses and a 64-character hexadecimal pairing key.',
      });
      return;
    }
    setBusy(true);
    try {
      const next = {...draft, backend, dashboard, key};
      if (key) {
        const status = await apiRequest<{paired: boolean}>(
          next,
          CHROME_CONNECTION_PATH,
        );
        if (!status.paired)
          throw new Error(
            'The configured address did not return a RepoAtlas pairing response.',
          );
      }
      await chrome.storage.local.setAccessLevel({
        accessLevel: 'TRUSTED_CONTEXTS',
      });
      await chrome.storage.local.set({[settingsKey]: next});
      setDraft(next);
      setResult({
        error: false,
        message: key
          ? 'Settings saved. Local API connected.'
          : 'Settings saved. Local API disconnected.',
      });
    } catch (error) {
      setResult({error: true, message: describeError(error)});
    } finally {
      setBusy(false);
    }
  }

  async function clearCache() {
    try {
      await chrome.storage.session.remove(metadataKey);
      setResult({
        error: false,
        message:
          'Extension cache cleared. Local analysis snapshots are still available in RepoAtlas.',
      });
    } catch (error) {
      setResult({error: true, message: describeError(error)});
    }
  }

  return (
    <Card className="extension-options space-y-4 p-5">
      <h1 className="view-title">Extension settings</h1>
      <p className="view-caption">
        Pair with the local RepoAtlas API to analyze repositories.
      </p>
      <label className="extension-label">
        Chrome extension ID
        <Input
          value={chrome.runtime.id}
          readOnly
          onFocus={(event) => event.currentTarget.select()}
        />
      </label>
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <label className="extension-label">
          Local API address
          <Input
            value={draft.backend}
            required
            onChange={(event) =>
              setDraft({...draft, backend: event.target.value})
            }
          />
        </label>
        <label className="extension-label">
          Dashboard address
          <Input
            value={draft.dashboard}
            required
            onChange={(event) =>
              setDraft({...draft, dashboard: event.target.value})
            }
          />
        </label>
        <label className="extension-label">
          Local pairing key
          <Input
            type="password"
            value={draft.key}
            autoComplete="off"
            maxLength={64}
            onChange={(event) => setDraft({...draft, key: event.target.value})}
          />
        </label>
        <p className="text-xs text-muted-foreground">
          Set the ID and key in the RepoAtlas API environment. Save with an
          empty key to disconnect.
        </p>
        <label className="check-control">
          <input
            type="checkbox"
            checked={draft.pageControl}
            onChange={(event) =>
              setDraft({...draft, pageControl: event.target.checked})
            }
          />
          Show the RepoAtlas button on GitHub
        </label>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={busy}>
            {busy ? 'Connecting…' : 'Save settings'}
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => void clearCache()}
          >
            Clear cache
          </Button>
        </div>
      </form>
      {result && (
        <p
          role={result.error ? 'alert' : 'status'}
          className={result.error ? 'error-text' : 'muted'}
        >
          {result.message}
        </p>
      )}
    </Card>
  );
}
