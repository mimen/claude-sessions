---
repo_key: claude-sessions
aliases: [ccs]
---

# claude-sessions (`ccs`)

`ccs` is a single-machine session catalogue for Claude Code. It indexes every session on the
host, records managed session birth (who launched what, on which model and harness, under which
causal parent), and keeps a catalogue with an Active/Parked/Saved/Done lifecycle and per-session
cost accounting. It also owns the `claude` launcher shim and cluster and role orchestration. The
consumer is Milad on his own machines, not a public or multi-tenant product. Much of the agent
fleet depends on it: the shim registers every Claude session, and `ccs session new` is the
sanctioned way agents reserve one.

## Components

Three, in one repository. The `ccs` CLI is the hub; the others drive it.

| Component | Path | What it is | Surfaces | Stack |
|---|---|---|---|---|
| `ccs` CLI and engine | `src/`, `bin/`, `packages/usage-view/`, `package.json` | TypeScript on Bun. Indexing, catalogue, cost, the launcher shim, usage reporting, cluster and role orchestration. Sole writer of the SQLite caches. | cli, backend-data | ts, shell, sqlite, bun |
| Usage menu-bar app | `macos/CcsUsageMenuBar/` | Native SwiftUI `MenuBarExtra` showing live provider usage from `ccs usage --json`. Its own app, shells out to `ccs`. | desktop | swift, ts, swiftui, appkit |
| Catalogue-refresh LaunchAgent | `scripts/launchd/` | One macOS LaunchAgent that runs `ccs reindex` on an interval, plus its installer. The only unattended component. | resident, configuration | shell, bun, launchd |

`docs/` is not a component. It holds 100 ADRs, `CONTEXT.md`, `docs/GLOSSARY.md`, and
`docs/runbook.md`, all documentation and no code.

## How they relate

```mermaid
flowchart LR
  LA["catalogue-refresh LaunchAgent<br/>scripts/launchd/"] -->|"ccs reindex"| CLI
  UMB["usage menu bar<br/>macos/CcsUsageMenuBar/"] -->|"ccs usage --json"| CLI
  SHIM["claude shim<br/>bin/ccs-claude-shim"] -->|"ccs session shim-register"| CLI
  CLI["ccs CLI + engine<br/>src/, bin/"] -->|"writes"| DB[("~/.ccs/cache<br/>index.db, catalogue.db")]
  DB -->|"read-only"| EXT["external readers"]
```

The CLI is the only writer of the two SQLite caches, so the TypeScript side owns schema and
migrations. External readers open `~/.ccs/cache/index.db` read-only. The LaunchAgent and the
usage menu-bar app are scheduled and polling callers of the same CLI. The shim is installed as
`~/.ccs/bin/claude` by `ccs launcher install` and runs in front of every interactive `claude`.

## What the components share

**Three state homes and two caches.** Definitions live in `~/.ccs-config/` (git-backed). Runtime
state lives in `~/.ccs/` and is never committed, because it holds routed Slack and PR content.
The session Store at `~/.claude/projects/` is read and never written. The two rebuildable SQLite
caches under `~/.ccs/cache/` (`index.db`, `catalogue.db`) are written only by the CLI.

**macOS only.** The shell binaries are `#!/bin/zsh`, host resolution shells out to `scutil`,
scheduling is launchd, and the menu-bar app is a SwiftPM build.

## Operating notes that span components

**Two clones exist and the plist pins the other one.** The LaunchAgent hardcodes
`/Users/mimen/Programming/Deployments/claude-sessions/bin/ccs`, so that checkout is the
operational one. The repo an agent is pointed at may not be the repo the scheduled job runs.

**The scheduled refresh runs anonymous.** The plist invokes `/opt/homebrew/bin/bun` with
`bin/ccs` as an argument, bypassing the `exec -a` identity that `bin/ccs-launch` applies. So the
longest-lived, least-attended process in the repo carries no `ccs:*` process name.

## Repo-level gaps

No CI anywhere, despite 127 TypeScript test files, Swift test suites, and `typecheck`,
`lint:exports`, and `lint:circular` scripts that nothing runs on push. No agent entry file: no
`AGENTS.md` or `CLAUDE.md` at any path, despite constant agent traffic and 100 ADRs plus a
runbook nothing routes an agent to. The LaunchAgent's anonymous process identity, above, is the
third gap, and a one-line plist fix.
