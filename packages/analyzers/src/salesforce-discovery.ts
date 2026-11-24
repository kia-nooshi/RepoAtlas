import {posix} from 'node:path';

import type {AnalysisDiagnostic} from '@repoatlas/graph';

import type {SalesforceFileInfo, SourceLanguage} from './contracts.ts';
import {ancestors, directoryOf, projectPath, within} from './project-paths.ts';
import {isSalesforceManifest} from './salesforce-xml.ts';

interface SalesforceRoot {
  projectRoot: string;
  packageRoot: string;
  namespace?: string;
}

interface SalesforceProjectIndex {
  roots: ReadonlyMap<string, SalesforceRoot>;
  diagnostics: readonly AnalysisDiagnostic[];
}

const sourceTypes: Readonly<Record<string, string>> = {
  cls: 'apex-class',
  trigger: 'apex-trigger',
  page: 'visualforce-page',
  component: 'visualforce-component',
};

const sourceDirectories: Readonly<Record<string, string>> = {
  cls: 'classes',
  trigger: 'triggers',
  page: 'pages',
  component: 'components',
};

const metadataTypes: Readonly<Record<string, string>> = {
  object: 'custom-object',
  field: 'custom-field',
  flow: 'flow',
  permissionset: 'permission-set',
  profile: 'profile',
  layout: 'layout',
  flexipage: 'flexipage',
  recordType: 'record-type',
  validationRule: 'validation-rule',
  labels: 'custom-labels',
  resource: 'static-resource',
  report: 'report',
  dashboard: 'dashboard',
};

const metadataDirectories: Readonly<Record<string, string>> = {
  object: 'objects',
  flow: 'flows',
  permissionset: 'permissionsets',
  profile: 'profiles',
  layout: 'layouts',
  flexipage: 'flexipages',
  labels: 'labels',
  resource: 'staticresources',
  report: 'reports',
  dashboard: 'dashboards',
};

const lwcExtensions = new Set([
  'js',
  'ts',
  'html',
  'css',
  'svg',
  'js-meta.xml',
]);
const auraExtensions = new Set(['cmp', 'app', 'evt', 'intf', 'js', 'css']);
const metadataPattern = /^(.+)\.([A-Za-z][A-Za-z0-9]*)-meta\.xml$/;
const sourceRootTypes = new Set([
  ...Object.values(sourceDirectories),
  ...Object.values(metadataDirectories),
  'lwc',
  'aura',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function discoverSalesforceProjects(
  directories: ReadonlySet<string>,
  configs: ReadonlyMap<string, string>,
): SalesforceProjectIndex {
  const roots = new Map<string, SalesforceRoot>();
  const diagnostics: AnalysisDiagnostic[] = [];

  for (const [path, content] of configs) {
    if (posix.basename(path) !== 'sfdx-project.json') {
      continue;
    }
    const projectRoot = directoryOf(path);
    const invalid = (code: string, message: string) =>
      diagnostics.push({fileId: path, code, message, severity: 'warning'});

    let config: unknown;
    try {
      config = JSON.parse(content);
    } catch {
      invalid(
        'invalid-salesforce-config',
        'Could not parse sfdx-project.json.',
      );
      continue;
    }
    if (!isRecord(config) || !Array.isArray(config.packageDirectories)) {
      invalid(
        'invalid-salesforce-config',
        'Salesforce project configuration requires packageDirectories.',
      );
      continue;
    }

    const namespace =
      typeof config.namespace === 'string' &&
      /^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(config.namespace)
        ? config.namespace
        : undefined;

    for (const entry of config.packageDirectories) {
      const configuredPath = isRecord(entry) ? entry.path : undefined;
      const packageRoot =
        typeof configuredPath === 'string' &&
        !configuredPath.split('/').includes('..')
          ? projectPath(projectRoot, configuredPath)
          : undefined;
      if (packageRoot === undefined || !within(packageRoot, projectRoot)) {
        invalid(
          'unsafe-salesforce-path',
          'Ignored a Salesforce package path outside its project or with invalid syntax.',
        );
      } else if (!directories.has(packageRoot)) {
        invalid(
          'missing-salesforce-package',
          'A configured Salesforce package directory was unavailable.',
        );
      } else {
        roots.set(packageRoot, {
          projectRoot,
          packageRoot,
          ...(namespace && {namespace}),
        });
      }
    }
  }

  // Metadata API exports commonly use package.xml next to their top-level type folders.
  for (const [path, content] of configs) {
    if (
      posix.basename(path) === 'package.xml' &&
      isSalesforceManifest(content)
    ) {
      const root = directoryOf(path);
      if (
        [...sourceRootTypes].some((type) =>
          directories.has(posix.join(root, type)),
        )
      ) {
        if (!roots.has(root)) {
          const enclosing = ancestors(root)
            .map((parent) => roots.get(parent))
            .find(Boolean);
          roots.set(
            root,
            enclosing
              ? {...enclosing, packageRoot: root}
              : {projectRoot: root, packageRoot: root},
          );
        }
      }
    }
  }

  // Source-format exports often retain this hierarchy even without project configuration.
  for (const root of directories) {
    if (
      (root === 'main/default' || root.endsWith('/main/default')) &&
      !roots.has(root)
    ) {
      const enclosing = ancestors(root)
        .map((parent) => roots.get(parent))
        .find(Boolean);
      if (
        !enclosing &&
        [...sourceRootTypes].some((type) =>
          directories.has(posix.join(root, type)),
        )
      ) {
        roots.set(root, {projectRoot: root, packageRoot: root});
      }
    }
  }

  return {
    roots,
    diagnostics,
  };
}

export function programmingLanguage(path: string): SourceLanguage | undefined {
  const extension = posix.extname(path).toLowerCase();
  if (['.ts', '.tsx', '.mts', '.cts'].includes(extension)) return 'typescript';
  if (['.js', '.jsx', '.mjs', '.cjs'].includes(extension)) return 'javascript';
  if (['.py', '.pyi'].includes(extension)) return 'python';
  if (['.c', '.h'].includes(extension)) return 'c';
  return undefined;
}

function typeFolderIndex(parts: readonly string[], folder: string): number {
  return parts.lastIndexOf(folder, parts.length - 2);
}

export function classifySalesforce(
  path: string,
  project: SalesforceProjectIndex,
  paths: ReadonlySet<string>,
): SalesforceFileInfo | undefined {
  const root = ancestors(directoryOf(path))
    .map((parent) => project.roots.get(parent))
    .find(Boolean);
  if (!root) {
    return undefined;
  }

  const relative = root.packageRoot
    ? path.slice(root.packageRoot.length + 1)
    : path;
  const parts = relative.split('/');
  const basename = parts.at(-1) ?? '';
  const {projectRoot, packageRoot, namespace} = root;
  const context = {projectRoot, packageRoot, ...(namespace && {namespace})};

  for (const [folder, extensions] of [
    ['lwc', lwcExtensions],
    ['aura', auraExtensions],
  ] as const) {
    const index = typeFolderIndex(parts, folder);
    const name = parts[index + 1];
    if (index < 0 || !name || index + 2 !== parts.length - 1) {
      continue;
    }
    const extension = basename.slice(basename.indexOf('.') + 1);
    const bundlePath = posix.join(packageRoot, ...parts.slice(0, index + 2));
    const bundleFiles =
      folder === 'lwc'
        ? [`${name}.js`, `${name}.ts`, `${name}.js-meta.xml`, `${name}.html`]
        : [`${name}.cmp`, `${name}.app`, `${name}.evt`, `${name}.intf`];
    if (
      extensions.has(extension) &&
      bundleFiles.some((file) => paths.has(posix.join(bundlePath, file)))
    ) {
      return {...context, type: `${folder}-bundle`, name, bundlePath};
    }
  }

  const descriptor = metadataPattern.exec(basename);
  const legacyExtension = posix.extname(basename).slice(1);
  const suffix = descriptor?.[2] ?? legacyExtension;
  const name =
    descriptor?.[1] ?? basename.slice(0, -(legacyExtension.length + 1));
  if (!name) {
    return undefined;
  }

  const sourceType = Object.hasOwn(sourceTypes, suffix)
    ? sourceTypes[suffix]
    : undefined;
  const sourceDirectory = sourceDirectories[suffix];
  if (
    sourceType &&
    sourceDirectory &&
    typeFolderIndex(parts, sourceDirectory) >= 0
  ) {
    return {
      ...context,
      name,
      type: descriptor ? `${sourceType}-descriptor` : sourceType,
      ...(descriptor && {ownerPath: path.slice(0, -'-meta.xml'.length)}),
    };
  }

  if (
    suffix === 'field' ||
    suffix === 'recordType' ||
    suffix === 'validationRule'
  ) {
    const objectIndex = typeFolderIndex(parts, 'objects');
    const objectName = parts[objectIndex + 1];
    if (
      descriptor &&
      objectIndex >= 0 &&
      objectName &&
      objectIndex + 3 === parts.length - 1
    ) {
      return {
        ...context,
        name: `${objectName}.${name}`,
        objectName,
        type: metadataTypes[suffix]!,
      };
    }
  }

  const metadataType = Object.hasOwn(metadataTypes, suffix)
    ? metadataTypes[suffix]
    : undefined;
  const metadataDirectory = metadataDirectories[suffix];
  if (
    metadataType &&
    (descriptor ||
      (metadataDirectory && typeFolderIndex(parts, metadataDirectory) >= 0))
  ) {
    const subfolders =
      metadataDirectory && ['report', 'dashboard'].includes(suffix)
        ? parts.slice(typeFolderIndex(parts, metadataDirectory) + 1, -1)
        : [];
    return {
      ...context,
      name: [...subfolders, name].join('/'),
      type: metadataType,
    };
  }

  return descriptor
    ? {...context, name, type: `metadata:${suffix}`}
    : undefined;
}
