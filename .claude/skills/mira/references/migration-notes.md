# Migration notes and open Mira findings

The package ships `CHANGELOG.md` and `docs/MIGRATION-3.0.md`,
`docs/MIGRATION-3.2.md`, `docs/MIGRATION-4.0.md`, `docs/MIGRATION-4.1.md`
(`node_modules/@paunlagui/mira/…`). They are the authority for an upgrade;
this page is the short map.

## Upgrading to the version in `VERSION` (4.1.1)

4.1.1 changes no code: it ships this skill, which 4.1.0 did not. The notes
below are the 4.1.0 changes.

A `^4.0.0` range picks up 4.1.0 on the next install: read
`docs/MIGRATION-4.1.md` before that install. From 3.x, read the 4.0.0 notes
below first (a `^3.x` range does not move to 4.x).

Theme: queries that silently returned wrong results now throw or return the
right rows, and the typed API matches what the runtime runs. Every refusal
below is raised at build time, before any SQL is sent.

**4.1.0 (now throws: a `TypeError` unless the row says otherwise).**

| You wrote | 4.0 did | Now | Ref |
| --- | --- | --- | --- |
| `{ A: { $subquery: { … } } }` with no comparison (M-07) | put the subquery in `WHERE` (silently wrong on 23ai) | throws; compare it: `{ A: { $gt: { $subquery: … } } }` | filters.md |
| `{ A: { $options: "i" } }` with no sibling `$regex` | empty `WHERE`, or flags dropped | throws (`$options: undefined` is fine) | filters.md |
| a pipeline condition that is not a condition (`if: "$FLAG"`, `false`, a number, `[]`, `{}`, missing `if`, `{ COL: {} }`, `null`) | `1=1`: every row took `then` | throws; `true` still means always | aggregation.md |
| `{ $gt: 5 }` (any comparison) with no column, `{ $and: [] }` in a pipeline condition | a column named `"gt"` / `1=1` | throws | aggregation.md |
| `{ $having: { total: 5 } }` (any non-object value) | ignored: every group | throws; `{}` / `{ total: {} }` unchanged | aggregation.md |
| `$gt` / `$gte` / `$lt` / `$lte: null`, or a `null` `$between` / `$notBetween` bound, in filters, JSON paths, `$elemMatch`, pipeline conditions and `$having` | compared with NULL: no rows (a JSON path: the wrong rows) | throws | filters.md, aggregation.md |
| `withRecursiveCTE`: `$prior.X`, `.sort()`, a `joinOn` parent or a `set` column the projected anchor does not carry; an exclusion removing every column; a computed column, unknown column or `include()` on the anchor | ORA-01789 / ORA-00904 at Oracle, or the exclusion ignored | throws | ctes-and-hierarchies.md |
| `$merge` with an array `on` | built `tgt."0" = src."ID"` | `Error` "Invalid $merge: on must map at least one target column" | aggregation.md |
| an operator or unit name inherited from `Object.prototype` (`{ A: { constructor: 1 } }`, a `$now` / `$dateTrunc` unit, a `$matchRecognize` measure or variable) | JavaScript text in the SQL (never injectable: values were bound) | the usual error for an unknown name: `Error` "Unsupported operator" (filter), `TypeError` "unknown unit" (`$now`), `Error` for `$dateTrunc` / `$matchRecognize` | filters.md, aggregation.md |

The `Unsupported operator` message now quotes and caps the key
(`Unsupported operator: "$x"`, CWE-117): code that matches the old text
must allow the quotes.

Code: `_parseFieldExpr` / `_fieldNot` (`src/parsers/filterParser.ts`),
`jsonFieldCondition` (`src/parsers/jsonPath.ts`), `_buildCondExpr` and the
`$having` / `$merge` builders (`src/pipeline/aggregatePipeline.ts`),
`_anchorShape` / `RecursiveCTEResult._buildSQL` (`src/pipeline/cteBuilder.ts`);
messages in `src/shared/messages/oracleWrapper.messages.ts`.

**4.1.0 (returns different rows; the 4.0 result was wrong).** Exclusion
projection on a recursive anchor is honoured; `$eq` / `$ne: null` in a
pipeline condition, in `$having`, and with null on the left of an expression
are `IS NULL` / `IS NOT NULL`; a `Date` or `Buffer` operand in a pipeline
condition is bound and compared; `$merge` updates `fields` named like
`Object.prototype` members. Reports built on these may change.

**4.1.0 (now works).** Field-level `$not` (`NOT (…)`, NULL rows do not match);
an inclusion-projected recursive anchor; `createMira` with several pools and a
`defaultPool`; columns named `constructor` / `toString` in `withRecursiveCTE`
and `$having`; `$&` / `$$` in recursive-CTE column names.

**4.1.0 (types).** Field-level `$not` with a bare value, `{}`, `$options`
alone or a `RegExp`, and a column value of the wrong primitive type
(`{ NAME: 5 }`), are compile errors (typescript.md). Pool names are inferred
from `pools` only (connection-and-pools.md).

**4.1.0 (Thick mode).** `stats()` never reads the driver's counts:
`connectionsOpen` is max(`connectionsInUse`, `poolMin`) and
`countsApproximate: true` is always set (connection-and-pools.md).

## Upgrading to 4.0.0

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

## Open Mira findings at 4.1.0

The references document **code** behaviour. Each entry below was reproduced
against the 4.1.0 source with the exported builders (output quoted in the
reference named). Drop an entry when its probe shows the fix.

Closed in 4.1.0 (probed): M-07 (bare filter `$subquery`), M-22 (loose
pipeline conditions and scalar `$having`), M-23 (projected recursive-CTE
anchor), field-level `$not` throwing at run time, and the `createMira`
several-pools typing.

| ID | Finding | Probe | Ref |
| --- | --- | --- | --- |
| M-18c | a `$group._id` object member that is not `"$COL"` is read as a column (`{ lit: 5 }` → `"lit"`) | `buildAggregateSQL("T", [{ $group: { _id: { lit: 5 }, t: { $sum: "$A" } } }], {})` | aggregation.md |
| (unnumbered) | `updateFromJoin` JSDoc shows `on: { localField, foreignField }` and an inline-view first attempt; the code takes `on: { TARGET_COL: "JOINED_COL" }` and has only the correlated-subquery form | stub connection capturing the UPDATE | joins-and-lookup.md |
