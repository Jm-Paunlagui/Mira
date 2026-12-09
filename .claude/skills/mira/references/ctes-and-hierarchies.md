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

- `anchor: QueryBuilder`: the root rows. Its `project()` decides which columns the CTE carries (see "Projected anchors" below).
- `recursive.collection`: the table to recurse into.
- `recursive.joinOn: { CHILD_COL: "$<cteName>.PARENT_COL" }`. `{}` recurses on every row and **requires** `while` (otherwise `Error` "an empty joinOn recurses on every row …").
- `recursive.set?: { COL: expr }`: a value computed per level; `"$prior.X"` is the parent row, `"$X"` the child row. Only the anchor table's own columns can be set (another key throws `Error`).
- `recursive.while?`: a condition; recursion continues while it holds. Same rules as `$cond` conditions (aggregation.md, "Pipeline conditions"): one column and one operator per filter-form condition (3.2.0); a non-condition, a comparison with no column, or an ordering comparison with `null` throws `TypeError` (4.1.0).
- Adds a `LVL` column (1 = root). Chain `.sort()`, `.limit()`, `.skip()`; terminals `.toArray<T>()` and `.aggregate(pipeline)`.
- The column list comes from `USER_TAB_COLUMNS WHERE TABLE_NAME = UPPER(:t)`, so the anchor table must be in **your own schema** with an **upper-case** name. For a synonym, another schema's table or a quoted mixed-case name Mira finds no columns and throws `TypeError` "Found no columns for the anchor table …" before sending anything (3.2.0).
- A `joinOn` recursion keeps Oracle's cycle check: looping data stops with ORA-32044. A free recursion (`joinOn: {}`) gets `CYCLE "LVL" SET "MIRA_CYCLE$" …`.
- Column names are written as they are: a name containing `$&` or `$$`, or named like an `Object.prototype` member (`constructor`), is carried like any other (4.1.0; the anchor rewrite uses a function replacement and `set` is read by own key).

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

### Projected anchors (4.1.0)

`_anchorShape` in `src/pipeline/cteBuilder.ts` reads the anchor's
`project()`; the CTE carries those columns plus `LVL` in the anchor, the
recursive levels, the free-recursion output and `.aggregate()`.

- **No projection:** every table column (unchanged).
- **Inclusion** (`project({ ID: 1, MANAGER_ID: 1 })`): the projected columns in **table order**, plus `LVL`. Probed: `WITH "ORG" ("ID", "MANAGER_ID", "LVL") AS ( SELECT t0."ID", t0."MANAGER_ID", 1 AS "LVL" FROM "EMP" t0 WHERE "MANAGER_ID" IS NULL UNION ALL SELECT e."ID", e."MANAGER_ID", o."LVL" + 1 AS "LVL" … )`. (4.0 sent a shorter anchor than the column list; Oracle refused it with ORA-01789.)
- **Exclusion** (`project({ SALARY: 0 })`): the columns plain `find()` returns for that projection, plus `LVL` (4.0 ignored the exclusion and returned `SALARY`). An exclusion that removes every column throws `TypeError` "… leaves no table column to carry …".
- When the CTE carries fewer than all table columns, a `joinOn` parent column, a `set` key, a `"$prior.X"` reference and a `.sort()` key must name a carried column (or `LVL`), else `TypeError` naming the column and listing the carried ones, e.g. "[withRecursiveCTE] $prior."SALARY": the parent row carries only the anchor's columns (ID, NAME, MANAGER_ID) and LVL. …". 4.0 sent it and Oracle failed with ORA-00904.
- A computed projection value (`$subquery`, `null`, any object), a column the table does not have, or `include()` on the anchor throws `TypeError` before anything is sent.

Tested: `test/unit/builders.test.ts`, "M-23: a projected anchor carries only
its columns (table order) + LVL", "an exclusion project() on the anchor drops
those columns, as plain find() does", "an anchor exclusion that removes every
table column throws a TypeError before any SQL", "M-23: anchors a recursive CTE
cannot carry throw a TypeError before any SQL"; `test/integration/query.test.ts`,
"M-23: a projected anchor walks the org chart (was ORA-01789)", "a projected
anchor refuses $prior / sort on a column it does not carry before the CTE is
sent (was ORA-00904)"; `test/integration/recursion.test.ts`, "E2: a column
named constructor is walked like any other".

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
