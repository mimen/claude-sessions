import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "../config.ts";
import {
  DEFAULT_LAUNCHERS,
  effectiveLaunchers,
  launcherByName,
  launchersFrom,
  type Launcher,
} from "./launchers.ts";

const claude: Launcher = { name: "claude", binary: "claude", env: {}, clears: [] };
const gpt: Launcher = { name: "gpt", binary: "claude-gpt", env: {}, clears: [] };
const FLEET = [claude, gpt];

describe("launchersFrom", () => {
  test("empty config → default claude-only fleet", () => {
    expect(launchersFrom([])).toEqual([...DEFAULT_LAUNCHERS]);
  });
  test("duplicate names are a config error", () => {
    expect(launchersFrom([claude, { ...gpt, name: "claude" }])).toHaveProperty("error");
  });
  test("passes entries through", () => {
    expect(launchersFrom(FLEET)).toEqual(FLEET);
  });
});

describe("launcherByName", () => {
  test("finds and misses", () => {
    expect(launcherByName(FLEET, "gpt")).toBe(gpt);
    expect(launcherByName(FLEET, "nope")).toBeNull();
  });
});

describe("effectiveLaunchers", () => {
  const roots: string[] = [];
  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });

  function configWith(sharedFleet: string | null, machineConfig = "") {
    const root = mkdtempSync(join(tmpdir(), "ccs-launchers-"));
    roots.push(root);
    const fleetPath = join(root, "launchers.toml");
    if (sharedFleet !== null) writeFileSync(fleetPath, sharedFleet);
    const configPath = join(root, "config.toml");
    writeFileSync(configPath, `[host]\nlabel = "test"\n[routing]\nlaunchers = "${fleetPath}"\n${machineConfig}`);
    const config = loadConfig(configPath);
    if (!config.ok) throw config.error;
    return config.value;
  }

  test("the shared fleet loads, ignoring a serves key", () => {
    const fleet = effectiveLaunchers(configWith(
      'version = 1\n[[launcher]]\nname = "claudex"\nbinary = "claude"\nserves = ["*"]\n',
    ));
    expect(fleet).toEqual({ ok: true, value: [{ name: "claudex", binary: "claude", env: {}, clears: [] }] });
  });

  test("a machine entry replaces the shared one by name and a new name is appended", () => {
    const fleet = effectiveLaunchers(configWith(
      'version = 1\n[[launcher]]\nname = "claudex"\nbinary = "claude"\n',
      '[[launcher]]\nname = "claudex"\nbinary = "/opt/claude"\nclears = ["X"]\n' +
        '[[launcher]]\nname = "local"\nbinary = "claude"\n',
    ));
    expect(fleet.ok && fleet.value.map((l) => [l.name, l.binary, l.clears])).toEqual([
      ["claudex", "/opt/claude", ["X"]],
      ["local", "claude", []],
    ]);
  });

  test("no shared fleet and no machine entries → plain claude", () => {
    expect(effectiveLaunchers(configWith(null))).toEqual({ ok: true, value: [...DEFAULT_LAUNCHERS] });
  });

  test("an @file: env value fails loud instead of passing the literal through", () => {
    const fleet = effectiveLaunchers(configWith(
      'version = 1\n[[launcher]]\nname = "claudex"\nbinary = "claude"\n[launcher.env]\nANTHROPIC_AUTH_TOKEN = "@file:~/.key"\n',
    ));
    expect(fleet.ok).toBe(false);
    if (!fleet.ok) expect(fleet.error.message).toContain("ANTHROPIC_AUTH_TOKEN");
  });

  test("an invalid shared fleet fails loud", () => {
    expect(effectiveLaunchers(configWith("version = 2\n")).ok).toBe(false);
  });
});
