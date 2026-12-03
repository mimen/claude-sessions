#!/usr/bin/env bun
import { $ } from "bun";
import { installClaudeShim } from "../src/launcher/install.ts";
import { hubInstall } from "./hub-install.ts";

/** One-shot onboarding: link `ccs` onto PATH and report on optional dependencies. */

function has(bin: string): boolean {
  try {
    return Bun.spawnSync(["which", bin], { stdout: "ignore", stderr: "ignore" }).exitCode === 0;
  } catch {
    return false;
  }
}

console.log("Setting up claude-sessions (ccs)…\n");

try {
  await $`bun link`.quiet();
  console.log("✓ linked — `ccs` is on your PATH (via bun link)");
} catch {
  console.log("✗ `bun link` failed. Run it manually in this directory, or add bin/ccs to your PATH.");
}

const shim = installClaudeShim();
if (shim.ok) {
  console.log(`✓ installed managed Claude shim → ${shim.value.shimPath}`);
  console.log(`✓ installed shell initialization → ${shim.value.shellInitPath}`);
} else {
  console.log(`✗ Claude shim install failed: ${shim.error.message}`);
}

if (!(await hubInstall())) process.exitCode = 1;

console.log(`\nDependency check:\n  ${has("claude") ? "✓" : "✗"} claude  required — the shim launches \`claude\``);

console.log("\nNext: run `ccs ls` to list your sessions.");
console.log("Tip: `ccs reindex` (cron-friendly) refreshes the index.");
