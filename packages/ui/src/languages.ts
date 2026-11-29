import type {AnalysisLanguage} from '@repoatlas/graph';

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
