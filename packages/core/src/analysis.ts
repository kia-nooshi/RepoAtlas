import {
  createCResolver,
  createJavascriptResolver,
  createPythonResolver,
  declaration,
  diagnostic,
  languageAnalyzers,
  salesforceInventory,
} from '@repoatlas/analyzers';
import type {
  AnalyzerReference,
  LanguageAnalyzer,
  ReferenceResolution,
  SourceFile,
} from '@repoatlas/analyzers';
import {entityId} from '@repoatlas/graph';
import type {AnalysisEdge, AnalysisGraph, GraphEntity} from '@repoatlas/graph';

import {discoverRepository} from './discovery.ts';
import type {DiscoveryLimits} from './discovery.ts';
import type {AnalysisPhase} from './jobs.ts';

export interface AnalysisOptions {
  limits?: Partial<DiscoveryLimits>;
  adapters?: readonly LanguageAnalyzer[];
  onPhase?: (phase: AnalysisPhase) => void;
}

const fileOutputLimit = 1_000;
const repositoryOutputLimit = 50_000;

function moduleName(file: SourceFile): string {
  if (file.language === 'python') {
    return file.path
      .replace(/(?:\/__init__)?\.pyi?$/, '')
      .replace(/^src\//, '')
      .replaceAll('/', '.');
  }
  return file.path;
}

export async function analyzeRepository(
  root: string,
  {limits, adapters = languageAnalyzers, onPhase}: AnalysisOptions = {},
): Promise<AnalysisGraph> {
  onPhase?.('parsing');
  const repository = await discoverRepository(root, limits);
  const {files, configs, diagnostics} = repository;
  const declared: GraphEntity[] = [];
  const references: Array<{file: SourceFile; reference: AnalyzerReference}> =
    [];
  const modules = new Map<string, GraphEntity>();

  for (const file of files.values()) {
    if (file.language !== 'salesforce' && file.language !== 'apex') {
      modules.set(
        file.id,
        declaration(file, 'module', file.language, moduleName(file)),
      );
    }
    for (const adapter of adapters) {
      if (!adapter.supports(file)) continue;
      try {
        const result = await adapter.analyze(file);
        const retainedEntities = result.entities.slice(
          0,
          Math.min(fileOutputLimit, repositoryOutputLimit - declared.length),
        );
        const retainedReferences = result.references.slice(
          0,
          Math.min(fileOutputLimit, repositoryOutputLimit - references.length),
        );
        const retainedDiagnostics = result.diagnostics.slice(
          0,
          Math.min(
            fileOutputLimit,
            Math.max(0, repositoryOutputLimit - diagnostics.length),
          ),
        );
        declared.push(...retainedEntities);
        diagnostics.push(...retainedDiagnostics);
        if (
          result.entities.length !== retainedEntities.length ||
          result.references.length !== retainedReferences.length ||
          result.diagnostics.length !== retainedDiagnostics.length
        ) {
          diagnostics.push(
            diagnostic(
              file,
              'analysis-output-limit',
              'Omitted some adapter output at the analysis result limit.',
            ),
          );
        }
        for (const reference of retainedReferences) {
          references.push({file, reference});
        }
      } catch {
        diagnostics.push(
          diagnostic(
            file,
            'adapter-failed',
            `The ${adapter.language} adapter could not analyze this file.`,
            undefined,
            'error',
          ),
        );
      }
    }
  }

  onPhase?.('resolving');
  const typescript = createJavascriptResolver({files, configs, modules});
  const c = createCResolver(repository.root, configs, modules);
  const python = createPythonResolver(modules, declared);
  const salesforce = salesforceInventory(files, declared);
  diagnostics.push(...typescript.diagnostics, ...c.diagnostics);

  const entities = new Map<string, GraphEntity>();
  for (const entity of [
    ...modules.values(),
    ...declared,
    ...salesforce.entities,
  ]) {
    entities.set(entity.id, entity);
  }
  const edges = [...salesforce.edges];

  function resolveReference(
    file: SourceFile,
    reference: AnalyzerReference,
  ): ReferenceResolution {
    switch (reference.domain) {
      case 'javascript':
        return typescript.resolve(file, reference);
      case 'python':
        return python(file, reference);
      case 'c':
        return c.resolve(file, reference);
      default:
        return salesforce.resolve(file, reference);
    }
  }

  for (const {file, reference} of references) {
    const {entity, status} = resolveReference(file, reference);
    if (reference.kind === 'static-call' && !entity) continue;
    if (
      file.language === 'apex' &&
      entity?.fileId === file.id &&
      ['type-reference', 'constructs', 'static-call'].includes(reference.kind)
    ) {
      continue;
    }

    const name = reference.member
      ? `${reference.name}:${reference.member}`
      : reference.name;
    const target =
      entity ??
      ({
        id: entityId(
          status === 'unresolved' ? file.id : '',
          'module',
          reference.domain,
          name,
        ),
        name,
        kind: 'module',
        type: reference.domain,
      } satisfies GraphEntity);
    entities.set(target.id, target);

    const sourceEntityId =
      reference.sourceEntityId && entities.has(reference.sourceEntityId)
        ? reference.sourceEntityId
        : modules.get(file.id)?.id;
    edges.push({
      sourceId: file.id,
      targetId: target.fileId ?? target.id,
      ...(sourceEntityId && {sourceEntityId}),
      targetEntityId: target.id,
      category: 'dependency',
      kind: reference.kind,
      status,
      reference: name,
      location: reference.location,
    });
    if (status === 'unresolved') {
      diagnostics.push(
        diagnostic(
          file,
          'unresolved-reference',
          `Could not resolve ${name} within the repository.`,
          reference.location,
        ),
      );
    }
  }

  onPhase?.('analyzing');
  return {
    schemaVersion: 1,
    files: [...files.values()].map(
      ({id, path, language, component, metadataType}) => ({
        id,
        path,
        language,
        ...(component && {component}),
        ...(metadataType && {metadataType}),
      }),
    ),
    entities: [...entities.values()],
    edges: [
      ...new Map<string, AnalysisEdge>(
        edges.map((edge) => [JSON.stringify(edge), edge]),
      ).values(),
    ],
    diagnostics,
  };
}
