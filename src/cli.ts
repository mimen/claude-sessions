import pkg from "../package.json" with { type: "json" };
import { formatBytes, formatAge } from "./store.ts";
import { existsSync } from "node:fs";
import { ensureDataDir, DB_PATH, CATALOGUE_PATH, CATEGORY_REGISTRY_PATH } from "./paths.ts";
import { openIndex } from "./index/schema.ts";
import type { Database } from "bun:sqlite";
import { listByRecency, titleOf } from "./index/index.ts";
import { buildCostRollup } from "./index/cost-rollup.ts";
import { formatCost } from "./cost.ts";
import { openCatalogue } from "./catalogue/db-schema.ts";
import { getAll, getRow, lifecycleOf, parentEdges, identityKeyOf, sessionsForCluster, displayTitle } from "./catalogue/db-queries.ts";
import { toMember, buildClusterMap, renderClusterMap, clusterMapToJson } from "./catalogue/cluster-map.ts";
import { isIncognito } from "./catalogue/incognito.ts";
import { whoami, rename, mark, tag, key, parent, role, gusWork, sessionEpic, project, setClusterCmd, status, name, stage, metaSet, meta } from "./catalogue/commands.ts";
import { newSession } from "./resume/new-session.ts";
import { locationCommand } from "./locations/command.ts";
import { doctorCommand } from "./doctor/command.ts";
import { launcherCommand } from "./launcher/command.ts";
import { boardCommand } from "./catalogue/board-command.ts";
import { catalogueServiceCommand } from "./catalogue-service/command.ts";
import { refreshCatalogueAuthority } from "./catalogue-service/client.ts";
import { clusterInitCommand } from "./cluster/init-command.ts";
import { syncRoles } from "./roles/sync-roles.ts";
import { rolesCommand } from "./catalogue/roles-command.ts";
import { hookRunCommand } from "./hooks/hook-run.ts";
import { hooksCommand } from "./hooks/hooks-command.ts";
import { catchUpCommand } from "./hooks/catch-up-command.ts";
import { inboxCommand } from "./inbox/inbox-command.ts";
import { stateCommand } from "./state/state-command.ts";
import { groupingCommand } from "./state/grouping-command.ts";
import { catalogueExportCommand } from "./catalogue/export-command.ts";
import { identityCommand, identityResolveCommand } from "./catalogue/identity-command.ts";
import { sessionCommand } from "./catalogue/session-command.ts";
import { sessionFieldsCommand } from "./catalogue/session-fields-command.ts";
import { historicalDetachedChildBackfillCommand } from "./catalogue/historical-detached-child-backfill.ts";
import { categoryBackfillCommand } from "./catalogue/category-backfill.ts";
import { getCrashReporter, installCrashLog, summarizeArgv } from "./crashlog.ts";
import { SESSION_CLASS_ROLLOUT_AT } from "./session-class.ts";
import { getAllCategoryAssignments, resolveEffectiveCategory } from "./categories/assignment.ts";
import { categoryCommand } from "./categories/command.ts";
import { categoryBySlug, loadCategoryRegistry } from "./categories/registry.ts";
import { usageCommand } from "./usage/command.ts";

const HELP = `ccs — catalogue and manage Claude Code sessions

Post-ADR-0089 model: sessions are the ephemeral instances; IDENTITIES hold durable state.
For durable per-work-unit writes (stage, status_line, meta.*, grouping, PR facts, review URL)
use \`ccs identity …\`; for per-run session state (title, parent, lifecycle) use \`ccs session …\`.

Usage:
  ccs location list|show|match|register|retire      Manage curated session launch locations
  ccs reindex         Refresh through the host-local catalogue authority
  ccs catalogue-service start|status|check|stop|refresh   Manage and verify the on-demand local authority
  ccs ls [--auxiliary] [--category <slug>]  Print and filter indexed sessions with effective category
  ccs category analytics [--json]             Group retained-root activity, tokens, lifecycle, and spend by category
  ccs category validate [--json]              Check workspace-root deployment and active location mappings
  ccs tree [--auxiliary]  Causal tree with recursive self/total cost
  ccs whoami          Print the current session id (CLAUDE_CODE_SESSION_ID)
  ccs launcher install  Install the CCS shim, named wrappers, and shell initialization
  ccs usage [--provider <id>] [--json]     Point-in-time usage across Codex, Anthropic,
                                           Grok (--json = snapshot contract)
  ccs usage sources|doctor                 Adapter provenance, or adapter health only
  ccs doctor sessions [--json]  Report post-rollout unclassified or provenance-missing sessions
  ccs doctor launcher [--json]  Report deployed-vs-origin and installed-vs-config launcher drift
  ccs doctor categories [--json] [--deep]  Report life-domain category drift across every surface
  ccs doctor models [--json]  Report model declarations that use the wrong context window

Identities (durable, per-work-unit — ADR-0089):
  ccs identity mint <key> --cluster=<c> --role=<r> [--grouping=<g>]
  ccs identity set <key> --field=value [...]      Universal or per-role attrs (schema-routed)
  ccs identity <key>                              Read one identity (+ per-role attrs join)
  ccs identity ls [--cluster=<c>] [--role=<r>] [--kind=core|fleet] [--completed] [--saved]
  ccs identity complete|save|uncomplete|unsave <key>  Lifecycle (cascades to attached sessions)
  ccs identity path <key> [--new]                 Deterministic scratch dir for the identity
  ccs identity sessions <key>                     List sessions attached to this identity
  ccs identity lineage <key> [--search "<q>"]     Bodies in succession + transcript search
  ccs identity resolve --session <sid> [--json]   Session → identity key + facts (ADR-D1)

Sessions (ephemeral, per-run):
  ccs session <id|.>                              Read a session's row + linked identity
  ccs session set <id> --identity=<key> [--title="..."] [--parent=<id>] [--parked=<task>]
  ccs session unset <id> --identity|--title|--parent|--parked
  ccs session title <id> "text"                   Custom title
  ccs session complete|save|uncomplete|unsave <id>   Per-session lifecycle
  ccs session new <--top-level|--child-of <uuid|.>> <--print-id|--inline> [flags]
                         Mint id and classify at birth. --print-id reserves and prints the id (launch it
                         yourself with \`claude --session-id <id>\`); --inline launches it in this terminal
    explicit identity: --identity=<key> --cluster=<c> --role=<r> (must match stored identity; cannot combine with --key)
    flags: --cluster --role --title --cwd <dir> --location <key> --category <slug>
           --prompt "..." --permission-mode <mode> --require-capability <name> (repeatable)
           --model <canonical-model-id> (derives launcher; cannot combine with --via)
           --pr-repo owner/repo --pr-number 123 --gus-work W-...
           --incognito (born hidden: no listing, never quoted into another session)
           --via <launcher> (legacy policy-less launcher selection, e.g. claude-native)
           role.toml model policy: canonical IDs compile launcher + --model; it rejects --via/--model
  ccs session incognito [<id>|.] [--off]          Hide from every listing; never quoted elsewhere
  ccs session destroy <id|.> [--confirm <id>]     IRREVERSIBLE erase of the session and its subtree
                         Bare invocation prints the manifest and deletes nothing.
  ccs session-fields <sid> --json '{...}' [--sensor <name>]  Atomic multi-field write (ADR-0078)
  ccs historical-backfill detached-children --expect-sha256 <digest> [--apply]
                         Dry-run/apply the reviewed exact historical auxiliary manifest
  ccs historical-backfill rollback --operation <uuid> [--apply]
                         Restore one audited historical backfill's managed fields
  ccs category-backfill apply --expect-sha256 <digest> [--manifest path] [--apply]
  ccs category-backfill rollback --operation <uuid> [--apply]
                         Normalize existing domain tags through an audited, reversible boundary

Legacy per-session verbs (still work; will migrate to \`ccs session …\` in a later sweep):
  ccs meta [<id>|.]                               Show a session's row (identity join included)
  ccs meta [<id>|.] <key> <value> [--off]         Set meta.<key> (mirrors to identity meta)
  ccs rename [<id>|.] "<name>"                    Alias for \`ccs session title\`
  ccs mark [<id>|.] --completed [--off]           Legacy Done/reopen surface (archive remains a Done alias)
  ccs tag [<id>|.] "<Entity>" [--remove]          Add/remove a tag; domain:<slug> is validated and locked
  ccs parent [<id>|.] <parent-id|.> [--off]       Set/clear the spawning parent
  ccs status [<id>|.] "<line>" [--off]            Freeform status pill (mirrors to identity.status_line)
  ccs name [<id>|.] "<short name>" [--off]        Short tab name (<=35 chars)
  ccs stage [<id>|.] [<value> --sensor <name>]    Read/write pipeline stage (sensor-only write)
  ccs new-session <--top-level|--child-of <uuid|.>> [flags]  Legacy alias for \`ccs session new\`

Clusters & board:
  ccs cluster <c> [--expand] [--json]             Cluster map: members by role and lifecycle
  ccs cluster init <name> [--role <r>]            Scaffold a minimal cluster
  ccs board <c> [--json|--text]                   Board: per-identity truth view
  ccs board <c> --identity <key> [--text]         Read one row by identity
  ccs board <c> --session <sid> [--text]          Read via session → identity resolve
  ccs board <c> --recompose <key> | --recompose-all   Sync recompose
  ccs catalogue export --cluster <c> [--role <r>] [--category <slug>] [--json]   Machine-readable projection
  ccs grouping upsert <id> --cluster=<c> --role=<r> [--label="..."] [--url=...]
  ccs decide <c> record|reopen|check|list ...     Decision ledger (dispositions)

Inbox & state:
  ccs inbox send|drain|pending                    Durable per-identity messaging (ADR-0028)
  ccs state get                                   Read a sensor state doc (--cluster <c> or --role <r> …)

Hooks & health:
  ccs hook run <name>                             Run a named ccs hook (session-start | stop) from stdin
  ccs hooks explain|lint                          Inspect ccs hook wiring
  ccs self-check <id>                             Turn-end self-check sidecar
  ccs catch-up [<id>|.]                           Surface unseen cluster CHANGELOG entries
  ccs context-check [--json]                      Peak-context guard for long loops

Roles & skills:
  ccs roles [ls|upsert|rm]                        Manage the roles registry
  ccs sync-roles                                  Materialize roles into ~/.claude (symlink reconcile)
  ccs skills                                      Machine-wide skill registry (\`ccs skills --help\`)

  ccs --version       Print version
  ccs --help          Show this help
`;

/** Entry point. Routes argv to a command; returns a process exit code. */
export async function main(argv: string[]): Promise<number> {
  const reporter = installCrashLog();
  const args = argv.slice(2);
  const invocation = summarizeArgv(args);
  reporter.invocation(invocation);
  reporter.breadcrumb("cli.start", invocation);

  if (args[0] === "session" && args[1] === "list") args.splice(0, 2, "ls");
  const command = args[0];
  if (args.includes("--version") || args.includes("-v")) {
    console.log(pkg.version);
    return 0;
  }
  if (command === undefined || args.includes("--help") || args.includes("-h") || command === "help") {
    console.log(HELP);
    return 0;
  }

  switch (command) {
    case "reindex":
      return await reindex();
    case "catalogue-service":
      return await catalogueServiceCommand(args.slice(1));
    case "ls": {
      const categoryIndex = args.indexOf("--category");
      const category = categoryIndex >= 0 ? args[categoryIndex + 1] : undefined;
      if (categoryIndex >= 0 && (!category || category.startsWith("--"))) {
        console.error("--category requires a slug");
        return 1;
      }
      return ls({
        all: args.includes("--all"),
        loops: args.includes("--loops"),
        auxiliary: args.includes("--auxiliary"),
        category,
      });
    }
    case "category":
      return categoryCommand(args.slice(1));
    case "tree":
      return tree({ all: args.includes("--all"), auxiliary: args.includes("--auxiliary") });
    case "location":
      return locationCommand(args.slice(1));
    case "usage":
      return usageCommand(args.slice(1));
    case "doctor":
      return doctorCommand(args.slice(1));
    case "launcher":
      return launcherCommand(args.slice(1));
    case "whoami":
      return whoami();
    case "meta": {
      const parsed = classifyMetaArgs(args.slice(1));
      switch (parsed.mode) {
        case "read":  return meta(parsed.id);
        case "set":   return metaSet(parsed.id, parsed.key, parsed.value, parsed.flags);
        case "error":
          console.error(parsed.message);
          return 1;
      }
    }
    case "rename":
      return rename(args[1], args.slice(2).filter((a) => !a.startsWith("--")).join(" "));
    case "mark":
      return mark(args[1], args.slice(2).filter((a) => a.startsWith("--")));
    case "tag":
      return tag(args[1], args.slice(2).find((a) => !a.startsWith("--")), args.slice(2).filter((a) => a.startsWith("--")));
    case "key":
      return key(args[1], args.slice(2).find((a) => !a.startsWith("--")), args.slice(2).filter((a) => a.startsWith("--")));
    case "parent":
      return parent(args[1], args.slice(2).find((a) => !a.startsWith("--")), args.slice(2).filter((a) => a.startsWith("--")));
    case "project":
      return project(args[1], args.slice(2).find((a) => !a.startsWith("--")), args.slice(2).filter((a) => a.startsWith("--")));
    case "set-cluster":
      return setClusterCmd(args[1], args.slice(2).find((a) => !a.startsWith("--")), args.slice(2).filter((a) => a.startsWith("--")));
    case "role":
      return role(args[1], args.slice(2).find((a) => !a.startsWith("--")), args.slice(2).filter((a) => a.startsWith("--")));
    case "gus-work":
      return gusWork(args[1], args.slice(2).find((a) => !a.startsWith("--")), args.slice(2).filter((a) => a.startsWith("--")));
    case "epic":
      return sessionEpic(args[1], args.slice(2).find((a) => !a.startsWith("--")), args.slice(2).filter((a) => a.startsWith("--")));
    case "status":
      // status takes a full freeform LINE, so join all non-flag args (not just the first token).
      return status(args[1], args.slice(2).filter((a) => !a.startsWith("--")).join(" ") || undefined, args.slice(2).filter((a) => a.startsWith("--")));
    case "name":
      // name takes a full short LINE (the display name), so join all non-flag args.
      return name(args[1], args.slice(2).filter((a) => !a.startsWith("--")).join(" ") || undefined, args.slice(2).filter((a) => a.startsWith("--")));
    case "stage": {
      // D5: --sensor <name> is a flag-value pair — pass the whole arg tail so stage() can find
      // both the flag AND its value. The value token doesn't start with -- so it wouldn't survive
      // the naive "flags = args starting with --" filter used elsewhere.
      const tail = args.slice(2);
      const value = tail.find((a, i) => !a.startsWith("--") && tail[i - 1] !== "--sensor");
      return stage(args[1], value, tail);
    }
    case "new-session":
      return newSession(args.slice(1));
    case "hook": {
      // ADR-0089 step 8: `ccs hook <verb>` — hook plumbing noun (run/explain/lint).
      const verb = args[1];
      switch (verb) {
        case "run":
          return await hookRunCommand(args.slice(2));
        case "explain":
        case "lint":
          return hooksCommand([verb, ...args.slice(2)]);
        default:
          console.error("usage: ccs hook <run|explain|lint> ...");
          return 1;
      }
    }
    case "hooks":
      // Legacy: `ccs hooks <explain|lint>` — kept until step 10 hook prose sweep.
      return hooksCommand(args.slice(1));
    case "catch-up":
      // `ccs catch-up [<id>|.]` — surface unseen cluster CHANGELOG entries + advance the stamp
      // (ADR-0058). Per-tick companion to the catch-up start action, for long-lived loops.
      return catchUpCommand(args.slice(1));
    case "context-check": {
      const { contextCheckCommand } = await import("./hooks/context-check.ts");
      return contextCheckCommand(args.slice(1));
    }
    case "decide": {
      const { suppressCommand } = await import("./state/suppress.ts");
      return suppressCommand(args.slice(1));
    }
    case "inbox":
      return inboxCommand(args.slice(1));
    case "state":
      return stateCommand(args.slice(1));
    case "grouping":
      return groupingCommand(args.slice(1));
    case "roles":
      return rolesCommand(args.slice(1));
    case "sync-roles":
      return syncRolesCmd(args.includes("--dry-run"), args.includes("--hooks"));
    case "cluster": {
      // ADR-0089 step 8: `ccs cluster <verb>` — the cluster-scoped noun.
      const verb = args[1];
      switch (verb) {
        case "init":
          return clusterInitCommand(args.slice(2));
        case "board":
          // `ccs cluster board <c> [--json|--text|--identity=…|--recompose[=…]]`
          return boardCommand(args.slice(2));
        case "catch-up":
          return catchUpCommand(args.slice(2));
        case "decide": {
          const { suppressCommand } = await import("./state/suppress.ts");
          return suppressCommand(args.slice(2));
        }
        case "sync-roles":
          return syncRolesCmd(args.includes("--dry-run"), args.includes("--hooks"));
        default:
          // Bare cluster slug — the map view (was: `ccs cluster <c>`).
          return clusterView(verb, args.includes("--expand") || args.includes("--all"), args.includes("--json"));
      }
    }
    case "catalogue":
      // ADR-D1: `ccs catalogue export --cluster <c> ...` — the authorized read path for cluster
      // engines (compose_board.py etc). Replaces direct sqlite3 access to catalogue.db.
      return catalogueExportCommand(args.slice(1));
    case "identity":
      // ADR-0089 step 6: `ccs identity <verb>` — primary CLI surface for durable per-work-item
      // state. `resolve` stays as a legacy verb for engines until step 9 rewrites them.
      return identityCommand(args.slice(1));
    case "session-fields":
      // ADR-0078 finish-line: atomic multi-field write for cluster hot-path composers.
      // `ccs session-fields <sid> --json '{...}' [--sensor <name>]`
      return sessionFieldsCommand(args.slice(1));
    case "historical-backfill":
      return historicalDetachedChildBackfillCommand(args.slice(1));
    case "category-backfill":
      return categoryBackfillCommand(args.slice(1));
    case "session":
      // ADR-0089 step 7: `ccs session <verb>` — per-session CLI noun. See session-command.ts.
      return await sessionCommand(args.slice(1));
    case "board":
      return boardCommand(args.slice(1));
    case "self-check": {
      // `ccs self-check <session-id>` — the turn-end sidecar (ADR-0063 v2). Runs a cheap
      // claude -p against the session's recent transcript + rubric, executes any `ccs` state
      // updates the model decides on. Normally spawned detached by the worker Stop hook when
      // CCS_SELF_CHECK_MODE=sidecar; runnable by hand for debugging.
      const sid = args[1];
      if (!sid) {
        console.error("usage: ccs self-check <session-id>");
        return 1;
      }
      const { runSelfCheck } = await import("./hooks/self-check-sidecar.ts");
      return await runSelfCheck({ sessionId: sid });
    }
    case "skills": {
      const { skillsCommand } = await import("./skills/command.ts");
      return await skillsCommand(args.slice(1));
    }
    default:
      console.error(`Unknown command: ${command}\n`);
      console.error(HELP);
      return 1;
  }
}

/** Ask the single-writer catalogue authority to refresh the existing incremental Index. */
async function reindex(): Promise<number> {
  getCrashReporter()?.breadcrumb("cli.reindex.start");
  ensureDataDir();
  const refreshed = await refreshCatalogueAuthority({ force: true });
  if (!refreshed.ok) {
    getCrashReporter()?.breadcrumb("cli.reindex.failure", { stage: "catalogue-service" });
    console.error(refreshed.error.message);
    return 1;
  }

  const result = refreshed.value;
  console.log(
    `Indexed ${result.stats.scanned} session${result.stats.scanned === 1 ? "" : "s"} ` +
      `(${formatBytes(result.totalBytes)}) from ${result.storePath} [host: ${result.host}]`,
  );
  console.log(
    `  ${result.stats.parsed} parsed, ${result.stats.skipped} unchanged, ${result.stats.removed} removed ` +
      `(generation ${result.sourceStatus.generation})`,
  );
  if (result.totalCostUSD > 0) {
    console.log(`  ${formatCost(result.totalCostUSD)} total API-equivalent spend across the store`);
  }
  getCrashReporter()?.breadcrumb("cli.reindex.success", { scanned: result.stats.scanned });
  return 0;
}


/** Table of indexed sessions, joined with catalogue metadata. */
function ls(opts: { all: boolean; loops: boolean; auxiliary: boolean; category?: string }): number {
  ensureDataDir();
  const db = openIndex(DB_PATH());
  const cat = openCatalogue(CATALOGUE_PATH());
  try {
    const indexedRows = listByRecency(db, true);
    const catalogue = getAll(cat);
    // Incognito rows are dropped from `rows` itself, not skipped in the render loop below, because
    // the footer reports `rows.length - shown` as "N hidden … --all to show". Skipping later would
    // leave an incognito session counted there — announcing that something exists, and pointing at
    // a flag that will not reveal it.
    const rows = indexedRows.filter((row) => !row.isSubagent && !isIncognito(catalogue.get(row.sessionId)));
    if (rows.length === 0) {
      console.log("No sessions indexed. Run `ccs reindex` first.");
      return 0;
    }
    const categoryAssignments = getAllCategoryAssignments(cat);
    const categoryRegistry = loadCategoryRegistry(CATEGORY_REGISTRY_PATH());
    if (!categoryRegistry.ok) console.warn(`ccs ls: ${categoryRegistry.error.message}`);
    const categoryEdges = parentEdges(cat);
    const categoryParents = new Map(categoryEdges.map((edge) => [edge.sessionId, edge.parentId]));
    const knownCategorySessions = new Set([...catalogue.keys(), ...rows.map((row) => row.sessionId)]);
    const categoryClasses = new Map([...catalogue].map(([id, row]) => [id, row.sessionClass]));
    const rollup = buildCostRollup(indexedRows, categoryEdges);
    const srcMark = { native: "★", codex: "✎", fallback: " " } as const;
    let shown = 0;
    const displayedSessionIds = new Set<string>();
    for (const r of rows) {
      const c = catalogue.get(r.sessionId) ?? null;
      const category = resolveEffectiveCategory(
        r.sessionId,
        categoryAssignments,
        categoryParents,
        knownCategorySessions,
        categoryClasses,
      );
      if (opts.category && category.slug !== opts.category) continue;
      const lifecycle = lifecycleOf(c);
      const keyValue = identityKeyOf(c);
      if (!opts.all && (lifecycle === "archived" || lifecycle === "saved")) continue;
      if (!opts.auxiliary && c?.sessionClass === "auxiliary") continue;
      if (opts.loops && c?.kind !== "loop") continue;
      // A child in the constellation gets a ↳ marker inside the (padded) title cell, keeping columns aligned.
      const childMark = c?.parentSessionId ? "↳ " : "";
      const title = pad(childMark + displayTitle(c ?? null, r.title), 42);
      const isRecentUnclassified = c?.sessionClass == null && r.firstTs != null
        && Date.parse(r.firstTs) >= Date.parse(SESSION_CLASS_ROLLOUT_AT);
      const classification = c?.sessionClass === "auxiliary" ? "AUX " : isRecentUnclassified ? "UNCLASSIFIED " : "";
      const badge = pad((c?.kind === "loop" ? "LOOP " : "") + classification + lifecycle, 28);
      const sk = pad(c?.role ? `⚙${c.role}` : "", 14);
      const key = pad(keyValue ? `⊞${keyValue}` : "", 18);
      const project = pad(r.projectName, 16);
      const categoryDefinition = category.slug && categoryRegistry.ok
        ? categoryBySlug(categoryRegistry.value, category.slug)
        : null;
      const categoryLabel = pad(
        category.slug
          ? categoryRegistry.ok && !categoryDefinition
            ? `invalid:domain:${category.slug}`
            : `domain:${category.slug}`
          : "uncategorized",
        24,
      );
      const age = pad(formatAge(r.lastTs), 5);
      const totalCost = rollup.bySessionId.get(r.sessionId)?.totalCost ?? r.costUSD;
      const cost = pad(formatCost(totalCost), 7);
      console.log(`${srcMark[r.titleSource]} ${title} ${badge} ${sk}${key}${project} ${categoryLabel} ${age} ${cost} ${r.msgCount}m`);
      displayedSessionIds.add(r.sessionId);
      shown++;
    }
    const hasDisplayedAncestor = (sessionId: string): boolean => {
      const visited = new Set<string>([sessionId]);
      let current = categoryParents.get(sessionId);
      while (current && !visited.has(current)) {
        if (displayedSessionIds.has(current)) return true;
        visited.add(current);
        current = categoryParents.get(current);
      }
      return false;
    };
    const shownSpend = [...displayedSessionIds]
      .filter((sessionId) => !hasDisplayedAncestor(sessionId))
      .reduce((sum, sessionId) => sum + (rollup.bySessionId.get(sessionId)?.totalCost ?? 0), 0);
    const hidden = rows.length - shown;
    console.log(
      `\n${shown} sessions · ${formatCost(shownSpend) || "$0"} displayed-root spend  ` +
        `(★ native ✎ codex · LOOP=loop · ⚙=role · ↳=child · ⊞=key · domain:=effective category · $=API-equivalent cost incl. subagents)` +
        (opts.category ? ` · category=${opts.category}` : "") +
        (hidden > 0 && !opts.all ? ` · ${hidden} hidden (Saved/filtered; --all to show)` : ""),
    );
  } finally {
    db.close();
    cat.close();
  }
  return 0;
}

/**
 * Constellation view: the parent→child edges from the catalogue, with children nested under their
 * parent. A "root" is any parent that isn't itself someone's child; on a pure cycle we fall back to
 * every parent as a root, and a seen-set guards the recursion so a cycle prints once, not forever.
 */
function tree(opts: { all: boolean; auxiliary: boolean }): number {
  ensureDataDir();
  const db = openIndex(DB_PATH());
  const cat = openCatalogue(CATALOGUE_PATH());
  try {
    const edges = parentEdges(cat);
    if (edges.length === 0) {
      console.log("No causal session edges yet. Link one with `ccs parent <id|.> <parent-id|.>`.");
      return 0;
    }
    const allRows = listByRecency(db, true);
    const catMap = getAll(cat);
    const rowById = new Map(allRows.filter((row) => !row.isSubagent).map((row) => [row.sessionId, row]));
    const visible = (id: string): boolean => {
      const row = catMap.get(id);
      if (isIncognito(row)) return false;
      const lifecycle = lifecycleOf(row ?? null);
      if (!opts.all && (lifecycle === "saved" || lifecycle === "completed")) return false;
      return opts.auxiliary || row?.sessionClass !== "auxiliary";
    };
    const childMap = new Map<string, string[]>();
    const isChild = new Set<string>();
    const memberParents = new Set<string>();
    for (const edge of edges) {
      if (visible(edge.parentId)) memberParents.add(edge.parentId);
      if (!visible(edge.parentId) || !visible(edge.sessionId)) continue;
      const kids = childMap.get(edge.parentId) ?? [];
      kids.push(edge.sessionId);
      childMap.set(edge.parentId, kids);
      isChild.add(edge.sessionId);
    }
    for (const kids of childMap.values()) kids.sort();
    const rollup = buildCostRollup(allRows, edges);
    const rollupFor = (id: string) => {
      const direct = rollup.bySessionId.get(id);
      if (direct) return direct;
      const row = allRows.find((candidate) => candidate.resumeId === id);
      return row ? rollup.bySessionId.get(row.sessionId) : undefined;
    };
    const skillOf = (id: string): string => {
      const role = catMap.get(id)?.role;
      return role ? `  ⚙${role}` : "";
    };
    const classOf = (id: string): string => catMap.get(id)?.sessionClass === "auxiliary" ? "  AUX" : "";
    const costLabel = (id: string): string => {
      const cost = rollupFor(id);
      if (!cost) return "";
      const parts = [`${formatCost(cost.selfCost) || "$0"} self`, `${formatCost(cost.totalCost) || "$0"} total`];
      if (cost.byProvider.claude > 0) parts.push(`Claude ${formatCost(cost.byProvider.claude)}`);
      if (cost.byProvider.gpt > 0) parts.push(`GPT ${formatCost(cost.byProvider.gpt)}`);
      if (cost.byProvider.other > 0) parts.push(`other ${formatCost(cost.byProvider.other)}`);
      return `  ${parts.join(" · ")}`;
    };
    let roots = [...memberParents].filter((parent) => visible(parent) && !isChild.has(parent)).sort();
    if (roots.length === 0) roots = [...memberParents].filter(visible).sort();
    const seen = new Set<string>();
    const print = (id: string, depth: number): void => {
      const indent = depth === 0 ? "" : "  ".repeat(depth - 1) + "↳ ";
      if (seen.has(id)) {
        console.log(`${indent}${labelForId(db, id)}  ↻ (cycle)`);
        return;
      }
      seen.add(id);
      const missing = rowById.has(id) ? "" : "  (unindexed)";
      console.log(`${indent}${labelForId(db, id)}${classOf(id)}${skillOf(id)}${missing}${costLabel(id)}`);
      for (const kid of childMap.get(id) ?? []) print(kid, depth + 1);
    };
    for (const root of roots) print(root, 0);
  } finally {
    db.close();
    cat.close();
  }
  return 0;
}

/** Render the cluster map for a cluster: members grouped by role, lifecycle, how to reach each. */
function clusterView(clusterSlug: string | undefined, expand = false, asJson = false): number {
  if (!clusterSlug) {
    console.error("ccs: missing cluster slug. Usage: ccs cluster <cluster> [--expand] [--json]");
    return 1;
  }
  const db = openIndex(DB_PATH());
  const cat = openCatalogue(CATALOGUE_PATH());
  try {
    const members = sessionsForCluster(cat, clusterSlug).map((sid) => {
      const row = getRow(cat, sid)!;
      const ir = db
        .query("SELECT cwd, resume_id FROM sessions WHERE session_id = $id")
        .get({ $id: sid }) as { cwd: string | null; resume_id: string | null } | null;
      return toMember(row, ir?.cwd ?? null, ir?.resume_id ?? null);
    });
    const map = buildClusterMap(clusterSlug, members);
    if (asJson) {
      // Machine-readable roster for AGENTS to consume each tick (control/concierge/scout/…):
      // all sessions, core + fleet, lifecycle, work-unit, + a metadataGaps roll-up.
      console.log(JSON.stringify(clusterMapToJson(map)));
      return 0;
    }
    if (members.length === 0) {
      console.log(`cluster ${clusterSlug}: no members (nothing tagged cluster=${clusterSlug}).`);
      return 0;
    }
    console.log(renderClusterMap(map, expand));
    return 0;
  } finally {
    db.close();
    cat.close();
  }
}

/** `ccs sync-roles` — materialize the roles registry into ~/.claude (ADR-0022/0034). */
function syncRolesCmd(dryRun: boolean, hookFlag: boolean): number {
  // Roles are read from config FILES now (ADR-0050), so no catalogue is opened.
  const r = syncRoles({ dryRun, hooks: hookFlag });
  const verb = dryRun ? "would create" : "created";
  console.log(`ccs: sync-roles — ${verb} ${r.created}, pruned ${r.pruned}${hookFlag ? `, hooks ${r.hooks}` : ""}`);
  if (r.collisions.length) {
    console.warn(`ccs: skipped ${r.collisions.length} (a non-ccs file is in the way):`);
    for (const c of r.collisions) console.warn(`  ${c}`);
  }
  return 0;
}

/**
 * Classify `ccs meta …` arg-shape into READ / SET / ERROR. Kept as a pure exported helper so the
 * routing contract is unit-testable (cli.ts's switch dispatch is otherwise private to main).
 *
 * The disambiguation problem: the help text has always advertised BOTH shapes on `ccs meta`
 * (read: `ccs meta [<id>|.]`; set: `ccs meta [<id>|.] <key> <value>`), but the dispatch used to
 * unconditionally call the READ handler and DROP any extra args. So `ccs meta . milad_review
 * approved` silently no-op'd — no error, no write. Caught 2026-07-13 when a day of concierge
 * "record Milad's approval" writes were quietly ignored.
 *
 * Rules:
 *   - 0 positionals, no --off       → READ current session
 *   - 1 positional, no --off        → READ that arg's session (or current if it looks like a key)
 *   - >=3 positionals               → SET (first is id-hint, then key, then value)
 *   - 2 positionals, first is id-hint (`.` or hex-id) → SET (id, key, value)
 *   - 2 positionals, first is NOT an id-hint → SET (id=`.`, key=pos0, value=pos1)
 *   - 1 positional + --off          → CLEAR (id=`.`, key=pos0)
 *   - 2 positionals + --off, first is id-hint → CLEAR (id, key)
 *   - anything ambiguous (e.g. >1 positional in a shape that doesn't match set) → ERROR
 *
 * "id-hint" = literally `.` OR a hex-run of >=8 chars (matches a session-id prefix or full uuid).
 * Everything else is treated as a key name. This heuristic accepts `ccs meta abc12345 my_key val`
 * as a set, and `ccs meta my_key val` as a set on the current session — matching what users type.
 */
export type MetaArgs =
  | { mode: "read"; id: string | undefined }
  | { mode: "set"; id: string; key: string; value: string | undefined; flags: string[] }
  | { mode: "error"; message: string };

const META_ID_HINT = /^[0-9a-f-]{8,}$/i;
const isIdHint = (s: string): boolean => s === "." || META_ID_HINT.test(s);
const USAGE = [
  "usage:",
  "  ccs meta [<id>|.]                          # read",
  "  ccs meta [<id>|.] <key> <value>            # set (value JSON-parsed if scalar; else stored as string)",
  "  ccs meta [<id>|.] <key> --off              # clear",
].join("\n");

export function classifyMetaArgs(argsAfterCommand: string[]): MetaArgs {
  const pos = argsAfterCommand.filter((a) => !a.startsWith("--"));
  const flags = argsAfterCommand.filter((a) => a.startsWith("--"));
  const off = flags.includes("--off");

  if (!off && pos.length === 0) return { mode: "read", id: undefined };
  if (!off && pos.length === 1) return { mode: "read", id: pos[0] };

  // set/clear paths
  if (pos.length >= 3) {
    const [id, key, value] = pos;
    if (!isIdHint(id!)) {
      return { mode: "error", message: `ccs meta: first arg "${id}" doesn't look like a session id or "."\n${USAGE}` };
    }
    return { mode: "set", id: id!, key: key!, value, flags };
  }
  if (pos.length === 2 && !off) {
    // Ambiguous: `<id-hint> <key>` (missing value) vs `<key> <value>` (implicit id=`.`).
    // Rule: if the first positional is an id-hint we STILL treat this as a set-missing-value and
    // fail loudly via metaSet's usage error, rather than guessing. This catches the pr-agent
    // typo `ccs meta abc12345 milad_review` (no value) instead of silently no-op'ing.
    if (isIdHint(pos[0]!)) {
      return { mode: "error", message: `ccs meta: value required (or use --off to clear)\n${USAGE}` };
    }
    // <key> <value> — implicit id=`.`
    return { mode: "set", id: ".", key: pos[0]!, value: pos[1], flags };
  }
  if (pos.length === 2 && off) {
    if (!isIdHint(pos[0]!)) {
      return { mode: "error", message: `ccs meta: with --off, first arg must be an id or "."\n${USAGE}` };
    }
    return { mode: "set", id: pos[0]!, key: pos[1]!, value: undefined, flags };
  }
  if (pos.length === 1 && off) {
    return { mode: "set", id: ".", key: pos[0]!, value: undefined, flags };
  }
  if (pos.length === 0 && off) {
    return { mode: "error", message: `ccs meta: --off needs a key\n${USAGE}` };
  }
  return { mode: "error", message: `ccs meta: unrecognized args\n${USAGE}` };
}

/** Short, skimmable label for a session id: `1a2b3c4d… <title>`, degrading to the bare id when unindexed. */
function labelForId(db: Database, id: string): string {
  const short = `${id.slice(0, 8)}…`;
  const title = titleOf(db, id);
  return title ? `${short} ${title}` : short;
}

/** Pad/truncate a string to an exact display width. */
function pad(text: string, width: number): string {
  const t = text.length > width ? text.slice(0, width - 1) + "…" : text;
  return t.padEnd(width);
}
