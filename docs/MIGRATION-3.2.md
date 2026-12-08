# Upgrading to Mira 3.2

Mira 3.2 is a minor release with one theme: **a query that used to return wrong results without an error now throws a `TypeError`**, at build time, before any SQL is sent. A query that works and returns correct rows today builds byte-identical SQL in 3.2, so most apps change nothing.

This guide is for apps on 3.1.x. Search your code for the patterns in the last column of the table; if none match, you are done.

---

## 1. What now throws

| # | You wrote | 3.1 did | 3.2 does | Write instead | Find it (grep) |
| --- | --- | --- | --- | --- | --- |
| 1 | `{ $having: { total: { $gtee: 15 } } }` | `HAVING SUM("A") = :having_0` (equality rows) | `TypeError` `$having.total: unsupported operator $gtee` | `$gt`, `$gte`, `$lt`, `$lte`, `$eq`, `$ne` | `grep -n '\$having'` |
| 2 | An unknown operator in a condition: `$cond.if`, a `$switch` case, a `$matchRecognize` `define`, a recursive CTE `while` (`{ A: { $gtee: 1 } }`) | read as `=` | `TypeError` `Unsupported condition operator` | one of the six operators, or the expression form `{ $gte: ["$A", 1] }` | `grep -nE 'if: *\{|case: *\{|while: *\{|define'` |
| 3 | A condition with several columns or operators (`{ R: { $eq: "S" }, A: { $gt: 15 } }`, `{ A: { $gt: 1, $lt: 5 } }`) | only the first column and operator were used | `TypeError` `one column and one operator` | `{ $and: [ { R: { $eq: "S" } }, { A: { $gt: 15 } } ] }` | same as 2 |
| 4 | `connectBy: { MANAGER_ID: "ID" }` (no `$PRIOR` value; also `{ prior, to }`, `{}`) | `CONNECT BY NOCYCLE "MANAGER_ID" = "ID"`: only the start rows, no error | `TypeError` `connectBy needs at least one "$PRIOR parentColumn"` | `{ MANAGER_ID: "$PRIOR ID" }` (child column → `"$PRIOR parent column"`) | `grep -n 'connectBy'` |
| 5 | `{ $unwind: "$TAGS" }` (top level, in a `$facet` branch or in a `$lookup` pipeline) | rows passed through unchanged (2 rows in, 2 rows out; no array split) | `TypeError` `$unwind is not supported` | `{ $jsonTable: { column, path, columns } }`, or drop the stage | `grep -n '\$unwind'` |
| 6 | `{ $replaceRoot: { newRoot: { x: "$A" } } }` (also `"abc"`, `5`, `null`, no `newRoot`) | rows passed through unchanged, `newRoot` ignored | `TypeError` `only "$"` is accepted | `$project` to build columns, or drop the stage; `{ newRoot: "$" }` is still a pass-through | `grep -n 'replaceRoot'` |
| 7 | `{ $group: { _id: ["$R"], t: { $sum: "$A" } } }` (an array `_id` holding a `"$COL"`) | the array was ignored: one row, `SUM` over the whole table | `TypeError` `an array _id is not supported` | `_id: "$R"`, `_id: { R: "$R" }`, or `_id: null` for one group | `grep -n '_id: \['` |
| 8 | `.project({ X: { $subquery: { collection, fn: "median" } } })`, or `fn: "SUM"` (an `fn` outside `count`/`sum`/`avg`/`min`/`max`; `count` in any case is fine) | `(SELECT COUNT(*) FROM …)` of the whole table | `TypeError` `$subquery fn … is not supported` | lower-case `"sum"`, `"avg"`, `"min"`, `"max"` with `field` | `grep -n 'subquery'` |
| 9 | `.project({ X: { $subquery: { collection, aggregate: "$avg", field, where: { … } } } })` (the filter form's `aggregate` / non-empty `where` in a projection) | `COUNT(*)` of the whole table | `TypeError` `$subquery.aggregate belongs to the filter form` | `fn: "avg", field, filter: { COL: "$OUTER_COL" }` | same as 8 |
| 10 | `{ S: { $gt: { $subquery: { collection, fn: "avg", field, filter: { … } } } } }` (the projection form's `fn` / `filter` in a filter) | ignored; an uncorrelated subquery, `ORA-01427` | `TypeError` `$subquery.fn belongs to the projection form` | `aggregate: "$avg", field, where: { COL: "$outer.COL" }` | same as 8 |
| 11 | `union(a, union(b, c))` or `union(union(a, b), c)` (a set operation as an operand of `union` / `intersect` / `minus`) | a lost bind (`NJS-097`) in the second position, a crash in the first | `TypeError` `Nested set operations are not supported` | one `find()` with `$or`, or ``sql`…` `` | `grep -nE '(union|intersect|minus)\('` |
| 12 | `withRecursiveCTE` on an anchor that is a synonym, another schema's table or a mixed-case quoted name | `ORA-32039` / `ORA-32488` / `ORA-01789` from Oracle (and a misleading `set.COL … has no such column`) | `TypeError` `Found no columns for the anchor table …`, before any `WITH` is sent | anchor on a table in your own schema with an upper-case name | `grep -n 'withRecursiveCTE'` |
| 13 | `$lookup` `joinType: "self"` after another stage, or on a collection other than `from` | the earlier stages / the aggregated collection were ignored (the whole `from` self-join came back) | `TypeError` `joinType "self" … must be the first stage` | first stage on the same table, or `joinType: "inner"` / `"left"` with `as` + `select` | `grep -n 'joinType: "self"'` |
| 14 | `$lookup` `joinType: "cross"` or `"natural"` with `select: ["CITY"]` | `select` ignored; every column of the joined table | `TypeError` `does not apply select` | drop `select`, then `$project` | `grep -nE 'cross\|natural'` |

## 2. Fixed

- **Set-operation column check.** A projection with a `$subquery` column counts as a column, so `union` of two two-column queries (one with a `$subquery` column) runs instead of throwing "Column counts differ". A genuine mismatch is still refused, and the check is skipped for `SELECT *`, an exclusion projection and `include()`.

## 3. Not changed in 3.2

- `$group` `_id` object members that are not `"$COL"` strings (`{ R: 1 }`, `{ REG: "R" }`) are not checked: `{ R: 1 }` names a real column and groups by it, and a bad literal cannot be told from a column without the schema. An array `_id` of literals only (`[1]`) still equals `_id: null`.
- A bare filter `$subquery` (`{ SAL: { $subquery: { … } } }`) still builds `WHERE (SELECT * FROM …)`: it fails on Oracle 19c, and whether it fails on 23ai is unproven. Refused with a `TypeError` in 4.1.0; see [MIGRATION-4.1](MIGRATION-4.1.md).
- A scalar `$cond.if` (a string, `{}`), a scalar `$having` value (`{ t: 5 }`), a `Date` operand in a simple condition and a single-key `{ $gt: 5 }` are still read as before (`1=1`, ignored, or a column named `gt`). They are the next candidates for a clear error. Changed in 4.1.0: the `Date` operand is now bound and compared, and the other three throw a `TypeError`; see [MIGRATION-4.1](MIGRATION-4.1.md).
- `$group` `_id: "R"` (a scalar without `$`) still groups by column `R`.
- A recursive CTE whose anchor is a projected query (`find().project({ ID: 1 })`) still fails at Oracle with `ORA-01789`. Fixed in 4.1.0; see [MIGRATION-4.1](MIGRATION-4.1.md).
- Synonyms, other schemas and mixed-case names are still not supported by `withRecursiveCTE` (now a clear error).
- `$lookup` `cross` / `natural` with an `on` array, and `self` with an `on` array, are unchanged.
- Type-level changes (`$project` and `$group` typings, the typed API) are planned for 4.0.0.

## 4. Checklist

- [ ] Search your pipelines and filters for each pattern in §1.
- [ ] Run your test suite: every new error names the offending value and the form to use instead.
- [ ] Bump `@paunlagui/mira` to `^3.2.0`.
