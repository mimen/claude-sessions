import type { CatalogueRow } from "./db-schema.ts";

/**
 * The one definition of "this session must not be surfaced".
 *
 * A shared helper rather than another inline `row?.incognito === true`, because the reason
 * incognito is expensive to add at all is that the codebase has no shared visibility predicate:
 * `archived` and `session_class === "auxiliary"` are each re-derived by hand at more than a dozen
 * call sites, and every one of them is a place the next attribute has to be threaded through
 * again. One import is greppable; fourteen literals are not.
 *
 * Unlike `archived` and `auxiliary`, this predicate is NEVER gated behind a caller flag. Those two
 * have `--all` / `--auxiliary` escape hatches because hiding them is a default, not a guarantee.
 * Incognito is a guarantee: no ccs surface reveals these sessions, so there is deliberately no
 * option to pass that turns the filter off.
 */
export function isIncognito(row: Pick<CatalogueRow, "incognito"> | null | undefined): boolean {
  return row?.incognito === true;
}

/**
 * SQL fragment excluding incognito rows, for queries that alias `catalogue` as `c`.
 *
 * `IS NOT 1` rather than `= 0` so a row predating the column (NULL, if a catalogue was written by
 * an older binary before the DEFAULT applied) reads as visible instead of vanishing.
 */
export const NOT_INCOGNITO_SQL = "c.incognito IS NOT 1";

