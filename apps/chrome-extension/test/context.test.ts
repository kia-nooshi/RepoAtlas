import {describe, expect, it} from 'vitest';

import {pageRevision, parseGitHubPage} from '../src/github-page.ts';
import {pageRequest} from '../src/messages.ts';
import {loopbackOrigin, readSettings} from '../src/settings.ts';

const repo = 'https://github.com/demo/example';
const sha = 'f'.repeat(40);

describe('GitHub tab context', () => {
  it.each(['github.com.evil.test', 'elsewhere.test', 'github.com:444'])(
    'rejects unsupported origin %s',
    (host) =>
      expect(
        parseGitHubPage('https://' + host + '/demo/example'),
      ).toBeUndefined(),
  );
  it.each([
    '/orgs/example',
    '/demo/example/issues',
    '/demo/example/tree',
    '/demo/example/commit/not-a-sha',
    '/demo/example/blob/main/%5Cescape',
  ])('rejects unsupported path %s', (path) =>
    expect(parseGitHubPage('https://github.com' + path)).toBeUndefined(),
  );
  it('detects the repository, directory, source file, branches and commit routes', () => {
    expect(parseGitHubPage(repo + '?tab=readme-ov-file#intro')).toMatchObject({
      owner: 'demo',
      name: 'example',
      kind: 'repository',
    });
    expect(parseGitHubPage(repo + '/branches')).toMatchObject({
      kind: 'branches',
    });
    expect(parseGitHubPage(repo + '/commits/main')).toMatchObject({
      kind: 'commits',
    });
    expect(
      pageRevision(parseGitHubPage(repo + '/commit/ffffffa')!, 'main'),
    ).toEqual({ref: {kind: 'commit', value: 'ffffffa'}});
    expect(
      pageRevision(parseGitHubPage(repo + '/tree/' + sha + '/tests')!, 'main'),
    ).toEqual({ref: {kind: 'commit', value: sha}, path: 'tests'});
    const blob = parseGitHubPage(
      repo + '/blob/feature/ref/src/file%20one.ts#L12',
    )!;
    expect(pageRevision(blob, 'main', ['feature', 'feature/ref'])).toEqual({
      ref: {kind: 'branch', value: 'feature/ref'},
      path: 'src/file one.ts',
    });
    const encoded = parseGitHubPage(repo + '/tree/feature%2Fref/src')!;
    expect(pageRevision(encoded, 'main')).toEqual({
      ref: {kind: 'branch', value: 'feature/ref'},
      path: 'src',
    });
  });
});

describe('extension boundary', () => {
  it('validates typed command messages and local connection settings', () => {
    expect(pageRequest({type: 'openPanel'})).toBe('openPanel');
    expect(pageRequest({type: 'pageSettings'})).toBe('pageSettings');
    expect(pageRequest({type: 'openPanel', tabId: 42})).toBeUndefined();
    expect(
      pageRequest({type: 'fetch', url: 'https://github.com'}),
    ).toBeUndefined();
    expect(loopbackOrigin('http://127.0.0.1:8787/')).toBe(
      'http://127.0.0.1:8787',
    );
    for (const address of [
      'https://127.0.0.1:8787',
      'http://localhost:8787',
      'http://127.0.0.1:70000',
      'http://127.0.0.1:8787/key',
      'http://127.0.0.1@elsewhere.test',
    ]) {
      expect(loopbackOrigin(address)).toBeUndefined();
    }
    expect(
      readSettings({key: 'token', dashboard: 'https://example.test'}),
    ).toMatchObject({key: '', dashboard: 'http://127.0.0.1:5173'});
  });
});
