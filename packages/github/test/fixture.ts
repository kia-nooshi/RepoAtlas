import {gzipSync} from 'node:zlib';

import {pack} from 'tar-stream';

export const revision = 'a1'.repeat(20);
export const source = {
  externalId: '31415',
  owner: 'demo',
  name: 'repo',
  url: 'https://github.com/demo/repo',
  defaultBranch: 'main',
  revision,
};

interface FixtureEntry {
  name: string;
  type?: 'file' | 'directory' | 'symlink' | 'link' | 'fifo';
  body?: string;
  linkname?: string;
}

export async function tarball(
  entries: readonly FixtureEntry[],
): Promise<Buffer> {
  const archive = pack();
  const output = (async () => {
    const chunks: Uint8Array[] = [];
    for await (const chunk of archive) {
      if (!Buffer.isBuffer(chunk))
        throw new Error('Expected data from the fixture TAR writer.');
      chunks.push(chunk);
    }
    return gzipSync(Buffer.concat(chunks));
  })();

  for (const {name, type = 'file', body, linkname} of entries) {
    await new Promise<void>((resolve, reject) => {
      const done = (error?: Error | null) =>
        error ? reject(error) : resolve();
      const header = {name, type, ...(linkname && {linkname})};
      if (type === 'file') archive.entry(header, Buffer.from(body ?? ''), done);
      else archive.entry(header, done);
    });
  }
  archive.finalize();
  return output;
}

export function archiveResponse(
  bytes: Uint8Array,
  length = bytes.byteLength,
): Response {
  return new Response(Uint8Array.from(bytes), {
    headers: {
      'content-type': 'application/x-gzip',
      'content-length': String(length),
    },
  });
}

export function repositoryArchive(): Promise<Buffer> {
  return tarball([
    {name: 'demo-repo-checkout/', type: 'directory'},
    {name: 'demo-repo-checkout/src/', type: 'directory'},
    {
      name: 'demo-repo-checkout/src/index.ts',
      body: "import './helper'; import './missing';\n",
    },
    {
      name: 'demo-repo-checkout/src/helper.ts',
      body: "import './index'; export const value = 1;\n",
    },
    {
      name: 'demo-repo-checkout/package.json',
      body: '{"scripts":{"postinstall":"exit 99"}}',
    },
  ]);
}

export const featureRevision = 'f'.repeat(40);

export function fixtureGitHub(
  bytes: Uint8Array,
  options: {
    download?: (signal: AbortSignal | undefined) => Promise<Response>;
  } = {},
): {fetcher: typeof fetch; archiveRequests: string[]} {
  const archiveRequests: string[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.origin === 'https://api.github.com') {
      const match = /^\/repos\/demo\/(repo|broken)(?:\/(.*))?$/i.exec(
        url.pathname,
      );
      if (!match) return new Response(null, {status: 404});
      const name = match[1]!.toLowerCase();
      const resource = match[2];
      if (!resource) {
        return Response.json({
          id: name === 'repo' ? 31415 : 31416,
          full_name: 'demo/' + name,
          private: false,
          visibility: 'public',
          default_branch: 'main',
          description: 'Synthetic dependency fixture',
          language: 'TypeScript',
          stargazers_count: 7,
        });
      }
      if (resource === 'branches/main')
        return Response.json({commit: {sha: revision}});
      if (resource === 'branches' && url.searchParams.get('page') === '1') {
        return Response.json([
          {name: 'main', commit: {sha: revision}},
          {name: 'feature/ref', commit: {sha: featureRevision}},
        ]);
      }
      if (resource === 'branches/feature%2Fref')
        return Response.json({commit: {sha: featureRevision}});
      const commit = resource.startsWith('commits/')
        ? resource.slice('commits/'.length)
        : '';
      if (commit.length >= 7 && featureRevision.startsWith(commit))
        return Response.json({sha: featureRevision});
      if (commit.length >= 7 && revision.startsWith(commit))
        return Response.json({sha: revision});
      const archiveRevision = resource.startsWith('tarball/')
        ? resource.slice('tarball/'.length)
        : '';
      if (archiveRevision === revision || archiveRevision === featureRevision) {
        return new Response(null, {
          status: 302,
          headers: {
            location: `https://codeload.github.com/demo/${name}/legacy.tar.gz/${archiveRevision}`,
          },
        });
      }
    }
    if (url.origin === 'https://codeload.github.com') {
      archiveRequests.push(url.href);
      if (options.download) return options.download(init?.signal ?? undefined);
      return url.pathname.startsWith('/demo/broken/')
        ? archiveResponse(bytes.subarray(0, bytes.length - 15), bytes.length)
        : archiveResponse(bytes);
    }
    return new Response(null, {status: 404});
  };
  return {fetcher, archiveRequests};
}
