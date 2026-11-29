import {isGitHubRef, isGitHubRevision} from '@repoatlas/github/client';
import type {
  GitHubBranchPage,
  GitHubMetadata,
  GitHubRef,
} from '@repoatlas/github/client';
import {Badge, Button, Card, Input} from '@repoatlas/ui';
import {JobProgress, jobLabels} from '@repoatlas/ui/job-progress';
import {ArrowUpRight, GitBranch, PanelRight} from 'lucide-react';
import {useEffect, useRef, useState} from 'react';

import {Analysis} from './Analysis.tsx';
import {describeError, github, publicMetadata} from './api.ts';
import type {GitHubPage} from './github-page.ts';
import {pageRevision} from './github-page.ts';
import type {Settings} from './settings.ts';
import {useScan} from './use-scan.ts';

export function Repository({
  page,
  settings,
  popup,
  tabId,
}: {
  page: GitHubPage;
  settings: Settings;
  popup: boolean;
  tabId: number | undefined;
}) {
  const [metadata, setMetadata] = useState<GitHubMetadata>();
  const [error, setError] = useState('');
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void publicMetadata(page.url, controller.signal).then(
      (data) => {
        if (!controller.signal.aborted) setMetadata(data);
      },
      (error: unknown) => {
        if (!controller.signal.aborted) setError(describeError(error));
      },
    );
    return () => controller.abort();
  }, [page.url, attempt]);

  if (error)
    return (
      <Card className="space-y-3 p-4">
        <h1 className="view-title break-all">
          {page.owner}/{page.name}
        </h1>
        <p role="alert" className="error-text">
          {error}
        </p>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => {
            setError('');
            retry((value) => value + 1);
          }}
        >
          Try again
        </Button>
      </Card>
    );
  if (!metadata)
    return (
      <p className="muted" role="status">
        Checking public access to {page.owner}/{page.name}…
      </p>
    );
  return (
    <PublicRepository
      page={page}
      metadata={metadata}
      settings={settings}
      popup={popup}
      tabId={tabId}
    />
  );
}

function PublicRepository({
  page,
  metadata,
  settings,
  popup,
  tabId,
}: {
  page: GitHubPage;
  metadata: GitHubMetadata;
  settings: Settings;
  popup: boolean;
  tabId: number | undefined;
}) {
  const [branches, setBranches] = useState<GitHubBranchPage['branches']>([]);
  const [branchPage, setBranchPage] = useState(0);
  const [hasMore, setHasMore] = useState(true);
  const [branchBusy, setBranchBusy] = useState(false);
  const [branchError, setBranchError] = useState('');
  const [navigationError, setNavigationError] = useState('');
  const [openId, setOpenId] = useState<string>();
  const branchController = useRef<AbortController | undefined>(undefined);
  const [selection, select] = useState<{page: GitHubPage; ref: GitHubRef}>();
  const location = pageRevision(
    page,
    metadata.defaultBranch,
    branches.map(({name}) => name),
  );
  const ref = selection?.page === page ? selection.ref : location.ref;
  const pinned =
    isGitHubRevision(ref.value) && ref.kind === 'commit'
      ? ref.value.toLowerCase()
      : ref.kind === 'branch'
        ? branches.find(({name}) => name === ref.value)?.revision
        : undefined;
  const scan = useScan(settings, metadata.url, ref, pinned);
  const snapshot = openId ?? scan.snapshotId;

  useEffect(() => () => branchController.current?.abort(), []);
  async function loadBranches() {
    if (branchBusy || !hasMore) return;
    const controller = new AbortController();
    branchController.current = controller;
    setBranchBusy(true);
    setBranchError('');
    try {
      const result = await github.listBranches(
        metadata,
        branchPage + 1,
        AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]),
      );
      if (controller.signal.aborted) return;
      setBranches((current) => [
        ...new Map(
          [...current, ...result.branches].map((branch) => [
            branch.name,
            branch,
          ]),
        ).values(),
      ]);
      setHasMore(result.hasMore);
      setBranchPage((value) => value + 1);
    } catch (error) {
      if (!controller.signal.aborted) setBranchError(describeError(error));
    } finally {
      if (!controller.signal.aborted) setBranchBusy(false);
    }
  }

  function changeRef(next: GitHubRef) {
    select({page, ref: next});
    setOpenId(undefined);
  }

  function openPanel() {
    setNavigationError('');
    if (tabId === undefined || !chrome.sidePanel?.open) {
      setNavigationError(
        'Open the RepoAtlas side panel from Chrome’s side panel menu.',
      );
      return;
    }
    void chrome.sidePanel.open({tabId}).then(
      () => window.close(),
      () =>
        setNavigationError(
          'Open the RepoAtlas side panel from Chrome’s side panel menu.',
        ),
    );
  }

  function openDashboard() {
    setNavigationError('');
    const url = new URL(settings.dashboard);
    url.searchParams.set('repository', metadata.url);
    const resolved =
      scan.job &&
      ((ref.kind === 'branch' &&
        (scan.job.source.branch ?? scan.job.source.defaultBranch) ===
          ref.value) ||
        (ref.kind === 'commit' &&
          scan.job.source.revision.startsWith(ref.value.toLowerCase())))
        ? scan.job.source.revision
        : pinned;
    if (resolved) url.searchParams.set('revision', resolved);
    else if (isGitHubRef(ref)) {
      url.searchParams.set('refKind', ref.kind);
      url.searchParams.set('ref', ref.value);
    }
    void chrome.tabs
      .create({url: url.href})
      .catch(() => setNavigationError('Could not open the local dashboard.'));
  }

  return (
    <>
      <Card className="min-w-0 space-y-3 p-4">
        <Badge tone="success">Public repository</Badge>
        <h1 className="view-title break-all">
          {metadata.owner}/{metadata.name}
        </h1>
        {metadata.description && (
          <p className="muted break-words">{metadata.description}</p>
        )}
        <div className="extension-meta">
          <Badge>
            <GitBranch aria-hidden /> {metadata.defaultBranch}
          </Badge>
          {metadata.language && <Badge>{metadata.language}</Badge>}
          {metadata.stars !== null && (
            <Badge>{metadata.stars.toLocaleString()} stars</Badge>
          )}
          {metadata.archived && <Badge tone="warning">Archived</Badge>}
        </div>
        {location.path && (
          <p className="muted break-all">
            Current path <code>{location.path}</code>
          </p>
        )}
        <div className="grid grid-cols-[5.4rem_minmax(0,1fr)] gap-2">
          <label className="extension-label">
            Revision
            <select
              aria-label="Revision type"
              value={ref.kind}
              disabled={Boolean(scan.action)}
              onChange={(event) => {
                const kind =
                  event.target.value === 'commit' ? 'commit' : 'branch';
                changeRef({
                  kind,
                  value: kind === 'branch' ? metadata.defaultBranch : '',
                });
              }}
            >
              <option value="branch">Branch</option>
              <option value="commit">Commit</option>
            </select>
          </label>
          <label className="extension-label">
            {ref.kind === 'branch' ? 'Branch name' : 'Commit SHA'}
            <Input
              value={ref.value}
              autoComplete="off"
              spellCheck={false}
              maxLength={ref.kind === 'branch' ? 255 : 40}
              disabled={Boolean(scan.action)}
              placeholder={
                ref.kind === 'branch' ? 'main' : '7–40 hexadecimal characters'
              }
              onChange={(event) =>
                changeRef({...ref, value: event.target.value})
              }
            />
          </label>
        </div>
        {ref.kind === 'branch' && (
          <div className="flex flex-wrap items-center gap-2">
            {branches.length > 0 && (
              <label className="extension-label min-w-0 flex-1">
                Available branches
                <select
                  value={
                    branches.some(({name}) => name === ref.value)
                      ? ref.value
                      : ''
                  }
                  disabled={Boolean(scan.action)}
                  onChange={(event) => {
                    if (event.target.value)
                      changeRef({kind: 'branch', value: event.target.value});
                  }}
                >
                  <option value="">Select a branch</option>
                  {branches.map(({name}) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {hasMore && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={branchBusy}
                onClick={() => void loadBranches()}
              >
                {branchBusy
                  ? 'Loading…'
                  : branchPage
                    ? 'Load more branches'
                    : 'Browse branches'}
              </Button>
            )}
          </div>
        )}
        {branchError && (
          <p className="error-text" role="alert">
            {branchError}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            disabled={
              !settings.key || !isGitHubRef(ref) || Boolean(scan.action)
            }
            onClick={() => {
              setOpenId(undefined);
              void scan.start();
            }}
          >
            {scan.action === 'start' ? 'Queueing…' : 'Analyze Repository'}
          </Button>
          {popup && (
            <Button type="button" variant="outline" onClick={openPanel}>
              <PanelRight /> Open Side Panel
            </Button>
          )}
          <Button type="button" variant="ghost" onClick={openDashboard}>
            <ArrowUpRight /> Open Full Dashboard
          </Button>
        </div>
        {!settings.key && (
          <p className="muted">
            Connect a local RepoAtlas API in{' '}
            <button
              className="text-link"
              type="button"
              onClick={() => void chrome.runtime.openOptionsPage()}
            >
              Settings
            </button>{' '}
            to run an analysis.
          </p>
        )}
        {settings.key && (
          <p className="muted" role="status">
            Latest scan{' '}
            {scan.job
              ? `${jobLabels[scan.job.state]} · ${scan.job.source.revision.slice(0, 12)}`
              : scan.stored
                ? `Completed · ${scan.stored.revision.slice(0, 12)}`
                : 'Unavailable for this selection'}
          </p>
        )}
        {scan.error && (
          <div role="alert" className="error-text">
            {scan.error}{' '}
            <button className="text-link" type="button" onClick={scan.retry}>
              Retry status
            </button>
          </div>
        )}
        {navigationError && (
          <p role="alert" className="error-text">
            {navigationError}
          </p>
        )}
      </Card>
      {scan.job && (
        <JobProgress
          job={scan.job}
          cancelling={scan.action === 'cancel'}
          reconnecting={scan.reconnecting}
          reused={scan.reused}
          onOpen={popup ? openPanel : setOpenId}
          onCancel={() => void scan.cancel()}
        />
      )}
      {!popup && snapshot && (
        <Analysis
          key={snapshot}
          settings={settings}
          snapshotId={snapshot}
          {...(location.path && {pageFile: location.path})}
        />
      )}
    </>
  );
}
