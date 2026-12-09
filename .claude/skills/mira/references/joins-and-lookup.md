# Joins, `$lookup`, lateral joins, relations

`db` = a Mira db handle. SQL is **probed** with `buildAggregateSQL("T", …, {})`.

## `$lookup`

```ts
{ $lookup: {
    from: "P",                       // joined table
    localField: "UID", foreignField: "UID",
    as?: "p",                        // SQL alias of the joined table; defaults to `from`
    joinType?: "left" | "right" | "inner" | "full" | "cross" | "self" | "natural",   // default "left"
    on?: [{ localField, foreignField }, …],   // several join conditions (ANDed)
    select?: ["EMAIL"],              // columns from the JOINED side; the left side is always all columns
    pipeline?: [ …stages… ],         // join the RESULT of a pipeline on `from` (e.g. per-key totals)
} }
```

Probed:

| Spec | SQL |
| --- | --- |
| `{ from: "P", localField: "UID", foreignField: "UID", as: "p", select: ["EMAIL"] }` | `SELECT "T".*, "p"."EMAIL" FROM "T" LEFT OUTER JOIN "P" "p" ON "T"."UID" = "p"."UID"` |
| same without `select` | `SELECT "T".*, "p".* FROM "T" LEFT OUTER JOIN "P" "p" ON …` |
| `joinType: "inner", on: [{ A, A }, { B, B }], select: ["X"]` | `… INNER JOIN "P" "p" ON "T"."A" = "p"."A" AND "T"."B" = "p"."B"` |
| `pipeline: [{ $group: { _id: "$OID", paid: { $sum: "$AMT" } } }], select: ["PAID"]` | `SELECT "T".*, "pp"."PAID" FROM "T" LEFT OUTER JOIN (SELECT "OID", SUM("AMT") AS "PAID" FROM "PAY" GROUP BY "OID") "pp" ON "T"."ID" = "pp"."OID"` |

Rules:

- Without `select` the SQL is `left.*, right.*`. When the two tables share column names, a later stage that references one is **ORA-00918** (column ambiguously defined). Whenever names overlap, list `select`.
- Joined columns come back **flat, under their own names**. `as` is only the SQL alias, never a nested key or a prefix. To keep a clashing joined column, rename it in a `$lookup.pipeline` first.
- A `pipeline`'s computed aliases are upper-case, so `select` them in UPPERCASE (`select: ["PAID"]`).
- `joinType: "self"` builds `SELECT t1.*, t2.* FROM "T" t1 INNER JOIN "T" t2 ON t1."ID" = t2."MGR"` and ignores the rows so far. Since 3.2.0 it throws `TypeError` unless it is the first stage of an aggregate on `from` itself (a `self` with an `on` array is not checked). Elsewhere use `"inner"` or `"left"` with `as` + `select`.
- `joinType: "cross"` or `"natural"` with a non-empty `select` throws `TypeError` (3.2.0); leave `select` out and pick columns with `$project`.
- An unknown `joinType` throws.
- `buildJoinSQL(source, lookup) → string` is the standalone builder.

## `$lateralJoin`

```ts
{ $lateralJoin: { subquery: rates.find({ CCY: "$outer.CCY", RDATE: { $lte: "$outer.IDATE" } }).sort({ RDATE: -1 }).limit(1), as: "r", outer: true } }
```

`"$outer.X"` is the outer row. `outer: true` keeps outer rows with no match
(`OUTER APPLY`); without it the SQL is `, LATERAL (…)`. A row limit in the
subquery is applied through a ROWID `IN` subquery (probed). Tested:
`test/integration/joins.test.ts`, "$lateralJoin outer: true keeps rows with no
match (OUTER APPLY): latest rate on or before each date".

## Typed relations and `include()`

- `hasMany(Target, { foreignKey, localKey? })` → an array (`[]` when none); include options `where`, `sort`, `limit`.
- `hasOne(Target, { foreignKey, localKey? })` → the first row by `sort`, or `null`.
- `belongsTo(Target, { foreignKey, references? })` → the row or `null`; option `where`.
- `relations(Table, { name: rel, … })` returns the table with relations attached; then `Table.on(db).find(f).include("name", { where, sort, limit })`.
- Built as correlated `JSON_ARRAYAGG` / `JSON_OBJECT` subqueries in the SELECT list: one statement, no N+1. `limit` applies per parent row. BLOB / RAW columns are left out of included rows. One level of nesting. An unknown relation name throws, listing the known ones.

## `updateFromJoin`

```ts
T.updateFromJoin({ target: "ORDERS", join: { table: "PRODUCTS", on: { PRODUCT_ID: "ID" } }, set: { PRICE: "$joined.PRICE", NOTE: "synced" }, where: { ACTIVE: 1 } })
// → { acknowledged, modifiedCount }
```

Probed SQL:

```sql
UPDATE "ORDERS" SET "PRICE" = (SELECT "PRICE" FROM "PRODUCTS" WHERE "ORDERS"."PRODUCT_ID" = "ID" AND ROWNUM = 1), "NOTE" = :upd_join_0
 WHERE EXISTS (SELECT 1 FROM "PRODUCTS" WHERE "ORDERS"."PRODUCT_ID" = "ID" AND "ACTIVE" = :upd_where_1)
```

- `join.on` maps **target column → joined column** (`{ PRODUCT_ID: "ID" }`; `"TABLE.COL"` keys and values are accepted and the table part dropped).
- `set` values: `"$joined.COL"` (or `"<JOIN_TABLE>.COL"`) is a joined column; anything else is bound.
- `where` keys are columns of the joined table, equality only, ANDed into the `EXISTS`.
- **Caution (doc drift, still at 4.1.0):** the JSDoc example writes `on: { localField: "product_id", foreignField: "id" }` and says an inline view is tried first. The code has no inline-view path, and that `on` shape builds `"ORDERS"."localField" = "PRODUCT_ID" AND "ORDERS"."foreignField" = "ID"` (probed). Use the target→joined map shown above.

Tested: `test/integration/collection.test.ts`, "updateFromJoin: joined column,
literal, dotted target/where columns".

## Subquery builders (exported; return SQL text)

`buildScalarSubquery({ collection, fn?, filter?, field? }, outerAlias = "t0")`
→ `(SELECT COUNT(*) FROM "O" WHERE "USER_ID" = t0."ID")`;
`buildExistsSubquery({ collection, match }, outerAlias?)` → `EXISTS (SELECT 1 FROM "O" WHERE "UID" = t0."ID")`;
`buildNotExistsSubquery(…)`;
`buildCorrelatedSubquery({ collection, field, aggregate?, where? }, outerAlias?)` → `(SELECT AVG("S") FROM "E" WHERE "D" = t0."D")`;
`buildInSelectSubquery(qb)`;
`buildAnyAllSubquery({ collection, field }, comparison = "ANY")` → `some (SELECT "S" FROM "E")`.
`comparison` must be `ANY`, `ALL` or `SOME` in any letter case, otherwise
`TypeError` (security fix in 4.0.0 and 3.2.1; before that the text went into
the SQL unchecked). Its `spec` is still untyped and unchecked. Prefer the
filter and projection operators: they manage binds for you.
