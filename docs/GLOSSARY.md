# ccs glossary — the shared vocabulary

One canonical definition per concept, grounded in the actual code (file:line). This is the shared
language: [SYSTEM-UNITS.md](SYSTEM-UNITS.md) defines every unit using ONLY these terms + earlier units.
Where a concept has more than one name in the code, the canonical term is defined and the **alias** is
listed as naming debt to reconcile.

Written 2026-07-11 from a ground-truth extraction of `src/`. Convention: **bold** = a glossary term used
inside another definition (so you can always trace the vocabulary).

---

## Core identity

Post-ADR-0089, identity is a first-class database row, not a computed tuple.

- **session** — one Claude Code conversation: a transcript file plus its ccs metadata. Identified by a
  **sessionId**. A session is a *vessel* — it can be closed and resumed; the **identity** it embodies
  outlives it. Every session carries an `identity_key` FK pointing at its identity row.
  (`src/index`, `src/catalogue/db-schema.ts`, `src/catalogue/db-queries.ts`)
- **sessionId** — the UUID that names a **session** (the transcript filename, the primary key everywhere).
  (`catalogue/db-schema.ts`)
- **resumeId** — the UUID passed to `claude --resume`. For a freshly minted **session** it equals the
  **sessionId** (forward reference); for older indexed sessions it can differ. (`catalogue/db-schema.ts`,
  `catalogue/db-queries.ts`)
- **identity** — a row in the `identities` table (ADR-0089). Carries durable per-work-item state (cluster,
  role, kind, grouping_id, stage, status_line, lifecycle flags, meta). Two twin sessions on the same PR
  share ONE identity row. (`catalogue/identities.ts`)
- **identity_key** — the structured string that names an identity: `<cluster>:<role>:<work_ref>` for a
  fleet identity, `<cluster>:<role>` for core. Used as PK on `identities` and FK on `sessions`. Human-
  readable, greppable, URL-safe. (`catalogue/db-queries.ts:deriveIdentityKey`, `identities.ts`)
- **per-role attributes** — fleet identities carry a matching row in `identity_<role_slug>` (e.g.
  `identity_pr_agent`) with role-declared columns. The role's `identity-schema.toml` declares them; ccs
  materializes the table at boot. Core identities have no such table.
  (`catalogue/identity-schema.ts`, `roles/<r>/identity-schema.toml`)
- **kind** — fleet vs core distinction, stored on `identities.kind`. Fleet = many identities per cluster,
  one per work item (pr-agent). Core = exactly one identity per (cluster, role) tuple (concierge,
  control). Declared per-role via `work_unit != "none"` in `role.toml`.
- **lineage** / **predecessors** — earlier sessions with the same `identity_key`, oldest→newest, so a fresh
  session can review prior attempts. (`lineage.ts:44`)

## Work grouping (the axes a session is filed under)

- **work-unit** — the specific deliverable a **session** owns. **A first-class entity with a stable,
  ccs-minted id** (ADR-0057), created when work starts. A PR, GUS item, cwd/branch, and title attach to it
  as **attributes** — they are not its identity. The key for **lineage**. A **session** references it by FK (`workUnitId`), like it references a **grouping**.
  - Two separate sessions recognize they're the same work by resolving to the same **work-unit id**
    (find-or-create by anchor attribute, e.g. "which work-unit has prNumber=123?"), NOT by re-deriving a
    string. A worker started with no PR/GUS yet simply gets a work-unit with an id and no attributes.
  - **Historical / being retired:** the work-unit used to BE a derived string — `pr:repo#number` |
    `gus:W-id` | `sid:sessionId` — computed **6 times** across the code, 2 copies drifted to a non-joining
    `repo-number` form (the P0 U4/S2 finding). ADR-0057 replaces the string with the entity; `pr:repo#123`
    survives at most as a display label. (`spawn-contract.ts:23` today; entity per ADR-0057)
- **cluster** — a named set of sessions that run one operation together (e.g. `pr-watch`). The **fleet**
  plus the **core** roles. Canonical everywhere; the DB column is `cluster` (renamed from the legacy
  `system` in migration v27, ADR-0059). Set via `ccs set-cluster` (`ccs system` is a back-compat alias);
  `ccs cluster <slug>` is the map VIEW. (`cluster-map.ts`, `catalogue/db-queries.ts`, `catalogue/db-mutations.ts`)
- **grouping** — a mid-level work grouping bigger than a **work-unit**. The platform concept is **grouping**;
  a grouping has a **type**, and pr-watch uses an **epic**-type grouping (ADR-0059). A **session** carries an
  `epicId` FK (a typed grouping reference); the display metadata (label/url/shortName/notes) lives in
  **cluster state**, not the **catalogue**. (`state/groupings.ts:18`)
- **project** — a loose user label grouping otherwise-unrelated sessions (an initiative name). Distinct
  from **cluster** (operation) and **grouping** (work). (`catalogue/db-schema.ts`, `catalogue/db-mutations.ts`)
- **key** — an opaque identity-grouping slug. Canonical (ADR-0059); the deprecated **event** column/command
  is being removed. (`catalogue/db-schema.ts`, `catalogue/db-queries.ts`, ADR-0026/0030)
- **tag** — an ad-hoc many-to-many entity label on a session (`session_tags`). (`catalogue/db-queries.ts`, `catalogue/db-mutations.ts`)
- **parent** / **constellation** — a session's optional `parentSessionId` edge; the tree of edges is the
  constellation. (`catalogue/db-schema.ts`, `catalogue/db-queries.ts`, `lineage.ts`)

## Role & kind

- **role** — a session's first-class identity axis: what it *is* (`control`, `concierge`, `slack-scout`,
  `eval`, `pr-agent`, `designer`). Drives which **skills**/**commands**/**hooks** materialize. Canonical
  (ADR-0015); the deprecated **skill** column is being removed (ADR-0059). (`catalogue/db-schema.ts`)
- **kind** — a **role**'s classification: **`loop`** (re-arms on resume via **resume_command**, comes back
  running) or **`session`** (bare; rehydrates from **inbox**/**state**). (`catalogue/db-schema.ts`)
- **core** vs **fleet** — **core** = the singleton infrastructure roles (control/concierge/slack-scout/
  eval/designer); **fleet** = the per-**work-unit** workers (pr-agents). (`cluster-map.ts`)
- **role-def** — a **role**'s DEFINITION, read from files (`role.toml` + directory structure), never a DB
  cache: `{role, cluster, kind, homeDir, resumeCommand, skills[], commands[], hooks[]}`. (`role-files.ts`,
  ADR-0050)
- **role.toml** — the TOML manifest in a role directory holding the non-derivable bits (`kind`,
  `resume_command`); everything else is derived from the directory. (`role-files.ts:34`)
- **resume_command** — the command a **loop** re-fires on resume so it comes back running
  (e.g. `/loop 15m /pr-watch-control`). (`catalogue/db-schema.ts`, `catalogue/db-queries.ts`)

## Stores (where state lives)

- **catalogue** — the durable, user/agent-authored metadata store (SQLite). One **row** per **session**
  (**CatalogueRow**). Survives **index** rebuilds. (`catalogue/db-schema.ts`, `catalogue/db-queries.ts`, `catalogue/db-mutations.ts`)
- **CatalogueRow** — the metadata record for a session: identity axes (role, cluster, key, epicId,
  gusWork), PR facts, **stage**/**activity**, **statusLine**, **miladReview**, **buildComplete**, lifecycle
  bits. (`catalogue/db-schema.ts`)
- **index** — the ephemeral cache of parsed transcripts (SQLite). Dropped and rebuilt on schema bump; pure
  cache, reconstructable from the transcript files. One **SessionRow** per transcript. (`src/index`)
- **SessionRow** — the parsed-transcript record: cwd, project, timestamps, **resumeId**, cost/tokens,
  user-turns, tick cadence, resolved **title**. (`index/index.ts:8`)
- **state doc** — a durable JSON file wrapped in an envelope `{schemaVersion, updatedAt, source, data}`,
  written atomically (temp+rename), corrupt files quarantined. (`state/store.ts:29`)
- **mergeFields** — the single-writer-per-field update on a **state doc**: read, merge given fields, write
  atomically; untouched fields preserved. (`store.ts:93`, ADR-0031)
- **cluster state** — **state docs** scoped to a **cluster** (`~/.ccs/clusters/<c>/cluster/*.json`), e.g.
  **board**/**gate**/**pending**, **grouping** display metadata. (`state/cluster-state.ts`)
- **inbox** — a durable per-**identity** file mailbox. Delivery is independent of whether the recipient runs; a
  **message** is written atomically, then **drained** move-on-drain into `processed/`. (`inbox/inbox.ts`)
- **message** — one **inbox** item `{path, sender, body}`, written with a `ccs-from:` sentinel header.
  (`inbox.ts:26`)

## Spawn and lifecycle

- **spawn** — the birth of a NEW **session**: mint a **sessionId** and write **catalogue** metadata, then
  either print the id for an external launcher (`--print-id`) or launch inline (`--inline`). Governed by
  the **spawn contract**. (`resume/new-session.ts`)
- **spawn contract** — the born-correct gate (ADR-0047, narrowed by ADR-0073): a worker **spawn** carrying
  PR facts is refused when its cwd is not the PR's feature-branch worktree. **Core** roles carry no
  **work-unit** and pass through. (`spawn-contract.ts`)
- **retired** — a **session** marked **completed** or **archived**; never revived. (`catalogue/db-queries.ts:lifecycleOf`)
- **incognito** — a **session** hidden from every ccs surface with no flag that reveals it, and excluded
  from **predecessor** lineage, the path that carries its content into another session's prompt. NOT a **lifecycle** state and not **retired** — the transcript is untouched
  and the session still resumes. Contrast **archived**, which `--all` shows. (ADR-0097,
  `catalogue/incognito.ts`, `catalogue/db-schema.ts`)
- **destroy** — the only ccs operation that removes a **session** rather than flagging it: unlinks the
  transcript, sidechains, and sidecars, then deletes the **catalogue**, **index**, and FTS rows for the
  session and its descendants. Irreversible, two-step (**manifest** then `--confirm <id>`), and it never
  removes an **identity**. (ADR-0098, `catalogue/destroy.ts`)
- **manifest** (destroy) — the resolved footprint printed by a bare `ccs session destroy`: every session in
  the subtree, every path, which **identities** survive, and which surfaces still mention
  the session afterward. Deleting nothing is the point. (`catalogue/destroy.ts:buildManifest`)
## Hooks (deterministic layered config at Claude lifecycle moments)

- **hook** — a config point that fires at a Claude Code moment (SessionStart, Stop, PreToolUse…). Each
  **hook type** declares a **merge strategy**. Config is **resolved** per session, deterministically.
  (`hooks/hook-types.ts`)
- **hook type** — one of 8 registered types: **claude-md**, **start**, **stop**, **stop-context**,
  **meta-update**, **spawn-location**, **spawn**, **guard**. (`hook-types.ts`)
- **level** — one identity layer contributing hook config, ordered broad→specific: `user → cluster → role →
  epic → work-unit → identity`. Each may hold a `.ccs-hooks/<type>.{md,json}` file. (`resolve-levels.ts:20`)
- **resolution** — the pure computation from a **CatalogueRow** to the ordered list of **levels** + their
  config dirs. Absent file = contributes nothing; no search, no fallback. (`resolve-levels.ts`)
- **merge** / **merge strategy** — how a **hook type**'s per-**level** layers fold into one effective
  config: `sections` (claude-md), `set-union` (meta-update), `ordered-actions` (start/stop),
  `most-specific` (spawn-location), `union-deny-wins` (guard). (`merge.ts`)
- **start action** — an action in the resolved **start** config run at SessionStart. Built-ins: **arm**,
  **drain-inbox**. (`start-actions.ts`)
- **arm** — the **start action** that re-fires a **loop**'s **resume_command** on resume so it comes back
  running. (`start-actions.ts:50`)
- **drain** / **drain-inbox** — read pending **inbox** **messages** and move them to `processed/` in one
  atomic step (idempotent). (`inbox.ts:94`, `start-actions.ts:57`)
- **meta-update** — the **hook type** declaring which **CatalogueRow** fields get *refreshed* at Stop (a
  freshness contract, not an auto-writer; external sensors write the values). (`hook-types.ts`, ADR-0044)
## Status

- **pill** — a board status indicator (`{label, icon, color, priority}`, one key so it never stacks).
  Rendered from **stage × activity**. (`board/types.ts`)

## pr-watch phase model & loop

- **stage** — a blessed first-class string column ccs stores + displays; its *values* and transitions are
  defined by the **cluster** **state machine**, not by ccs (ADR-0060). ccs treats it as monotonic/latched in
  shape. pr-watch's values: `building → milad-review → in-review → approved → merged`. (`catalogue/db-schema.ts`, `catalogue/db-mutations.ts`, ADR-0019)
- **meta** — a generic per-**session** map (`Record<string, unknown>`) on the **CatalogueRow** for
  role-specific scratch/state-machine storage. ccs stores/stamps/returns it but does NOT interpret it; a
  cluster adds keys without a schema migration. **miladReview** and **buildComplete** are meta keys, not
  columns (ADR-0060). (per ADR-0060)
- **state machine** — the cluster/role-defined rules over **stage**/**activity**: allowed values, legal
  transitions, when activity clears. Lives in **cluster** config; ccs provides the columns + **meta** scratch
  it needs, not the rules (ADR-0060/0061).
- **activity** — the transient state *within* a **stage**: `working` (resting baseline) / `needs-you`
  (worker self-reports stuck) / `fixing` (engine-sensed CI/conflict). Orthogonal to **stage**. (`catalogue/db-schema.ts`, `catalogue/db-mutations.ts`)
  - The deprecated single **phase** column (free-form) was replaced by **stage × activity** (v19) and is
    being removed entirely (ADR-0059) — renderers move fully to stage × activity. (`catalogue/db-schema.ts` migrations)
- **buildComplete** — a monotonic latch: true once **stage** first reaches `milad-review`; afterward the
  build stage is sealed (ADR-0018). (`catalogue/db-schema.ts` migrations)
- **statusLine (field)** — the human-authored freeform status on the **CatalogueRow** (`ccs status`). (`catalogue/db-schema.ts`, `catalogue/db-mutations.ts`)
- **miladReview** — Milad's +1 verdict on a PR (`approved`/null); the submitter-review signal the **gate**
  reads. A **meta** key, not a column (ADR-0060). (`catalogue/db-queries.ts:getMeta`, `catalogue/db-mutations.ts:setMeta`)
- **buildComplete** — pr-watch latch: true once **stage** first hits `milad-review` (build sealed). A
  **meta** key, not a column (ADR-0060).
- **gate** — the pr-watch invariant: a PR clears internal agent review AND Milad's own review before ANY
  public review is requested. (cluster constitution)
- **board / gate / pending** — the **cluster state** docs the **control** loop senses and `!`-injects each
  tick (the board of PRs, the gate status, the pending-events summary). (`engine/scripts`)
- **sense** — the engine step that reads git/GitHub/Slack facts and writes them to **cluster state**
  (`catalogue_sync.py`, `sense.sh`); state is sensor-driven, never session-remembered.
- **tick** — one cadence beat of a **loop** role (e.g. control every 15m), re-armed by **resume_command**.
- **mark** — `ccs mark`, the control-owned lifecycle transition (**completed**/**archived**); workers never
  self-**mark**. (`catalogue/db-mutations.ts` setCompleted/setArchived)
