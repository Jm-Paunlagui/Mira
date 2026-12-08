# Migration notes and open Mira findings

The package ships `CHANGELOG.md` and `docs/MIGRATION-3.0.md`,
`docs/MIGRATION-3.2.md`, `docs/MIGRATION-4.0.md`
(`node_modules/@paunlagui/mira/…`). They are the authority for an upgrade;
this page is the short map.

## Upgrading to the version in `VERSION` (4.0.0)

A `^3.x` range does not move to 4.0: install `@paunlagui/mira@4` explicitly.
Valid queries build byte-identical SQL from 3.1.2 to 4.0.0; what changed is
that silently-wrong inputs now fail early.

**4.0.0 (types).**

- `$rename` is gone from the typed `Update` (compile error). Use `schema.alterTable(t, { renameColumn: { from, to } })`.
- `$gtAny` … `$lteAll` are typed `{ collection: string; field: string }` (`AnyAllSubquery`); a value list is a compile error. Casts such as `as never` that made the object form compile can be removed.
- `createPerformance` returns `MiraPerformance` (exported with `ExplainPlanRow`, `MaterializedViewOptions`). Casts to a compatible shape still compile; an incompatible cast is `TS2352`.
- Run time: a `$gtAny` … `$lteAll` operand that is not `{ collection, field }` with non-empty strings, or that has a `where`, throws `TypeError`.
- Security (also 3.2.1): `buildAnyAllSubquery`'s `comparison` must be `ANY` / `ALL` / `SOME`.
- `explainPlan` and `createMaterializedView` accept a typed-table query; `schema.createView` still needs `.untyped`.

**3.2.0 (silent wrong results now throw `TypeError` at build time).**

| You wrote | Now |
| --- | --- |
| `$having` with an unknown operator | throws (was `=`) |
| `$cond` / `$switch` / `define` / recursive `while`: unknown operator, or several columns or operators in one filter-form condition | throws (was `=` / first column only) |
| `connectBy` without a `"$PRIOR col"` value (incl. `{ prior, to }`) | throws (returned only the start rows) |
| `$unwind` (anywhere) | throws (was a pass-through) |
| `$replaceRoot` with a `newRoot` other than `"$"` / the current source | throws (was a pass-through) |
| `$group` with an array `_id` holding `"$COL"` | throws (grouped nothing) |
| projection `$subquery` with an unknown or upper-case `fn`, or the filter form's keys | throws (was `COUNT(*)`) |
| filter `$subquery` with the projection form's `fn` / `filter` | throws (was an uncorrelated subquery) |
| a set operation nested in `union` / `intersect` / `minus` | throws (lost a bind or crashed) |
| `withRecursiveCTE` anchor with no rows in `USER_TAB_COLUMNS` (synonym, other schema, mixed case) | throws (Oracle errors before) |
| `$lookup` `joinType: "self"` not first on `from`; `cross` / `natural` with `select` | throws (ignored stages / `select`) |

Fixed in 3.2.0: the set-operation column check counts `$subquery` columns.

**3.1.2.** `buildAggregateSQL` / `aggregate()` no longer modify the caller's
pipeline (a reused `$group` used to carry a HAVING along); `$group` with no
output column and `$replaceRoot { newRoot: "$col" }` throw clear `TypeError`s;
README fixes for `mergeFrom`, `connectBy`, `$facet`, the stage table, `$size`
and `estimatedDocumentCount`.

**3.1.1.** The package is `@paunlagui/mira` (was tagged `@jm-paunlagui/mira`,
never published). No code changes.

**3.1.0 (security and reliability).** Breaking: `$inSelect` refuses a plain
string. New: `sanitizeFilter`, `MiraDbError` with `kind` / `code` /
`outcomeUnknown`, `callTimeout` / `expireTime`, a half-open breaker, the
acquire bound (`queueTimeout` + `connectTimeout`), DDL fragment checks, the
grant / revoke allow-list, connect-string validation, nesting / node limits,
`IN`-list padding, `insertMany` RETURNING skip.

**From an in-repo copy of the wrapper (2.x) to 3.x** (`MIGRATION-3.0.md`):
`createDb("appDb")` → `mira.db()` (an app may keep its own `createDb` wrapper);
`createDb("appDbBulk")` → `mira.db("appDbBulk")`; `initializePools()` /
`closeAll()` / `getPoolStats()` → `mira.open()` / `mira.close()` /
`mira.stats()`; pool-health functions → `mira.health.*`; `POOL_NAMES` →
`mira.config.poolNames`; `ORACLE_INSTANT_CLIENT` is no longer read (pass
`driver.libDir`); the library reads no `APP_*` variables (pass config, or
`fromEnv` with `MIRA_DB_*`); sessions open in the process's time zone (2.x
forced `+00:00`); pool defaults are 10 / 50 / 40.

## Open Mira findings at 4.0.0

The references document **code** behaviour. Each entry below was reproduced
against the 4.0.0 source with the exported builders (output quoted in the
reference named). Drop an entry when its probe shows the fix.

| ID | Finding | Probe | Ref |
| --- | --- | --- | --- |
| M-07 | bare filter `$subquery` builds `WHERE (SELECT * FROM "E")` | `parseFilter({ SAL: { $subquery: { collection: "E" } } })` | filters.md |
| M-18c | a `$group._id` object member that is not `"$COL"` is read as a column (`{ lit: 5 }` → `"lit"`) | `buildAggregateSQL("T", [{ $group: { _id: { lit: 5 }, t: { $sum: "$A" } } }], {})` | aggregation.md |
| M-22 | `$cond.if` of a string or `{}` → `1=1`; a `Date` value in a filter-form condition → `1=1`; single-key `{ $gt: 5 }` → column `"gt"`; scalar `$having` value ignored | `buildAggregateSQL` with each form | aggregation.md |
| M-23 | a projected recursive-CTE anchor builds an anchor with fewer columns than the CTE column list (Oracle: ORA-01789 per Mira's migration docs; not reproduced on a database here) | `withRecursiveCTE(…, { anchor: emp.find(f).project({ ID: 1 }), … })._buildSQL(cols)` | ctes-and-hierarchies.md |
| (unnumbered) | typed `FieldOperators.$not` compiles, but field-level `$not` throws "Unsupported operator: $not" at run time | `parseFilter({ A: { $not: { $gt: 5 } } })` | filters.md, typescript.md |
| (unnumbered) | `updateFromJoin` JSDoc shows `on: { localField, foreignField }` and an inline-view first attempt; the code takes `on: { TARGET_COL: "JOINED_COL" }` and has only the correlated-subquery form | stub connection capturing the UPDATE | joins-and-lookup.md |
| (unnumbered) | `createMira` with several pools and a literal `defaultPool` infers `P` from `defaultPool` and does not compile (TS 6.0.3, `strict`); README "Several pools" shows this form | `tsc` on the README example | connection-and-pools.md |
