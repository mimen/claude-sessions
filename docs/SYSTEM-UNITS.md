# ccs system units — defined in dependency order

Every unit of the system, ordered so each is built from units defined **above** it plus terms from the
[glossary](GLOSSARY.md). Read top-to-bottom: the earliest units are the smallest primitives; the last are
the big flows, expressed purely as compositions. Bold terms are [glossary](GLOSSARY.md) entries; `Uxx`
references are earlier units.

Each unit lists: **Definition** (in shared vocabulary only) · **Inputs** · **Outputs** · **Composes**
(which earlier units it builds on) · **Code** · **Status** note where relevant (ties to the burn-down matrix
U1–U32; note IDs here are re-sequenced by dependency, with the matrix ID in brackets).

Ground truth: extracted from `src/` on 2026-07-11. `⚠` marks a known issue.

---

## TIER 0 — pure primitives (no dependencies beyond the glossary)

### S2 · work-unit key  ·  [U4, P0]
- **Definition:** derive the **work-unit** string for a **session** — `pr:repo#number` (PR wins) else
  `gus:W-id` else `sid:sessionId`.
- **Inputs:** the PR facts + gusWork + sessionId of a **CatalogueRow** (or raw spawn facts).
- **Outputs:** a canonical work-unit string (or null when there's no PR/gus and sid isn't wanted).
- **Composes:** nothing (leaf) — but it's the join key many later units rely on.
- **Code:** `spawn-contract.ts:23` (`spawnWorkUnit`, `rowWorkUnit`).
- **⚠ Status:** implemented **6×**, 2 copies drifted to a non-joining `repo-number` form
  (`resolve-levels.ts:48`, `start-actions.ts:36`). Consolidate to one canonical primitive here.

### S4 · state doc + mergeFields  ·  [U15, P2]
- **Definition:** the durable JSON store primitive — write a **state doc** atomically (temp+rename) inside a
  `{schemaVersion, updatedAt, source, data}` envelope; read one back (missing = null, corrupt =
  quarantined); **mergeFields** does a single-writer-per-field read-merge-write.
- **Inputs:** a path, a data object (or field subset), write opts `{now, source}`.
- **Outputs:** void (write) / the envelope or null (read).
- **Composes:** nothing (leaf).
- **Code:** `state/store.ts` — `writeDoc`, `readDoc`, `mergeFields`.
- **⚠ Status:** read-modify-write has no lock (D3); safe only under the single-writer-per-field convention.

### S5 · merge combinators  ·  [part of U10]
- **Definition:** the five pure **merge strategy** functions that fold ordered **hook** layers into one
  effective config: `sections`, `set-union`, `ordered-actions`, `most-specific`, `union-deny-wins`.
- **Inputs:** an ordered array of per-**level** layers of the strategy's shape.
- **Outputs:** the merged config (shape per strategy).
- **Composes:** nothing (leaf).
- **Code:** `hooks/merge.ts`.

---

## TIER 1 — records & parsing (build on Tier 0)

### S6 · CatalogueRow + catalogue store  ·  [U2, P0]
- **Definition:** the durable **catalogue** — one **CatalogueRow** per **session**. Post-ADR-0089, the row
  carries session-scoped state (custom_title, parent_session_id, resume_id) plus an `identity_key` FK
  pointing at S6b (identities). Legacy identity-relevant columns (role, cluster, pr_*, gus_work,
  work_unit_id, grouping_id, key, stage, status_line) still exist on the row for now — dropped in a later
  refactor step. The mirror keeps them in sync with the identity table.
- **Inputs:** a DB handle + sessionId; mutations also take a value + `now` timestamp.
- **Outputs:** a **CatalogueRow** (includes `identityKey`) / lists of sessionIds / void (mutations).
- **Composes:** S6b (identity_key FK).
- **Code:** `catalogue/db-schema.ts` (types, open, migrations), `catalogue/db-queries.ts` (hydration and reads),
  `catalogue/db-mutations.ts` (raw writes). The enforced dependency direction is schema ← queries ← mutations;
  sanctioned mutation importers are bounded by `catalogue/mutation-boundary.test.ts`.

### S6b · Identity + per-role attributes  ·  [U2, P0, ADR-0089]
- **Definition:** the `identities` table — one row per durable work-item identity, keyed by the structured
  `<cluster>:<role>:<work_ref>` string. Carries cluster, role, kind (fleet|core), grouping_id, stage,
  status_line, lifecycle, meta. Fleet roles get a matching row in `identity_<role_slug>` (materialized
  at boot from `role.toml + identity-schema.toml`) with role-declared attribute columns.
- **Inputs:** a DB handle + identity_key; mutations take a fields patch (universal vs per-role routed
  automatically by `setIdentityFields`).
- **Outputs:** an `IdentityRow` (joined with per-role attrs).
- **Composes:** S6 (sessions ← identity_key FK), S6c (groupings ← grouping_id FK).
- **Code:** `catalogue/identities.ts`, `catalogue/identity-schema.ts`, `catalogue/identity-command.ts`.

### S6c · Groupings + inboxes + identity_state  ·  [U2, P1, ADR-0089]
- **Definition:** three universal tables that hold cross-identity data:
  - `groupings` — display metadata (label, url, short_name, notes, context) for epics/sprints/etc.
  - `inboxes` — durable per-identity messages, keyed by identity_key.
  - `identity_state` — per-identity key/value scratch state.
- **Code:** `state/groupings-db.ts`, `inbox/inbox-db.ts`, plus their CLI wrappers.

### S7 · SessionRow + index/reindex  ·  [U1, P1]
- **Definition:** the ephemeral **index** — parse each transcript file into a **SessionRow** (cwd, project,
  timestamps, **resumeId**, cost/tokens, user-turns, tick cadence, resolved **title**) and incrementally
  reindex (only re-parse files whose mtime/size changed).
- **Inputs:** transcript files + host name; a DB handle.
- **Outputs:** upserted **SessionRow**s; `ReindexStats {scanned, parsed, skipped, removed}`.
- **Composes:** nothing structural (reads files); shares the **sessionId**/**resumeId** vocabulary with S6.
- **Code:** `index/index.ts`, `index/schema.ts`.

### S8 · lineage / predecessors  ·  [part of U3]
- **Definition:** compute a **session**'s **lineage** — the other **sessions** sharing its
  **identity-key**, oldest→newest — by joining **catalogue** rows (S6) with **index** transcript timestamps
  (S7).
- **Inputs:** the catalogue rows map + the index paths map + a sessionId.
- **Outputs:** an ordered list of predecessor sessions.
- **Composes:** S2 (identity-key uses work-unit), S6, S7.
- **Code:** `catalogue/lineage.ts`.
- **⚠ Status:** the tie-break returns 0 when both timestamps are null → nondeterministic order (D2, P0,
  one-line fix).

---

## TIER 3 — hook resolution & identity runtime

### S12 · responsibility → identityDir + inbox  ·  [U14, P2]
- **Definition:** map a **responsibility** to its **identity** runtime dir, and operate its **inbox** —
  write a **message** atomically, **drain** move-on-drain, list pending.
- **Inputs:** a runtime root + a **responsibility**; for write: sender/body/stamp.
- **Outputs:** the identity dir path; message paths / drained `InboxMessage[]`.
- **Composes:** S2 (work-unit is part of the responsibility key).
- **Code:** `inbox/identity-path.ts`, `inbox/inbox.ts`.

### S13 · role-def loading  ·  [part of U8/U11]
- **Definition:** read a **role-def** from files — parse **role.toml** for **kind**/**resume_command** and
  derive homeDir/**skills**/**commands**/**hooks** from the role directory (files-as-truth, no cache).
- **Inputs:** a role directory + role name + optional cluster.
- **Outputs:** a `RoleDef` (or null); fail-open on malformed TOML.
- **Composes:** nothing structural.
- **Code:** `roles/role-files.ts`.

### S14 · hook level resolution  ·  [part of U10]
- **Definition:** the pure **resolution** from a **CatalogueRow** to the ordered **level** list
  (`user→cluster→role→epic→work-unit→identity`) and each level's config dir — never reads cwd/env.
- **Inputs:** a **CatalogueRow** + a ctx `{configRoot, runtimeRoot, roleHomeDir}`.
- **Outputs:** an ordered `ResolvedLevel[]`.
- **Composes:** S2 (work-unit level), S12 (identity dir), S13 (roleHomeDir).
- **Code:** `hooks/resolve-levels.ts`.

### S15 · effective hook config  ·  [U10, P1]
- **Definition:** read each **level**'s `.ccs-hooks/<type>` file and fold them with the type's **merge
  strategy** into one effective config, tracking a `degraded` flag when a layer errors.
- **Inputs:** a **CatalogueRow** + a **hook type** name + ctx.
- **Outputs:** `EffectiveConfig {effective, layers, degraded, errors}`.
- **Composes:** S14 (levels), S5 (merge combinators).
- **Code:** `hooks/resolve-config.ts`.

---

## TIER 4 — the spawn flow

### S19 · spawn contract  ·  [U9, P0]
- **Definition:** the born-correct gate (narrowed by ADR-0073): refuse a worker **spawn** carrying PR facts
  when its cwd is not the PR's feature-branch worktree; **core** roles pass through.
- **Inputs:** spawn facts and the cwd's worktree state.
- **Outputs:** an error string, or null (OK to spawn).
- **Composes:** S2 (work-unit).
- **Code:** `catalogue/spawn-contract.ts`.

### S21 · spawn a new session  ·  [part of U9 + new-session]
- **Definition:** mint a **sessionId**, resolve the **spawn-location** (**hook**), run the **spawn
  contract**, and write **catalogue** metadata (forward reference). Then either print the id
  (`--print-id`) or launch inline in the current terminal (`--inline`); one of the two is required.
- **Inputs:** parsed `NewSessionOpts` (role, cluster, kind, work-unit facts, cwd, prompt, …).
- **Outputs:** exit code; a reserved or launched **session**.
- **Composes:** S19 (contract), S15 (spawn-location config), S6 (write metadata), S13 (role-def
  validation).
- **Code:** `resume/new-session.ts`.

---

## TIER 5 — hooks firing & the pr-watch cluster

### S23 · hook firing (SessionStart / Stop)  ·  [U11, P0]
- **Definition:** at a Claude lifecycle moment, resolve the **effective hook config** (S15) and act:
  SessionStart injects **claude-md** context and runs **start actions** (**arm**, **drain-inbox**); Stop
  runs **meta-update** refresh + the phase rubric.
- **Inputs:** the firing session's row + source (`startup`/`resume`/…).
- **Outputs:** additionalContext text; side effects (drained **inbox**).
- **Composes:** S15 (config), S12 (inbox drain), S6 (meta touch).
- **Code:** `hooks/register-command.ts`, `hooks/start-actions.ts`, `hooks/worker-stop-command.ts`.
- **⚠ Status:** SessionStart & Stop are double-registered in `settings.json` → every hook fires 2× (P0).

### S24 · phase model (engine-composed stage)  ·  [U28, P0]
- **Definition:** a PR worker's stage is now 100% engine-composed on the board's `data.stage`
  (ADR-0077 phase-first board + ADR-0079 D5): `building → milad-review → in-review → approved →
  merged`, sensed from GitHub state + CI + `meta.milad_review`. The catalogue.stage column is a
  sensor-written render cache (ADR-0079); workers never write stage. `activity` was retired in
  v30 (2026-07-13). The one worker-authored escalation path is `result.decisionsNeeded`, which
  the sensor's turn-end event surfaces via `drain_events.py`.
- **Inputs:** engine sensing (GitHub, CI, `meta.milad_review`), Milad (`/prwatch:approve`).
- **Outputs:** **data.stage** on the composed row; **catalogue.stage** cached from it.
- **Composes:** S6 (the column, now a cache).
- **Status:** built. Verified end-to-end 2026-07-14: 13 rows composed with a stage, 24
  catalogue rows populated by `catalogue_sync`.

### S25 · the roles (control / concierge / slack-scout / eval / pr-agent / designer)  ·  [U22–U27]
- **Definition:** the six **role**s of the **pr-watch** **cluster**, each a **loop** or **session** whose
  behavior is its **skills**/**commands** and whose runtime is its **identity** (**inbox** + **state**).
  **control** senses and drives; **concierge** talks to Milad; **slack-scout** senses Slack; **eval**
  grades; **pr-agent** owns one **work-unit**; **designer** designs.
- **Inputs:** each role's **role-def** (S13) + **identity** runtime (S12) + resolved **hooks** (S15).
- **Outputs:** their actions (sensing, routing, PR work) + reports.
- **Composes:** S12, S13, S15, S23; workers are born through S19/S21.
- **⚠ Status:** all run daily but none verified end-to-end live this arc (P1).

### S26 · sense + board/gate/pending  ·  [U31/U32, P1/P2]
- **Definition:** the engine **sense** step reads git/GitHub/Slack and writes **cluster state** (**board**/
  **gate**/**pending**) via **mergeFields**; the **control** **tick** `!`-injects those docs. State is
  sensor-driven, never session-remembered.
- **Inputs:** git/GitHub/Slack facts; the cluster.
- **Outputs:** updated **cluster state** docs; PR facts stamped onto **CatalogueRow**s.
- **Composes:** S4 (state docs), S6 (stamp PR facts).
- **Code:** `engine/scripts/catalogue_sync.py`, `sense.sh`.

### S27 · the gate + lifecycle marks  ·  [U29/U30, P1]
- **Definition:** the **gate** invariant — a PR clears internal review AND **miladReview** before any public
  review — enforced across the loop; and **mark**, the control-owned **completed**/**archived** lifecycle
  transition (workers never self-mark; **retired** sessions are never resumed).
- **Inputs:** **miladReview** + sensed review facts (gate); sensed merge/deploy facts (mark).
- **Outputs:** gate pass/hold; lifecycle bits on the **CatalogueRow**.
- **Composes:** S6 (lifecycle + miladReview), S24 (stage), S26 (sensed facts).

---

## The big flows, as compositions (reading key)
- **`ccs session new`** = S21 = S19(contract) + S13(role-def) + S15(spawn-location) + S6(write).
- **SessionStart** = S23 = S15 + S12(drain).
- **the pr-watch loop** = S25 roles driving S26(sense) → S24(phase) → S27(gate/mark), workers born via S21.

Naming-debt reconciliation (from the glossary) is cross-cutting and touches S6 (cluster/system, epic/
grouping, key/event, role/skill, phase columns) + S2 (work-unit drift) — fixing it makes every unit above
readable in one vocabulary.
