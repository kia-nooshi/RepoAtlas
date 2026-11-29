import {useEffect, useMemo, useState} from 'react';

import {apiRequest, describeError} from './api.ts';
import {parseGitHubPage} from './github-page.ts';
import {loadSettings, readSettings, settingsKey} from './settings.ts';
import type {Settings} from './settings.ts';

export function useSettings() {
  const [settings, set] = useState<Settings>();
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    const changed: Parameters<
      typeof chrome.storage.onChanged.addListener
    >[0] = (changes, area) => {
      if (area === 'local' && changes[settingsKey])
        set(readSettings(changes[settingsKey].newValue));
    };
    chrome.storage.onChanged.addListener(changed);
    void loadSettings().then(
      (value) => {
        if (active) set(value);
      },
      (error: unknown) => {
        if (active) setError(describeError(error));
      },
    );
    return () => {
      active = false;
      chrome.storage.onChanged.removeListener(changed);
    };
  }, []);
  return {settings, error};
}

export function useActiveGitHubTab() {
  const [tab, setTab] = useState<chrome.tabs.Tab>();
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    let active = true;
    let request = 0;
    let tabId: number | undefined;
    function update() {
      const sequence = ++request;
      void chrome.tabs.query({active: true, currentWindow: true}).then(
        ([next]) => {
          if (active && sequence === request) {
            tabId = next?.id;
            setTab(next);
            setLoaded(true);
          }
        },
        () => {
          if (active && sequence === request) setLoaded(true);
        },
      );
    }
    const updated: Parameters<typeof chrome.tabs.onUpdated.addListener>[0] = (
      changedTab,
      change,
    ) => {
      if (changedTab === tabId && (change.url || change.status === 'complete'))
        update();
    };
    update();
    chrome.tabs.onActivated.addListener(update);
    chrome.tabs.onUpdated.addListener(updated);
    return () => {
      active = false;
      chrome.tabs.onActivated.removeListener(update);
      chrome.tabs.onUpdated.removeListener(updated);
    };
  }, []);
  const page = useMemo(() => parseGitHubPage(tab?.url), [tab?.url]);
  return {page, tabId: tab?.id, loaded};
}

export function useApiResource<T>(
  settings: Settings,
  path: string | undefined,
) {
  const [result, setResult] = useState<{
    path: string;
    settings: Settings;
    data?: T;
    error?: string;
  }>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    void apiRequest<T>(settings, path, controller.signal).then(
      (data) => {
        if (!controller.signal.aborted) setResult({path, settings, data});
      },
      (error: unknown) => {
        if (!controller.signal.aborted)
          setResult({path, settings, error: describeError(error)});
      },
    );
    return () => controller.abort();
  }, [settings, path, attempt]);
  const match =
    path && result?.path === path && settings === result.settings
      ? result
      : undefined;
  return {
    data: match?.data,
    error: match?.error,
    retry: () => {
      setResult(undefined);
      setAttempt((value) => value + 1);
    },
  };
}
