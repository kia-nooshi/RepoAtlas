import type {AnalysisGraph} from '@repoatlas/graph';

export type AnalysisStatus = 'idle' | 'scanning' | 'ready' | 'stale' | 'failed';

export interface GraphViewState {
  name: string;
  status: AnalysisStatus;
  stale: boolean;
  revision: number;
  graph: AnalysisGraph | undefined;
  selected: string | undefined;
  error: string | undefined;
}

export type GraphRequest =
  | {type: 'ready'}
  | {type: 'analyze'}
  | {type: 'openFile'; revision: number; id: string}
  | {type: 'revealEdge'; revision: number; index: number};

export function isRepositoryPath(path: string) {
  return (
    path.length > 0 &&
    path.length <= 4096 &&
    path
      .split('/')
      .every(
        (part) =>
          part && part !== '.' && part !== '..' && !/[\\:\p{Cc}]/u.test(part),
      )
  );
}

export function parseGraphRequest(value: unknown): GraphRequest | undefined {
  if (typeof value !== 'object' || !value || !('type' in value)) return;
  if (
    (value.type === 'ready' || value.type === 'analyze') &&
    Object.keys(value).length === 1
  ) {
    return {type: value.type};
  }
  if (
    Object.keys(value).length !== 3 ||
    !('revision' in value) ||
    typeof value.revision !== 'number' ||
    !Number.isSafeInteger(value.revision) ||
    value.revision < 1
  )
    return;
  const {revision} = value;
  if (
    value.type === 'openFile' &&
    'id' in value &&
    typeof value.id === 'string' &&
    isRepositoryPath(value.id)
  ) {
    return {type: value.type, revision, id: value.id};
  }
  if (
    value.type === 'revealEdge' &&
    'index' in value &&
    typeof value.index === 'number' &&
    Number.isSafeInteger(value.index) &&
    value.index >= 0
  ) {
    return {type: value.type, revision, index: value.index};
  }
}
