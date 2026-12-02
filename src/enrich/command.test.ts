import { describe, expect, test } from "bun:test";
import { openIndex } from "../index/schema.ts";
import { parseEnrichArgs, resolveIndexedSession } from "./command.ts";

describe("parseEnrichArgs", () => {
  test("keeps flag values separate from an explicit session id", () => {
    expect(parseEnrichArgs(["session-prefix", "--json"])).toEqual({
      ok: true,
      value: {
        mode: "one",
        asJson: true,
        includeAutomation: false,
        limitRaw: undefined,
        concurrencyRaw: undefined,
        sessionArg: "session-prefix",
      },
    });
    expect(parseEnrichArgs(["--sweep", "--limit", "40", "--concurrency", "3"])).toEqual({
      ok: true,
      value: {
        mode: "sweep",
        asJson: false,
        includeAutomation: false,
        limitRaw: "40",
        concurrencyRaw: "3",
        sessionArg: undefined,
      },
    });
  });

  test("--include-automation is a sweep and list flag", () => {
    const parsed = parseEnrichArgs(["--sweep", "--include-automation"]);
    expect(parsed.ok && parsed.value.includeAutomation).toBe(true);
  });

  test("refuses mode-only flag values instead of treating them as session prefixes", () => {
    const parsed = parseEnrichArgs(["--limit", "3"]);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error.message).toContain("require --sweep or --list");
  });

  test("refuses unknown flags and mixed positional sweep targets", () => {
    expect(parseEnrichArgs(["--typo"]).ok).toBe(false);
    expect(parseEnrichArgs(["session-id", "--sweep"]).ok).toBe(false);
    expect(parseEnrichArgs(["--list", "--concurrency", "2"]).ok).toBe(false);
    expect(parseEnrichArgs(["session-id", "--include-automation"]).ok).toBe(false);
  });
});

describe("resolveIndexedSession", () => {
  const sessionA = "abcdef01-1111-4111-8111-111111111111";

  function indexWith(ids: string[]) {
    const db = openIndex(":memory:");
    for (const sessionId of ids) {
      db.query(
        `INSERT INTO sessions (
           session_id, host, path, cwd, project_root, project_name, fallback_label,
           file_mtime, file_size, resume_id
         ) VALUES ($id, 'test', $path, '/repo', '/repo', 'repo', 'fixture', 0, 0, $id)`,
      ).run({ $id: sessionId, $path: `/store/${sessionId}.jsonl` });
    }
    return db;
  }

  test("a LIKE wildcard is not a prefix of the one session it happens to match", () => {
    const index = indexWith([sessionA]);
    try {
      const resolved = resolveIndexedSession(index, "abcdef0_");
      expect(resolved.ok).toBe(false);
    } finally {
      index.close();
    }
  });

  test("a real unique prefix still resolves", () => {
    const index = indexWith([sessionA, "abcdef02-2222-4222-8222-222222222222"]);
    try {
      const resolved = resolveIndexedSession(index, "abcdef01");
      expect(resolved.ok).toBe(true);
      if (resolved.ok) expect(resolved.value.sessionId).toBe(sessionA);
    } finally {
      index.close();
    }
  });
});
