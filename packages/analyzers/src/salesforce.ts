import {posix} from 'node:path';

import {compareGraphKeys} from '@repoatlas/graph';
import type {AnalysisEdge, GraphEntity} from '@repoatlas/graph';

import {declaration} from './contracts.ts';
import type {
  AnalyzerReference,
  ReferenceDomain,
  ReferenceResolution,
  SalesforceFileInfo,
  SourceFile,
} from './contracts.ts';

const customSuffix = /__(?:c|mdt|e|b|x|r|pc|pr)$/i;

function namespaceOf(info: SalesforceFileInfo): string | undefined {
  for (const name of info.name.split('.').reverse()) {
    const parts = name.split('__');
    if (parts.length >= 3 && parts[0]) return parts[0];
  }
  return info.namespace;
}

export function salesforceInventory(
  files: ReadonlyMap<string, SourceFile>,
  parsed: readonly GraphEntity[],
) {
  const enrichedFlows = new Set(
    parsed.filter(({type}) => type === 'flow').map(({fileId}) => fileId),
  );
  const entities: GraphEntity[] = [];
  const edges: AnalysisEdge[] = [];
  const bundles = new Map<string, SourceFile[]>();
  const components = new Map<string, GraphEntity>();

  for (const file of files.values()) {
    const info = file.salesforce;
    if (!info) continue;
    if (info.bundlePath) {
      const members = bundles.get(info.bundlePath) ?? [];
      members.push(file);
      bundles.set(info.bundlePath, members);
      continue;
    }
    if (!enrichedFlows.has(file.id)) {
      const namespace = namespaceOf(info);
      const attributes = {
        ...(namespace && {namespace}),
        ...(info.objectName && {object: info.objectName}),
        ...(info.type === 'custom-object' && {
          custom: String(customSuffix.test(info.name)),
        }),
      };
      const component = declaration(
        file,
        'metadata',
        info.type,
        info.name,
        undefined,
        attributes,
      );
      entities.push(component);
      components.set(file.id, component);
    }
  }

  function ownership(
    source: SourceFile,
    owner: GraphEntity,
    kind: string,
    component?: GraphEntity,
  ) {
    if (!owner.fileId) return;
    edges.push({
      sourceId: source.id,
      targetId: owner.fileId,
      targetEntityId: owner.id,
      ...(component && {sourceEntityId: component.id}),
      category: 'ownership',
      kind,
      status: 'resolved',
    });
  }

  for (const [path, members] of bundles) {
    const info = members[0]!.salesforce!;
    const extensions =
      info.type === 'lwc-bundle'
        ? ['js', 'ts', 'js-meta.xml', 'html']
        : ['cmp', 'app', 'evt', 'intf'];
    const owner =
      extensions
        .map((extension) =>
          files.get(posix.join(path, info.name + '.' + extension)),
        )
        .find((file) => file?.salesforce?.bundlePath === path) ??
      members.sort((a, b) => compareGraphKeys(a.path, b.path))[0]!;
    const namespace = namespaceOf(info);
    const bundle = declaration(
      owner,
      'metadata',
      info.type,
      info.name,
      undefined,
      {path, ...(namespace && {namespace})},
    );
    entities.push(bundle);
    for (const member of members) {
      if (member !== owner) {
        const kind =
          member.path.endsWith('.js-meta.xml') && /\.[jt]s$/.test(owner.path)
            ? 'metadata-descriptor'
            : 'bundle-member';
        ownership(member, bundle, kind);
      }
    }
  }

  const resolve = createSalesforceResolver(files, [...entities, ...parsed]);
  for (const file of files.values()) {
    const info = file.salesforce;
    if (!info) continue;
    const component = components.get(file.id);
    if (info.ownerPath) {
      const owner = components.get(info.ownerPath);
      if (owner) ownership(file, owner, 'metadata-descriptor', component);
    }
    if (info.objectName) {
      const ownerPath = posix.join(
        posix.dirname(posix.dirname(file.path)),
        info.objectName + '.object-meta.xml',
      );
      const owner =
        components.get(ownerPath) ??
        resolve(file, {
          domain: 'object',
          name: info.objectName,
          kind: 'field-owner',
          location: {line: 1, column: 1},
        }).entity;
      if (owner) ownership(file, owner, 'field-owner', component);
    }
  }
  for (const field of parsed.filter(({type}) => type === 'custom-field')) {
    const file = field.fileId && files.get(field.fileId);
    const object = field.fileId && components.get(field.fileId);
    if (file && object) ownership(file, object, 'field-owner', field);
  }

  return {entities, edges, resolve};
}

const apexPlatform = new Set([
  'blob',
  'boolean',
  'byte',
  'date',
  'datetime',
  'decimal',
  'double',
  'exception',
  'id',
  'integer',
  'list',
  'long',
  'map',
  'object',
  'set',
  'sobject',
  'string',
  'time',
  'void',
  'system',
  'database',
  'test',
  'schema',
  'trigger',
  'math',
  'json',
  'pattern',
  'matcher',
  'type',
  'http',
  'httprequest',
  'httpresponse',
  'queueable',
  'schedulable',
  'comparable',
  'iterator',
  'iterable',
  'user',
]);

function aliases(
  entity: GraphEntity,
  domain: ReferenceDomain,
  namespace: string | undefined,
): string[] {
  const {name} = entity;
  if (!namespace) return [name];
  const prefix = namespace + '__';
  switch (domain) {
    case 'apex-type':
      return [name, namespace + '.' + name, prefix + name];
    case 'label':
    case 'flow':
      return [
        name,
        name.startsWith(prefix) ? name.slice(prefix.length) : prefix + name,
      ];
    case 'field':
    case 'object': {
      const names = name.split('.');
      const plain = names.map((part) =>
        part.startsWith(prefix) && part.split('__').length >= 3
          ? part.slice(prefix.length)
          : part,
      );
      const qualified = plain.map((part) =>
        customSuffix.test(part) && part.split('__').length === 2
          ? prefix + part
          : part,
      );
      return [name, plain.join('.'), qualified.join('.')];
    }
    default:
      return [name];
  }
}

function domainOf(entity: GraphEntity): ReferenceDomain | undefined {
  if (
    entity.kind === 'symbol' &&
    ['apex-class', 'apex-interface', 'apex-enum'].includes(entity.type ?? '')
  ) {
    return 'apex-type';
  }
  if (entity.kind !== 'metadata') return undefined;
  switch (entity.type) {
    case 'lwc-bundle':
      return 'lwc';
    case 'custom-object':
      return 'object';
    case 'custom-field':
      return 'field';
    case 'flow':
      return 'flow';
    case 'custom-label':
      return 'label';
    default:
      return undefined;
  }
}

function createSalesforceResolver(
  files: ReadonlyMap<string, SourceFile>,
  entities: readonly GraphEntity[],
) {
  const index = new Map<string, Map<string, GraphEntity>>();
  const key = (project: string, domain: ReferenceDomain, name: string) =>
    JSON.stringify([
      project,
      domain,
      domain === 'apex-type' ? name.toLowerCase() : name,
    ]);

  for (const entity of entities) {
    const domain = domainOf(entity);
    const file = entity.fileId ? files.get(entity.fileId) : undefined;
    const info = file?.salesforce;
    if (!info || !domain) continue;
    for (const alias of aliases(
      entity,
      domain,
      info.namespace ?? entity.attributes?.namespace,
    )) {
      const lookup = key(info.projectRoot, domain, alias);
      const matches = index.get(lookup) ?? new Map();
      matches.set(entity.id, entity);
      index.set(lookup, matches);
    }
  }

  function get(
    file: SourceFile,
    domain: ReferenceDomain,
    name: string,
  ): GraphEntity | 'ambiguous' | undefined {
    const info = file.salesforce;
    if (!info) return undefined;
    const matches = index.get(key(info.projectRoot, domain, name));
    if (!matches) return undefined;
    return matches.size === 1 ? matches.values().next().value : 'ambiguous';
  }

  return function resolve(
    file: SourceFile,
    reference: AnalyzerReference,
  ): ReferenceResolution {
    let {name, domain} = reference;
    let external = false;
    const namespace = file.salesforce?.namespace;

    switch (domain) {
      case 'lwc':
        name = name.slice('c/'.length);
        break;
      case 'apex-action': {
        domain = 'apex-type';
        if (name.startsWith('@salesforce/apex/')) {
          const parts = name.slice('@salesforce/apex/'.length).split('.');
          if (parts.length !== 2 && parts.length !== 3)
            return {status: 'unresolved'};
          external =
            parts.length === 3 &&
            parts[0]?.toLowerCase() !== namespace?.toLowerCase();
          name = parts.slice(0, -1).join('.');
        }
        break;
      }
      case 'label': {
        const parts = name.slice('@salesforce/label/'.length).split('.');
        if (parts.length !== 2) return {status: 'unresolved'};
        const [prefix, label] = parts;
        if (!prefix || !label) return {status: 'unresolved'};
        external = prefix !== 'c' && prefix !== namespace;
        name = prefix === 'c' ? label : prefix + '__' + label;
        break;
      }
      case 'object':
      case 'field':
        name = name.replace(/^@salesforce\/schema\//, '');
        external = !name.split('.').some((part) => customSuffix.test(part));
        break;
      case 'apex-type':
        external = apexPlatform.has(name.split('.')[0]?.toLowerCase() ?? '');
        break;
      case 'salesforce-module':
        return {status: 'external'};
    }

    const target = get(file, domain, name);
    if (target === 'ambiguous') return {status: 'unresolved'};
    if (target)
      return {
        status: reference.inferred ? 'inferred' : 'resolved',
        entity: target,
      };

    if (
      reference.domain === 'apex-type' &&
      reference.kind !== 'static-call' &&
      !external
    ) {
      const object = get(file, 'object', name);
      if (object && object !== 'ambiguous')
        return {status: 'inferred', entity: object};
    }

    if (reference.kind === 'flow-apex-action' && name.includes('.')) {
      const owner = get(
        file,
        'apex-type',
        name.slice(0, name.lastIndexOf('.')),
      );
      if (owner && owner !== 'ambiguous')
        return {status: 'inferred', entity: owner};
    }
    return {status: external ? 'external' : 'unresolved'};
  };
}
