# Upgrading to Mira 4.1

Mira 4.1 is a minor release with one theme: **queries that silently returned wrong results now throw or return the right rows, and the typed API matches what the runtime runs**. It adds runtime guards, two type-level tightenings, and fixes that change the rows some queries return.

A `^4.0.0` version range picks up 4.1.0 on the next install. Read this guide before that install, not after.

This guide is for apps on 4.0 (on 3.x, read [MIGRATION-4.0](MIGRATION-4.0.md) first). Search your code for the patterns in the last column of each table; if none match, read §3 and §4, then you are done.

---

## 1. What now throws at runtime

Each error is raised at build time, before any SQL is sent. All are a `TypeError` except row 9, which is an `Error`.

| # | You wrote | 4.0 did | 4.1 does | Write instead | Find it (grep) |
| --- | --- | --- | --- | --- | --- |
| 1 | `{ A: { $subquery: { … } } }` (a bare field-level `$subquery`, no comparison) | put the subquery itself in `WHERE`. On 23ai a scalar subquery was read as a BOOLEAN and rows came back without ever comparing `A`; other shapes failed with `ORA-00913` / `ORA-00936` | `TypeError` `a $subquery is a value, not a condition` | `{ A: { $gt: { $subquery: { … } } } }` (or `$eq`, `$in`, …) | `grep -n '\$subquery'` |
| 2 | `{ A: { $options: "i" } }` with no `$regex` beside it | built an empty `WHERE`, or dropped the flags without an error (a case-insensitive match ran case-sensitive) | `TypeError` `$options sets the flags of a sibling $regex` | `{ A: { $regex: "…", $options: "i" } }` | `grep -n '\$options'` |
| 3 | a pipeline condition that is not a condition: `$cond: { if: "$FLAG", … }`, `false`, a number, `[]`, `{}`, a missing `if`, `{ COL: {} }`. Applies to `$cond.if`, a `$switch` case, a `$matchRecognize` define and a recursive `while` | read as `1=1`: every row took `then`. `null` failed with an engine error | `TypeError` naming the value | `{ FLAG: 1 }`, `{ COL: { $op: value } }` or `{ $eq: ["$FLAG", 1] }`. `true` still means "always" | `grep -nE '\$cond\|\$switch\|\$matchRecognize\|while:'` |
| 4 | a comparison with no column in a pipeline condition: `{ $gt: 5 }` (also `$gte`, `$lt`, `$lte`, `$eq`, `$ne`), `{ $and: [] }`, or `$and` / `$or` with a non-list | `{ $gt: 5 }` compared a column named `"gt"`; `{ $and: [] }` was `1=1` | `TypeError` `names no column` | `{ COL: { $gt: 5 } }` or `{ $gt: ["$COL", 5] }`. A real column named `gt` is `{ gt: 5 }` | same as 3 |
| 5 | `{ $having: { total: 5 } }`: a `$having` value that is not an object of operators (a scalar, `true`, `[]`, a `Date`, or a scalar for the whole `$having`) | skipped without an error: every group came back | `TypeError` `takes an object of operators` | `{ $having: { total: { $eq: 5 } } }`. `$having: {}` and `{ total: {} }` still add no `HAVING` | `grep -n '\$having'` |
| 6 | an ordering comparison with `null`: `$gt`, `$gte`, `$lt`, `$lte` with `null`, or `$between` / `$notBetween` with a `null` bound. In `find()` filters, JSON paths, `$elemMatch`, pipeline conditions and `$having` | compared with NULL, which is never true: no rows. On a JSON path, `{ "DOC.x": { $gt: null } }` became `IS NULL` and returned the **wrong rows** | `TypeError` `compares with null` | `$eq: null` / `$ne: null` or `$exists` to test for null; otherwise pass a non-null value | `grep -nE '\$(gt\|gte\|lt\|lte\|between\|notBetween)'`, then check which values can be `null` |
| 7 | `withRecursiveCTE` with an exclusion projection on the anchor (`find().project({ SALARY: 0 })`), and `$prior.SALARY`, `.sort({ SALARY: 1 })`, a `joinOn` parent column `SALARY` or a `set` column `SALARY` | the exclusion was ignored, so the CTE carried every column (see §3) | `TypeError` naming the column and listing the carried ones | drop the column from the exclusion, or stop using it | `grep -n 'withRecursiveCTE'` |
| 8 | `withRecursiveCTE` with an anchor whose exclusion projection removes every column | the exclusion was ignored (see §3) | `TypeError` `leaves no table column to carry` | keep at least one column | same as 7 |
| 9 | `$merge` with an array `on` (`on: ["ID"]`) | built `tgt."0" = src."ID"` | `Error` `Invalid $merge: on must map at least one target column` | `on: { ID: "ID" }` | `grep -n '\$merge'` |

Rows 7 and 8 also apply to an inclusion projection: a `$prior.X`, `.sort()`, `joinOn` parent or `set` column must be one the anchor projects (or `LVL`). In 4.0 a projected anchor always failed at Oracle with `ORA-01789`, so no working code is affected by that part.

### Error text

The `Unsupported operator` error now quotes the operator key and cuts it at 64 characters. This stops a key with a newline or a quote from forging log lines (CWE-117).

```text
Before: Unsupported operator: $bogus
After:  Unsupported operator: "$bogus"
```

If your code matches this message text, allow the quotes.

## 2. What no longer compiles

This applies to typed tables only. Runtime and generated SQL are unchanged for both rows.

| # | You wrote | 4.0 did | 4.1 does | Write instead | Find it (grep) |
| --- | --- | --- | --- | --- | --- |
| 1 | field-level `$not` with no operator inside: `{ NAME: { $not: 5 } }`, `{ $not: {} }`, `{ $not: { $options: "i" } }`, `{ $not: /x/ }` | compiled, then threw at runtime (`Unsupported operator: $not`) | type error | an object with at least one operator: `{ NAME: { $not: { $in: ["A", "B"] } } }`, `{ NAME: { $not: { $regex: "x" } } }`. For "not equal to a value" use `{ NAME: { $ne: 5 } }` | `grep -n '\$not'` |
| 2 | a column value with the wrong type: `{ NAME: 5 }`, `{ SALARY: "abc" }`, `{ SALARY: [1, 2] }` | compiled (any value was accepted as an empty operator object) | type error | fix the value; for a list use `{ SALARY: { $in: [1, 2] } }`. Cast only where the mismatch is intended | run the type checker |

## 3. What returns different rows or columns

These queries run without an error in both versions, but 4.1 returns different results. In each case the 4.0 result was wrong.

| What you wrote | 4.0 returned | 4.1 returns |
| --- | --- | --- |
| `withRecursiveCTE` with an exclusion projection on the anchor, e.g. `find().project({ SALARY: 0 })` | every column, `SALARY` included | the same columns plain `find()` returns for that projection, plus `LVL` |
| `$eq: null` / `$ne: null` in a pipeline condition (`$cond.if`, a `$switch` case, a `$matchRecognize` define, a recursive `while`): `{ CITY: { $eq: null } }` | built `"CITY" = :cond_0` bound to NULL, which is never true: no row matched | `"CITY" IS NULL` (`$ne`: `IS NOT NULL`) |
| `$eq: null` / `$ne: null` in `$having`, e.g. `{ $having: { M: { $eq: null } } }` | bound NULL (`= :having_0`): nothing | `IS NULL` / `IS NOT NULL` |
| null on the left of an expression: `{ $eq: [null, "$CITY"] }` | built `NULL = "CITY"`: nothing | `"CITY" IS NULL` |
| a `Date` operand in a pipeline condition: `{ $cond: { if: { AT: someDate }, … } }` | read as `1=1`: every row matched | `"AT" = :cond_N` with the date bound |
| a `Buffer` / `Uint8Array` operand in a pipeline condition: `{ PIC: someBuffer }` | threw a misleading "one column and one operator" error | the buffer is bound and compared |
| `$merge` whose `fields` include a column named like an `Object.prototype` member (`constructor`, `toString`, `valueOf`, `hasOwnProperty`, `__proto__`) | left those columns out of `WHEN MATCHED THEN UPDATE`; with only such columns the matched row was never updated, and with `whenNotMatched: "discard"` it threw `Invalid $merge: nothing to do` | updates them like any other column |

If a report or a total was built on one of these queries, its numbers may change after the upgrade.

## 4. Thick mode: `stats().connectionsOpen` is an estimate

In Thick mode, Mira never reads the driver's pool counts any more. That read could freeze the whole process when the database link stopped answering. Thin mode is unchanged.

| Field of a Thick pool in `stats()` | 4.0 | 4.1 |
| --- | --- | --- |
| `connectionsInUse` | counted by Mira | counted by Mira (unchanged) |
| `connectionsOpen` | the driver's count, last read when no Mira pool call was in flight | max(`connectionsInUse`, `poolMin`) |
| `countsApproximate` | `true` only while the count could not be read | always `true` |

`connectionsAvailable`, `utilizationPct`, `capacityPct`, `isHighUtilization` and `isNearCapacity` are computed from `connectionsOpen`, so they are estimates too. If a dashboard or an alert in Thick mode uses `connectionsOpen`, base it on `connectionsInUse` and `queueLength` instead, or check `countsApproximate`.

## 5. Now works (no change needed)

- Field-level `$not`: `{ AGE: { $not: { $gt: 30 } } }` builds `NOT (…)` with every value bound. Like `$ne` and `$nin`, a row whose column is NULL does not match. Add `{ AGE: null }` in an `$or` to include those rows. `$not` on a JSON path is still refused.
- `withRecursiveCTE` with an inclusion projection on the anchor (`find().project({ ID: 1, … })`). The CTE carries the projected columns plus `LVL`. A computed column (`$subquery`, `null`), an unknown column or `include()` on the anchor throws a `TypeError`.
- `createMira({ defaultPool: "appDb", pools: { appDb, reportDb } })` type-checks, and `mira.db("reportDb")` is accepted.
- A table column named `constructor`, `toString` or another `Object.prototype` member works in `withRecursiveCTE` and as a `$having` key.
- A column name that contains `$&` or `$$` no longer corrupts a recursive CTE.

## 6. Checklist

- [ ] Search your code for each pattern in §1 and §2.
- [ ] Check the queries in §3: a report built on one of them may now show different numbers.
- [ ] In Thick mode, check any use of `stats().connectionsOpen` (§4).
- [ ] Run the type checker and your test suite: every new error names the operator or column and the form to use instead.
- [ ] Set `@paunlagui/mira` to `^4.1.0`.
