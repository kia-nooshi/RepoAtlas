# RepoAtlas handoff

Last updated November 29, 2026. Native VS Code extension milestone.

## Delivered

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

## Verification and next step

All 11 workspaces built. Lint, typecheck, formatting, 70 Vitest tests, and five Chromium tests passed. The official VS Code 1.105.1 Extension Development Host suite passed on macOS ARM64. It verifies command registration, four-language fixture analysis, graph webview startup, source and edge navigation, invalid requests, refresh after save, and a synthetic virtual filesystem that reports symbolic links. The Chromium extension graph scenario verifies rendering under a nonce-based content security policy and navigation messages. Browser-only VS Code and other desktop platforms were outside the tested configuration.

Automated tests use synthetic TAR files and mocked GitHub HTTP responses. They cover input validation, missing repositories, rate-limit backoff, unsafe archives, truncation and limits, restart recovery, cancellation, unexpected analyzer errors, snapshot reuse, stored graphs, and SSE replay. See `apps/api/test/imports.test.ts` and `tests/e2e/import.spec.ts` for the end-to-end contracts.

A live smoke test from the public import milestone imported `expressjs/express` at commit `43fca52d28a422c8be48fd489cbd4f2d6152bab6`. It recorded all six job phases, stored 142 files and 405 relationships, removed the temporary checkout, and reused the snapshot on a repeated request.

Next, let the dashboard analyze an explicitly authorized local checkout through the existing queue. The analysis views can use the same persisted snapshot format. Keep public and private GitHub access distinct. Private access and full Salesforce semantics remain in the roadmap.
