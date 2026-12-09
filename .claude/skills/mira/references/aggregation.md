# Aggregation pipelines

`db` = a Mira db handle. `T` = an `OracleCollection`. SQL below is **probed**
with `buildAggregateSQL("T", pipeline, {})` unless marked otherwise.

`T.aggregate(pipeline)` **starts running when it is called** and returns a
`Promise<Record<string, unknown>[]>` that also carries `_buildSQL()`. To see the
SQL without running anything, call `buildAggregateSQL(tableName, pipeline, {})`
(exported) → `{ sql, binds, arrays? }`. Several stages become a chain of CTEs
(`WITH "stage_0" AS (…), …`). An unknown stage throws "Unsupported stage".
The caller's pipeline array and stage objects are never modified (fixed in
3.1.2), so a pipeline can be reused.

## Naming rules (read first)

1. Aliases created by `$group` accumulators, `$group._id` objects, `$project` / `$addFields` expressions, `$count`, `$bucket.output` and `GROUPING_<col>` flags are **upper-cased**.
2. Pipeline `$sort` upper-cases every key: `{ $sort: { name: 1 } }` → `ORDER BY "NAME" ASC`.
3. `$group: { _id: "$COL" }` selects and groups by `"COL"`: the output column is **`COL`, not `_id`**.
4. `$project: { COL: 1 }` keeps the column's own case.
5. `$having` keys must be spelled exactly as in the `$group` spec; then the aggregate expression is substituted (`HAVING SUM("A") > :having_0`). Another spelling becomes the quoted upper-case alias (`HAVING "TOTAL" > …`), which Oracle cannot resolve in HAVING. A later `$match` may use either case for a computed alias. Simplest: write aliases in UPPERCASE everywhere.
6. `"$COL"` is a column; a plain string is a literal and is bound; `$literal` forces a literal even when it starts with `$`.

Probed (also tested in `test/unit/builders.test.ts`):

```ts
buildAggregateSQL("T", [{ $match: { S: "x" } }, { $group: { _id: "$R", total: { $sum: "$AMT" }, n: { $count: "*" } } }, { $sort: { total: -1 } }, { $limit: 5 }], {});
// WITH "stage_0" AS (SELECT * FROM "T" WHERE "S" = :where_S_0),
//      "stage_1" AS (SELECT "R", SUM("AMT") AS "TOTAL", COUNT(*) AS "N" FROM "stage_0" GROUP BY "R"),
//      "stage_2" AS (SELECT * FROM "stage_1" ORDER BY "TOTAL" DESC)
// SELECT * FROM "stage_2" FETCH FIRST 5 ROWS ONLY
```

## Stages

| Stage | Shape | Probed SQL / behaviour |
| --- | --- | --- |
| `$match` | a filter (filters.md) | `WHERE` |
| `$group` | `{ _id: null \| "$COL" \| { ALIAS: "$COL", … } \| { $rollup \| $cube: [cols], grouping?: true } \| { $groupingSets: [[…], […], []] }, ALIAS: accumulator, … }` | `_id: { REGION: "$R", Y: "$Y" }` → `SELECT "R" AS "REGION", "Y" AS "Y", … GROUP BY "R", "Y"`. `$rollup` + `grouping: true` → `GROUP BY ROLLUP("R", "P")` plus `GROUPING("R") AS "GROUPING_R"`. `$groupingSets` → `GROUP BY GROUPING SETS(("R"), ("P"), ())`. An array `_id` holding a `"$COL"` throws `TypeError` (3.2.0); an array of literals only equals `_id: null`. A `$group` with no output column throws `TypeError` |
| `$having` | `{ ALIAS: { $gt \| $gte \| $lt \| $lte \| $eq \| $ne: v, … } }` | Must directly follow a `$group` (otherwise `Error`). Several operators on one alias are ANDed. An unknown operator throws `TypeError` (3.2.0). Since 4.1.0: a value that is not an object of operators (`{ total: 5 }`, `true`, `[]`, a `Date`, or a scalar for the whole `$having`) throws `TypeError` "… takes an object of operators …" (it was skipped, so every group came back); `$having: {}` and `{ total: {} }` still add no `HAVING`; `$eq` / `$ne: null` → `HAVING MAX("A") IS NULL` / `IS NOT NULL`; an ordering operator with `null` throws `TypeError`; a key is looked up among the `$group` aliases as an own key only, so `constructor` is the column `"CONSTRUCTOR"`, not JavaScript text |
| `$project` | `{ COL: 1, ALIAS: "$COL" \| expr }` | `SELECT "ID", "name", "F" \|\| :agg_0 \|\| "L" AS "FULL"`. An exclusion (`{ X: 0 }`) gives `SELECT *` |
| `$addFields` | `{ ALIAS: expr \| { $window } }` | `SELECT "T".*, ROUND(…) AS "TAX"` |
| `$sort` | `{ COL: 1 \| -1 \| { order, nulls } }` | `ORDER BY` (keys upper-cased) |
| `$limit` | `n` or `{ n, withTies: true }` right after `$sort` | `FETCH FIRST n ROWS ONLY` / `WITH TIES` |
| `$skip` | `n` | `OFFSET n ROWS` |
| `$count` | `"NAME"` | `SELECT COUNT(*) AS "NAME"` (upper-cased) |
| `$bucket` | `{ groupBy: "$COL", boundaries: [b0, b1, …], default?: label, output?: { ALIAS: acc } }` | `CASE WHEN "AGE" >= :bkt_0 AND "AGE" < :bkt_1 THEN :bkt_2 … ELSE :bkt_6 END AS bucket` (unquoted, so Oracle names it `BUCKET`), grouped by the same CASE. With numeric boundaries and a `default`, every label is bound as a string |
| `$lookup` | joins-and-lookup.md | `JOIN` |
| `$lateralJoin` | `{ subquery: QueryBuilder, as, outer?: true }` | `OUTER APPLY (…) "r"` with `outer: true`, else `LATERAL`; `"$outer.X"` in the subquery's filter is the outer row |
| `$connectBy` | `{ connectBy: { CHILD: "$PRIOR PARENT" }, root?: "COL", … }` | `CONNECT BY NOCYCLE PRIOR "ID" = "MGR"` over the rows so far (ctes-and-hierarchies.md) |
| `$jsonTable` | `{ column, path, columns: { NAME: "path" \| { path, type } }, ordinality?: "POS", outer?: true }` | one row per array element: `JSON_TABLE("T"."DOC", '$.items[*]' COLUMNS ("POS" FOR ORDINALITY, "SKU" VARCHAR2(4000) PATH '$.sku', "QTY" NUMBER PATH '$.qty'))`. `path` and column paths are dotted names **without** `$.`; `"$"` is the element itself. `outer: true` gives a `LEFT OUTER JOIN … ON 1 = 1`. `type`: `NUMBER[(p[,s])]`, `VARCHAR2(n)` (default 4000), `DATE`, `TIMESTAMP[(n)] [WITH TIME ZONE]`, `CLOB`, `JSON` |
| `$matchRecognize` | window-functions.md | `MATCH_RECOGNIZE` |
| `$facet` | `{ NAME: pipeline, … }` | **`UNION ALL` of rows tagged with a `facet_name` column**, not one document: `SELECT 'a' AS "facet_name", sub.* FROM (…) sub UNION ALL SELECT 'b' …`. The name is inlined as a quoted literal. Every facet must return the same column count and compatible types, or Oracle raises ORA-01789 / ORA-01790; Mira does not check this |
| `$replaceRoot` | `{ newRoot: "$" }` | pass-through (`SELECT * FROM …`); `"$<current source>"` also passes through. Any other `newRoot` (a column, an object, a missing value) throws `TypeError` (3.1.2 / 3.2.0) |
| `$unwind` | — | **throws `TypeError`** (3.2.0), also inside `$facet` and `$lookup` pipelines. Use `$jsonTable` |
| `$out` | `"TABLE"` | `INSERT INTO "ARCHIVE" SELECT * FROM "T" WHERE …` |
| `$merge` | `{ into, on: { TARGET_COL: "SRC_COL" }, fields: [cols], whenMatched?: "merge" \| "keepExisting", whenNotMatched?: "insert" \| "discard" }` | `MERGE INTO "SUMMARY" tgt USING (…) src ON (tgt."REGION" = src."REGION") WHEN MATCHED THEN UPDATE SET … WHEN NOT MATCHED THEN INSERT …`. Must be the **last** stage; `fields` is required; ON columns are never updated (ORA-38104). Since 4.1.0 the ON check reads `on`'s own keys only, so a field named `constructor` / `toString` is updated like any other; an array `on` (`["ID"]`) throws `Error` "Invalid $merge: on must map at least one target column" |

`$lookup` and `$facet` sub-pipelines are hoisted into the outer `WITH` (Oracle
refuses a nested `WITH`, ORA-32034). `$merge` and `$out` are not allowed in
them.

## Accumulators (in `$group`; most also in `$bucket.output`)

Probed in one `$group`:

| Op | SQL | Notes |
| --- | --- | --- |
| `$sum` | `SUM(x)` | `{ $sum: 1 }` → `SUM(1)`, a row count |
| `$avg` `$min` `$max` | `AVG` / `MIN` / `MAX` | with a **list**, `$min` / `$max` become `LEAST` / `GREATEST` over the row |
| `$count` | `COUNT(*)` with `"*"`, else `COUNT(x)` | |
| `$first` / `$last` | **`MIN(x)` / `MAX(x)`** | not order-based; use `$window` FIRST_VALUE / LAST_VALUE or `$push` with `orderBy` |
| `$countDistinct` | `COUNT(DISTINCT x)` | |
| `$median` | `MEDIAN(x)` | |
| `$stdDevPop` / `$stdDevSamp` | `STDDEV_POP` / `STDDEV_SAMP` | |
| `$percentile` | `PERCENTILE_CONT(0.9) WITHIN GROUP (ORDER BY "A")` | `{ input, p: 0.9 \| [0.1, 0.9], method?: "continuous" \| "discrete" }`; a list of `p` gives a JS array |
| `$push` | `JSON_ARRAYAGG("A" NULL ON NULL RETURNING CLOB)` | a JS array per group; keeps NULLs; `{ input, orderBy }` adds `ORDER BY` |
| `$addToSet` | same SQL as `$push`, de-duplicated in JS | 19c has no `JSON_ARRAYAGG(DISTINCT)` |
| `$listAgg` | `LISTAGG("N", :agg_0) WITHIN GROUP (ORDER BY "N" ASC)` | `{ input, separator?, distinct?, orderBy? }`; the separator is bound; limited by VARCHAR2 size |

`$push` / `$addToSet` arrays are parsed only in the final output; a later
stage that reuses the column gets JSON text. Numbers inside them are JS
numbers, so money loses exactness there.

## Expressions (in `$project`, `$addFields`, accumulators and conditions)

- Arithmetic: `$add`, `$subtract`, `$mul`, `$divide`, `$mod`, `$abs`, `$ceil`, `$floor`, `$round: [x, places]`, `$trunc: [x, places]`.
- String: `$concat: [...]` (`||`), `$toUpper`, `$toLower`, `$substr: [x, start, len]`.
- Null: `$ifNull: [x, fallback]` → `COALESCE`.
- Conditional: `$cond: { if, then, else }`, `$switch: { branches: [{ case, then }], default }`. A condition is either the expression form `{ $gte: ["$S", 90] }` (two operands) or the filter form `{ S: { $gte: 90 } }` / `{ S: value }`, combined with `$and`, `$or`, `$not`. Since 3.2.0 the filter form must hold **one column and one operator** and an unknown operator throws `TypeError`; combine several with `$and`. The rules below (`_buildCondExpr` in `src/pipeline/aggregatePipeline.ts`) apply to `$cond.if`, a `$switch` case, a `$matchRecognize` define and a recursive `while`.
- Dates (probed): `$dateToString: { format, date }` → `TO_CHAR("C", 'YYYY-MM')`; `$dateDiff: { startDate, endDate, unit: "day" | "week" | "month" | "quarter" | "year" }`; `$dateAdd: { startDate, unit, amount }` (`month` → `ADD_MONTHS`); `$dateTrunc: { date, unit }` → `TRUNC("A", 'MM')`; `$lastDayOfMonth` → `LAST_DAY`; `$year`, `$month`, `$dayOfMonth` → `EXTRACT`. A `$dateTrunc` unit is an own-key lookup since 4.1.0: `unit: "constructor"` throws "$dateTrunc expects unit one of …" like any unknown unit (so do a `$matchRecognize` measure or pattern variable named after an `Object.prototype` member).
- JSON: `$size` → `JSON_VALUE("TAGS", '$.size()' RETURNING NUMBER)` (19c and later).
- Other: `$literal`, `$window` (window-functions.md), `$prev` / `$next` (only in `$matchRecognize.define`).
- An operand that is neither a column, an expression nor a plain value (for example an object with a custom `toString`), or a non-finite number, throws `TypeError`.

## Pipeline conditions (4.1.0; each probed)

| You write | Probed result |
| --- | --- |
| `true` | `CASE WHEN 1=1` ("always") |
| a string (`"$FLAG"`), `false`, a number, `[]`, `{}`, a missing `if`, `null`, `{ COL: {} }` | `TypeError` "[aggregatePipeline] A condition (…) is { COL: { $op: value } }, …; got <string:5>" (it used to be `1=1`, so every row took `then`) |
| `{ $gt: 5 }` (also `$gte` `$lt` `$lte` `$eq` `$ne`), `{ $and: [] }`, `$and` / `$or` with a non-list | `TypeError` "… names no column (it was read as a column named "gt") …". Any other `$`-key is a column: `{ $A: 5 }` → `"A" = :cond_0`; a real column named `gt` is `{ gt: 5 }` |
| `{ AT: someDate }`, `{ PIC: someBuffer }` (any `Uint8Array`) | `"AT" = :cond_0` with the value bound (a `Date` used to be `1=1`; a `Buffer` threw "one column and one operator") |
| `{ CITY: { $eq: null } }`, `{ $eq: ["$CITY", null] }`, `{ $eq: [null, "$CITY"] }` | `"CITY" IS NULL` (`$ne` → `IS NOT NULL`), nothing bound |
| `{ CITY: null }` | `TypeError` (the condition message, "got <null>"): write `{ CITY: { $eq: null } }` |
| `{ A: { $gt: null } }`, `{ $gt: ["$A", null] }` (null on either side; `$gte` `$lt` `$lte` too) | `TypeError` "[null comparison] $gt on "A" compares with null: …" |

For a column's truth value write `{ FLAG: 1 }` or `{ $eq: ["$FLAG", 1] }`.

Tested: `test/unit/pipelineConditions.test.ts`, "M-22a: a $cond.if / $switch
case / $matchRecognize define / recursive while that is not a condition throws
TypeError (was 1=1)", "M-22c: a Date operand in a simple condition is bound as
a value, not read as 1=1", "M-22e: { COL: { $eq: null } } / { COL: { $ne:
null } } build IS NULL / IS NOT NULL with no bind (was = :cond_0 / <> :cond_0
bound to NULL: never true)", "M-22b: a $having value that is not an object of
operators throws TypeError (was ignored: every group returned)";
`test/integration/pipelineConditions.test.ts`, "W8c: $having { N: { $gt: null
} } is refused (Oracle returned no group)".

## Cautions (open at 4.1.0; probed)

- **M-18c, `$group._id` object members are not checked:** `{ _id: { lit: 5 } }` groups by a column named `lit` (`SELECT "lit" AS "LIT" … GROUP BY "lit"`), and `_id: "R"` (no `$`) groups by column `R`. Give every member as `"$COL"`.

## PIVOT / UNPIVOT (collection methods, not stages)

- `T.pivot({ value: { $sum: "$AMOUNT" }, pivotOn: "QUARTER", pivotValues: ["Q1", "Q2"], groupBy: "REGION" })` → `SELECT * FROM (SELECT "REGION", "QUARTER", "AMOUNT" FROM "SALES") PIVOT (SUM("AMOUNT") FOR "QUARTER" IN ('Q1' AS "Q1", …))`. **`pivotValues` are inlined, with `'` doubled, not bound**: trusted values only.
- `T.unpivot({ valueColumn, nameColumn, columns: [...], includeNulls?: false })` → `… UNPIVOT [INCLUDE NULLS] ("AMT" FOR "Q" IN ("Q1", "Q2"))`.
- `buildPivot(table, spec)` / `buildUnpivot(table, spec)` return `{ sql, binds }`.

Tested: `test/integration/query.test.ts`, "$merge writes pipeline results into
a table: insert, then update on re-run", "$facet with filters in several
facets runs (binds kept and renamed)"; `test/integration/statistics.test.ts`,
"$push returns a JS array per group, in the order asked for", "$listAgg joins
values into one string: separator, order, distinct".

Verified example (README "Advanced Grouping", columns in stored case):

```ts
await sales.aggregate([{ $group: { _id: { $rollup: ["REGION", "PRODUCT"] }, TOTAL: { $sum: "$AMOUNT" } } }]);
```
