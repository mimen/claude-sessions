import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

function runCcs(args: string[], root: string) {
  return Bun.spawnSync({
    cmd: [join(import.meta.dir, "..", "bin", "ccs"), ...args],
    cwd: join(import.meta.dir, ".."),
    env: { ...process.env, CCS_ROOT: root },
    stdout: "pipe",
    stderr: "pipe",
  });
}

test("bin/ccs --help module-loads under an isolated runtime root", () => {
  const root = mkdtempSync(join(tmpdir(), "ccs-cli-smoke-"));
  try {
    const result = runCcs(["--help"], root);
    expect(result.exitCode).toBe(0);
    const help = result.stdout.toString();
    expect(help).toContain("ccs — catalogue and manage Claude Code sessions");
    expect(help).toContain("ccs location list|show|match|register|retire");
    expect(help).toContain("ccs session new <--top-level|--child-of <uuid|.>> <--print-id|--inline> [flags]");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("bin/ccs with no command prints help instead of launching anything", () => {
  const root = mkdtempSync(join(tmpdir(), "ccs-cli-bare-"));
  try {
    const result = runCcs([], root);
    expect(result.exitCode).toBe(0);
    expect(result.stdout.toString()).toContain("ccs — catalogue and manage Claude Code sessions");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("removed verbs are unknown commands", () => {
  const root = mkdtempSync(join(tmpdir(), "ccs-cli-removed-"));
  try {
    for (const verb of ["sidebar", "enrich", "statusline", "finish-current", "resume", "delegate", "start"]) {
      const result = runCcs([verb], root);
      expect(result.exitCode).toBe(1);
      expect(result.stderr.toString()).toContain(`Unknown command: ${verb}`);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
