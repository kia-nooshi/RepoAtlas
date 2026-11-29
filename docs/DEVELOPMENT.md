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
```

Vitest uses Fastify injection, memory and temporary file-backed SQLite, in-memory GitHub responses, and synthetic TAR fixtures. Playwright starts the fixture-backed Fastify API and dashboard on test ports `18787` and `15173`. It exercises archive import, progress, overview, file inspection, impact, and cycle navigation without external requests. React Testing Library and jsdom cover the views with synthetic snapshots. Use `pnpm format` to apply formatting.

## VS Code extension

Run `pnpm --filter repoatlas-vscode build` and select **Run RepoAtlas Extension** in the Run and Debug panel. In the Extension Development Host, open the command palette and run **RepoAtlas: Show Status**. No API server is needed for this command.

## Dependency references

Direct versions were checked against the official npm registry, engines, peers, and package documentation. TypeScript stays on the 6.0 line to match the typescript-eslint compatibility range. See [TypeScript 6.0](https://www.typescriptlang.org/docs/handbook/release-notes/typescript-6-0.html), [typescript-eslint support](https://typescript-eslint.io/users/dependency-versions/), and [ESLint release support](https://eslint.org/version-support/).

- Frontend and graph. [React releases](https://react.dev/versions), [Vite requirements](https://v8.vite.dev/guide/), [Cytoscape.js](https://js.cytoscape.org/), [Tailwind Vite integration](https://tailwindcss.com/docs/installation/using-vite), [shadcn/ui manual setup](https://ui.shadcn.com/docs/installation/manual)
- API and persistence. [Fastify 5](https://fastify.dev/docs/latest/Guides/Migration-Guide-V5/), [Drizzle SQLite](https://orm.drizzle.team/docs/sqlite/get-started-sqlite), [Drizzle migration generation](https://orm.drizzle.team/docs/drizzle-kit-generate)
- Compatibility and verification. [pnpm workspaces](https://pnpm.io/workspaces/), [Vitest](https://vitest.dev/guide/), [Playwright browsers](https://playwright.dev/docs/browsers), [Prettier options](https://prettier.io/docs/options), [VS Code manifests](https://code.visualstudio.com/api/references/extension-manifest)
