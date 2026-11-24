import {SaxesParser} from 'saxes';

import type {SourceLocation} from '@repoatlas/graph';

import {declaration, diagnostic, emptyResult} from './contracts.ts';
import type {
  AnalyzerReference,
  LanguageAnalyzer,
  SourceFile,
} from './contracts.ts';
import {safeLabel, safeReference} from './project-paths.ts';

interface XmlNode {
  name: string;
  namespace: string;
  location: SourceLocation;
  text: string;
  children: XmlNode[];
}

class UnsafeXml extends Error {}

const capturedTags = new Set([
  'fullName',
  'label',
  'processType',
  'object',
  'triggerObject',
  'flowName',
  'actionType',
  'actionName',
  'apexClass',
  'objectType',
]);

function readXml(content: string): XmlNode | undefined {
  const parser = new SaxesParser({xmlns: true});
  const stack: XmlNode[] = [];
  let root: XmlNode | undefined;
  let count = 0;
  let location = {line: 1, column: 1};

  parser.on('doctype', () => {
    throw new UnsafeXml('XML document type declarations are disabled.');
  });
  parser.on('opentagstart', ({name}) => {
    location = {
      line: parser.line,
      column: Math.max(1, parser.column - name.length),
    };
  });
  parser.on('opentag', (tag) => {
    if (++count > 20_000 || stack.length >= 64) {
      throw new UnsafeXml('XML exceeds the element count or nesting limit.');
    }
    const node = {
      name: tag.local,
      namespace: tag.uri,
      text: '',
      children: [],
      location,
    };
    const parent = stack.at(-1);
    if (parent) parent.children.push(node);
    else root = node;
    stack.push(node);
  });
  parser.on('closetag', () => {
    stack.pop();
  });

  const capture = (text: string) => {
    const node = stack.at(-1);
    if (node && capturedTags.has(node.name) && node.text.length < 513) {
      node.text += text.slice(0, 513 - node.text.length);
    }
  };
  parser.on('text', capture);
  parser.on('cdata', capture);
  parser.write(content).close();
  return root;
}

export function isSalesforceManifest(content: string): boolean {
  try {
    const root = readXml(content);
    return (
      root?.name === 'Package' &&
      root.namespace === 'http://soap.sforce.com/2006/04/metadata'
    );
  } catch {
    return false;
  }
}

function child(node: XmlNode | undefined, name: string): XmlNode | undefined {
  return node?.children.find((item) => item.name === name);
}

function identity(node: XmlNode | undefined): string | undefined {
  const value = node?.text.trim();
  return value &&
    /^[\p{L}_][\p{L}\p{N}_.-]*$/u.test(value) &&
    safeReference(value)
    ? value
    : undefined;
}

const xmlLegacyTypes = new Set([
  'custom-object',
  'flow',
  'permission-set',
  'profile',
  'layout',
  'flexipage',
  'custom-labels',
  'report',
  'dashboard',
]);

function isXml(file: SourceFile): boolean {
  return (
    file.path.endsWith('.xml') ||
    xmlLegacyTypes.has(file.salesforce?.type ?? '')
  );
}

export const salesforceXmlAnalyzer: LanguageAnalyzer = {
  language: 'salesforce',
  supports: (file) => Boolean(file.salesforce) && isXml(file),
  analyze(file) {
    const result = emptyResult();
    const info = file.salesforce!;
    let root: XmlNode | undefined;
    try {
      root = readXml(file.content);
    } catch (error) {
      result.diagnostics.push(
        error instanceof UnsafeXml
          ? diagnostic(file, 'unsafe-xml', error.message, undefined, 'error')
          : diagnostic(
              file,
              'malformed-xml',
              'Salesforce XML is malformed or uses an undeclared entity.',
              undefined,
              'error',
            ),
      );
      return result;
    }
    if (!root) return result;

    const attributes = info.namespace ? {namespace: info.namespace} : undefined;
    if (info.type === 'flow' && root.name === 'Flow') {
      const name = identity(child(root, 'fullName')) ?? info.name;
      const label = child(root, 'label')?.text.trim();
      const processType = identity(child(root, 'processType'));
      const trigger =
        child(child(root, 'start'), 'object') ?? child(root, 'triggerObject');
      const triggerObject = identity(trigger);
      const owner = declaration(file, 'metadata', 'flow', name, root.location, {
        ...attributes,
        ...(label && safeLabel(label) && {label}),
        ...(processType && {processType}),
        ...(triggerObject && {triggerObject}),
      });
      result.entities.push(owner);

      function record(
        node: XmlNode | undefined,
        domain: AnalyzerReference['domain'],
        kind: string,
      ) {
        const value = identity(node);
        if (node && value) {
          result.references.push({
            name: value,
            domain,
            kind,
            location: node.location,
            sourceEntityId: owner.id,
          });
        }
      }

      record(trigger, 'object', 'flow-trigger-object');
      for (const item of root.children) {
        switch (item.name) {
          case 'subflows':
            record(child(item, 'flowName'), 'flow', 'subflow');
            break;
          case 'actionCalls':
            if (identity(child(item, 'actionType'))?.toLowerCase() === 'apex') {
              record(
                child(item, 'actionName'),
                'apex-action',
                'flow-apex-action',
              );
            }
            break;
          case 'apexPluginCalls':
            record(child(item, 'apexClass'), 'apex-action', 'flow-apex-action');
            break;
          case 'recordLookups':
          case 'recordCreates':
          case 'recordUpdates':
          case 'recordDeletes':
          case 'recordRollbacks':
            record(child(item, 'object'), 'object', 'flow-object');
            break;
          case 'variables':
            record(child(item, 'objectType'), 'object', 'flow-object');
            break;
        }
      }
    } else if (info.type === 'custom-labels' && root.name === 'CustomLabels') {
      for (const item of root.children.filter(({name}) => name === 'labels')) {
        const name = identity(child(item, 'fullName'));
        if (name)
          result.entities.push(
            declaration(
              file,
              'metadata',
              'custom-label',
              name,
              item.location,
              attributes,
            ),
          );
      }
    } else if (info.type === 'custom-object' && root.name === 'CustomObject') {
      for (const item of root.children.filter(({name}) => name === 'fields')) {
        const name = identity(child(item, 'fullName'));
        if (name) {
          result.entities.push(
            declaration(
              file,
              'metadata',
              'custom-field',
              `${info.name}.${name}`,
              item.location,
              {
                ...attributes,
                object: info.name,
              },
            ),
          );
        }
      }
    }
    return result;
  },
};
