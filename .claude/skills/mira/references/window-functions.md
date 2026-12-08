# Window functions and MATCH_RECOGNIZE

`db` = a Mira db handle. SQL below is **probed**.

## `$window`

Use it as an expression: `{ $addFields: { ALIAS: { $window: spec } } }`
(the alias is upper-cased). Standalone: `buildWindowExpr(spec, bind?) → string`,
where `bind` is a function that binds a literal and returns its placeholder;
without it only a number or `null` `default` can be used.

| `spec` key | Meaning |
| --- | --- |
| `fn` | `ROW_NUMBER`, `RANK`, `DENSE_RANK`, `NTILE`, `LAG`, `LEAD`, `FIRST_VALUE`, `LAST_VALUE`, `NTH_VALUE`, `SUM`, `AVG`, `COUNT`, `MIN`, `MAX`, `RATIO_TO_REPORT`, `CUME_DIST`, `PERCENT_RANK` (allow-listed) |
| `field` | the column operated on (not needed for ranking functions) |
| `partitionBy` | a column or a list of columns |
| `orderBy` | `{ COL: 1 \| -1 \| { order, nulls } }` |
| `offset` | LAG / LEAD, default 1 (positive integer) |
| `n` | NTILE buckets (default 4) / NTH_VALUE position (positive integer) |
| `frame` | `ROWS\|RANGE <bound>` or `ROWS\|RANGE BETWEEN <bound> AND <bound>`, a bound being `UNBOUNDED PRECEDING\|FOLLOWING`, `CURRENT ROW` or `n PRECEDING\|FOLLOWING`. Anything else throws `TypeError` "Invalid frame" |
| `default` | LAG / LEAD only: the value outside the partition. Numbers and `null` are written as literals; strings and dates are bound |
| `ignoreNulls` | LAG / LEAD / FIRST_VALUE / LAST_VALUE / NTH_VALUE |

`RATIO_TO_REPORT` takes `partitionBy` only: `orderBy` or `frame` throws.

Probed:

```ts
{ $addFields: {
    RNK: { $window: { fn: "RANK", partitionBy: "R", orderBy: { A: -1 } } },
    RUN: { $window: { fn: "SUM", field: "A", partitionBy: "C", orderBy: { D: 1 } } },
    MA:  { $window: { fn: "AVG", field: "A", orderBy: { D: 1 }, frame: "ROWS BETWEEN 2 PRECEDING AND CURRENT ROW" } },
} }
// SELECT "T".*, RANK() OVER (PARTITION BY "R" ORDER BY "A" DESC) AS "RNK",
//   SUM("A") OVER (PARTITION BY "C" ORDER BY "D" ASC) AS "RUN",
//   AVG("A") OVER (ORDER BY "D" ASC ROWS BETWEEN 2 PRECEDING AND CURRENT ROW) AS "MA" FROM "T"

buildWindowExpr({ fn: "LAG", field: "SCORE", orderBy: { ID: 1 }, default: 0 });   // LAG("SCORE", 1, 0) OVER (ORDER BY "ID" ASC)
buildWindowExpr({ fn: "NTILE", orderBy: { D: 1 } });                               // NTILE(4) OVER (ORDER BY "D" ASC)
```

Tested: `test/integration/statistics.test.ts`, "LAG / LEAD with a default for
the rows outside the partition", "IGNORE NULLS skips NULL values; the default
only fills past the edge", "RATIO_TO_REPORT: each value's share of its
partition total"; `test/security/security.test.ts`, "SECURITY: window `frame`
cannot smuggle a subquery that reads another table".

## `$matchRecognize`

```ts
{ $matchRecognize: {
    partitionBy: ["SYM"], orderBy: { TS: 1 },
    measures: { START_P: { $first: "$A.PRICE" }, CLS: { $classifier: true }, MNO: { $matchNumber: true } },
    pattern: "A B+",
    define: { A: true, B: { $lt: ["$PRICE", { $prev: "$PRICE" }] } },
    rowsPerMatch: "one",            // or "all"
    afterMatch: "pastLastRow",      // or "nextRow"
} }
// SELECT * FROM "T" MATCH_RECOGNIZE (PARTITION BY "SYM" ORDER BY "TS" ASC
//   MEASURES FIRST(A."PRICE") AS "START_P", CLASSIFIER() AS "CLS", MATCH_NUMBER() AS "MNO"
//   ONE ROW PER MATCH AFTER MATCH SKIP PAST LAST ROW PATTERN (A B+)
//   DEFINE A AS 1=1, B AS "PRICE" < (PREV("PRICE")))
```

- Measures: `{ $first | $last | $sum | $min | $max | $avg | $count: "$COL" | "$VAR.COL" }`, `{ $classifier: true }`, `{ $matchNumber: true }`; any other measure throws.
- Pattern: variable names, quantifiers `* + ? {n,m}`, `( )`, `|`, `^`, `$`. **Every variable used must be in `define`** (`true` matches any row), otherwise `Error` "variable A is not defined" before any SQL runs.
- `define` conditions follow the `$cond` rules (one column and one operator in the filter form; an unknown operator throws); literals are bound. `$prev` / `$next` take `"$COL"` or `["$COL", n]`.

Tested: `test/integration/patterns.test.ts`, "ALL ROWS PER MATCH with
$classifier and $matchNumber", "refuses a pattern that is not a pattern, and
undefined variables (while building, before any SQL runs)".
