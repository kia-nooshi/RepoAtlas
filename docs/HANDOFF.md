# RepoAtlas handoff

Last updated November 29, 2026. Chrome extension milestone for public GitHub repositories.

## Delivered

- [Chrome extension](../apps/chrome-extension/public/manifest.json) ships a Manifest V3 popup, side panel, options page, GitHub page control and event-driven service worker. Standalone features include public repository metadata, branch discovery, URL context and dashboard handoff. Scans use the paired loopback API.
- The browser and dashboard share job progress, overview and Explorer views, file and declaration inspection, dependency paths and architecture findings. Both use the existing GitHub archive importer, Node analyzer, job queue, normalized graph and SQLite snapshots. An exact SHA link opens a matching stored analysis in the dashboard.
- The API validates the configured Chrome extension origin and pairing key, restricts extension requests to public import and snapshot routes, and accepts the standard CORS preflight for those routes. Settings store the local pairing key in trusted extension contexts. GitHub remains anonymous.

- [GitHub adapter](../packages/github/src/index.ts) validates repository URLs, resolves the public default branch and SHA, and streams a pinned archive from GitHub. It uses `tar-stream` 3.3.0 to parse TAR entries. RepoAtlas performs the controlled filesystem writes.
- [Worker](../apps/worker/src/processor.ts) claims durable jobs, limits concurrency, cancels or times out work, and invokes the shared engine in a worker thread. A first expired lease retries, a second interruption fails, and stale tokens cannot commit.
- [SQLite queue](../packages/database/src/jobs.ts) and [catalog](../packages/database/src/catalog.ts) persist jobs, SSE events, snapshots, normalized graph rows, and findings. Migration `0001_public_github_imports.sql` extends the foundation schema while preserving legacy records.
- [Import dashboard](../apps/web/src/ImportWorkspace.tsx) checks public URLs, shows the selected branch and SHA, displays live progress and failures, supports cancellation, and opens saved analyses.
- The dashboard now has a repository library, persisted overview, Cytoscape architecture explorer, source-linked file inspector, reverse impact view, and grouped health findings. Tailwind theme tokens and shadcn-style Radix components live in the web and UI workspaces.
- [VS Code extension](../apps/vscode/src/extension.ts) discovers workspace folders, shows status and diagnostics in the activity bar, inspects dependencies and potential dependents, and opens source and dependency evidence from its architecture graph. Open a local folder to analyze it with no server or account.
- The extension and dashboard share the explorer model and Cytoscape renderer in `packages/ui`. The extension bundles the core engine and the Python and C WASM parsers into its worker. The native host uses workspace URIs for source navigation and the core reader interface for virtual providers.
- Saved file changes refresh extension snapshots. Unchanged files reuse parse results and resolution runs against the current inventory. Unsaved edits mark results stale. The workspace snapshots and the current folder’s parse cache are in memory.
- The shared engine and development CLI support local TypeScript, JavaScript, Python, C, and Salesforce analysis.

## Local operation

The workspace uses Node.js 24.22.3 and pnpm 12.23.0 under the ignored `.tooling/` directory on macOS ARM64. The default shell Node.js is 18.17.0. RepoAtlas has its own Git root.

```sh
export PATH="$PWD/.tooling/node_modules/.bin:$PATH"
pnpm install --frozen-lockfile
pnpm dev
```

Open `http://127.0.0.1:5173`. The API runs the local worker and applies database migrations before serving requests. It stores jobs and analysis snapshots under `data/` by default. Working copies use a directory next to the configured database and are cleaned up when the job exits or its lease is recovered. See [Development](DEVELOPMENT.md) for limits and [Architecture](ARCHITECTURE.md) for endpoints and recovery behavior.

For VS Code, build with `pnpm --filter repoatlas-vscode build`, launch **Run RepoAtlas Extension** in Run and Debug, and open a target folder in the Extension Development Host. See [the extension workflow](DEVELOPMENT.md#vs-code-extension) for commands and test setup.

For Chrome, build with `pnpm --filter @repoatlas/chrome-extension build` and load `apps/chrome-extension/dist` from `chrome://extensions`. Set `REPOATLAS_CHROME_EXTENSION_ID` and `REPOATLAS_CHROME_PAIRING_KEY` in the ignored API environment and save the same key in extension settings. See [Chrome setup](DEVELOPMENT.md#chrome-extension).

## Verification and next step

The Chrome GitHub client now binds the browser's native fetch to its global object. Playwright intercepts GitHub requests at the network layer so the unpacked extension exercises native fetch. A live Chromium smoke test also loaded public metadata and the `main` branch for `multica-ai/andrej-karpathy-skills`.

The Chrome milestone built all 12 workspaces. Lint, typecheck, formatting, 82 Vitest tests, five dashboard and webview Chromium tests, and the official VS Code 1.105.1 suite passed on macOS ARM64. The unpacked Manifest V3 build passed validation and ran in Chromium 159. Its browser test verifies declared permissions, the GitHub page control and native side-panel event, popup metadata and branch selection, pairing with an isolated loopback API, cancellation, an exact-commit scan, graph and impact inspection, source navigation, dashboard handoff, snapshot reuse, and error states for private, missing, rate-limited and truncated-archive fixtures. The suite exercises the popup content in an extension tab. Toolbar popup placement and Chrome 116 compatibility were outside this run.

The VS Code milestone built all 11 then-existing workspaces and passed lint, typecheck, formatting, 70 Vitest tests, and five Chromium tests. The official VS Code 1.105.1 Extension Development Host suite passed on macOS ARM64. It verifies command registration, four-language fixture analysis, graph webview startup, source and edge navigation, invalid requests, refresh after save, and a synthetic virtual filesystem that reports symbolic links. The Chromium extension graph scenario verifies rendering under a nonce-based content security policy and navigation messages. Browser-only VS Code and other desktop platforms were outside the tested configuration.

Automated tests use synthetic TAR files and mocked GitHub HTTP responses. They cover input validation, missing repositories, rate-limit backoff, unsafe archives, truncation and limits, restart recovery, cancellation, unexpected analyzer errors, snapshot reuse, stored graphs, and SSE replay. See `apps/api/test/imports.test.ts` and `tests/e2e/import.spec.ts` for the end-to-end contracts.

A live smoke test from the public import milestone imported `expressjs/express` at commit `43fca52d28a422c8be48fd489cbd4f2d6152bab6`. It recorded all six job phases, stored 142 files and 405 relationships, removed the temporary checkout, and reused the snapshot on a repeated request.

Next, let the dashboard analyze an explicitly authorized local checkout through the existing queue. The analysis views can use the same persisted snapshot format. The active roadmap now prioritizes public GitHub through Chrome. Further Salesforce semantics remain planned.
