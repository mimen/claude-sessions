import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const pluginDir = join(import.meta.dir, "..", "plugins", "ccs");
const commandsDir = join(pluginDir, "commands");

function command(name: string): string {
  return readFileSync(join(commandsDir, `${name}.md`), "utf8");
}

function executableCcsLines(source: string): string[] {
  return source
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("ccs "));
}

describe("ccs lifecycle slash commands", () => {
  for (const lifecycle of ["complete", "save"]) {
    test(`${lifecycle} records lifecycle without closing a workspace`, () => {
      const source = command(lifecycle);

      expect(executableCcsLines(source)).toEqual([`ccs session ${lifecycle} .`]);
      expect(source).not.toContain("finish-current");
      expect(source).not.toContain("close-current-workspace");
      expect(source).not.toContain("claude-actions");
    });
  }

  test("close-workspace is retired", () => {
    expect(existsSync(join(commandsDir, "close-workspace.md"))).toBe(false);
  });

  test("plugin minor version is bumped", () => {
    const manifest = JSON.parse(
      readFileSync(join(pluginDir, ".claude-plugin", "plugin.json"), "utf8"),
    ) as { version: string };
    expect(manifest.version).toBe("0.6.0");
  });
});
