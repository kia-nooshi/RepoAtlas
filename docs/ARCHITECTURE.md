# Architecture

## Workspaces

| Workspace               | Role                                    | Current implementation                                                                             |
| ----------------------- | --------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `apps/web`              | React and Vite dashboard                | Repository library, overview, focused Cytoscape explorer, file inspector, change impact and health |
| `apps/api`              | Fastify HTTP surface                    | Repository resolution, job commands and SSE, analysis catalog and health                           |
| `apps/worker`           | Background analysis host                | Bounded job processing, lease recovery, cancellable analysis threads                               |
| `apps/vscode`           | Native VS Code extension                | Local workspace analysis, native sidebar, interactive graph and source navigation                  |
| `apps/chrome-extension` | Chrome extension for public GitHub      | Repository context, anonymous metadata, paired local scans and shared analysis views               |
| `packages/core`         | Domain ports and analysis orchestration | Bounded discovery, analysis pipeline, development CLI                                              |
| `packages/analyzers`    | Static parsing and resolution adapters  | JS/TS, Python, C, Apex, Salesforce XML and project classification                                  |
| `packages/graph`        | Shared dependency graph                 | File and entity model, queries, strongly connected components, JSON serialization                  |
| `packages/database`     | Local persistence                       | SQLite migrations, durable job events, snapshots and normalized graph tables                       |
| `packages/shared`       | HTTP contracts                          | Health route, payload, and runtime validation                                                      |
| `packages/ui`           | Reusable React components               | Accessible primitives, explorer model and Cytoscape renderer                                       |
| `packages/github`       | Public GitHub import                    | Strict URL validation, commit resolution and bounded extraction                                    |

Vite forwards `/api` traffic to Fastify on loopback. The API migrates SQLite before accepting connections and closes it on shutdown. The dashboard opens persisted analysis graphs. The development CLI continues to analyze local directories directly.

The asynchronous `AnalysisStore` port uses plain domain records. SQLite fulfills it through Drizzle, and a future PostgreSQL adapter can implement the same port. The schema holds repositories and analysis snapshots. A nullable revision represents a working tree.

## Public GitHub import pipeline

1. The dashboard checks a public GitHub repository URL. The API validates owner and repository names, reads public metadata and resolves the default branch, an explicit branch, or a commit, and returns the exact commit SHA with a temporary selection ID. Selections expire after ten minutes or on API restart.
2. Starting an analysis persists the repository, selected commit, analyzer version, and queued job in SQLite. A completed snapshot or pending job for the same repository, SHA, and analyzer version is reused.
3. The worker claims jobs with a lease and fetches a TAR archive pinned to the selected SHA. Requests use `api.github.com` and accept one validated redirect to the matching repository and SHA on `codeload.github.com`. GitHub rate-limit responses include a retry delay.
4. Extraction uses a fresh private directory next to the database. A streaming reader bounds compressed bytes, decompressed bytes, file counts, and paths. It rejects links, special files, traversal, duplicate entries, and case or Unicode path collisions. Imported files have no executable permissions.
5. A terminable worker thread runs the shared analyzer. The queue records `queued → fetching → parsing → resolving → analyzing → completed`, with `failed` and `cancelled` as terminal outcomes. The scan deadline covers fetch, extraction, and analysis.
6. The worker cleans up the checkout. SQLite commits the completed job, snapshot, normalized files, entities, edges, diagnostics, and cycle findings in one transaction. The dashboard requests an overview first and loads the full stored graph when opening an exploration view.

The API runs the local supervisor and worker threads in one process. The worker uses the `AnalysisJobQueue` port, so a distributed queue can replace SQLite-backed scheduling without changing the analyzer. The durable lease is renewed during a scan. A graceful shutdown aborts work, cleans up its directories, and releases interrupted jobs. After a crash, an expired lease requeues the first attempt. A second interruption ends in `WORKER_INTERRUPTED`. Lease tokens prevent an earlier attempt from committing. The worker sweeps abandoned claim directories after recovery. Cancellation records the terminal state before signalling the running attempt and revokes its right to commit.

### API

| Method and path                                                    | Purpose                                                                                |
| ------------------------------------------------------------------ | -------------------------------------------------------------------------------------- |
| `POST /api/repositories/resolve`                                   | Accepts `{url, ref?}` and returns public metadata, the selected SHA, and `selectionId` |
| `POST /api/analyses`                                               | Accepts `{selectionId}` and returns a queued or reused job                             |
| `GET /api/repositories/github-analysis`                            | Reads stored status and snapshot for a public GitHub URL and optional exact `revision` |
| `GET /api/repositories` and `GET /api/repositories/:id`            | List repositories with latest job and snapshot summaries, or open a specific record    |
| `GET /api/repositories/:id/analyses` and `GET /api/analyses`       | List stored analyses                                                                   |
| `GET /api/analyses/:id`                                            | Read commit metadata, dependency and language counts, duration and a cycle preview     |
| `GET /api/analyses/:id/graph` and `GET /api/analyses/:id/findings` | Read normalized graph data, cycles, and diagnostics                                    |
| `GET /api/jobs` and `GET /api/jobs/:id`                            | Read recent jobs or current job state                                                  |
| `GET /api/jobs/:id/events`                                         | Stream recorded job updates with Server-Sent Events and replay from `Last-Event-ID`    |
| `POST /api/jobs/:id/cancel`                                        | Cancel a queued or running job                                                         |

List endpoints return up to 100 records. State updates and history are persisted. Inspection selections and transient rate-limit backoff live in the API process. The import API accepts loopback hosts and guards browser mutations against cross-site requests. GitHub requests use anonymous public access.

[GitHub repository archives](https://docs.github.com/en/rest/repos/contents#download-a-repository-archive-tar) · [GitHub branch API](https://docs.github.com/en/rest/branches/branches#get-a-branch) · [GitHub rate limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api) · [Node worker threads](https://nodejs.org/docs/latest-v24.x/api/worker_threads.html)

## Dashboard data and rendering

The repository library uses the latest job and latest completed snapshot for each repository. The overview endpoint counts analyzed files by language and dependency-category relationships in SQLite. Duration is the elapsed time from the successful attempt’s recorded fetching event to snapshot completion. Missing historical timing is displayed as unavailable. These fields are additive and computed from existing persisted data.

Graph and findings requests are deferred until a view needs them. The client builds adjacency, search and directory indexes once per loaded snapshot. The default Cytoscape scene shows up to 24 collapsed directory groups. Expanding groups and increasing the node budget progressively adds files. The explorer and impact views cap the canvas at 180 nodes and 420 links. Search, findings and the file inspector still address the full snapshot. Focus mode shows one to three graph hops and the cycle view shows a recorded strongly connected component. The change-impact view follows all reverse file dependencies, grouping direct and indirect dependents before laying out the capped graph.

A source link uses the recorded file path, commit SHA, and, when available, the line from the analysis edge. The importer’s temporary checkout can be removed after analysis because the inspector reads persisted evidence. Browser history and query parameters preserve the active snapshot, view, file, and cycle. The regular dashboard displays imported analyses from SQLite. Browser and component tests use identified synthetic fixture repositories.

## Chrome extension

The Manifest V3 popup and side panel derive repository context from the active GitHub tab. The URL parser recognizes repository roots, branch listings, commit history, commit pages and `tree` and `blob` paths. For slash-containing branch names, the parser uses the longest known branch prefix. The branch picker can discover additional names. The page control responds to GitHub navigation and sends validated interaction messages to the service worker. It skips pages that explicitly identify themselves as private. Anonymous API access confirms public availability before the popup or panel enables analysis. [Chrome Side Panel API](https://developer.chrome.com/docs/extensions/reference/api/sidePanel)

Metadata and paginated branch discovery work directly in the extension. The GitHub client omits credentials, validates public visibility, and bounds and validates metadata responses. Chrome performs scans through the paired loopback API. The existing job queue, archive extractor, Node worker threads, parser assets and SQLite remain the execution and persistence boundary. Closing an extension view or suspending the service worker leaves the backend job running. Open views poll targeted job state and fetch overview, graph and findings data as needed. The Chrome content script and service worker carry no source or graph payloads. [Manifest V3 service worker lifecycle](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle)

The API accepts the configured `chrome-extension://` origin and requires its pairing key in a request header. Explicit CORS preflights allow the configured origin and supported headers and methods. Extension routes are scoped to public GitHub import, job and snapshot data. The API stays bound to loopback and checks the Host header. Loopback requests use standard CORS from extension pages so the browser supplies the extension origin. The manifest grants host access only to GitHub and its public API. The extension CSP restricts executable code to bundled files and connections to GitHub's API and IPv4 loopback. [Chrome cross-origin requests](https://developer.chrome.com/docs/extensions/develop/concepts/network-requests) · [Chrome extension CSP](https://developer.chrome.com/docs/extensions/reference/manifest/content-security-policy)

The side panel and dashboard share the graph renderer, explorer, file inspector, impact and health panels, and job progress UI. Source links pin the snapshot commit. **Open Full Dashboard** passes a public repository URL and selected ref or exact SHA. The dashboard opens an existing snapshot for an exact match, or prefills the public import form for that selection. The Chrome profile stores connection settings and one public repository metadata entry for up to a minute in session storage. The settings page clears the extension metadata cache. SQLite remains the source of truth for saved analyses.

## Native VS Code extension

The workspace extension host tracks each VS Code workspace folder independently. An explicitly selected file-system folder uses the core scanner and its canonical-path and file-identity checks. Other supported providers use the core discovery reader interface with `workspace.fs`, workspace-relative URIs, reported link types, and size and modification checks. Relative C compilation paths work on virtual providers. Absolute C compilation hints need a physical workspace root. Browser-only VS Code has no Node worker host for this extension.

A single worker thread runs parsing and resolution. The extension debounces filesystem notifications and tracks edits during each scan. A refresh discovers the saved working tree again, reuses bounded parse results when file content and classification are unchanged, and rebuilds resolution and adjacency indexes against the latest inventory and configuration. The cache is held for the most recently analyzed folder. Results remain in memory and the sidebar marks old results stale during refreshes or while workspace edits are unsaved. Diagnostics and relationship statuses come from the shared engine and follow the language limitations below.

The graph webview bundles the same Cytoscape renderer, explorer model, and UI controls as the dashboard. Its asset access is restricted to the graph bundle. A nonce authorizes the script and the content security policy blocks network and inline content. Workspace and graph text render as React text. The host validates message shapes, checks the snapshot revision and IDs, and verifies workspace paths and file types before opening source. Dependency evidence points to the recorded source location. Reverse dependencies show potential impact based on resolved or inferred file edges. [VS Code webview security](https://code.visualstudio.com/api/extension-guides/webview#security) · [VS Code virtual workspaces](https://code.visualstudio.com/api/extension-guides/virtual-workspaces)

## Local analysis pipeline

```mermaid
flowchart LR
  CLI["Development CLI"] --> Core["Core analysis"]
  Core --> Scan["Bounded discovery"]
  Scan --> Adapters["Static parser passes"]
  Adapters --> Resolve["Repository-local resolution"]
  Resolve --> Graph["Normalized dependency graph"]
  Graph --> Queries["Queries and canonical JSON"]
  Database["Drizzle / SQLite adapter"] --> Store["Core persistence port"]
```

`analyzeRepository(root, options?)` in `@repoatlas/core` scans the selected directory and classifies supported files using their relative paths and project configuration. Parser passes produce declarations, reference candidates, and diagnostics. Resolution uses a scanned file inventory and declaration indexes. The coordinator builds a single graph from those results. Compatible passes can analyze the same file. A LWC TypeScript file has one file node, TypeScript declarations and imports, and Salesforce bundle membership.

The schema-versioned graph has files, module and symbol entities, metadata components, edges, and diagnostics. File IDs are repository-relative paths. Dependency edges point from the importing file to the target file and may carry a target entity ID. References without a target file point to a module entity. Source locations use one-based lines and columns. Statuses describe evidence:

| Status       | Meaning                                                                                                                                       |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `resolved`   | A unique inspected file or declared entity matched the reference                                                                              |
| `inferred`   | A local match depends on a supported heuristic, such as a CommonJS call, Python `src/` layout, conditional C include, or Apex static receiver |
| `external`   | A module or platform reference is outside the repository resolution model                                                                     |
| `unresolved` | Local evidence is missing or ambiguous                                                                                                        |

`DependencyQueries` supports direct and reverse lookups, transitive dependencies and dependents, and iterative strongly connected components. Cycles include self-edges. Transitive results omit the starting file. Queries consider local resolved and inferred file dependencies. Ownership edges, external references, and unresolved references stay available in the graph and are excluded from traversal. `serializeGraph` orders nodes, edges, diagnostics, and object keys deterministically.

## Programming languages

| Language   | Files                         | Extraction and resolution                                                                                                                                           |
| ---------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TypeScript | `.ts`, `.tsx`, `.mts`, `.cts` | TypeScript compiler AST, imports, re-exports, type imports, literal dynamic imports, CommonJS imports and selected top-level declarations                           |
| JavaScript | `.js`, `.jsx`, `.mjs`, `.cjs` | Same compiler parser, including JSX and literal `require` candidates                                                                                                |
| Python     | `.py`, `.pyi`                 | Tree-sitter imports and top-level declarations. Absolute, relative, and aliased imports, root and `src/` layouts, packages, namespace-package candidates, and stubs |
| C          | `.c`, `.h`                    | Tree-sitter includes, functions, and type declarations. Quoted local headers and repository-only `-iquote`, `-I`, and `-isystem` search paths                       |

TS/JS resolution uses the compiler’s module resolver against a virtual repository. The nearest `tsconfig.json` or `jsconfig.json` can provide `paths`, `baseUrl`, and local inherited configuration. Bare package imports with no local match are external. Computed imports produce diagnostics. Python resolves against the scanned inventory and treats known standard-library imports as external. It does not evaluate package code, installed environments, or dynamic exports. C reads `compile_commands.json` when present, including under `build/`, and reads argument arrays or simple quoted command strings as data. It does not preprocess conditions or macros, resolve system headers, or propagate per-translation-unit include paths through headers.

The adapters use [TypeScript compiler APIs](https://github.com/microsoft/TypeScript/wiki/Using-the-Compiler-API), official [C](https://github.com/tree-sitter/tree-sitter-c) and [Python](https://github.com/tree-sitter/tree-sitter-python) Tree-sitter WASM grammars and the [Tree-sitter WebAssembly runtime](https://github.com/tree-sitter/tree-sitter/tree/master/lib/binding_web). The C argument subset follows the [Clang compilation database format](https://clang.llvm.org/docs/JSONCompilationDatabase.html).

## Salesforce discovery and analysis

Discovery reads all valid package directories in `sfdx-project.json` and retains project and namespace context. It recognizes Metadata API exports with a Salesforce `package.xml` alongside type folders and source-format `main/default` layouts. LWC and Aura classification also checks bundle structure. Ordinary JavaScript, HTML, CSS, and XML gain Salesforce classification only when supported path and naming evidence is present.

| Family             | Files recognized                                                                                                                                                                                                                                                             | Relationships extracted                                                                                                                                                                        |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Apex               | `.cls`, `.cls-meta.xml`, `.trigger`, `.trigger-meta.xml`                                                                                                                                                                                                                     | Class, interface, enum, and trigger declarations, inheritance and implementation, local types and constructor references, conservative static receiver matches, trigger target objects         |
| LWC                | Bundle `.js`, `.ts`, `.html`, `.css`, `.svg`, `.js-meta.xml`                                                                                                                                                                                                                 | Bundle membership and descriptors, standard JS/TS imports, `c/` component imports, `@salesforce/apex`, `@salesforce/schema`, and `@salesforce/label` references. Platform modules are external |
| Aura               | Bundle `.cmp`, `.app`, `.evt`, `.intf`, `.js`, `.css`                                                                                                                                                                                                                        | Bundle membership and ordinary imports in JS, when present                                                                                                                                     |
| Visualforce        | `.page`, `.page-meta.xml`, `.component`, `.component-meta.xml`                                                                                                                                                                                                               | Companion descriptor ownership                                                                                                                                                                 |
| Flows              | `.flow-meta.xml` and legacy `.flow`                                                                                                                                                                                                                                          | API names, labels, process types, trigger objects, directly declared subflows, Apex actions, and supported record and variable object references                                               |
| Objects and fields | `.object-meta.xml`, `.field-meta.xml`, and legacy `.object`                                                                                                                                                                                                                  | Object and field API names, namespaces, field ownership, and local schema lookup targets                                                                                                       |
| Other metadata     | `.permissionset-meta.xml`, `.profile-meta.xml`, `.layout-meta.xml`, `.flexipage-meta.xml`, `.recordType-meta.xml`, `.validationRule-meta.xml`, `.labels-meta.xml`, `.resource-meta.xml`, `.report-meta.xml`, `.dashboard-meta.xml`, and other typed `*-meta.xml` descriptors | Inventory, metadata type, and inferred component identity from file naming. Custom label names are indexed. Object-scoped record types and validation rules have ownership links               |

Cross-package Salesforce lookup uses the discovered project scope. A namespace or complete API name is preserved in graph identities and relevant attributes. Managed-package Apex and label imports use external status when no corresponding local declaration exists. Apex imports and Flow action references point to classes when available, with method names retained as reference text. They have no method-signature verification. Schema relationship paths can remain unresolved when no exact field exists. Aura and Visualforce markup, dynamic Apex dispatch, SOQL, formulas, effective permissions, and full Flow execution semantics are outside this milestone.

Apex is parsed with [Apex Dev Tools](https://github.com/apex-dev-tools/apex-parser). Salesforce documents the supported [LWC module syntax](https://developer.salesforce.com/docs/platform/lwc/guide/reference-salesforce-modules.html) and [Flow metadata fields](https://developer.salesforce.com/docs/platform/api-metadata/references/meta-types/metadata-flow.html).

## Security and development CLI

Discovery canonicalizes the explicitly selected root and skips repository-internal symlinks and suspicious credential paths. It checks canonical paths and file identity around reads, skips hard-linked and nonregular files, and limits UTF-8 input by entries, depth, file count, and bytes. The defaults are 50,000 directory entries, 64 directory levels, 5,000 source files, 512 KiB per file, and 48 MiB per repository. Adapter output is capped at 1,000 entries per output type and pass and 50,000 declared entities and reference candidates per repository. XML rejects document type declarations, uses no external entity resolver, and bounds nesting and element count. Graph output contains selected names, locations, and diagnostic codes. Source text, raw configuration, and custom label values are kept out of the export. Flow labels are included subject to credential-pattern filtering.

No repository code, project-defined build command, or compiler plugin is executed. Analysis uses no Salesforce connection or authentication.

```sh
mkdir -p data
pnpm --silent analyze fixtures/traditional > data/traditional.graph.json
pnpm --silent analyze fixtures/salesforce > data/salesforce.graph.json
pnpm --silent analyze fixtures/mixed > data/mixed.graph.json
```

The command writes JSON to stdout and a summary to stderr. Recoverable syntax, XML, and resolution problems are captured in the graph. Invalid CLI usage exits with code 2, and a failed repository open or fatal analysis exits with code 1.
