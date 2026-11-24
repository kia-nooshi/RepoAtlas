import {posix} from 'node:path';

export function directoryOf(path: string): string {
  const directory = posix.dirname(path);
  return directory === '.' ? '' : directory;
}

export function within(path: string, directory: string): boolean {
  return (
    directory === '' || path === directory || path.startsWith(directory + '/')
  );
}

export function projectPath(base: string, value: string): string | undefined {
  if (
    !value ||
    value.includes('\\') ||
    /\p{Cc}/u.test(value) ||
    /^[a-z]:/i.test(value) ||
    posix.isAbsolute(value)
  ) {
    return undefined;
  }
  const path = posix.normalize(posix.join(base, value));
  if (path === '..' || path.startsWith('../')) {
    return undefined;
  }
  return path === '.' ? '' : path.replace(/\/$/, '');
}

export function ancestors(directory: string): string[] {
  const result = [directory];
  while (directory) {
    directory = directoryOf(directory);
    result.push(directory);
  }
  return result;
}

export function suspiciousValue(value: string): boolean {
  return (
    /-----BEGIN\b|\b(?:gh[pousr]_[a-z0-9]{20,}|github_pat_[a-z0-9_]{20,}|sk-[a-z0-9_-]{20,}|AKIA[A-Z0-9]{16})\b/i.test(
      value,
    ) ||
    /\beyJ[a-z0-9_-]+\.[a-z0-9_-]+\.[a-z0-9_-]+\b/i.test(value) ||
    /\b(?:password|secret|token|api[_ -]?key)\s*[:=]/i.test(value) ||
    /(?:[a-z][a-z0-9+.-]*:\/\/)[^/\s]*@/i.test(value)
  );
}

export function sensitivePath(path: string): boolean {
  return (
    path
      .split('/')
      .some(
        (part) =>
          /^(?:\.env(?:\.|$)|\.npmrc$|\.netrc$|\.aws$|\.ssh$|\.sfdx$|\.sf$|\.github-app$|(?:id_rsa|id_ed25519)(?:\.|$)|(?:credentials?|secrets?|auth)(?:[.-](?:local|config))?\.(?:json|ya?ml|toml|ini|txt)$)/i.test(
            part,
          ) || /\.(?:pem|key|p12|pfx|jks|keystore)$/i.test(part),
      ) || suspiciousValue(path)
  );
}

export function safeReference(name: string): boolean {
  return (
    name.length <= 240 &&
    /^[\p{L}\p{N}_@.$#/~-]+$/u.test(name) &&
    !name.startsWith('/') &&
    !sensitivePath(name)
  );
}

export function safeLabel(value: string): boolean {
  return (
    value.length <= 200 && !/\p{Cc}/u.test(value) && !suspiciousValue(value)
  );
}
