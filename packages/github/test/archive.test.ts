import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  symlink,
} from 'node:fs/promises';
import {join} from 'node:path';
import {gunzipSync, gzipSync} from 'node:zlib';

import {afterEach, beforeEach, describe, expect, it} from 'vitest';

import {extractGitHubArchive} from '../src/index.ts';
import {archiveResponse, repositoryArchive, tarball} from './fixture.ts';

const limits = {archiveBytes: 100_000, extractedBytes: 100_000, files: 100};
const signal = () => new AbortController().signal;
let root: string;
let target: string;

beforeEach(async () => {
  await mkdir('.tooling', {recursive: true});
  root = await mkdtemp('.tooling/archive-test-');
  target = join(root, 'extracted');
  await mkdir(target);
});
afterEach(async () => {
  await rm(root, {recursive: true, force: true});
});

describe('GitHub archive extraction', () => {
  it('strips the GitHub directory and writes regular files without executable permissions', async () => {
    const bytes = await repositoryArchive();
    await extractGitHubArchive(
      archiveResponse(bytes),
      target,
      limits,
      signal(),
    );
    expect(await readFile(join(target, 'src/index.ts'), 'utf8')).toContain(
      "import './helper'",
    );
    expect((await stat(join(target, 'src/index.ts'))).mode & 0o111).toBe(0);
  });

  it('handles PAX filenames in the same exact root', async () => {
    const name = 'long-'.repeat(23) + 'file.ts';
    const bytes = await tarball([
      {name: 'checkout/' + name, body: 'export {};'},
    ]);
    await extractGitHubArchive(
      archiveResponse(bytes),
      target,
      limits,
      signal(),
    );
    expect(await readFile(join(target, name), 'utf8')).toBe('export {};');
  });

  it.each([
    'checkout/../outside.ts',
    '/checkout/outside.ts',
    'checkout/nested/../../outside.ts',
    'checkout/C:outside.ts',
    'checkout/dir\\outside.ts',
  ])('rejects unsafe archive path %s', async (name) => {
    const bytes = await tarball([{name, body: 'untrusted'}]);
    await expect(
      extractGitHubArchive(archiveResponse(bytes), target, limits, signal()),
    ).rejects.toMatchObject({code: 'UNSAFE_ARCHIVE'});
    expect(await readdir(root)).toEqual(['extracted']);
  });

  it.each(['symlink', 'link', 'fifo'] as const)(
    'rejects a %s entry',
    async (type) => {
      const bytes = await tarball([
        {name: 'checkout/unsafe', type, linkname: '../outside.ts'},
      ]);
      await expect(
        extractGitHubArchive(archiveResponse(bytes), target, limits, signal()),
      ).rejects.toMatchObject({code: 'UNSAFE_ARCHIVE'});
      expect(await readdir(target)).toEqual([]);
    },
  );

  it('rejects duplicate paths, case collisions, and multiple roots', async () => {
    for (const second of [
      'checkout/src.ts',
      'checkout/SRC.ts',
      'another/src.ts',
    ]) {
      await rm(target, {recursive: true, force: true});
      await mkdir(target);
      const bytes = await tarball([
        {name: 'checkout/src.ts', body: 'first'},
        {name: second, body: 'second'},
      ]);
      await expect(
        extractGitHubArchive(archiveResponse(bytes), target, limits, signal()),
      ).rejects.toMatchObject({code: 'UNSAFE_ARCHIVE'});
      expect(await readFile(join(target, 'src.ts'), 'utf8')).toBe('first');
    }
  });

  it('rejects truncated HTTP bodies, gzip streams, and tar trailers', async () => {
    const bytes = await repositoryArchive();
    const short = bytes.subarray(0, bytes.length - 20);
    const withoutFooter = gzipSync(gunzipSync(bytes).subarray(0, -1024));
    for (const response of [
      archiveResponse(short, bytes.length),
      archiveResponse(short),
      archiveResponse(withoutFooter),
    ]) {
      await rm(target, {recursive: true, force: true});
      await mkdir(target);
      await expect(
        extractGitHubArchive(response, target, limits, signal()),
      ).rejects.toMatchObject({code: 'ARCHIVE_TRUNCATED'});
    }
  });

  it('enforces compressed size, extraction size, and file count', async () => {
    const bytes = await repositoryArchive();
    await expect(
      extractGitHubArchive(
        archiveResponse(bytes),
        target,
        {...limits, archiveBytes: 3},
        signal(),
      ),
    ).rejects.toMatchObject({code: 'ARCHIVE_SIZE_LIMIT'});
    await expect(
      extractGitHubArchive(
        archiveResponse(bytes),
        target,
        {...limits, extractedBytes: 2},
        signal(),
      ),
    ).rejects.toMatchObject({code: 'EXTRACTION_SIZE_LIMIT'});
    await rm(target, {recursive: true, force: true});
    await mkdir(target);
    await expect(
      extractGitHubArchive(
        archiveResponse(bytes),
        target,
        {...limits, files: 1},
        signal(),
      ),
    ).rejects.toMatchObject({code: 'ARCHIVE_FILE_LIMIT'});
  });

  it('requires a fresh extraction directory and rejects pre-existing symlinks', async () => {
    const outside = join(root, 'outside');
    await mkdir(outside);
    await symlink('../outside', join(target, 'src'));
    await expect(
      extractGitHubArchive(
        archiveResponse(await repositoryArchive()),
        target,
        limits,
        signal(),
      ),
    ).rejects.toMatchObject({code: 'UNSAFE_ARCHIVE'});
    expect(await readdir(outside)).toEqual([]);
  });

  it('cancels an in-flight download without waiting for the source to close', async () => {
    const controller = new AbortController();
    const sample = new Response(
      new ReadableStream({
        start() {
          setTimeout(() => controller.abort(new Error('test cancelled')), 10);
        },
      }),
    );
    await expect(
      extractGitHubArchive(sample, target, limits, controller.signal),
    ).rejects.toThrow('test cancelled');
  });
});
