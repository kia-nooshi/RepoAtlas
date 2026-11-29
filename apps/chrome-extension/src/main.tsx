import {Button} from '@repoatlas/ui';
import {Network, Settings as SettingsIcon} from 'lucide-react';
import {createRoot} from 'react-dom/client';

import {useActiveGitHubTab, useSettings} from './hooks.ts';
import {Options} from './Options.tsx';
import {Repository} from './Repository.tsx';
import './styles.css';

function RepositoryPage({popup}: {popup: boolean}) {
  const {page, tabId, loaded} = useActiveGitHubTab();
  const {settings, error} = useSettings();
  if (error) return <p role="alert">{error}</p>;
  if (!loaded || !settings)
    return <p role="status">Loading repository context…</p>;
  if (!page)
    return (
      <p className="muted">
        Open a public GitHub repository in the active tab to use RepoAtlas.
      </p>
    );
  return (
    <Repository
      key={page.url}
      page={page}
      tabId={tabId}
      settings={settings}
      popup={popup}
    />
  );
}

function SettingsPage() {
  const {settings, error} = useSettings();
  if (error) return <p role="alert">{error}</p>;
  return settings ? (
    <Options initial={settings} />
  ) : (
    <p role="status">Loading settings…</p>
  );
}

function App() {
  const mode = document.body.dataset.page;
  return (
    <main className="shell">
      <header className="extension-header">
        <span className="extension-brand">
          <Network className="size-5" aria-hidden /> RepoAtlas
        </span>
        {mode !== 'options' && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => void chrome.runtime.openOptionsPage()}
          >
            <SettingsIcon /> Settings
          </Button>
        )}
      </header>
      {mode === 'options' ? (
        <SettingsPage />
      ) : (
        <RepositoryPage popup={mode === 'popup'} />
      )}
    </main>
  );
}

const root = document.getElementById('root');
if (root) createRoot(root).render(<App />);
