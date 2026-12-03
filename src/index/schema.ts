import { Database } from "bun:sqlite";

/** Bump when the schema changes. Index rows are rebuildable, but preserve them across additive upgrades. */
// v7 recomputed cached physical cost rows after GPT gateway model pricing was introduced; v8 adds
// shadow paths; v9 persists transcript model ids; v10 adds catalogue authority freshness state;
// v11 adds the last model id; v12 invalidates unchanged rows so v11's additive column is actually
// backfilled on the next incremental reindex; v13 keys each FTS row's rowid to its sessions rowid.
export const SCHEMA_VERSION = 13;

/**
 * Open (creating if needed) the Index and ensure its schema is current. Additive migrations
 * retain index rows so a binary upgrade never makes existing sessions disappear before reindex.
 */
export function openIndex(dbPath: string): Database {
  const db = new Database(dbPath, { create: true });
  // Reject a newer schema before changing persistent connection settings such as journal_mode.
  const observedVersion = (db.query("PRAGMA user_version").get() as { user_version: number }).user_version;
  if (observedVersion > SCHEMA_VERSION) {
    db.close();
    throw new Error(`index schema version ${observedVersion} is newer than supported version ${SCHEMA_VERSION}`);
  }

  // Set before acquiring any write lock so parallel opens wait rather than immediately failing.
  db.exec("PRAGMA busy_timeout = 5000;");
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");

  // SQLite's immediate transaction serializes creation/migration across concurrent ccs processes.
  db.exec("BEGIN IMMEDIATE;");
  try {
    const current = (db.query("PRAGMA user_version").get() as { user_version: number }).user_version;
    if (current > SCHEMA_VERSION) {
      throw new Error(`index schema version ${current} is newer than supported version ${SCHEMA_VERSION}`);
    }
    if (!hasTable(db, "sessions")) {
      createSchema(db);
    } else if (current >= 7 && isV6OrV7Compatible(db)) {
      // v8: retain v7 observations and title cache while adding duplicate diagnostics.
      if (!hasColumn(db, "sessions", "shadow_paths")) {
        db.exec("ALTER TABLE sessions ADD COLUMN shadow_paths TEXT NOT NULL DEFAULT '[]';");
      }
      // v9: model history drives cross-backend launcher eligibility. Backfill on the next
      // reindex; empty is the conservative "no assistant turns observed" value meanwhile.
      if (!hasColumn(db, "sessions", "models")) {
        db.exec("ALTER TABLE sessions ADD COLUMN models TEXT NOT NULL DEFAULT '[]';");
      }
      // v10: catalogue service generation/freshness and hidden-session state.
      createSourceStatusSchema(db);
      // v11: the last model drives route eligibility. Empty means "not observed yet" and makes
      // routing fall back to the whole `models` set, so a pre-v11 row keeps the older verdict
      // rather than silently becoming eligible everywhere.
      if (!hasColumn(db, "sessions", "last_model")) {
        db.exec("ALTER TABLE sessions ADD COLUMN last_model TEXT NOT NULL DEFAULT '';");
      }
      // v12: v11 preserved each row's file_mtime/file_size while adding last_model='', so the
      // incremental reindex skipped every unchanged transcript and never populated the new field.
      // Mark rows stale once; reindex reparses them while preserving the stored codex-title columns.
      if (current < 12) {
        db.exec("UPDATE sessions SET file_mtime = -1;");
      }
      // v13: FTS writers address rows by rowid = sessions.rowid; rebuild so existing rows match.
      if (current < 13) {
        db.exec("DROP TABLE sessions_fts;");
        createFtsSchema(db);
        db.exec(`
          INSERT INTO sessions_fts (rowid, session_id, title, skeleton)
          SELECT rowid, session_id, COALESCE(native_title, codex_title, fallback_label), skeleton
          FROM sessions;
        `);
      }
    } else {
      // v6 cost accounting changed in v7, so its cache is stale even when its columns happen
      // to match. Pre-v6 shapes are also incomplete. Both are rebuildable from the Store.
      dropAll(db);
      createSchema(db);
    }
    if (current !== SCHEMA_VERSION) db.exec(`PRAGMA user_version = ${SCHEMA_VERSION};`);
    db.exec("COMMIT;");
  } catch (error) {
    try { db.exec("ROLLBACK;"); } catch { /* no transaction remained to roll back */ }
    db.close();
    throw error;
  }
  return db;
}

function hasTable(db: Database, table: string): boolean {
  return db.query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = $table")
    .get({ $table: table }) !== null;
}

function hasColumn(db: Database, table: string, column: string): boolean {
  return (db.query(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>)
    .some((entry) => entry.name === column);
}

/** v6/v7 contain every reindex input column; v8 merely adds shadow_paths diagnostics. */
function isV6OrV7Compatible(db: Database): boolean {
  const required = [
    "session_id", "host", "path", "cwd", "project_root", "project_name", "branch", "version",
    "first_ts", "last_ts", "msg_count", "file_mtime", "file_size", "native_title", "codex_title",
    "fallback_label", "title_msg_count", "title_attempts", "skeleton", "is_subagent",
    "parent_session_id", "resume_id", "cost_usd", "tok_input", "tok_output", "tok_cache_read",
    "tok_cache_write", "cost_by_model", "user_turns", "tick_interval_sec",
  ];
  return hasTable(db, "sessions_fts") && required.every((column) => hasColumn(db, "sessions", column));
}

function dropAll(db: Database): void {
  db.exec("DROP TABLE IF EXISTS sessions_fts;");
  db.exec("DROP TABLE IF EXISTS sessions;");
  db.exec("DROP TABLE IF EXISTS catalogue_hidden_sessions;");
  db.exec("DROP TABLE IF EXISTS catalogue_source_status;");
}

function createSchema(db: Database): void {
  db.exec(`
    CREATE TABLE sessions (
      session_id      TEXT PRIMARY KEY,
      host            TEXT NOT NULL,
      path            TEXT NOT NULL,
      cwd             TEXT,
      project_root    TEXT NOT NULL,
      project_name    TEXT NOT NULL,
      branch          TEXT,
      version         TEXT,
      first_ts        TEXT,
      last_ts         TEXT,
      msg_count       INTEGER NOT NULL DEFAULT 0,
      file_mtime      REAL NOT NULL,
      file_size       INTEGER NOT NULL,
      native_title    TEXT,
      codex_title     TEXT,
      fallback_label  TEXT NOT NULL,
      title_msg_count INTEGER,
      title_attempts  INTEGER NOT NULL DEFAULT 0,
      skeleton        TEXT NOT NULL DEFAULT '',
      is_subagent     INTEGER NOT NULL DEFAULT 0,
      parent_session_id TEXT,
      resume_id       TEXT NOT NULL DEFAULT '',
      cost_usd        REAL NOT NULL DEFAULT 0,
      tok_input       INTEGER NOT NULL DEFAULT 0,
      tok_output      INTEGER NOT NULL DEFAULT 0,
      tok_cache_read  INTEGER NOT NULL DEFAULT 0,
      tok_cache_write INTEGER NOT NULL DEFAULT 0,
      cost_by_model   TEXT NOT NULL DEFAULT '{}',
      models          TEXT NOT NULL DEFAULT '[]',
      last_model      TEXT NOT NULL DEFAULT '',
      user_turns      INTEGER NOT NULL DEFAULT 0,
      tick_interval_sec INTEGER NOT NULL DEFAULT 0,
      shadow_paths    TEXT NOT NULL DEFAULT '[]'
    );
  `);
  db.exec("CREATE INDEX idx_sessions_last_ts ON sessions(last_ts DESC);");
  db.exec("CREATE INDEX idx_sessions_subagent ON sessions(is_subagent);");
  db.exec("CREATE INDEX idx_sessions_parent ON sessions(parent_session_id);");
  db.exec("CREATE INDEX idx_sessions_project ON sessions(project_root);");
  createFtsSchema(db);
  createSourceStatusSchema(db);
}

/** Standalone FTS over the resolved title + skeleton; rowid = sessions.rowid, kept in sync on upsert. */
function createFtsSchema(db: Database): void {
  db.exec(`
    CREATE VIRTUAL TABLE sessions_fts USING fts5(
      session_id UNINDEXED,
      title,
      skeleton
    );
  `);
}

function createSourceStatusSchema(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS catalogue_hidden_sessions (
      session_id TEXT PRIMARY KEY
    );
    CREATE TABLE IF NOT EXISTS catalogue_source_status (
      singleton       INTEGER PRIMARY KEY CHECK (singleton = 1),
      generation      INTEGER NOT NULL DEFAULT 0,
      indexed_at      TEXT,
      refreshed_at    TEXT,
      last_error_at   TEXT,
      last_error      TEXT,
      scanned         INTEGER NOT NULL DEFAULT 0,
      parsed          INTEGER NOT NULL DEFAULT 0,
      skipped         INTEGER NOT NULL DEFAULT 0,
      removed         INTEGER NOT NULL DEFAULT 0
    );
    INSERT OR IGNORE INTO catalogue_source_status (singleton) VALUES (1);
  `);
}
