/**
 * Launchers. A LAUNCHER is a named Claude Code executable plus the environment a birth installs
 * for it. The fleet is the shared registry (`[routing].launchers`, normally `~/.ccs/launchers.toml`
 * linked into the vault) folded with this machine's `[[launcher]]` entries in config.toml.
 */
import { readFileSync } from "node:fs";
import { parse as parseToml } from "smol-toml";
import { z } from "zod";
import { loadConfig, type Config } from "../config.ts";
import { type Result, ok, err } from "../result.ts";

export interface Launcher {
  /** Config key for `--via` and display. */
  readonly name: string;
  /** argv[0]: an executable name resolved on PATH, or an absolute path. */
  readonly binary: string;
  /** Extra env for the spawned process. */
  readonly env: Readonly<Record<string, string>>;
  /** Inherited variables unset before `env` applies. */
  readonly clears: readonly string[];
}

/** Behavior with no configured fleet: plain `claude`. */
export const DEFAULT_LAUNCHERS: readonly Launcher[] = [
  { name: "claude", binary: "claude", env: {}, clears: [] },
];

const LauncherRegistrySchema = z.object({
  version: z.literal(1),
  launcher: z.array(z.object({
    name: z.string().min(1),
    binary: z.string().min(1),
    env: z.record(z.string(), z.string()).default({}),
    clears: z.array(z.string().min(1)).default([]),
  })).default([]),
});

/**
 * Config entries → launchers. Empty list → DEFAULT_LAUNCHERS. Duplicate names are a config error
 * because `--via` would be ambiguous.
 */
export function launchersFrom(entries: readonly Launcher[]): Launcher[] | { error: string } {
  if (entries.length === 0) return [...DEFAULT_LAUNCHERS];
  const seen = new Set<string>();
  for (const e of entries) {
    if (seen.has(e.name)) return { error: `duplicate launcher name "${e.name}" in config` };
    seen.add(e.name);
  }
  return [...entries];
}

export function launcherByName(launchers: readonly Launcher[], name: string): Launcher | null {
  return launchers.find((l) => l.name === name) ?? null;
}

/** A missing shared registry is not an error: config.toml is then the whole fleet. */
function loadSharedFleet(path: string): Result<Launcher[]> {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === "ENOENT") return ok([]);
    return err(new Error(`failed to read launcher registry at ${path}: ${(cause as Error).message}`));
  }
  let raw: unknown;
  try {
    raw = parseToml(text);
  } catch (cause) {
    return err(new Error(`invalid TOML in launcher registry at ${path}: ${(cause as Error).message}`));
  }
  const parsed = LauncherRegistrySchema.safeParse(raw);
  if (!parsed.success) {
    return err(new Error(`invalid launcher registry at ${path}:\n${z.prettifyError(parsed.error)}`));
  }
  return ok(parsed.data.launcher);
}

/**
 * The shared fleet with this machine's `[[launcher]]` entries folded in: a same-named machine
 * entry replaces the shared one in place, a new name is appended.
 */
export function effectiveLaunchers(config: Config): Result<Launcher[]> {
  const shared = loadSharedFleet(config.routing.launchers);
  if (!shared.ok) return shared;
  const overrides = new Map(config.launcher.map((entry) => [entry.name, entry]));
  const sharedNames = new Set(shared.value.map((entry) => entry.name));
  const merged = [
    ...shared.value.map((entry) => overrides.get(entry.name) ?? entry),
    ...config.launcher.filter((entry) => !sharedNames.has(entry.name)),
  ];
  for (const entry of merged) {
    const secret = Object.entries(entry.env).find(([, value]) => value.startsWith("@file:"));
    if (secret) {
      return err(new Error(
        `launcher "${entry.name}" env ${secret[0]} uses @file:, which ccs no longer resolves; ` +
          "move it to Claude Code settings (apiKeyHelper) and remove it from the fleet",
      ));
    }
  }
  const launchers = launchersFrom(merged);
  if ("error" in launchers) return err(new Error(launchers.error));
  return ok(launchers);
}

/** Config errors stay loud: a silent fall-back to plain `claude` would birth on the wrong backend. */
export function loadLaunchers(): Result<Launcher[]> {
  const cfg = loadConfig();
  if (!cfg.ok) return cfg;
  return effectiveLaunchers(cfg.value);
}
