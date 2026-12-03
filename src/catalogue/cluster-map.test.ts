import { expect, test } from "bun:test";
import { toMember, buildClusterMap, isCoreRole, clusterMapToJson } from "./cluster-map.ts";
import type { CatalogueRow } from "./db-schema.ts";

const row = (o: Partial<CatalogueRow>): CatalogueRow => ({
  sessionId: "s", resumeId: null, customTitle: null, kind: "session", completed: false,
  archived: false, saved: false, parkedTaskId: null, key: null, parentSessionId: null, role: null, resumeCommand: null, project: null,
  sessionClass: null,
  cluster: null, gusWork: null, workUnitId: null, groupingId: null, statusLine: null, meta: {}, stage: null, notes: null, updatedAt: null, prNumber: null, prRepo: null, prBranch: null, prState: null, prHeadSha: null, identityKey: null, ...o,
});

test("isCoreRole: legacy command-name labels fall back to the hardcoded set (ADR-0062)", () => {
  // These labels aren't declared in any role.toml, so they exercise the LEGACY_CORE_ROLES fallback.
  // The declared path (role.toml `work_unit = none|pr|…`, ADR-0069) is covered by a live smoke test.
  expect(isCoreRole("pr-watch-control")).toBe(true);
  expect(isCoreRole("loop-designer")).toBe(true);
  expect(isCoreRole("pr-agent")).toBe(false);
});

test("buildClusterMap: core group first, fleet folds multi-session PRs to one primary", () => {
  const members = [
    toMember(row({ sessionId: "eval", role: "pr-watch-eval" }), "~/x", "re"),
    toMember(row({ sessionId: "w-old", role: "pr-agent", prRepo: "r", prNumber: 12120, updatedAt: "2026-07-01" }), "/wt/a", "ro"),
    toMember(row({ sessionId: "w-new", role: "pr-agent", prRepo: "r", prNumber: 12120, updatedAt: "2026-07-08" }), "/wt/a", "rn"),
  ];
  const map = buildClusterMap("pr-watch", members);
  expect(map.counts.core).toBe(1);
  expect(map.counts.fleet).toBe(2);
  expect(map.groups[0]?.kind).toBe("core"); // core first
  const fleet = map.groups.find((g) => g.role === "pr-agent")!;
  expect(fleet.members).toHaveLength(1);           // 2 sessions -> 1 primary
  expect(fleet.members[0]!.sessionId).toBe("w-new"); // sort order (PR number, then title/id) picks the primary
  const foldedSibs = fleet.folded.get("w-new");
  expect(foldedSibs).toHaveLength(1);              // 1 older folded
  expect(foldedSibs?.[0]?.sessionId).toBe("w-old");
});

test("clusterMapToJson: flat roster with core/fleet kind (the agent-facing view)", () => {
  const members = [
    toMember(row({ sessionId: "control", role: "control" }), "~/c", "rc"), // core
    toMember(row({ sessionId: "w-live", role: "pr-agent", prRepo: "r", prNumber: 1 }), "/wt/1", "r1"),  // fleet
    toMember(row({ sessionId: "w-closed", role: "pr-agent", prRepo: "r", prNumber: 2 }), "/wt/2", "r2"), // fleet, in-flight
    toMember(row({ sessionId: "w-done", role: "pr-agent", prRepo: "r", prNumber: 3, completed: true }), "/wt/3", "r3"), // fleet, retired
  ];
  const j = clusterMapToJson(buildClusterMap("pr-watch", members));
  expect(j.cluster).toBe("pr-watch");
  expect(j.members).toHaveLength(4);
  expect(j.members.find((m) => m.sessionId === "control")!.kind).toBe("core");
  expect(j.members.find((m) => m.sessionId === "w-live")!.kind).toBe("fleet");
});

test("clusterMapToJson: Saved is inactive and excluded from metadata attention", () => {
  const members = [
    toMember(row({ sessionId: "saved", role: "pr-agent", saved: true }), "/w/saved", "rs"),
  ];
  const j = clusterMapToJson(buildClusterMap("pr-watch", members));
  expect(j.members[0]).toMatchObject({ sessionId: "saved", lifecycle: "saved" });
  expect(j.metadataGaps).toEqual([]);
});

test("clusterMapToJson: metadataGaps flags non-retired fleet workers missing gusWork/groupingId", () => {
  const members = [
    // fully-tagged worker → no gap
    toMember(row({ sessionId: "ok", role: "pr-agent", prRepo: "r", prNumber: 1, gusWork: "W-1", groupingId: "e1" }), "/w/1", "r1"),
    // fresh worker: PR facts but no W-number + no epic yet → both gaps
    toMember(row({ sessionId: "fresh", role: "pr-agent", prRepo: "r", prNumber: 2 }), "/w/2", "r2"),
    // retired worker missing everything → NOT flagged (retired)
    toMember(row({ sessionId: "done", role: "pr-agent", prRepo: "r", prNumber: 3, archived: true }), "/w/3", "r3"),
    // core role missing gus/epic → NOT flagged (core carries no work-unit)
    toMember(row({ sessionId: "control", role: "control" }), "~/c", "rc"),
  ];
  const j = clusterMapToJson(buildClusterMap("pr-watch", members));
  expect(j.metadataGaps.map((m) => m.sessionId)).toEqual(["fresh"]);
  expect(j.metadataGaps[0]!.missing.sort()).toEqual(["groupingId", "gusWork"]);
});
