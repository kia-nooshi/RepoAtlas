# RepoAtlas repository instructions

## Product vision

Build a local-first, multi-language codebase intelligence platform serving an interactive web dashboard, a native VS Code extension, and a Chrome extension for public GitHub pages. Support local repositories and anonymous public GitHub imports. The analysis roadmap includes TypeScript, JavaScript, Python, C, and additional languages, with file-level dependencies, cycles, change impact, and Git revision and architecture comparisons. Keep the engine reusable by a future CLI and developer API. All analysis must work without AI models, embeddings, or paid APIs.

## Architecture

- Use the pnpm TypeScript monorepo. Shared packages provide typed contracts, and applications compose them through workspace dependencies.
- Keep `packages/core` independent of HTTP, React, VS Code, database libraries, and GitHub. Define domain types and persistence ports there.
- Put language-specific static analysis in `packages/analyzers` and file dependency models and algorithms in `packages/graph`. Plan TypeScript compiler APIs for JS/TS and language-specific parsers for Python and C.
- Implement persistence adapters and migrations in `packages/database`. Keep SQLite and Drizzle types inside that package so a PostgreSQL adapter can satisfy the same core ports.
- Keep shared HTTP contracts in `packages/shared`, reusable React components in `packages/ui`, and GitHub integration in `packages/github`.
- Use React, Vite, and Cytoscape.js in the dashboard, Fastify in the API, and a local worker for future analysis jobs. Keep the native VS Code extension capable of using the same core locally. Use Manifest V3 for Chrome and pair it explicitly to the local worker API for scans.
- Check [the roadmap](docs/ROADMAP.md) before expanding milestone scope, and update the handoff when implementation or verification changes.

## Coding conventions

- Use strict TypeScript, explicit interfaces at boundaries, typed error payloads, and structured logs. Handle exceptions or propagate them with context.
- Keep parentheses around arrow-function parameters and omit interior spaces inside object braces as configured by Prettier.
- Follow the existing package boundaries and minimize dependencies. Verify dependency compatibility with official documentation and commit applicable lockfile changes.
- Write source paths relative to the repository being analyzed when representing graph nodes. Keep host-specific path handling at the input boundary.

## Testing

- Run `pnpm build`, `pnpm lint`, `pnpm typecheck`, `pnpm format:check`, `pnpm test`, and `pnpm test:e2e` before calling a milestone verified.
- Use Vitest and small deterministic fixtures for analyzers, graph algorithms, API contracts, and database behavior. Use Playwright for browser workflows against local services. Run `pnpm test:chrome` for Chrome changes. The suite loads the unpacked Manifest V3 build in full Chromium.
- Test migrations against a clean database and check repeated application when changing storage. Report any checks that could not run.

## Security and workspace boundaries

- Treat repository contents as untrusted data. Never execute their scripts, hooks, builds, package installs, compiler plugins, macros, or binaries to analyze them.
- Keep future scanning and importing within explicitly selected roots, validate symlinks and paths, and bound repository size and analysis work.
- Keep pairing keys and private source out of source control and logs. Keep GitHub requests anonymous. Restrict Chrome API access to a configured extension ID, a local pairing key, and public import routes.
- Bind development services to loopback. Keep processing local by default and require explicit action before transferring any repository data.
- Operate within the current workspace unless the user explicitly approves changes elsewhere. Publishing code and creating remote repositories require explicit authorization.
