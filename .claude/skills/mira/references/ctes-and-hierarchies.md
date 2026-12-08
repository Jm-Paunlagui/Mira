# CTEs, recursive CTEs, series, CONNECT BY

`db` = a Mira db handle. SQL below is **probed** (`_buildSQL()` on the
result objects, with the anchor's column list supplied as the database would).

## `withCTE(db, { NAME: QueryBuilder, … }) → CTEResult`

Chain `.from(name)`, `.join({ from, localField, foreignField, joinType? })`
(one join), `.sort()`, `.limit()`, `.skip()`; terminal `.toArray()`. The
building blocks are `QueryBuilder`s, so their binds are kept (renamed per CTE).

Tested (`test/integration/query.test.ts`, "withCTE joins two named queries"):

```ts
await withCTE(db, {
  ACTIVE_U: users.find({ STATUS: "active" }).project({ ID: 1, NAME: 1 }),
  BIG_O: orders.find({ AMOUNT: { $gte: 1000 } }).project({ USER_ID: 1, AMOUNT: 1 }),
}).from("ACTIVE_U").join({ from: "BIG_O", localField: "ID", foreignField: "USER_ID", joinType: "inner" })
  .sort({ AMOUNT: -1 }).limit(3).toArray();
// WITH "ACTIVE_U" AS (SELECT "ID", "NAME" FROM "USERS" t0 WHERE "STATUS" = :c0_where_STATUS_0),
//      "BIG_O" AS (SELECT "USER_ID", "AMOUNT" FROM "ORDERS" t0 WHERE "AMOUNT" >= :c1_where_AMOUNT_0)
// SELECT "ACTIVE_U".*, "BIG_O".* FROM "ACTIVE_U" INNER JOIN "BIG_O" ON "ACTIVE_U"."ID" = "BIG_O"."USER_ID" ORDER BY "AMOUNT" DESC FETCH FIRST 3 ROWS ONLY
```

## `withRecursiveCTE(db, cteName, { anchor, recursive }) → RecursiveCTEResult`

- `anchor: QueryBuilder`: the root rows.
- `recursive.collection`: the table to recurse into.
- `recursive.joinOn: { CHILD_COL: "$<cteName>.PARENT_COL" }`. `{}` recurses on every row and **requires** `while` (otherwise `Error` "an empty joinOn recurses on every row …").
- `recursive.set?: { COL: expr }`: a value computed per level; `"$prior.X"` is the parent row, `"$X"` the child row. Only the anchor table's own columns can be set (another key throws).
- `recursive.while?`: a condition; recursion continues while it holds. Same rules as `$cond` conditions: one column and one operator per filter-form condition (3.2.0).
- Adds a `LVL` column (1 = root). Chain `.sort()`, `.limit()`, `.skip()`; terminals `.toArray<T>()` and `.aggregate(pipeline)`.
- The column list comes from `USER_TAB_COLUMNS WHERE TABLE_NAME = UPPER(:t)`, so the anchor table must be in **your own schema** with an **upper-case** name. For a synonym, another schema's table or a quoted mixed-case name Mira finds no columns and throws `TypeError` "Found no columns for the anchor table …" before sending anything (3.2.0).
- A `joinOn` recursion keeps Oracle's cycle check: looping data stops with ORA-32044. A free recursion (`joinOn: {}`) gets `CYCLE "LVL" SET "MIRA_CYCLE$" …`.

Probed:

```ts
withRecursiveCTE(db, "ORG", { anchor: emp.find({ MANAGER_ID: null }), recursive: { collection: "EMP", joinOn: { MANAGER_ID: "$ORG.ID" } } })
// WITH "ORG" ("ID", "NAME", "MANAGER_ID", "LVL") AS (
//   SELECT t0."ID", t0."NAME", t0."MANAGER_ID", 1 AS "LVL" FROM "EMP" t0 WHERE "MANAGER_ID" IS NULL
//   UNION ALL
//   SELECT e."ID", e."NAME", e."MANAGER_ID", o."LVL" + 1 AS "LVL" FROM "EMP" e JOIN "ORG" o ON e."MANAGER_ID" = o."ID"
// ) SELECT * FROM "ORG"

// per-level value (bill of materials):
recursive: { collection: "EMP", joinOn: { PARENT: "$BOM.ID" }, set: { QTY: { $mul: ["$prior.QTY", "$QTY"] } }, while: { $lt: ["$prior.LVL", 5] } }
// … SELECT e."ID", e."PARENT", ((o."QTY" * e."QTY")), o."LVL" + 1 AS "LVL" FROM "EMP" e JOIN "BOM" o ON e."PARENT" = o."ID" WHERE o."LVL" < :rw_agg_0
```

**Caution (open at 4.0.0, M-23): do not project the anchor.**
`anchor: emp.find(…).project({ ID: 1 })` builds an anchor
`SELECT "ID" FROM "EMP" t0 …` under a four-column list
(`"ORG" ("ID", "NAME", "MANAGER_ID", "LVL")`), probed. Per Mira's
`docs/MIGRATION-3.2.md` and `MIGRATION-4.0.md` Oracle refuses it with
ORA-01789 (not reproduced here against a database).

Tested: `test/integration/query.test.ts`, "withRecursiveCTE walks the whole org
chart with LVL"; `test/integration/recursion.test.ts`.

## `series(db, { start, end, step?, unit?, as? }) → SeriesResult`

One row per value from `start` to `end` inclusive; `unit`: `"day" | "week" |
"month" | "quarter" | "year"` for dates. Terminals `.toArray<T>()` and
`.aggregate(pipeline)` (the series is the pipeline's source).

## CONNECT BY: `T.connectBy(spec)` / `buildConnectBy(table, spec) → { sql, binds }`

- `startWith?`: a filter for the roots.
- `connectBy: { CHILD_COL: "$PRIOR PARENT_COL" }`. **At least one value must be a `"$PRIOR col"` string**, otherwise `TypeError` (3.2.0); `{ prior, to }` and `{ MANAGER_ID: "ID" }` are refused.
- `orderSiblings?`, `maxLevel?`, `includeLevel?` (`LEVEL`), `includePath?` + `pathColumn?` (`SYS_CONNECT_BY_PATH(…, '/') AS "PATH"`), `root?: "COL" | [...]` (`CONNECT_BY_ROOT … AS "ROOT_<COL>"`), `includeIsLeaf?` (`IS_LEAF`), `includeIsCycle?` (`IS_CYCLE`). `NOCYCLE` is always on.
- Pipeline form: `{ $connectBy: { connectBy, root, … } }` over the rows so far.

Probed:

```ts
buildConnectBy("EMP", { startWith: { MANAGER_ID: null }, connectBy: { MANAGER_ID: "$PRIOR ID" }, includeLevel: true, orderSiblings: { NAME: 1 }, maxLevel: 2 });
// SELECT LEVEL, "EMP".* FROM "EMP" START WITH "MANAGER_ID" IS NULL
//   CONNECT BY NOCYCLE PRIOR "ID" = "MANAGER_ID" AND LEVEL <= 2 ORDER SIBLINGS BY "NAME" ASC
```

Tested: `test/integration/collection.test.ts`, "connectBy walks the org chart
with level and siblings order"; `test/integration/patterns.test.ts`, "root, leaf
flag and a chosen path column", "includeIsCycle reports the row that closes a
loop".
