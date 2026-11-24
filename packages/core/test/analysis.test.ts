import {mkdir, mkdtemp, rm, symlink, writeFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

import {DependencyQueries, serializeGraph} from '@repoatlas/graph';
import type {AnalysisGraph} from '@repoatlas/graph';
import {afterEach, describe, expect, it} from 'vitest';

import {analyzeRepository} from '../src/index.ts';

const workspace = fileURLToPath(new URL('../../../', import.meta.url));
const fixtures = join(workspace, 'fixtures');
const salesforce = 'force-app/main/default/';
const invoice =
  salesforce + 'objects/acme__Invoice__c/acme__Invoice__c.object-meta.xml';
const amount =
  salesforce + 'objects/acme__Invoice__c/fields/acme__Amount__c.field-meta.xml';
const apex = salesforce + 'classes/InvoiceService.cls';
const lwc = salesforce + 'lwc/invoiceCard/invoiceCard.ts';
const flow = salesforce + 'flows/Invoice_Process.flow-meta.xml';

function expectEdge(
  graph: AnalysisGraph,
  sourceId: string,
  targetId: string,
  kind: string,
  status = 'resolved',
) {
  expect(graph.edges).toContainEqual(
    expect.objectContaining({sourceId, targetId, kind, status}),
  );
}

const temporary: string[] = [];
afterEach(async () => {
  await Promise.all(
    temporary.splice(0).map((path) => rm(path, {recursive: true, force: true})),
  );
});

async function makeTestDirectory(): Promise<string> {
  const parent = join(workspace, '.tooling');
  await mkdir(parent, {recursive: true});
  const root = await mkdtemp(join(parent, 'analysis-test-'));
  temporary.push(root);
  return root;
}

describe('Repository analysis', () => {
  it('resolves syntax-aware JS and TS imports, compiler aliases, external modules, and cycles', async () => {
    const graph = await analyzeRepository(join(fixtures, 'traditional'));
    for (const name of [
      'lib/value.ts',
      'widgets.jsx',
      'esm.mts',
      'common.cts',
    ]) {
      expectEdge(graph, 'src/main.ts', 'src/' + name, 'import');
    }
    expectEdge(graph, 'src/main.ts', 'src/lib/value.ts', 'type-import');
    expectEdge(graph, 'src/main.ts', 'src/cycle-a.ts', 'dynamic-import');
    expectEdge(
      graph,
      'src/pure-common.cjs',
      'src/widgets.jsx',
      'require',
      'inferred',
    );
    expectEdge(graph, 'src/pure-esm.mjs', 'src/widgets.jsx', 'import');
    expectEdge(graph, 'src/module.tsx', 'src/widgets.jsx', 'import');
    expect(graph.entities).toContainEqual(
      expect.objectContaining({
        kind: 'symbol',
        name: 'Value',
        fileId: 'src/lib/value.ts',
      }),
    );
    expect(graph.edges).toContainEqual(
      expect.objectContaining({
        sourceId: 'src/widgets.jsx',
        reference: 'react',
        status: 'external',
      }),
    );
    expect(graph.edges).toContainEqual(
      expect.objectContaining({reference: 'node:fs', status: 'external'}),
    );
    expect(graph.edges).toContainEqual(
      expect.objectContaining({
        reference: '@missing/item',
        status: 'unresolved',
      }),
    );
    expect(graph.edges).toContainEqual(
      expect.objectContaining({
        reference: './absent',
        status: 'unresolved',
        location: {line: 6, column: 8},
      }),
    );
    expect(graph.diagnostics).toContainEqual(
      expect.objectContaining({
        fileId: 'src/main.ts',
        code: 'unsupported-reference',
      }),
    );
    expect(new DependencyQueries(graph).cycles()).toEqual([
      ['src/cycle-a.ts', 'src/cycle-b.ts'],
      ['src/self.js'],
    ]);
  });

  it('uses Python imports and C includes, including safe compilation database flags', async () => {
    const graph = await analyzeRepository(join(fixtures, 'traditional'));
    expectEdge(
      graph,
      'run.py',
      'src/sample_pkg/service.py',
      'import',
      'inferred',
    );
    expectEdge(
      graph,
      'src/sample_pkg/service.py',
      'src/sample_pkg/helper.py',
      'import',
      'inferred',
    );
    expectEdge(
      graph,
      'src/sample_pkg/service.py',
      'src/sample_pkg/types.pyi',
      'import',
    );
    expectEdge(graph, 'c/main.c', 'include/configured.h', 'include');
    expectEdge(graph, 'c/alternate.c', 'include/configured.h', 'include');
    expectEdge(graph, 'c/main.c', 'c/local.h', 'include');
    expectEdge(graph, 'c/local.h', 'c/feature.h', 'include', 'inferred');
    expect(graph.entities).toContainEqual(
      expect.objectContaining({
        kind: 'symbol',
        name: 'main',
        fileId: 'c/main.c',
      }),
    );
    for (const [reference, status] of [
      ['stdio.h', 'external'],
      ['unknown.h', 'unresolved'],
      ['json', 'external'],
      ['missing_package', 'unresolved'],
    ]) {
      expect(graph.edges).toContainEqual(
        expect.objectContaining({reference, status}),
      );
    }
    expect(graph.diagnostics).toContainEqual(
      expect.objectContaining({
        fileId: 'c/main.c',
        code: 'unsupported-reference',
      }),
    );
  });

  it('classifies Salesforce file families, preserves members, and separates ownership', async () => {
    const graph = await analyzeRepository(join(fixtures, 'salesforce'));
    const files = new Map(graph.files.map((file) => [file.path, file]));
    const lwcDirectory = salesforce + 'lwc/invoiceCard/';
    for (const file of [
      'invoiceCard.ts',
      'helpers.ts',
      'invoiceCard.js-meta.xml',
      'invoiceCard.html',
      'invoiceCard.css',
      'invoiceCard.svg',
    ]) {
      expect(files.get(lwcDirectory + file)).toMatchObject({
        metadataType: 'lwc-bundle',
        component: 'invoiceCard',
      });
    }
    for (const file of [
      'billing/billing.cmp',
      'billing/billingController.js',
      'billing/billing.css',
      'billingApp/billingApp.app',
      'billingEvent/billingEvent.evt',
      'billingInterface/billingInterface.intf',
    ]) {
      expect(files.get(salesforce + 'aura/' + file)?.metadataType).toBe(
        'aura-bundle',
      );
    }
    const metadataTypes = new Set(
      graph.files.map(({metadataType}) => metadataType),
    );
    for (const type of [
      'apex-class',
      'apex-class-descriptor',
      'apex-trigger',
      'apex-trigger-descriptor',
      'visualforce-page',
      'visualforce-page-descriptor',
      'visualforce-component',
      'visualforce-component-descriptor',
      'custom-object',
      'custom-field',
      'flow',
      'permission-set',
      'profile',
      'layout',
      'flexipage',
      'record-type',
      'validation-rule',
      'custom-labels',
      'static-resource',
      'report',
      'dashboard',
      'metadata:md',
    ]) {
      expect(metadataTypes.has(type)).toBe(true);
    }
    expect(files.get('extra/app.js')).toMatchObject({language: 'javascript'});
    expect(files.get('extra/app.js')?.metadataType).toBeUndefined();
    expect(files.has('extra/styles.css')).toBe(false);
    expect(files.has('extra/customMetadata/website.xml')).toBe(false);
    expect(files.size).toBe(graph.files.length);
    expect(
      graph.entities.filter(
        ({type, name}) => type === 'lwc-bundle' && name === 'invoiceCard',
      ),
    ).toHaveLength(1);
    expect(graph.entities).toContainEqual(
      expect.objectContaining({type: 'report', name: 'Finance/Billing'}),
    );
    expect(graph.entities).toContainEqual(
      expect.objectContaining({
        type: 'custom-field',
        name: 'acme__Invoice__c.acme__Amount__c',
        attributes: {object: 'acme__Invoice__c', namespace: 'acme'},
      }),
    );
    expect(graph.edges).toContainEqual(
      expect.objectContaining({
        sourceId: amount,
        targetId: invoice,
        category: 'ownership',
        kind: 'field-owner',
      }),
    );
    expect(graph.edges).toContainEqual(
      expect.objectContaining({
        sourceId: apex + '-meta.xml',
        targetId: apex,
        category: 'ownership',
        kind: 'metadata-descriptor',
      }),
    );
    expect(graph.edges).toContainEqual(
      expect.objectContaining({
        sourceId: lwcDirectory + 'invoiceCard.js-meta.xml',
        targetId: lwc,
        category: 'ownership',
        kind: 'metadata-descriptor',
      }),
    );
    expect(new DependencyQueries(graph).directDependencies(amount)).toEqual([]);
  });

  it('extracts Apex, trigger, LWC, namespaced schema and Flow relationships across packages', async () => {
    const graph = await analyzeRepository(join(fixtures, 'salesforce'));
    expect(graph.entities).toContainEqual(
      expect.objectContaining({
        kind: 'symbol',
        type: 'apex-class',
        name: 'InvoiceService',
        fileId: apex,
      }),
    );
    expect(graph.entities).toContainEqual(
      expect.objectContaining({
        kind: 'symbol',
        type: 'apex-trigger',
        name: 'InvoiceTrigger',
      }),
    );
    expectEdge(graph, apex, salesforce + 'classes/BaseService.cls', 'extends');
    expectEdge(
      graph,
      apex,
      salesforce + 'classes/InvoiceContract.cls',
      'implements',
    );
    expectEdge(graph, apex, 'extra/classes/Helper.cls', 'type-reference');
    expectEdge(graph, apex, 'extra/classes/Helper.cls', 'constructs');
    const trigger = salesforce + 'triggers/InvoiceTrigger.trigger';
    expectEdge(graph, trigger, invoice, 'trigger-object');
    expectEdge(
      graph,
      trigger,
      'extra/classes/Helper.cls',
      'static-call',
      'inferred',
    );
    expectEdge(graph, lwc, salesforce + 'lwc/invoiceCard/helpers.ts', 'import');
    expectEdge(graph, lwc, 'extra/lwc/summary/summary.js', 'component-import');
    expectEdge(graph, lwc, apex, 'apex-import');
    expectEdge(graph, lwc, invoice, 'schema-import');
    expectEdge(graph, lwc, amount, 'schema-import');
    expectEdge(
      graph,
      lwc,
      salesforce + 'labels/CustomLabels.labels-meta.xml',
      'label-import',
    );
    for (const reference of [
      'lwc',
      'lightning/uiRecordApi',
      '@salesforce/schema/Account.Name',
      '@salesforce/apex/vendor.Remote.load',
    ]) {
      expect(graph.edges).toContainEqual(
        expect.objectContaining({reference, status: 'external'}),
      );
    }
    expect(graph.edges).toContainEqual(
      expect.objectContaining({
        reference: 'c/missingComponent',
        status: 'unresolved',
      }),
    );
    expect(
      graph.edges.some(
        ({reference}) =>
          reference === 'CommentOnly' || reference === 'emailSimple',
      ),
    ).toBe(false);
    expectEdge(graph, flow, 'extra/flows/Notify.flow-meta.xml', 'subflow');
    expectEdge(graph, flow, invoice, 'flow-trigger-object');
    expectEdge(graph, flow, invoice, 'flow-object');
    expectEdge(graph, flow, apex, 'flow-apex-action');
    expect(graph.entities).toContainEqual(
      expect.objectContaining({
        type: 'flow',
        name: 'Invoice_Process',
        fileId: flow,
        attributes: {
          label: 'Invoice Process',
          processType: 'AutoLaunchedFlow',
          triggerObject: 'acme__Invoice__c',
          namespace: 'acme',
        },
      }),
    );
  });

  it('handles malformed and unsafe XML without exporting partial references or sensitive values', async () => {
    const graph = await analyzeRepository(join(fixtures, 'salesforce'));
    const malformed = 'extra/flows/Malformed.flow-meta.xml';
    const unsafe = 'extra/flows/Unsafe.flow-meta.xml';
    expect(graph.diagnostics).toContainEqual(
      expect.objectContaining({fileId: malformed, code: 'malformed-xml'}),
    );
    expect(graph.diagnostics).toContainEqual(
      expect.objectContaining({fileId: unsafe, code: 'unsafe-xml'}),
    );
    expect(
      graph.edges.some(
        ({sourceId}) => sourceId === malformed || sourceId === unsafe,
      ),
    ).toBe(false);
    const json = serializeGraph(graph);
    expect(json).not.toContain('SYNTHETIC_PRIVATE_LABEL_VALUE');
    expect(json).not.toContain('repoatlas-test-only/private.xml');
  });

  it('analyzes mixed languages and legacy Metadata API exports deterministically', async () => {
    const root = join(fixtures, 'mixed');
    const graph = await analyzeRepository(root);
    expect(
      [...new Set(graph.files.map(({language}) => language))].sort(),
    ).toEqual([
      'apex',
      'c',
      'javascript',
      'python',
      'salesforce',
      'typescript',
    ]);
    expectEdge(
      graph,
      'metadata/flows/Legacy_Flow.flow',
      'metadata/objects/Legacy__c.object',
      'flow-trigger-object',
    );
    expect(graph.entities).toContainEqual(
      expect.objectContaining({
        type: 'custom-field',
        name: 'Legacy__c.Code__c',
      }),
    );
    expect(serializeGraph(await analyzeRepository(root))).toBe(
      serializeGraph(graph),
    );
  });

  it('enforces path and byte limits and skips symlinks, secrets, and project commands', async () => {
    const tmp = await makeTestDirectory();
    const root = join(tmp, 'repository');
    const outside = join(tmp, 'external');
    await mkdir(root);
    await mkdir(outside);
    await writeFile(join(outside, 'outside.ts'), 'export const outside = 1;');
    await symlink(join(outside, 'outside.ts'), join(root, 'unsafe.ts'));
    await symlink(outside, join(root, 'redirected'));
    await writeFile(
      join(root, 'main.ts'),
      "import '../external/outside'; import './unsafe';\n",
    );
    await writeFile(
      join(root, '.env.ts'),
      'export const SECRET_TOKEN = "SYNTHETIC_PRIVATE_CONFIG_VALUE";',
    );
    await writeFile(join(root, 'large.ts'), ' '.repeat(1_100));
    await writeFile(
      join(root, 'sfdx-project.json'),
      JSON.stringify({
        packageDirectories: [{path: '../external'}, {path: 'redirected'}],
      }),
    );
    await writeFile(
      join(root, 'package.json'),
      JSON.stringify({scripts: {postinstall: 'exit 1'}}),
    );
    await writeFile(join(root, 'file.c'), '#include "outside.h"');
    await writeFile(
      join(root, 'compile_commands.json'),
      JSON.stringify([
        {directory: '.', file: 'file.c', command: 'cc -I../external && exit 1'},
      ]),
    );
    const graph = await analyzeRepository(root, {limits: {fileBytes: 1_024}});
    expect(graph.files.map(({path}) => path)).toEqual(['file.c', 'main.ts']);
    expect(graph.diagnostics.map(({code}) => code)).toEqual(
      expect.arrayContaining([
        'symlink-skipped',
        'file-size-limit',
        'unsafe-salesforce-path',
        'missing-salesforce-package',
        'unsafe-reference',
        'invalid-compile-commands',
        'unresolved-reference',
      ]),
    );
    const json = serializeGraph(graph);
    for (const text of [
      outside,
      'external/outside',
      'SYNTHETIC_PRIVATE_CONFIG_VALUE',
      'postinstall',
      'exit 1',
    ]) {
      expect(json).not.toContain(text);
    }
  });

  it('exports machine-readable JSON and writes the human summary to stderr', () => {
    const args = [
      '--conditions=development',
      join(workspace, 'packages/core/src/cli.ts'),
    ];
    const result = spawnSync(
      process.execPath,
      [...args, join(fixtures, 'mixed')],
      {encoding: 'utf8'},
    );
    expect(result.error).toBeUndefined();
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({schemaVersion: 1});
    expect(result.stderr).toContain('Files analyzed: 9');
    expect(result.stderr).toContain(
      'Salesforce metadata types: apex-class, custom-object, flow',
    );
    const failure = spawnSync(
      process.execPath,
      [...args, join(fixtures, 'missing')],
      {encoding: 'utf8'},
    );
    expect(failure.status).toBe(1);
    expect(failure.stdout).toBe('');
  });
});
