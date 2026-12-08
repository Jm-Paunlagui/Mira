# Upgrading to Mira 4.0

Mira 4.0 is a major release with one theme: **the typed API offers only what the runtime runs**. It has type-level breaks and one runtime guard on the ANY / ALL operators. Valid queries build byte-identical SQL.

A `^3.x` version range does not upgrade to 4.0: install it explicitly (`bun add @paunlagui/mira@4`, or `npm install @paunlagui/mira@4`).

This guide is for apps on 3.x (on 3.1 or older, read [MIGRATION-3.2](MIGRATION-3.2.md) first). Search your code for the patterns in the last column of the table; if none match, you are done.

---

## 1. What no longer compiles

| # | You wrote | 3.x did | 4.0 does | Write instead | Find it (grep) |
| --- | --- | --- | --- | --- | --- |
| 1 | `updateOne(filter, { $rename: { NAME: "FULL_NAME" } })` on a typed table | compiled, then always threw at runtime | type error (`TS2353`) | `schema.alterTable(table, { renameColumn: { from: "NAME", to: "FULL_NAME" } })` | `grep -n '\$rename'` |
| 2 | `{ SALARY: { $gtAny: [100, 200] } }` (a list of values) | compiled, built `SELECT "undefined" FROM "undefined"` (`ORA-00942`) | type error, and a `TypeError` at runtime | `$in` / `$nin`, a comparison with the list's smallest or largest value, or `{ collection, field }` | `grep -nE '\$(gt\|gte\|lt\|lte)(Any\|All)'` |
| 3 | `{ $gtAny: { collection, field } as never }` (or another cast) | needed the cast to compile | compiles as it is | remove the cast | same as 2 |
| 4 | `createPerformance(db) as { … }` | needed a cast to call any method | returns `MiraPerformance`; a cast to a compatible shape still compiles, a cast to an incompatible shape is `TS2352` (it was already wrong) | remove the cast, or use the type `MiraPerformance` | `grep -n 'createPerformance'` |

## 2. What now throws at runtime

This applies to JavaScript callers and to values that bypass the types. Both errors are a `TypeError` raised at build time, before any SQL is sent.

| Operand of `$gtAny` … `$lteAll` | 3.x did | 4.0 does |
| --- | --- | --- |
| a list, a string, a number, `{}`, or a missing, empty or non-string `collection` / `field` | `SELECT "undefined" …`, refused by Oracle, or an error naming something else | `TypeError` `takes { collection, field }` |
| `null` | an engine `TypeError` about reading `collection` | `TypeError` `takes { collection, field }` |
| `{ collection, field, where: { … } }` | `where` was ignored: the subquery read the whole column, with no error | `TypeError` `where is not supported` |

`where: undefined` is accepted, and extra keys other than `where` are still ignored at runtime (the types reject them).

To compare with a filtered subquery, use `$subquery` with an aggregate:

```js
await employees
    .find({ SALARY: { $gt: { $subquery: { collection: "BONUS", aggregate: "$max", field: "AMT", where: { DEPT: "X" } } } } })
    .toArray();
```

Pick the aggregate from the operator: `$gtAll` → `$max`, `$ltAll` → `$min`, `$gtAny` → `$min`, `$ltAny` → `$max` (and the same for `$gte` / `$lte`). It is not the same when no row matches the `where`: `> ALL` over no rows is TRUE (and `> ANY` is FALSE), while `> (SELECT MAX(…))` is then NULL and matches nothing. It also differs for `$…All` when the column holds NULLs: `ALL` then matches no row, while `MAX` / `MIN` skip NULLs.

On a typed table `$gt` is typed as the column's value, so write this filter on an `OracleCollection` (or the typed collection's `.untyped`).

`buildAnyAllSubquery(spec, comparison)` also throws a `TypeError` unless `comparison` is `ANY`, `ALL` or `SOME` (any letter case). It was written into the SQL unchecked (SQL injection if it came from user input).

## 3. New types and accepted inputs

- `MiraPerformance`: the return type of `createPerformance(db)`.
- `ExplainPlanRow`: `{ PLAN_TABLE_OUTPUT: string | null }`, one row per line of the plan. `plan.map((r) => r.PLAN_TABLE_OUTPUT).join("\n")` prints it.
- `MaterializedViewOptions`: the options of `createMaterializedView`.
- `AnyAllSubquery`: `{ collection: string; field: string }`.
- `explainPlan` and `createMaterializedView` accept a typed-table query without `.untyped`. `schema.createView` still needs `.untyped`.

## 4. Not changed in 4.0

- A bare filter `$subquery` (`{ SAL: { $subquery: { … } } }`) still builds `WHERE (SELECT * FROM …)`. Refused with a `TypeError` in 4.1.0; see [MIGRATION-4.1](MIGRATION-4.1.md).
- `$group` `_id` object members that are not `"$COL"` strings are still not checked.
- A scalar `$cond.if`, a scalar `$having` value, a `Date` operand in a simple condition and a single-key `{ $gt: 5 }` are still read as in 3.2. Changed in 4.1.0: the `Date` operand is now bound and compared, and the other three throw a `TypeError`; see [MIGRATION-4.1](MIGRATION-4.1.md).
- A recursive CTE whose anchor is a projected query still fails at Oracle with `ORA-01789`. Fixed in 4.1.0; see [MIGRATION-4.1](MIGRATION-4.1.md).
- `buildAnyAllSubquery`: `spec` is still untyped and its shape is not checked (only `comparison` is).
- `schema.createView` does not accept a typed query, and the `db` parameter of `createPerformance` is typed as before.

## 5. Checklist

- [ ] Search your code for each pattern in §1.
- [ ] Run the type checker and your test suite: every new error names the operator and the form to use instead.
- [ ] Set `@paunlagui/mira` to `^4.0.0`.
