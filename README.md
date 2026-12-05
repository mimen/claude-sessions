# claude-sessions (`ccs`)

`ccs` catalogues every Claude Code session on this machine, regardless of which directory it
started in. It indexes the transcripts, records how each session was born and under which parent,
and tracks a lifecycle and per-session cost.

## What it does

- **Index** every session on this machine into a rebuildable SQLite cache (`ccs reindex`).
- **List** sessions with lifecycle, role, category, and cost (`ccs ls`), or as a causal tree with
  recursive cost (`ccs tree`).
- **Reserve** managed sessions with their identity, parent, and launch route (`ccs session new`).
- **Report** session-integrity and category drift (`ccs doctor`). Provider usage lives in the hub repo's `bin/usage`.

## Install

Requires [Bun](https://bun.sh). On each machine:

```sh
git clone <repo> ~/Programming/Repos/claude-sessions
cd ~/Programming/Repos/claude-sessions
bun install
bun run setup     # bun link → `ccs` on your PATH
```

Update later with `git pull`. `claude` is the only required external binary.

## Usage

```sh
ccs reindex            # refresh the index from the store (incremental)
ccs ls                 # print the indexed sessions
ccs tree               # causal tree with self and total cost
ccs location list      # list curated session starting locations
ccs location match "work on the session catalogue" --json
ccs location show ccs

# CCS-managed sessions declare their intent before a UUID is reserved.
# --print-id reserves the id and prints it; the caller launches it:
ID="$(ccs session new --top-level --location ccs --model gpt-5.6-sol --print-id)"
claude --session-id "$ID" -p "Implement the router"

# --inline reserves the id and launches the session in this terminal:
ccs session new --child-of . --cwd /path/to/repo --inline --prompt "Review the diff."

# A transcript-free automation anchor:
CCS_CREATOR_KIND=automation CCS_CREATOR_REF=imsg-server ccs session new \
  --top-level --cwd /path/to/repo --title 'iMessage server' --print-id
```

`ccs session new` requires one of `--print-id` or `--inline`. Without either it exits 2 before
minting an id.

`--top-level` creates a visible work body. `--child-of` creates an auxiliary session whose cost
belongs to its causal parent. Auxiliary sessions are hidden in normal list and tree views; use
`--auxiliary` to reveal them for one invocation.

`--model` accepts a canonical birth-model ID and derives the matching launcher; it cannot be
combined with `--via`. Registered location overrides inherit the registry-wide exact route
when omitted. `--require-capability` is repeatable and rejects the current host before reservation
when its authored capability list does not satisfy the request.

The user-facing lifecycle is Active, Parked, Saved, and Done. Parked remains active work with an
outstanding obligation. Saved leaves Active and keeps its transcript and context. Done is terminal
until explicitly reopened. `ccs session complete|save|uncomplete|unsave <id>` writes the lifecycle.
Historical `archive` and `unarchive` invocations remain aliases for Done and reopen; they never
create Saved sessions.

## Configuration

Optional `~/.ccs/config.toml` (every key has a default):

```toml
[store]
path = "~/.claude/projects"      # where Claude Code keeps sessions

[host]
label = "<hostname>"             # tags indexed sessions with their origin host

[routing]
registry = "~/Documents/milad-vault/ClaudeConfig/session-routing/locations.toml"
hosts = "~/Documents/milad-vault/ClaudeConfig/session-routing/hosts.toml"
```

### Launchers

A **launcher** is a named Claude Code executable plus the environment a managed birth installs
for it. The fleet is the shared registry at `[routing].launchers` (default `~/.ccs/launchers.toml`,
normally a link into the vault) folded with `[[launcher]]` entries in `config.toml`, which replace a
shared entry of the same name or append a new one. With neither, births run plain `claude`.

```toml
version = 1

[[launcher]]
name = "claudex"
binary = "claude"
```

`ccs session new` spawns the launcher's `binary`, after unsetting the inherited variables in an
optional `clears` list and applying an optional `env` table. Gateway routing, model pickers and
context windows live in Claude Code's own `~/.claude/settings.json`, not here.

**Which launcher a new session is born on** is answered by the location registry's
`default_harness` / `default_model` pair (`[routing].registry`), validated against the launchers
each model lists in `models.toml`. The named launcher must exist in the fleet, or the birth fails
before an id is reserved.

The shared host registry defaults to `~/.ccs/hosts.toml`:

```toml
version = 1

[[host]]
name = "Milads-Mac-mini"       # canonical host identity from [host].label / LocalHostName
ssh_alias = "macmini"          # one SSH config destination, never command-line options
status = "active"              # active | retired
```

Canonical names and SSH aliases are unique after trimming and case normalization. `--require-capability`
checks the current host's entry here.

## How it works

- The **store** (`~/.claude/projects/`) is the single source of truth; `ccs` never writes to
  it. Sessions are `<uuid>.jsonl`; the working directory is encoded in the folder name.
- The **index** (`~/.ccs/cache/index.db`, SQLite) is a pure, rebuildable cache.
  Delete it any time and `ccs reindex` reconstructs it. Reindex is incremental (only changed
  files are re-parsed). Big transcripts are streamed, never fully loaded.

> **Retention:** Claude Code deletes transcripts older than `cleanupPeriodDays` (default 30).
> Set it higher in `~/.claude/settings.json` to keep history; already-pruned sessions are
> unrecoverable. A future `ccs` archive mode will copy transcripts out before they're pruned.

See [`docs/managed-session-launches.md`](docs/managed-session-launches.md) for the agent and automation launch contract, `CONTEXT.md` for the glossary, and `docs/adr/` for architecture decisions. The ADRs are history; several describe the sidebar, cmux, enrichment, and resume features that this repository no longer ships.
