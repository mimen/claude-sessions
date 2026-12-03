import { describe, expect, test } from "bun:test";
import {
  DEFAULT_LAUNCHERS,
  launcherByName,
  launchersFrom,
  matchesModel,
  type Launcher,
} from "./launchers.ts";

const claude: Launcher = { name: "claude", binary: "claude", serves: ["*"], env: {}, clears: [] };
const gpt: Launcher = { name: "gpt", binary: "claude-gpt", serves: ["gpt-*"], env: {}, clears: [] };
const native: Launcher = { name: "native", binary: "claude-native", serves: ["*"], env: {}, clears: [] };
const FLEET = [claude, gpt, native];

describe("matchesModel", () => {
  test("* matches anything", () => {
    expect(matchesModel("*", "claude-fable-5")).toBe(true);
    expect(matchesModel("*", "")).toBe(true);
  });
  test("prefix glob", () => {
    expect(matchesModel("gpt-*", "gpt-5.6-sol")).toBe(true);
    expect(matchesModel("gpt-*", "claude-fable-5")).toBe(false);
  });
  test("exact literal", () => {
    expect(matchesModel("gpt-5.5", "gpt-5.5")).toBe(true);
    expect(matchesModel("gpt-5.5", "gpt-5.6-sol")).toBe(false);
  });
  test("suffix and infix globs anchor correctly", () => {
    expect(matchesModel("*-sol", "gpt-5.6-sol")).toBe(true);
    expect(matchesModel("*-sol", "gpt-5.6-sol-x")).toBe(false);
    expect(matchesModel("claude-*-5", "claude-fable-5")).toBe(true);
    expect(matchesModel("claude-*-5", "xclaude-fable-5")).toBe(false);
  });
  test("regex metacharacters are literal", () => {
    expect(matchesModel("gpt-5.5", "gpt-5x5")).toBe(false);
  });
});

describe("launchersFrom", () => {
  test("empty config → default claude-only fleet", () => {
    expect(launchersFrom([])).toEqual([...DEFAULT_LAUNCHERS]);
  });
  test("duplicate names are a config error", () => {
    const res = launchersFrom([claude, { ...gpt, name: "claude" }]);
    expect(res).toHaveProperty("error");
  });
  test("passes entries through", () => {
    expect(launchersFrom(FLEET)).toEqual(FLEET);
  });
});

// Milad's real fleet: no catch-all launcher, so a mixed history used to disqualify BOTH — which
// is what made a harness swap a one-way door into an unresumable session.
const claudeNative: Launcher = {
  name: "claude-native",
  binary: "claude-native",
  serves: ["claude-*", "anthropic.*"],
  env: {},
  clears: [],
};
const claudeGpt: Launcher = { name: "claude-gpt", binary: "claude-gpt", serves: ["gpt-*"], env: {}, clears: [] };
const SPLIT_FLEET = [claudeNative, claudeGpt];

describe("routing keys on the last model", () => {
});

describe("launcherByName", () => {
  test("finds and misses", () => {
    expect(launcherByName(FLEET, "gpt")).toBe(gpt);
    expect(launcherByName(FLEET, "nope")).toBeNull();
  });
});

// Milad's fleet after the claudex consolidation: one launcher reaching BOTH vendors, listed first
// as the daily driver, alongside the two single-vendor ones it supersedes.
const claudex: Launcher = { name: "claudex", binary: "claudex", serves: ["*"], env: {}, clears: [] };
const CONSOLIDATED_FLEET = [claudex, claudeNative, claudeGpt];

describe("a both-vendor launcher alongside single-vendor ones", () => {
  test("three named launchers all load, and none of them shadows another", () => {
    const loaded = launchersFrom(CONSOLIDATED_FLEET);
    expect(loaded).toEqual(CONSOLIDATED_FLEET);
    expect(launcherByName(CONSOLIDATED_FLEET, "claudex")).toBe(claudex);
    expect(launcherByName(CONSOLIDATED_FLEET, "claude-native")).toBe(claudeNative);
    expect(launcherByName(CONSOLIDATED_FLEET, "claude-gpt")).toBe(claudeGpt);
  });
});

// Routing keys on the transcript's MODELS, never on the harness that wrote it, which is what keeps
// a session born on a retired launcher resumable: today's fleet is asked which of ITS launchers can
// replay `gpt-5.6-sol`, and exactly one can.