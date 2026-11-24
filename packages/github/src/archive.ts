import {createWriteStream} from 'node:fs';
import {lstat, mkdir, readdir} from 'node:fs/promises';
import {dirname, join} from 'node:path';
import {Readable, Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {createGunzip} from 'node:zlib';

import {extract} from 'tar-stream';

export interface ArchiveLimits {
  archiveBytes: number;
  extractedBytes: number;
  files: number;
}

export class ArchiveError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

function unsafeArchive(): ArchiveError {
  return new ArchiveError(
    'UNSAFE_ARCHIVE',
    'The source archive contains an unsafe or conflicting entry.',
  );
}

function truncatedArchive(): ArchiveError {
  return new ArchiveError(
    'ARCHIVE_TRUNCATED',
    'GitHub returned an incomplete source archive. Try the analysis again.',
  );
}

function archiveLimit(): ArchiveError {
  return new ArchiveError(
    'ARCHIVE_SIZE_LIMIT',
    'The compressed source archive exceeds the configured size limit.',
  );
}

function extractionLimit(): ArchiveError {
  return new ArchiveError(
    'EXTRACTION_SIZE_LIMIT',
    'The extracted source archive exceeds the configured size limit.',
  );
}

function archivePath(name: string): string[] {
  const parts = name.replace(/\/$/, '').split('/');
  if (
    parts.length > 65 ||
    parts.some(
      (part) =>
        !part ||
        part === '.' ||
        part === '..' ||
        /[\\:<>|"?*\p{Cc}]/u.test(part) ||
        /[. ]$/.test(part) ||
        Buffer.byteLength(part) > 255 ||
        /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part),
    )
  )
    throw unsafeArchive();

  return parts;
}

async function* responseBody(
  response: Response,
  maxBytes: number,
  signal: AbortSignal,
): AsyncGenerator<Uint8Array> {
  const reader = response.body?.getReader();
  if (!reader) throw truncatedArchive();
  const stop = () => {
    void reader.cancel(signal.reason).catch(() => {
      // The request may already be closed by the HTTP client.
    });
  };
  signal.addEventListener('abort', stop, {once: true});

  const length = response.headers.get('content-length');
  const expected = length && /^\d+$/.test(length) ? Number(length) : undefined;
  let size = 0;
  let finishedReading = false;
  try {
    if (expected !== undefined && expected > maxBytes) throw archiveLimit();
    for (;;) {
      signal.throwIfAborted();
      let chunk: Awaited<ReturnType<typeof reader.read>>;
      try {
        chunk = await reader.read();
      } catch {
        signal.throwIfAborted();
        throw truncatedArchive();
      }
      signal.throwIfAborted();
      if (chunk.done) {
        finishedReading = true;
        break;
      }
      size += chunk.value.length;
      if (size > maxBytes) throw archiveLimit();
      yield chunk.value;
    }
    if (!size || (expected !== undefined && expected !== size))
      throw truncatedArchive();
  } finally {
    signal.removeEventListener('abort', stop);
    if (!finishedReading) {
      await reader.cancel().catch(() => {
        // The pipeline reports the error that ended the download.
      });
    }
    reader.releaseLock();
  }
}

export async function extractGitHubArchive(
  response: Response,
  directory: string,
  limits: ArchiveLimits,
  signal: AbortSignal,
): Promise<void> {
  if (
    !(await lstat(directory)).isDirectory() ||
    (await readdir(directory)).length !== 0
  ) {
    await response.body?.cancel().catch(() => {
      // The response may already be closed.
    });
    throw unsafeArchive();
  }
  const encoding = response.headers.get('content-encoding');
  if (encoding && encoding.toLowerCase() !== 'identity') {
    await response.body?.cancel().catch(() => {
      // The encoding error still describes the failed request.
    });
    throw new ArchiveError(
      'ARCHIVE_ENCODING',
      'GitHub returned an unsupported HTTP encoding for the archive.',
    );
  }

  const controller = new AbortController();
  const processing = AbortSignal.any([signal, controller.signal]);
  const tar = extract();
  const entries = new Map<
    string,
    {path: string; directory: boolean; explicit: boolean}
  >();
  let prefix: string | undefined;
  let fileCount = 0;
  let extracted = 0;
  let inflated = 0;
  let tail: Buffer = Buffer.alloc(0);
  let current: Promise<void> | undefined;
  let entryError: unknown;
  const entryLimit = limits.files * 2 + 100;
  const inflatedLimit = limits.extractedBytes + entryLimit * 2_048 + 1_048_576;

  function register(path: string, directoryEntry: boolean, explicit: boolean) {
    const key = path.normalize('NFC').toLowerCase();
    const previous = entries.get(key);
    if (
      previous &&
      (previous.path !== path ||
        !previous.directory ||
        !directoryEntry ||
        (explicit && previous.explicit))
    ) {
      throw unsafeArchive();
    }
    if (!previous) {
      if (entries.size >= entryLimit)
        throw new ArchiveError(
          'ARCHIVE_FILE_LIMIT',
          'The source archive exceeds the configured entry limit.',
        );
      entries.set(key, {path, directory: directoryEntry, explicit});
    } else if (explicit) {
      previous.explicit = true;
    }
  }

  const meter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      inflated += chunk.length;
      if (inflated > inflatedLimit) {
        callback(extractionLimit());
      } else {
        tail =
          chunk.length >= 1024
            ? Buffer.from(chunk.subarray(-1024))
            : Buffer.concat([tail, chunk]).subarray(-1024);
        callback(null, chunk);
      }
    },
    flush(callback) {
      callback(
        inflated % 512 === 0 &&
          tail.length === 1024 &&
          tail.every((byte) => byte === 0)
          ? undefined
          : truncatedArchive(),
      );
    },
  });

  tar.on('entry', (header, stream, next) => {
    current = (async () => {
      processing.throwIfAborted();
      const directoryEntry = header.type === 'directory';
      const size = header.size ?? 0;
      if (
        (!directoryEntry && header.type !== 'file') ||
        !Number.isSafeInteger(size) ||
        size < 0 ||
        (directoryEntry && size !== 0)
      )
        throw unsafeArchive();

      const [archiveRoot, ...parts] = archivePath(header.name);
      if (prefix !== undefined && archiveRoot !== prefix) throw unsafeArchive();
      prefix ??= archiveRoot;
      if (!parts.length && !directoryEntry) throw unsafeArchive();

      for (let index = 1; index < parts.length; index++) {
        register(parts.slice(0, index).join('/'), true, false);
      }
      if (parts.length) register(parts.join('/'), directoryEntry, true);
      if (directoryEntry) {
        if (parts.length)
          await mkdir(join(directory, ...parts), {
            recursive: true,
            mode: 0o700,
          });
        for await (const chunk of stream) {
          if (!Buffer.isBuffer(chunk) || chunk.length) throw unsafeArchive();
        }
        return;
      }

      if (++fileCount > limits.files) {
        throw new ArchiveError(
          'ARCHIVE_FILE_LIMIT',
          'The source archive exceeds the configured file count limit.',
        );
      }
      extracted += size;
      if (extracted > limits.extractedBytes) throw extractionLimit();
      const destination = join(directory, ...parts);
      await mkdir(dirname(destination), {recursive: true, mode: 0o700});
      processing.throwIfAborted();
      await pipeline(
        Readable.from(stream, {objectMode: false}),
        createWriteStream(destination, {flags: 'wx', mode: 0o600}),
        {signal: processing},
      );
    })().then(
      () => next(),
      (error: unknown) => {
        entryError = error;
        tar.destroy(error instanceof Error ? error : unsafeArchive());
      },
    );
  });

  try {
    await pipeline(
      Readable.from(responseBody(response, limits.archiveBytes, processing), {
        objectMode: false,
      }),
      createGunzip(),
      meter,
      tar,
      {signal: processing},
    );
    if (!fileCount)
      throw new ArchiveError(
        'ARCHIVE_EMPTY',
        'The source archive contains no files.',
      );
  } catch (error) {
    signal.throwIfAborted();
    if (entryError instanceof ArchiveError) throw entryError;
    if (error instanceof ArchiveError) throw error;
    if (entryError) {
      throw new ArchiveError(
        'ARCHIVE_WRITE_FAILED',
        'RepoAtlas could not safely write the extracted repository.',
      );
    }
    throw truncatedArchive();
  } finally {
    controller.abort();
    await current;
  }
}
