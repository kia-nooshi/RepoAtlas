import {describe, expect, it} from 'vitest';

import {isRepositoryPath, parseGraphRequest} from '../src/protocol.ts';

describe('architecture webview messages', () => {
  it('accepts only supported actions and revision-bound references', () => {
    expect(parseGraphRequest({type: 'ready'})).toEqual({type: 'ready'});
    expect(parseGraphRequest({type: 'analyze'})).toEqual({type: 'analyze'});
    const open = {type: 'openFile', id: 'src/file #1.ts', revision: 2};
    const reveal = {type: 'revealEdge', index: 0, revision: 2};
    expect(parseGraphRequest(open)).toEqual(open);
    expect(parseGraphRequest(reveal)).toEqual(reveal);
    for (const value of [
      {type: 'executeCommand', command: 'workbench.action.tasks.runTask'},
      {...open, revision: 0},
      {...open, uri: 'file:///private/file.ts'},
      {...open, id: '../outside.ts'},
      {...reveal, index: -1},
      {...reveal, index: 1.25},
      {...reveal, revision: Infinity},
      {type: 'analyze', root: '/private'},
      null,
    ]) {
      expect(parseGraphRequest(value)).toBeUndefined();
    }
  });

  it('rejects absolute paths, unsafe path segments and control characters', () => {
    for (const path of [
      '',
      '.',
      '..',
      'a//b',
      'a/../b',
      'a/./b',
      '/absolute',
      'C:/drive.ts',
      'folder\\file.ts',
      'file\u0000.ts',
    ]) {
      expect(isRepositoryPath(path)).toBe(false);
    }
    expect(isRepositoryPath('one/two.ts')).toBe(true);
  });
});
