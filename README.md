# RepoAtlas

RepoAtlas is an open-source, local-first developer tool for understanding codebases. It uses static analysis and requires no AI models, embeddings, accounts, or paid APIs.

Import a public GitHub repository to view its file dependencies, cycles, and analysis findings. RepoAtlas pins the default branch commit and saves the analysis locally. The CLI can analyze local TypeScript, JavaScript, Python, C, and Salesforce projects.

## Run locally

Use Node.js 24 LTS (24.22.3 or newer within 24.x) and pnpm 12.23.0. If you use nvm, run `nvm install` and `nvm use` from this directory. See [Node.js releases](https://nodejs.org/en/about/previous-releases) and [pnpm installation](https://pnpm.io/installation).

From the repository root:

```sh
node --version
pnpm --version
pnpm install --frozen-lockfile
pnpm dev
```

Open the dashboard at **http://127.0.0.1:5173**. The API listens at **http://127.0.0.1:8787**, and its health endpoint returns:

```sh
curl http://127.0.0.1:8787/api/health
```

```json
{"service": "repoatlas-api", "status": "ok"}
```

The API applies migrations at startup and stores its database under `data/`. To override defaults, copy `.env.example` to `.env` in the root and edit it before starting the servers. See [development setup](docs/DEVELOPMENT.md) for variables, individual services, and a compiled startup check.

## Analyze a repository

In the dashboard, paste a URL such as `https://github.com/expressjs/express`, choose **Check repository**, and review the default branch and commit. Select **Start analysis** to queue it. Open the result from the progress panel or the **Repository library**. The overview shows file, language, and dependency counts alongside the commit and analysis duration. Use **Architecture explorer** to expand directories, focus on a file, and jump to source evidence. **Change impact** traces potential dependents, and **Architecture health** opens cycles and unresolved references in context. RepoAtlas uses unauthenticated public GitHub requests, which GitHub rate-limits by IP address. [GitHub REST API rate limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api)

For a local checkout, run `pnpm --silent analyze /path/to/repository` or use the RepoAtlas VS Code extension.

### Use in Chrome

Build the unpacked extension with `pnpm --filter @repoatlas/chrome-extension build`. Load `apps/chrome-extension/dist` from `chrome://extensions` and open a public GitHub repository. The popup can read public metadata and list branches directly. Pair the extension to the local API to run a scan and explore its results in the Chrome side panel. [Chrome setup and testing](docs/DEVELOPMENT.md#chrome-extension)

### Use in VS Code

Run `pnpm --filter repoatlas-vscode build` and launch **Run RepoAtlas Extension** from VS Code’s Run and Debug panel. In the Extension Development Host, open a local repository, select the **RepoAtlas** activity bar icon, and click **Analyze workspace**. Use **Open architecture graph** to explore dependencies and jump to source. [Extension development and testing](docs/DEVELOPMENT.md#vs-code-extension)

## Verify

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

## Project documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Roadmap and acceptance criteria](docs/ROADMAP.md)
- [Development workflows](docs/DEVELOPMENT.md)
- [Implementation handoff](docs/HANDOFF.md)
- [Repository instructions](AGENTS.md)

Released under the [MIT License](LICENSE).
