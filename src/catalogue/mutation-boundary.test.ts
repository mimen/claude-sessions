import { expect, test } from "bun:test";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import {
  exactAllowlistDifferences,
  importReferences,
  importsModule,
  protectedMutationSql,
} from "./mutation-boundary-scanner.ts";

/** ADR-0068: physical module resolution, not symbol-name matching, enforces catalogue writes. */

const ROOT = new URL("../../", import.meta.url).pathname;
const SRC = join(ROOT, "src");
const SCRIPTS = join(ROOT, "scripts");
const BIN = join(ROOT, "bin");
const DB_MUTATIONS = join(SRC, "catalogue", "db-mutations.ts");
const OLD_DB_BARREL = join(SRC, "catalogue", "db.ts");

const SANCTIONED_MUTATION_IMPORTERS: Record<string, string> = {
  "src/catalogue/commands.ts": "the command layer, the canonical validated and stamped mutation door",
  "src/catalogue/session-fields-command.ts": "the atomic multi-field CLI command surface",
  "src/catalogue/historical-detached-child-backfill.ts": "the reviewed exact-manifest transactional backfill",
  "src/catalogue/destroy.ts": "the confirmed irreversible session-destroy transaction and the incognito mark",
  "src/resume/new-session.ts": "the spawn primitive writes session birth metadata",
  "src/hooks/register.ts": "the SessionStart hook stamps the session heartbeat",
  "src/hooks/worker-stop-command.ts": "the Stop hook stamps the session heartbeat",
  "scripts/backfill-identity-from-cwd.ts": "the one-time identity-from-cwd maintenance script",
  "scripts/dedup-sessions-per-identity.ts": "the reviewed identity deduplication maintenance script",
};

const SANCTIONED_RAW_SQL_WRITERS: Record<string, string> = {
  "src/catalogue/db-schema.ts": "owns catalogue schema creation and migrations",
  "src/catalogue/db-mutations.ts": "owns raw catalogue row and tag mutations",
  "src/categories/assignment.ts": "owns the atomic category tag and provenance mutation",
  "src/catalogue/category-backfill.ts": "owns audited normalization and conflict-aware rollback of historical category state",
  "src/catalogue/identities.ts": "owns identity CRUD",
  "src/catalogue/identity-schema.ts": "materializes declared identity schemas",
  "src/catalogue/session-command.ts": "owns the bounded session purge transaction",
  "src/resume/new-session.ts": "atomically links a newly spawned session to its identity",
  "src/state/groupings-db.ts": "owns grouping persistence in the catalogue database",
  "src/state/groupings-migrate.ts": "migrates legacy grouping state into catalogue storage",
  "src/inbox/inbox-db.ts": "owns inbox persistence in the catalogue database",
  "scripts/backfill-identity-from-cwd.ts": "links catalogue rows to recovered identities in reviewed maintenance",
};

function filesUnder(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      filesUnder(full, out);
      continue;
    }
    if (/\.(?:ts|tsx)$/.test(name)) out.push(full);
  }
  return out;
}

function typescriptEntrypointsUnder(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      typescriptEntrypointsUnder(full, out);
      continue;
    }
    const source = readFileSync(full, "utf8");
    if (
      source.startsWith("#!/usr/bin/env bun\n")
      || (source.startsWith("#!/bin/zsh -f\n':' //; exec ") && source.includes("\nimport "))
    ) {
      out.push(full);
    }
  }
  return out;
}

function repositoryFiles(): string[] {
  return [...filesUnder(SRC), ...filesUnder(SCRIPTS), ...typescriptEntrypointsUnder(BIN)];
}

function repoPath(file: string): string {
  return relative(ROOT, file);
}

function isTest(file: string): boolean {
  return /\.test\.tsx?$/.test(file);
}

test("scanner resolves every supported module spelling to the mutation module", () => {
  const importer = join(SRC, "nested", "deeper", "writer.ts");
  const sources = [
    'import { setMeta } from "../../catalogue/db-mutations.ts";',
    'export { setMeta } from "../../catalogue/db-mutations";',
    'const mutations = await import("../../catalogue/db-mutations.ts");',
    'const mutations = require("../../catalogue/db-mutations.ts");',
    'const { setMeta } = require("../../catalogue/db-mutations.ts");',
  ];
  for (const source of sources) expect(importsModule(source, importer, DB_MUTATIONS)).toBeTrue();
});

test("scanner parses static, export, dynamic, and require module references", () => {
  const references = importReferences(`
    import { a } from "./a.ts";
    export { b } from "./b.ts";
    export * from "./c.ts";
    const d = import("./d.ts");
    const e = require("./e.ts");
  `).map((reference) => reference.specifier);
  expect(references).toEqual(["./a.ts", "./b.ts", "./c.ts", "./d.ts", "./e.ts"]);
});

test("exact allowlists reject both unexpected importers and stale pre-authorizations", () => {
  expect(exactAllowlistDifferences(
    new Set(["src/active.ts", "src/unexpected.ts"]),
    new Set(["src/active.ts", "src/stale.ts"]),
  )).toEqual({ unexpected: ["src/unexpected.ts"], stale: ["src/stale.ts"] });
});

test("SQL scanner catches every catalogue-owned table and dynamic identity tables", () => {
  const catalogueTables = [
    "catalogue",
    "category_backfill_audits",
    "category_schema_migrations",
    "dispositions",
    "epics",
    "groupings",
    "historical_detached_child_backfills",
    "identities",
    "identity_state",
    "identity_pr_agent",
    "inboxes",
    "roles",
    "schema_migrations",
    "session_category_assignments",
    "session_category_attempts",
    "session_tags",
  ];
  for (const table of catalogueTables) {
    expect(protectedMutationSql(`db.prepare("UPDATE ${table} SET updated_at = $now")`)).toHaveLength(1);
  }
  expect(protectedMutationSql('const sql = `DELETE FROM session_tags WHERE session_id = ${id}`; db.run(sql);')).toHaveLength(1);
  expect(protectedMutationSql('db.run("UPDATE groupings SET label = ?")')).toHaveLength(1);
  expect(protectedMutationSql('db.run("INSERT INTO inboxes (message) VALUES (?)")')).toHaveLength(1);
  expect(protectedMutationSql('db.exec(`CREATE TABLE IF NOT EXISTS ${schema.tableName} (identity_key TEXT)`)')).toHaveLength(1);
  expect(protectedMutationSql('db.exec(`ALTER TABLE ${schema.tableName} ADD COLUMN value TEXT`)')).toHaveLength(1);
  expect(protectedMutationSql('db.exec(`CREATE INDEX idx ON ${schema.tableName}(value)`)')).toHaveLength(1);
  expect(protectedMutationSql('const sql = "SELECT * FROM catalogue";')).toEqual([]);
  expect(protectedMutationSql('const sql = "UPDATE unrelated SET value = 1";')).toEqual([]);
});

test("SQL scanner evaluates immutable local string assembly", () => {
  const assembledMutations = [
    'const table = "catalogue"; const sql = `UPDATE ${table} SET updated_at = 1`;',
    'const sql = "UPDATE " + "catalogue SET updated_at = 1";',
    'const relation = "identity_pr_agent"; db.exec(`ALTER TABLE ${relation} ADD COLUMN value TEXT`);',
    'const relation = "catalogue"; const alias = relation; db.run(`DELETE FROM ${alias} WHERE session_id = ?`);',
    'const prefix = "CREATE INDEX idx ON "; const relation = `session_tags`; db.exec(prefix + relation + "(entity)");',
  ];
  for (const source of assembledMutations) expect(protectedMutationSql(source)).toHaveLength(1);
});

test("SQL scanner preserves sanctioned dynamic identity SQL detection", () => {
  const dynamicIdentityMutations = [
    'db.exec(`CREATE TABLE IF NOT EXISTS ${schema.tableName} (identity_key TEXT)`);',
    'db.exec(`ALTER TABLE ${schema.tableName} ADD COLUMN value TEXT`);',
    'db.exec(`CREATE INDEX idx ON ${schema.tableName}(value)`);',
  ];
  for (const source of dynamicIdentityMutations) expect(protectedMutationSql(source)).toHaveLength(1);
});

test("SQL scanner does not infer mutable or runtime-computed table names", () => {
  const controls = [
    'let relation = "catalogue"; const sql = `UPDATE ${relation} SET updated_at = 1`;',
    'const relation = getTable(); const sql = `UPDATE ${relation} SET updated_at = 1`;',
    'const relation = enabled ? "catalogue" : "other"; const sql = `UPDATE ${relation} SET updated_at = 1`;',
    'const relation = "unrelated"; const sql = `UPDATE ${relation} SET updated_at = 1`;',
    'const relation = "catalogue"; function build(relation: string): string { return `UPDATE ${relation} SET updated_at = 1`; }',
    'const sql = "UPDATE " + runtimeRelation + " SET updated_at = 1";',
  ];
  for (const source of controls) expect(protectedMutationSql(source)).toEqual([]);
});

test("repository scan includes TypeScript entrypoints and excludes shell binaries", () => {
  const files = repositoryFiles().map(repoPath);
  expect(files).toContain("bin/ccs");
  expect(files).not.toContain("bin/ccs-claude-shim");
});

test("the deleted catalogue db barrel cannot be imported from source, tests, or scripts", () => {
  const violations = repositoryFiles()
    .filter((file) => importsModule(readFileSync(file, "utf8"), file, OLD_DB_BARREL))
    .map(repoPath);
  expect(violations).toEqual([]);
});

test("actual production mutation importers exactly equal the sanctioned allowlist", () => {
  const actual = new Set<string>();
  for (const file of repositoryFiles()) {
    if (isTest(file)) continue;
    if (importsModule(readFileSync(file, "utf8"), file, DB_MUTATIONS)) actual.add(repoPath(file));
  }
  const differences = exactAllowlistDifferences(actual, new Set(Object.keys(SANCTIONED_MUTATION_IMPORTERS)));
  expect(differences).toEqual({ unexpected: [], stale: [] });
});

test("actual raw catalogue SQL writers exactly equal the sanctioned allowlist", () => {
  const actual = new Set<string>();
  for (const file of repositoryFiles()) {
    if (isTest(file)) continue;
    if (protectedMutationSql(readFileSync(file, "utf8"), file).length > 0) actual.add(repoPath(file));
  }
  const differences = exactAllowlistDifferences(actual, new Set(Object.keys(SANCTIONED_RAW_SQL_WRITERS)));
  expect(differences).toEqual({ unexpected: [], stale: [] });
});
