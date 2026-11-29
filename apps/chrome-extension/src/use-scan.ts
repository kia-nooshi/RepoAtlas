import {
  ANALYSES_PATH,
  RESOLVE_REPOSITORY_PATH,
  jobPath,
  publicAnalysisPath,
  terminal,
} from '@repoatlas/shared';
import type {
  AnalysisJobRecord,
  PublicAnalysisStatus,
  RepositorySelection,
  StartAnalysisResult,
} from '@repoatlas/shared';
import type {GitHubRef} from '@repoatlas/github/client';
import {useEffect, useState} from 'react';

import {apiRequest, describeError} from './api.ts';
import {useApiResource} from './hooks.ts';
import type {Settings} from './settings.ts';

export function useScan(
  settings: Settings,
  url: string,
  ref: GitHubRef,
  revision: string | undefined,
) {
  const lookup = useApiResource<PublicAnalysisStatus>(
    settings,
    settings.key ? publicAnalysisPath(url, revision) : undefined,
  );
  const signature = ref.kind + ':' + ref.value;
  const [submitted, setSubmitted] = useState<{
    signature: string;
    result: StartAnalysisResult;
  }>();
  const [update, setUpdate] = useState<AnalysisJobRecord>();
  const [error, setError] = useState('');
  const [action, setAction] = useState<'start' | 'cancel'>();
  const [reconnecting, setReconnecting] = useState(false);
  const request =
    submitted?.signature === signature ? submitted.result : undefined;
  const initialJob = request?.job ?? lookup.data?.job ?? undefined;
  const job =
    update?.id === initialJob?.id ? (update ?? initialJob) : initialJob;
  const activeId = job && !terminal(job.state) ? job.id : undefined;

  useEffect(() => {
    if (!activeId) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function poll() {
      try {
        const next = await apiRequest<AnalysisJobRecord>(
          settings,
          jobPath(activeId!),
          controller.signal,
        );
        if (controller.signal.aborted) return;
        setUpdate((current) =>
          current?.id === next.id && terminal(current.state) ? current : next,
        );
        setReconnecting(false);
        if (terminal(next.state)) return;
        timer = setTimeout(() => void poll(), 850);
      } catch {
        if (controller.signal.aborted) return;
        setReconnecting(true);
        timer = setTimeout(() => void poll(), 3_000);
      }
    }
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [settings, activeId]);

  async function start() {
    if (action) return;
    setAction('start');
    setError('');
    try {
      const selection = await apiRequest<RepositorySelection>(
        settings,
        RESOLVE_REPOSITORY_PATH,
        undefined,
        {url, ref},
      );
      const result = await apiRequest<StartAnalysisResult>(
        settings,
        ANALYSES_PATH,
        undefined,
        {selectionId: selection.selectionId},
      );
      setSubmitted({signature, result});
      setUpdate(undefined);
    } catch (error) {
      setError(describeError(error));
    } finally {
      setAction(undefined);
    }
  }

  async function cancel() {
    if (!activeId || action) return;
    setAction('cancel');
    setError('');
    try {
      const next = await apiRequest<AnalysisJobRecord>(
        settings,
        jobPath(activeId) + '/cancel',
        undefined,
        {},
      );
      setUpdate(next);
    } catch (error) {
      setError(describeError(error));
    } finally {
      setAction(undefined);
    }
  }

  return {
    job,
    action,
    error: error || lookup.error,
    retry() {
      setError('');
      lookup.retry();
    },
    reconnecting,
    reused: request?.reuse === 'snapshot',
    stored: lookup.data?.analysis,
    snapshotId: job?.snapshotId ?? lookup.data?.analysis?.id,
    start,
    cancel,
  };
}
