import {useEffect, useState} from 'react';

import {describeError, requestJson} from './import-api.ts';

interface Resource<T> {
  path: string;
  data?: T;
  error?: string;
}

export function useResource<T>(path: string | null) {
  const [result, setResult] = useState<Resource<T>>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    void requestJson<T>(path, {signal: controller.signal}).then(
      (data) => {
        if (!controller.signal.aborted) setResult({path, data});
      },
      (error: unknown) => {
        if (!controller.signal.aborted)
          setResult({path, error: describeError(error)});
      },
    );
    return () => controller.abort();
  }, [path, attempt]);
  const current = result?.path === path ? result : undefined;
  return {
    ...current,
    retry() {
      setResult(undefined);
      setAttempt((value) => value + 1);
    },
  };
}
