import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {URL} from 'node:url';

const dist = new URL('../dist/', import.meta.url);
const manifest = JSON.parse(
  await readFile(new URL('manifest.json', dist), 'utf8'),
);

assert.equal(manifest.manifest_version, 3);
assert.deepEqual(manifest.permissions, ['storage', 'sidePanel']);
assert.deepEqual(manifest.host_permissions, [
  'https://github.com/*',
  'https://api.github.com/*',
]);
assert.equal(manifest.optional_host_permissions, undefined);
assert.equal(manifest.externally_connectable, undefined);
assert.equal(manifest.web_accessible_resources, undefined);
assert.equal(manifest.content_scripts.length, 1);
assert.deepEqual(manifest.content_scripts[0].matches, [
  'https://github.com/*/*',
]);
assert.match(
  manifest.content_security_policy.extension_pages,
  /script-src 'self';/,
);
assert.match(
  manifest.content_security_policy.extension_pages,
  /object-src 'none';/,
);

const pages = [
  manifest.action.default_popup,
  manifest.side_panel.default_path,
  manifest.options_ui.page,
];
const assets = [
  manifest.background.service_worker,
  ...Object.values(manifest.icons),
  ...manifest.content_scripts[0].js,
  ...manifest.content_scripts[0].css,
];
for (const path of [...pages, ...assets]) {
  assert.match(path, /^[a-z0-9._-]+$/i);
  const contents = await readFile(new URL(path, dist));
  assert(contents.length > 0, path);
}
for (const path of pages) {
  const html = await readFile(new URL(path, dist), 'utf8');
  const scripts = [
    ...html.matchAll(/<script\b[^>]*src="([^"]+)"[^>]*>\s*<\/script>/g),
  ];
  assert.equal(scripts.length, 1, path);
  assert.match(scripts[0][1], /^\.\/assets\/[a-z\d._-]+\.js$/i);
  await readFile(new URL(scripts[0][1], dist));
}
