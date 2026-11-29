import type {AnalysisLanguage, SourceLocation} from '@repoatlas/graph';
import type {ImportedRepository} from '@repoatlas/shared';

export const languages: Record<
  AnalysisLanguage,
  {label: string; color: string}
> = {
  typescript: {label: 'TypeScript', color: '#71a7ff'},
  javascript: {label: 'JavaScript', color: '#f7cd69'},
  python: {label: 'Python', color: '#6dd9ae'},
  c: {label: 'C', color: '#c796ff'},
  apex: {label: 'Apex', color: '#f698ae'},
  salesforce: {label: 'Salesforce', color: '#6cdbe7'},
};

export const number = new Intl.NumberFormat();
const date = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
});

export function dateLabel(iso: string) {
  const value = new Date(iso);
  return Number.isFinite(value.getTime()) ? date.format(value) : 'Unavailable';
}

export function durationLabel(milliseconds: number | null) {
  if (milliseconds === null) return 'Unavailable';
  if (milliseconds < 1000) return number.format(milliseconds) + ' ms';
  if (milliseconds < 60_000) return (milliseconds / 1000).toFixed(1) + ' s';
  const seconds = Math.floor(milliseconds / 1000);
  return Math.floor(seconds / 60) + 'm ' + (seconds % 60) + 's';
}

function githubRepositoryUrl(
  repository: ImportedRepository,
  revision: string,
): string | null {
  return repository.sourceKind === 'github' &&
    /^https:\/\/github\.com\/[a-z\d-]+\/[a-z\d_.-]+$/i.test(
      repository.sourceLocation,
    ) &&
    /^[a-f\d]{40}$/i.test(revision)
    ? repository.sourceLocation
    : null;
}

export function githubCommit(repository: ImportedRepository, revision: string) {
  const url = githubRepositoryUrl(repository, revision);
  return url ? url + '/commit/' + revision : null;
}

export function githubSource(
  repository: ImportedRepository,
  revision: string,
  path: string,
  location?: SourceLocation,
): string | null {
  const url = githubRepositoryUrl(repository, revision);
  const parts = path.split('/');
  if (!url || parts.some((part) => !part || part === '.' || part === '..'))
    return null;
  return (
    url +
    '/blob/' +
    revision +
    '/' +
    parts.map(encodeURIComponent).join('/') +
    (location && location.line > 0 ? '#L' + location.line : '')
  );
}
