# claude-sessions (`ccs`)

`ccs` catalogues every Claude Code session on this machine, regardless of which directory it
started in. It indexes the transcripts, records how each session was born and under which parent,
tracks a lifecycle and per-session cost, and owns the `claude` launcher shim that registers every
new session.

## What it does

- **Index** every session on this machine into a rebuildable SQLite cache (`ccs reindex`).
- **List** sessions with lifecycle, role, category, and cost (`ccs ls`), or as a causal tree with
  recursive cost (`ccs tree`).
- **Register** each new Claude session at birth through the `~/.ccs/bin/claude` shim.
- **Reserve** managed sessions with their identity, parent, and launch route (`ccs session new`).
- **Report** configuration drift (`ccs doctor`). Provider usage lives in the hub repo's `bin/usage`.

## Install

Requires [Bun](https://bun.sh). On each machine:

```sh
git clone <repo> ~/Programming/Repos/claude-sessions
cd ~/Programming/Repos/claude-sessions
bun install
bun run setup     # bun link → `ccs` on your PATH; installs the launcher shim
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
combined with legacy `--via`. Registered location overrides inherit the registry-wide exact route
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

A **launcher** is one Claude Code executable. `[[launcher]]` entries declare which exist on this
host and the model-id globs each backend serves; managed births and the shim read this fleet. With
no `[[launcher]]` entries the tool runs on a single hardcoded `claude`. The fleet is deliberately
**config, not code**, because launcher names are per-host facts (a binary that is not installed
must not be offered as a route).

The reference fleet separates process-wide context envelopes while keeping Claude and GPT-5.6 on
the daily mixed-vendor launcher:

```toml
[[launcher]]
name = "claudex"
binary = "claudex"
serves = ["claude-*", "gpt-5.6-*"]

[[launcher]]
name = "claude-native"
binary = "claude-native"
serves = ["claude-*", "anthropic.*"]

[[launcher]]
name = "claude-gpt"
binary = "claude-gpt"
serves = ["gpt-5.6-*"]

[[launcher]]
name = "claude-gpt55"
binary = "claude-gpt55"
serves = ["gpt-5.5"]

[[launcher]]
name = "local-mlx"
binary = "local-mlx"
serves = ["qwen3.8-local"]
```

`serves` decides eligibility. The model-specific patterns are also a safety boundary: a 272K GPT-5.5
session must not launch inside GPT-5.6's 921K process envelope, and Qwen's 262,144-token process must
not inherit either GPT limit.

**Which launcher a new session is born on** is answered by the location registry's
`default_harness` / `default_model` pair (`[routing].registry`), not by fleet order. The pair is
validated against the exact context-safe model patterns above.

#### Launcher environment

`env` is the **single source** of a launcher's environment, and `clears` is the list of inherited
variables unset before it applies. A `@file:<path>` value names a file whose first line IS the
value, so a secret is referenced from config instead of copied into it. Rotating the credential
is a write to that one file, and config.toml never holds it:

```toml
[[launcher]]
name = "claudex"
binary = "claudex"
serves = ["claude-*", "gpt-5.6-*"]
[launcher.env]
ANTHROPIC_BASE_URL = "http://127.0.0.1:8317"
ANTHROPIC_AUTH_TOKEN = "@file:~/.cli-proxy-api-key"
ANTHROPIC_DEFAULT_OPUS_MODEL = "claude-opus-5[1m]"
CLAUDE_CODE_MAX_CONTEXT_TOKENS = "921000"
CLAUDE_CODE_AUTO_COMPACT_WINDOW = "1000000"

[[launcher]]
name = "claude-gpt55"
binary = "claude-gpt55"
serves = ["gpt-5.5"]
[launcher.env]
ANTHROPIC_BASE_URL = "http://127.0.0.1:8317"
ANTHROPIC_AUTH_TOKEN = "@file:~/.cli-proxy-api-key"
CLAUDE_CODE_MAX_CONTEXT_TOKENS = "272000"
CLAUDE_CODE_AUTO_COMPACT_WINDOW = "272000"

# The gateway escape hatch strips inherited route and context variables before reaching Anthropic.
[[launcher]]
name = "claude-native"
binary = "claude-native"
serves = ["claude-*", "anthropic.*"]
clears = [
  "ANTHROPIC_BASE_URL",
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_API_KEY",
  "CLAUDE_CODE_MAX_CONTEXT_TOKENS",
  "CLAUDE_CODE_AUTO_COMPACT_WINDOW",
]
```

`ccs launcher install` materializes each launcher's `env`/`clears` into `~/.ccs/launcher-env/`
and installs the configured bundled wrappers beside the PATH-precedent `~/.ccs/bin/claude` shim.
Each named wrapper forces its own launcher environment before the shim execs the raw binary, while
plain **`claude` remains an indirection**: which launcher it resolves to is the location
registry's `default_harness`, the same value that decides where a managed birth lands, so the
fleet moves, or falls back to `claude-native`, in one edit. A wrapper names itself by exporting
`CCS_FORCE_HARNESS=<name>` and executes the sibling `~/.ccs/bin/claude` shim by absolute path. That
bounce through the shim registers the session birth without depending on PATH or shell startup.

Re-run `ccs launcher install` after editing a launcher's name, binary, `env`, `clears`, or `default_harness`.

`clears` is applied by both paths that start a process on an explicitly chosen launcher, the shim
and an inline managed birth, from one compiled directive list. That matters because `claude-native`
is only a real escape hatch if the gateway variables are actually stripped: a `--via claude-native`
child of a gateway session would otherwise inherit `ANTHROPIC_BASE_URL` and stay on the gateway.

#### The shared launcher registry (versioned)

`~/.ccs/config.toml` is machine-local runtime state. It is not a git repo and is backed up nowhere. Since
`[[launcher]].env` is the single source of the harness environment, keeping the fleet only there
means one lost file loses the gateway URL, the token reference, and every model slot with no
record. So the fleet also has a **shared registry**: a curated TOML file in a git-backed location,
reached through `[routing].launchers` and defaulting to `~/.ccs/launchers.toml`, normally a
symlink into the vault, exactly like `locations.toml` and `hosts.toml` already are.

```toml
# ~/Documents/milad-vault/ClaudeConfig/session-routing/launchers.toml
version = 1

[[launcher]]
name = "claudex"
binary = "claudex"
serves = ["claude-*", "gpt-5.6-*"]
[launcher.env]
ANTHROPIC_BASE_URL = "http://127.0.0.1:8317"
ANTHROPIC_AUTH_TOKEN = "@file:~/.cli-proxy-api-key"
CLAUDE_CODE_MAX_CONTEXT_TOKENS = "921000"
CLAUDE_CODE_AUTO_COMPACT_WINDOW = "1000000"

[[launcher]]
name = "claude-native"
binary = "claude-native"
serves = ["claude-*", "anthropic.*"]
clears = [
  "ANTHROPIC_BASE_URL",
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_API_KEY",
  "CLAUDE_CODE_MAX_CONTEXT_TOKENS",
  "CLAUDE_CODE_AUTO_COMPACT_WINDOW",
]
```

Link it into place with `ln -s <vault>/ClaudeConfig/session-routing/launchers.toml
~/.ccs/launchers.toml`, then `ccs launcher install`.

The **secret is still never committed**: values keep the `@file:<path>` shape, so what git holds is
the NAME of the file containing the token, never the token. **Per-machine differences remain
possible**: a `[[launcher]]` entry in `config.toml` overrides the shared entry of the same name
(keeping its registry position, since order is the no-history tie-break) and a name that appears
only in `config.toml` is appended. That is what lets one host declare a binary the others don't
have. A host with no registry file behaves exactly as before: `config.toml` is the whole fleet.

#### Drift

```
ccs doctor launcher [--json]
ccs doctor models [--json]
```

`ccs doctor models` checks every direct Claude Code model declaration in settings, the model picker, shared agent definitions, and the effective launcher fleet. It follows the configured launcher and location registry paths and includes machine-local launcher overrides. Exit code 1 means a declaration has the wrong context marker, an active Fable declaration still names Fable 5, a selected settings model is absent from an explicit `availableModels` allowlist, or a GPT-5.6 picker row uses `behavesAs` and inherits a Claude model's 200K window instead of the launcher's 921K limit. The command reports drift and changes nothing.

`ccs doctor launcher` reports, and never repairs, the deployed checkout's revision against its **origin default branch**
(the stale-deploy case that hid behind a local branch 75 commits behind origin), each installed
wrapper/env-spec against what the current config would generate, and any declared launcher whose
env spec is missing or unreadable. A launcher with no spec is called out specifically, because the
shim launches an unknown launcher with the *inherited* environment. Every finding names the command
that fixes it; exit code is 1 when there is drift, 0 for warnings alone.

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
