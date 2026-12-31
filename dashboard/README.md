# OpenShorts dashboard

Use Bun 1.5.x from this directory. The repository pins 1.5.0. Install dependencies with `bun install --frozen-lockfile --ignore-scripts`.

| Command | Purpose |
| --- | --- |
| `bun run dev` | Start Vite 8 under Bun with hot reload and local API proxies |
| `bun run build` | Check types and bundle the browser app with Bun into `dist` |
| `bun run preview` | Serve the built app under Bun |
| `bun run format` / `bun run format:check` | Format or check with Bun's formatter |
| `bun run lint` | Run Bun's linter with zero warnings allowed |
| `bun run typecheck` | Run `bun check` on TypeScript, TSX and the build script |
| `bun test` | Run browser component tests with Bun and jsdom |

For a single test, pass its relative path to `bun test`. The existing Vitest-style tests run through Bun's compatibility layer. Use `bun test --parallel=3` for bounded parallelism.

The production build keeps lazy chunks separate and processes Tailwind CSS through PostCSS. Only public settings listed in `build.ts` are substituted into the browser bundle. Supply them through the environment or the dashboard's local environment file. Desktop setup sets the desktop flag and output directory automatically. See [the Windows setup](../desktop/README.md).

The renderer, Remotion project and Studio have independent Bun lockfiles. Run their commands in the corresponding directory or use `bun run --cwd render-service build` from the repository root.
