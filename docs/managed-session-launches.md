# CCS managed session and subagent launches

This is the operational contract for creating Claude Code work through CCS. It covers human launches, native subagents, auxiliary children, durable workers, and automation.

Architecture and rollout record: [mandatory-session-admission.html](./mandatory-session-admission.html).

## Core rule

Every **persistent Claude Code process** must be born through a CCS-managed path. Do not launch a nested persistent `claude`, `claudex`, `claude-native`, or `claude-gpt` process directly.

Non-persistent API/inference calls are not sessions and remain outside this contract.

For probes and tests, use three lanes:

- Disposable print-mode probes use `--no-session-persistence`; they create no Session.
- Tests of persistence isolate both the Store and Catalogue with temporary `HOME`, `CLAUDE_CONFIG_DIR`, and `CCS_ROOT`, then exercise normal persistence semantics inside that temporary state.
- Real delegated work uses the native `Agent` tool, or an auxiliary managed Session through `ccs session new --child-of`.

CCS stores two independent facts:

- `session_class`: `work_body` or `auxiliary` — whether the session is independently managed and visible by default.
- creator provenance: `creator_kind`, `creator_ref`, and `launch_channel` — who caused the session and through which path.

`parent_session_id` means causal/cost ancestry only. It is not ownership, identity, grouping, or fork lineage.

## What each path produces

Which path to take is decided in `ClaudeConfig/CLAUDE.md`; this table describes what each one does, so the two cannot drift into disagreeing.

| Path | Produces |
|---|---|
| Native `Agent` tool | A sidechain inside the calling session. CCS infers the transcript parent and hides it with auxiliary work. Runs on the caller's harness, so it reaches only the models that harness serves. Ends with the turn. |
| `ccs session new --child-of .` | A persistent auxiliary child with exact creator, route, and causal parent. Spawns its own harness, so it reaches any model its route names. Outlives the calling turn. |
| `ccs session new --top-level` | A root `work_body`, visible by default and independently managed. Creator provenance still records the launching agent. |
| Raw local gateway call | No Claude Code harness and no persistent session. For a classification or routing decision inside a script. |

## Canonical commands

### Auxiliary child

`ccs session new` requires a launch mode. `--print-id` reserves the id and prints it, and the caller
launches it. `--inline` reserves the id and launches the session in the current terminal. Without
either flag it exits 2 before minting an id.

```bash
ID="$(ccs session new \
  --child-of . \
  --cwd <absolute-target-directory> \
  --model <canonical-model-id> \
  --print-id)"
claude --session-id "$ID" -p '<bounded task>'
```

CCS never automatically retries a launched child. A retry is a separate auxiliary session because
the first process may already have changed state.

### Independently managed work body

```bash
ccs session new \
  --top-level \
  --cwd <absolute-target-directory> \
  --inline \
  --prompt '<task>'
```

An agent may create a top-level work body only when the new session is genuinely something Milad will manage directly. It has no causal/cost parent; `creator_ref` still records the launching session.

### Automation-created work

A daemon that makes repeated synchronous requests should reserve one stable top-level anchor. The anchor needs no Claude process or transcript of its own; CCS synthesizes it as a zero-self-cost root when rolling up indexed child costs:

```bash
ANCHOR_ID="$(
  CCS_CREATOR_KIND=automation \
  CCS_CREATOR_REF='<stable-job-or-daemon-id>' \
  ccs session new \
    --top-level \
    --cwd <absolute-target-directory> \
    --title '<automation name>' \
    --print-id
)"
```

Persist `ANCHOR_ID` in the daemon's own durable configuration. Each full-harness request is a reserved child of the anchor:

```bash
CHILD_ID="$(
  CCS_CREATOR_KIND=automation \
  CCS_CREATOR_REF='<same-stable-job-or-daemon-id>' \
  ccs session new \
    --child-of "$ANCHOR_ID" \
    --cwd <absolute-target-directory> \
    --print-id
)"
claude --session-id "$CHILD_ID" -p '<bounded request>'
```

The child records `creator_kind=automation` and the stable daemon id while `parent_session_id` independently points at the anchor for causal cost rollup. Creator environment variables are consumed for that one birth and removed before the child harness starts, so descendants are not misattributed to the daemon.

`CCS_CREATOR_KIND=automation` requires a non-empty `CCS_CREATOR_REF` and fails before reservation otherwise. Parentless hidden automation auxiliaries are not supported; use an anchor.

### Non-persistent micro-decision

For an in-script classification or routing decision, use the raw local gateway seam described in the global model-routing policy:

- endpoint: `http://127.0.0.1:8317/v1/messages`
- model: `gpt-5.6-luna(low)`
- key: `~/.cli-proxy-api-key`

This has no Claude Code harness, transcript, or CCS session. Prefer it over spawning `claude -p` for one small decision.

## Native Agent versus a managed child

Use the native `Agent` tool when all of these are true:

- same Claude backend is acceptable;
- the work is subordinate to the current turn/session;
- no independently resumable Claude Code process is needed;
- no cross-provider model is required.

Use `ccs session new --child-of .` when any of these are true:

- the child must run on a specific Claude or GPT model;
- the work should have its own persistent transcript and cost record;
- the task is long enough to deserve an independently inspectable execution.

A managed child is not a replacement for cheap in-process fan-out.

## Prohibited patterns

Agents and automations must not create persistent children with:

```bash
claude ...
claudex ...
claude-native ...
claude-gpt ...
```

They must not launch nested Claude/GPT harnesses without a reservation, invent parent IDs, or assign `creator_kind` directly.

The installed shim blocks obvious unmanaged nested launches. Uncommon bypasses remain visible through the integrity doctor rather than being silently hidden or deleted.

## Visibility and lifecycle

- `work_body`: visible in normal CCS views.
- `auxiliary`: hidden by default; reveal with `--auxiliary` in CLI views.
- Failed reservations and launches are retained as evidence; CCS does not delete or automatically retry them.
- Fork lineage uses `forked_from_session_id`, never `parent_session_id`.

## Diagnostics

```bash
ccs doctor sessions --json        # post-rollout unmanaged/missing-provenance findings
ccs ls --auxiliary                # include delegated/supporting children
ccs tree --auxiliary              # inspect causal parentage
ccs session <session-id> --json   # inspect one catalogue/index record
```

A clean doctor report means observed post-rollout persistent sessions have a management class and complete birth provenance. It is an integrity signal, not a hostile-code security guarantee.

## Current scope

Phase 1 is a managed birth registry and integrity monitor. It protects against accidental and policy-compliant session litter. It intentionally does not implement claim tokens, fail-closed SessionStart, cryptographic automation identity, arbitrary same-user bypass prevention, exhaustive Agent SDK enforcement, or a full launch-event state machine.
