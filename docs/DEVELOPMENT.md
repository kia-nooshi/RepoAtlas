# Development

## Prerequisites

Use Node.js `>=24.22.3 <25` and pnpm `12.23.0`. The version pins live in `.nvmrc` and `package.json`. The workspace uses a project-local pnpm store. Install against the checked-in lockfile.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

## Local configuration

The defaults support a fresh checkout. For overrides, copy `.env.example` to `.env` and edit the file. The API and migration command read the root `.env`. Vite reads the API port from the same file for its loopback proxy. Exported environment variables take precedence.

| Variable                       | Default                   | Purpose                                                                              |
| ------------------------------ | ------------------------- | ------------------------------------------------------------------------------------ |
| `REPOATLAS_API_PORT`           | `8787`                    | Fastify port and Vite proxy destination                                              |
| `REPOATLAS_DATABASE_PATH`      | `./data/repoatlas.sqlite` | Absolute or workspace-relative SQLite path. Use `:memory:` for disposable runs       |
| `REPOATLAS_ARCHIVE_MAX_BYTES`  | `33554432` (32 MiB)       | Compressed archive size                                                              |
| `REPOATLAS_EXTRACT_MAX_BYTES`  | `134217728` (128 MiB)     | Total bytes in extracted files                                                       |
| `REPOATLAS_IMPORT_MAX_FILES`   | `15000`                   | Number of extracted regular files. The analyzer has its own source-file cap of 5,000 |
| `REPOATLAS_SCAN_TIMEOUT_MS`    | `120000`                  | Deadline for a single attempt from fetch through analysis                            |
| `REPOATLAS_WORKER_CONCURRENCY` | `2`                       | Simultaneous jobs per API process, with a supported range of 1–4                     |

The web server binds to port `5173` and Vite preview binds to port `4173`. Both use `127.0.0.1`. Restart the API and dashboard after configuration changes.

## Service and database commands

```sh
pnpm --filter @repoatlas/api dev
pnpm --filter @repoatlas/web dev
```

Run individual services in separate terminals. To exercise built output, run `pnpm build`, then launch the following commands in separate terminals:

```sh
pnpm --filter @repoatlas/api start
pnpm --filter @repoatlas/web preview
```

Libraries export source under the `development` condition and built JavaScript and declarations by default. Production builds run in workspace dependency order. The API uses Node's TypeScript stripping for development and compiled JavaScript for `start`.

The API applies migrations on startup. The same operation can run independently:

```sh
pnpm db:migrate
```

When changing the schema, edit `packages/database/src/schema.ts`, generate a migration, and review its SQL and metadata:

```sh
pnpm db:generate --name=describe_change
```

Commit both the SQL migration and its Drizzle metadata. For a clean verification database, use a new path under `data/` and apply migrations twice.

## Checks

```sh
pnpm build
pnpm lint
pnpm typecheck
pnpm format:check
pnpm test
export PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers"
pnpm exec playwright install chromium --only-shell
pnpm test:e2e
pnpm test:extension
```

Vitest uses Fastify injection, memory and temporary file-backed SQLite, in-memory GitHub responses, and synthetic TAR fixtures. Playwright starts the fixture-backed Fastify API and dashboard on test ports `18787` and `15173`. It exercises archive import, progress, overview, file inspection, impact, and cycle navigation without external requests. A second Chromium scenario exercises the bundled VS Code graph under a webview-style content security policy. React Testing Library and jsdom cover the dashboard views with synthetic snapshots. Use `pnpm format` to apply formatting.

## VS Code extension

Use desktop VS Code 1.105 or later. From the RepoAtlas source directory, install dependencies and build the extension.

```sh
pnpm install --frozen-lockfile
pnpm --filter repoatlas-vscode build
```

1. Open the RepoAtlas source directory in VS Code. In **Run and Debug**, select **Run RepoAtlas Extension**, then press **F5**.
2. In the Extension Development Host, open the directory you want to analyze, such as `fixtures/traditional` in the RepoAtlas checkout.
3. Open the **RepoAtlas** activity bar view. Run **RepoAtlas: Analyze Workspace** from the command palette or the sidebar.
4. Open a source file and run **RepoAtlas: Analyze Selected File** to see direct dependencies, reverse references, and additional files that could be affected by changes.
5. Run **RepoAtlas: Open Architecture Graph**. Select a graph node to open its source, or select an arrow between file nodes to see its source evidence. Use the path search to focus the graph on a file.

The desktop and Node-based remote extension hosts run the analysis locally to the workspace. Saved changes trigger a refresh after the first successful scan. Unsaved edits mark the existing results stale. They enter the analysis when you save them. The extension uses its own in-memory snapshots and requires no dashboard, API, account, or credentials.

Run `pnpm test:extension` to build the extension and launch its integration suite in an isolated official VS Code profile. The runner downloads VS Code 1.105.1 on its first run and caches it under `.vscode-test/`. A graphical desktop is required on macOS and Windows. On headless Linux, run the command under Xvfb. Set `REPOATLAS_VSCODE_EXECUTABLE` to the executable of an existing desktop VS Code build to skip the download. [VS Code extension testing](https://code.visualstudio.com/api/working-with-extensions/testing-extension)

## Chrome extension

Use desktop Google Chrome 116 or later. Install dependencies and build the unpacked extension from the repository root.

```sh
pnpm install --frozen-lockfile
pnpm --filter @repoatlas/chrome-extension build
pnpm --filter @repoatlas/chrome-extension validate
```

1. Open `chrome://extensions`, enable **Developer mode**, and choose **Load unpacked**. Select `apps/chrome-extension/dist`.
2. Open a public GitHub repository and click the RepoAtlas toolbar icon. The popup verifies public access, shows the metadata and selection, and can browse branches before pairing.
3. Open **Settings** in the extension. Copy the Chrome extension ID displayed there. Generate a pairing key with the command below and place the ID and key in your ignored root `.env`.
4. Start or restart `pnpm dev`. In extension settings, enter the same local pairing key and choose **Save settings**. Allow Chrome loopback access if your browser prompts for it. The defaults use port `8787` for the API and `5173` for the dashboard.
5. Return to GitHub, choose a branch or enter a 7–40 character hexadecimal commit SHA and select **Analyze Repository**. Open the side panel from the popup, from the RepoAtlas page button, or from Chrome’s side panel menu. The side panel shows progress, cancellation and saved analysis views.

```sh
openssl rand -hex 32
```

```dotenv
REPOATLAS_CHROME_EXTENSION_ID=<ID displayed in extension settings>
REPOATLAS_CHROME_PAIRING_KEY=<generated 64-character hexadecimal key>
```

Use IPv4 loopback HTTP origins in extension settings. The API starts with extension access disabled when both pairing variables are empty. If you reload the unpacked extension from a different directory and Chrome changes its ID, update the configuration and restart the API. The dashboard button opens the configured optional web UI. The API and worker alone are sufficient for analysis. On Linux, run inside a desktop Chrome session for interactive testing.

The manifest uses `storage` for settings and a session metadata cache, and `sidePanel` for the browser panel. GitHub page access is limited to `github.com`, anonymous metadata calls go to `api.github.com`, and the loopback connection uses origin-checked CORS without a manifest host grant. Public API quota is shared by IP and GitHub can add secondary limits. The UI displays the retry delay when GitHub reports one. The initial branch list is demand-loaded and paginated. If a branch with slashes is not yet listed, enter its exact name or browse to it. Scan limits are the local API settings above. Refresh the unpacked extension from `chrome://extensions` after rebuilding. [GitHub REST rate limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api)

Run the packaged extension browser test with full Playwright Chromium.

```sh
export PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers"
pnpm exec playwright install chromium
pnpm test:chrome
```

The test uses an isolated profile, mocked GitHub requests, a synthetic source archive and a temporary loopback API. [Playwright extension testing](https://playwright.dev/docs/chrome-extensions)

## Dependency references

Direct versions were checked against the official npm registry, engines, peers, and package documentation. TypeScript stays on the 6.0 line to match the typescript-eslint compatibility range. See [TypeScript 6.0](https://www.typescriptlang.org/docs/handbook/release-notes/typescript-6-0.html), [typescript-eslint support](https://typescript-eslint.io/users/dependency-versions/), and [ESLint release support](https://eslint.org/version-support/).

- Frontend and graph. [React releases](https://react.dev/versions), [Vite requirements](https://v8.vite.dev/guide/), [Cytoscape.js](https://js.cytoscape.org/), [Tailwind Vite integration](https://tailwindcss.com/docs/installation/using-vite), [shadcn/ui manual setup](https://ui.shadcn.com/docs/installation/manual)
- API and persistence. [Fastify 5](https://fastify.dev/docs/latest/Guides/Migration-Guide-V5/), [Drizzle SQLite](https://orm.drizzle.team/docs/sqlite/get-started-sqlite), [Drizzle migration generation](https://orm.drizzle.team/docs/drizzle-kit-generate)
- Compatibility and verification. [pnpm workspaces](https://pnpm.io/workspaces/), [Vitest](https://vitest.dev/guide/), [Playwright browsers](https://playwright.dev/docs/browsers), [Prettier options](https://prettier.io/docs/options), [VS Code manifests](https://code.visualstudio.com/api/references/extension-manifest)
