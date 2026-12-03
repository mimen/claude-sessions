/**
 * THE `clears` CROSS-PATH CONTRACT.
 *
 * `claude-native` is the gateway escape hatch: it exists so a session running on the gateway can
 * spawn a child that reaches real Anthropic (claude.ai connectors, Remote Control). That only
 * works if the child's inherited ANTHROPIC_BASE_URL/AUTH_TOKEN are STRIPPED. Adding assignments is
 * not enough — an assignment map has no way to express a removal, which is exactly how `clears`
 * came to be honored by the `~/.ccs/bin/claude` shim and silently dropped by explicit `--via`
 * spawn paths.
 *
 * The tests drive the inline birth path with the claude-native fixture and assert the launcher's
 * `clears` reach the launched environment, and that the birth path agrees with the shim's
 * compiled spec.
 */
import { describe, expect, test } from "bun:test";
import { compileLauncherEnvSpec } from "../launcher/environment.ts";
import { inlineLaunchEnvironment } from "./new-session.ts";
import type { Launcher } from "./launchers.ts";

/** The variables that carry a gateway route. Stripping these IS the escape hatch. */
const GATEWAY_VARIABLES = ["ANTHROPIC_BASE_URL", "ANTHROPIC_AUTH_TOKEN"] as const;

const CLAUDE_NATIVE: Launcher = {
  name: "claude-native",
  binary: "claude-native",
  serves: ["claude-*"],
  env: {},
  clears: [...GATEWAY_VARIABLES],
};

describe("`clears` reaches the explicit-launcher birth path", () => {
  test("birth (inline): clears REMOVE the inherited variable instead of merely not setting it", () => {
    const inherited = process.env.ANTHROPIC_BASE_URL;
    process.env.ANTHROPIC_BASE_URL = "http://127.0.0.1:8317";
    try {
      const environment = inlineLaunchEnvironment({} as never, {}, [...GATEWAY_VARIABLES]);
      // The whole bug: an inline birth builds its environment from process.env, so a gateway
      // parent's route survives unless `clears` actively deletes it.
      expect(environment.ANTHROPIC_BASE_URL).toBeUndefined();
    } finally {
      if (inherited === undefined) delete process.env.ANTHROPIC_BASE_URL;
      else process.env.ANTHROPIC_BASE_URL = inherited;
    }
  });

  test("the birth path agrees with the shim's compiled spec about claude-native", () => {
    const spec = compileLauncherEnvSpec({
      name: CLAUDE_NATIVE.name,
      env: CLAUDE_NATIVE.env,
      clears: CLAUDE_NATIVE.clears,
    });
    expect(spec.ok).toBe(true);
    if (!spec.ok) return;

    const clearedByShim = spec.value
      .split("\n")
      .filter((line) => line.startsWith("clear "))
      .map((line) => line.slice("clear ".length));
    expect(clearedByShim).toEqual([...GATEWAY_VARIABLES]);

    const inherited = process.env.ANTHROPIC_AUTH_TOKEN;
    process.env.ANTHROPIC_AUTH_TOKEN = "token-from-the-gateway-parent";
    try {
      const birth = inlineLaunchEnvironment({} as never, {}, clearedByShim);
      for (const variable of clearedByShim) {
        expect(birth[variable]).toBeUndefined();
      }
    } finally {
      if (inherited === undefined) delete process.env.ANTHROPIC_AUTH_TOKEN;
      else process.env.ANTHROPIC_AUTH_TOKEN = inherited;
    }
  });
});
