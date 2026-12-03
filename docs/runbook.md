# ccs platform runbook

The operate-it reference for the ccs platform. This is a living doc, not an ADR. The ADRs record
why a decision was made; this records what to do when running the platform. Cluster-specific
operation lives in each cluster's own runbook (for example
`~/.ccs-config/clusters/pr-watch/docs/runbook.md`).

See also: ADR-0041 (three homes), ADR-0058 (versioning contract).

---

## The three homes (know which layer you're touching)

- **the ccs TOOL** is the versioned binary. It owns the engine, hooks, commands, primitives, and the
  folder-structure contract.
- **`~/.ccs-config`** is git, your fleet definitions: clusters, roles, hooks, rendering rules. You
  iterate it while you work, assuming the tool is stable.
- **`~/.ccs`** is runtime state, never git: the catalogue and index (`~/.ccs/cache/*.db`), cluster
  state (`~/.ccs/clusters/<c>/…`), identity inboxes. It is created and updated as work happens.

Rule of thumb: a definition problem is fixed in `~/.ccs-config`. A state problem lives under `~/.ccs`,
and the tool owns migrating it. A behavior problem is the tool.

---

## Session births

Every interactive `claude` runs through the shim at `~/.ccs/bin/claude`, installed by
`ccs launcher install`. The shim registers the birth with `ccs session shim-register`, applies one
launcher's environment, and execs the raw binary.

- **A human launch** gets a fresh session id and registers as an unclassified top-level session. A
  registration failure warns and still launches.
- **A nested launch** (one that inherits `CLAUDE_CODE_SESSION_ID`) must come from
  `ccs session new --child-of .`. The shim exits 2 for an unmanaged nested launch, and for a managed one
  whose reservation it cannot verify.
- **A managed birth** is `ccs session new … --print-id` (reserve, then run
  `claude --session-id <id>` yourself) or `ccs session new … --inline` (launch in this terminal).
  Without either flag it exits 2 before minting an id.

---

## The catalogue service and the index

`ccs reindex` asks the on-demand catalogue service to refresh the index. The service is the single
writer of `~/.ccs/cache/index.db`. The `com.milad.ccs.catalogue-refresh` LaunchAgent runs
`ccs reindex` on an interval. `ccs catalogue-service status|check|stop` inspect and control the
daemon.

---

## Quick triage

| Symptom | Likely cause | Action |
|---|---|---|
| `ccs ls` misses a recent session | the index has not refreshed yet | `ccs reindex` |
| A nested `claude` exits 2 with "nested persistent launch requires…" | the launch inherited a parent session id without a reservation | Reserve it with `ccs session new --child-of . --print-id`, then launch with `--session-id` |
| A session launched on the wrong backend | launcher drift or a stale generated file | `ccs doctor launcher`, then `ccs launcher install` |
| A model shows the wrong context window | a declaration drifted from `models.toml` | `ccs doctor models` |
