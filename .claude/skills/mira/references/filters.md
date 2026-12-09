# Filters

`db` = a Mira db handle. Every SQL line below is **probed**: printed by
`parseFilter` (or `qb.explain()`) at the version in `VERSION`.

A filter compiles to a `WHERE` clause. Values become binds named
`where_<field>_<n>` (the field cleaned to a valid bind name, a per-call
counter, safe under concurrency). Sibling keys are joined with `AND`.
Column names are quoted, so they are **case-sensitive**: `{ status: "a" }`
gives `"status" = :where_status_0`, which is ORA-00904 on a column stored as
`STATUS`.

## Field operators

| Operator | Probed SQL | Notes |
| --- | --- | --- |
| `{ A: v }` / `$eq` | `"A" = :where_A_0` | `{ A: null }` and `{ A: { $eq: null } }` → `"A" IS NULL`, nothing bound |
| `$ne` | `"A" <> :…` | `{ $ne: null }` → `IS NOT NULL` |
| `$gt` `$gte` `$lt` `$lte` | `> >= < <=` | **`null` throws `TypeError`** "[null comparison] $gt on "A" compares with null: …" (4.1.0; it used to compare with NULL and return no rows). Test for null with `$eq` / `$ne: null` or `$exists` |
| `$in` | `"A" IN (:where_A_0, …)` | `[]` → `1=0`. Up to 1000 values the list is padded to a power-of-two length by repeating the last value (cursor reuse): `[1, 2, 3]` → 4 binds. Over 1000: one collection bind, `"A" IN (SELECT COLUMN_VALUE FROM TABLE(:where_A_0))` |
| `$nin` | `NOT IN (…)` | `[]` → `1=1`; same large-list handling |
| `$between` / `$notBetween` | `"A" BETWEEN :where_A_min_0 AND :where_A_max_1` | value `[low, high]`; a `null` bound throws the same `TypeError` as `$gt: null` (4.1.0) |
| `$exists: true \| false` | `"A" IS NOT NULL` / `"A" IS NULL` | field level |
| `$like` | `"A" LIKE :…` | |
| `$regex` (+ sibling `$options`) | `REGEXP_LIKE("B", :where_B_1, :where_B_opts_2)` | pattern and options are bound. `$options` with no sibling `$regex` (alone, or beside `$like` / `$gt` / …) throws `TypeError` "… $options sets the flags of a sibling $regex and was given without one …" (4.1.0; it used to build an empty `WHERE` or drop the flags). `$options: undefined` counts as absent |
| `$not` (field level) | `{ A: { $not: { $gt: 5 } } }` → `NOT ("A" > :where_A_0)`; `{ $gt: 1, $lt: 5 }` → `NOT (("A" > :where_A_0 AND "A" < :where_A_1))` | 4.1.0. Takes every field operator; every value stays a bind. See "Field-level `$not`" below |
| `$any` | `"A" = ANY(:where_A_0, :where_A_1)` | |
| `$coalesce: ["$B", "$C", 0]` | `"A" = COALESCE("B", "C", :where_A_0)` | `"$col"` is a column, anything else a bound value |
| `$nullif: ["B", 0]` | `"A" = NULLIF("B", :where_A_0)` | |
| `$case` + `$else` | `"A" = CASE WHEN "B" = :… THEN :… ELSE :… END` | `{ $case: [{ when: filter, then: v }], $else: v }` |
| `$inSelect` | `"A" IN (SELECT …)` | a `QueryBuilder` (its binds are renamed), an array (acts like `$in`), or a `sql` statement. **A plain string throws `TypeError`** |
| `$gtAny` `$gteAny` `$ltAny` `$lteAny` `$gtAll` `$gteAll` `$ltAll` `$lteAll` | `"S" > ANY (SELECT "AMT" FROM "B")`, `"S" >= ALL (SELECT "AMT" FROM "B")` | operand `{ collection, field }` (type `AnyAllSubquery`). The subquery has **no WHERE**. A list, `null`, a missing/empty `collection` or `field`, or a `where` key throws `TypeError` (4.0.0) |
| `$now` (as a value) | `"A" >= CAST(SYSTIMESTAMP AS TIMESTAMP) - NUMTODSINTERVAL(:where_A_now_0, 'MINUTE')` | the database clock. `{ $now: true }` or `{ $now: { minus \| plus: { days?, hours?, minutes?, seconds? }, withTimeZone?: true } }`; an unknown unit throws `TypeError` |

## Field-level `$not` (4.1.0)

`_fieldNot` in `src/parsers/filterParser.ts` compiles the operand with the
same field-operator code and counter, then wraps it in `NOT (…)`.

- It is plain SQL `NOT`, like `$ne`, `$nin` and top-level `$not`: a row whose column is NULL does **not** match. To include those rows, add `{ A: null }` in an `$or`.
- The operand must be a non-empty plain object of operators. `$not: 5`, `$not: {}`, a list, `null`, a `Date`, a class instance or a `RegExp` throws `TypeError` "[filterParser] $not on "A" takes an object of operators … not a number" (the message names what it got; a `RegExp` gets "write { $regex: "…" }").
- Inside `$not`, `$in` / `$nin` must be a list: `{ A: { $not: { $in: "5" } } }` throws `TypeError` "… $in takes a list of values, not a string …". (A bare `{ A: { $in: "5" } }` still builds `1=0`; under `NOT` that would match every row.)
- `$not` on a JSON path (`"DOC.x"`) is still refused: `Error` "[JSON path] DOC.x: $not is not supported on a JSON path …".
- The top-level form `{ $not: { A: { $gt: 5 } } }` → `WHERE NOT ("A" > :…)` is unchanged.

Tested: `test/unit/builders.test.ts`, "field-level $not refuses an operand
that is not a non-empty object of operators", "SECURITY: field-level $not
refuses $in / $nin whose operand is not a list (no silent NOT (1=0)
widening)", "$not on a JSON path is still refused (not offered by the typed
API)"; `test/integration/query.test.ts`, "field-level $not returns the
complement of its condition; NULL rows match only when asked".

## Logical and top-level operators

- `$and: [...]`, `$or: [...]` → `("A" = :… OR "B" = :…)`, `$nor: [...]` → `NOT ("C" = :… OR "D" = :…)`, `$not: { … }` → `NOT (…)`.
- `$exists: { collection, match: { FK: "$PK" } }` → `EXISTS (SELECT 1 FROM "O" WHERE "USER_ID" = t0."ID")`; `$notExists` is the `NOT EXISTS` form. `"$col"` in `match` is the outer row.
- An unknown operator throws `Error` `[filterParser] Unsupported operator: "$x"`: since 4.1.0 the key is JSON-quoted and cut at 64 characters (`FILTER_UNSUPPORTED_OPERATOR` in `src/shared/messages/oracleWrapper.messages.ts`), so code matching the old unquoted text must allow the quotes. Operator names are looked up as own keys only (`Object.hasOwn(COMPARISON_OPS, op)`), so a key inherited from `Object.prototype` (`constructor`, `toString`, `hasOwnProperty`) gets the same error instead of JavaScript text in the SQL; the same holds for a `$now` unit ("unknown unit").

## Two `$subquery` shapes (they are not interchangeable)

| Where | Shape | Probed SQL |
| --- | --- | --- |
| filter, as a comparison operand | `{ SAL: { $gt: { $subquery: { collection: "E", aggregate: "$avg", field: "SAL", where: { DEPT: "$outer.DEPT" } } } } }` | `"SAL" > (SELECT AVG("SAL") FROM "E" WHERE "DEPT" = t0."DEPT")`; a literal `where` value is bound |
| projection (`project()`) | `{ N: { $subquery: { collection: "O", fn: "count", filter: { USER_ID: "$ID" } } } }` | `(SELECT COUNT(*) FROM "O" WHERE "USER_ID" = t0."ID") AS "N"` |

- Filter form: `aggregate` is `$avg | $sum | $min | $max | $count` (anything else throws "Unsupported aggregate function"). Writing the projection form's `fn` or a non-empty `filter` in a filter throws `TypeError` (3.2.0).
- Projection form: `fn` is `count` (default, any case) or lower-case `sum | avg | min | max`; `sum`/`avg`/`min`/`max` need `field`. Anything else, or the filter form's `aggregate` / non-empty `where`, throws `TypeError` (3.2.0).
- A bare field-level `$subquery` (no comparison operator), `{ SAL: { $subquery: { collection: "E" } } }`, throws `TypeError` "[filterParser] "SAL": a $subquery is a value, not a condition: compare it, …" (4.1.0, M-07; it used to put the subquery itself in `WHERE`). `$subquery: null` or a non-object gives the same error. Always use `$subquery` as the operand of a comparison; those forms build the same SQL as before. Tested: `test/unit/builders.test.ts`, "M-07: a bare field-level $subquery is refused with a TypeError, in every wrapper".

## JSON-column paths

A key containing a dot is always a JSON path: `"PREFS.addr.city"`. A column
whose name contains a dot cannot be filtered by name.

- `{ "PREFS.addr.city": "Rome", "PREFS.n": { $gt: 3 } }` → `JSON_VALUE("PREFS", '$.addr.city' RETURNING VARCHAR2(4000)) = :… AND JSON_VALUE("PREFS", '$.n' RETURNING NUMBER) > :…` (the `RETURNING` type follows the value).
- `$elemMatch`: `{ "PREFS.tags": { $elemMatch: { $eq: "x" } } }` → `JSON_EXISTS("PREFS", '$.tags[*]?(@ == $p0)' PASSING :… AS "p0")`.
- Supported on a path: `$eq $ne $gt $gte $lt $lte $in $nin $between $exists`, `null`, `$elemMatch`. `$not` is not (`Error`).
- `$gt` / `$gte` / `$lt` / `$lte: null` and a `null` `$between` bound throw the same `TypeError` as on a column, on a path and inside `$elemMatch` (4.1.0, `src/parsers/jsonPath.ts`). Before, `{ "DOC.x": { $gt: null } }` became `IS NULL` and returned the wrong rows. `$eq` / `$ne: null` are unchanged. Tested: `test/unit/builders.test.ts`, "W8g: $elemMatch { $gt | $gte | $lt | $lte: null } (scalars or an element field) throws TypeError (was ?(@ > null) in the JSON path filter)".

## Limits

Nesting deeper than 100 levels, more than 100,000 nodes, or a filter that
refers to itself throws `RangeError`.

## `sanitizeFilter(input)`

`sanitizeFilter(input: unknown) → Record<string, string | number | boolean | bigint | Date | null>`

- Keeps plain values (string, finite number, boolean, bigint, valid `Date`, `null`) as equality.
- Throws `TypeError` (message starts `[sanitizeFilter]`) for: a `$` key, a nested object (including `{ $ne: … }`), a list, `undefined`, a non-finite number, an invalid `Date`, a `__proto__` / `constructor` / `prototype` key, a key outside 1–128 characters, or an input that is not a plain object.
- `null` or `undefined` input returns `{}`.
- It does **not** choose which columns may be filtered: any key passes, including a dotted key (a JSON path). Allow-list the keys when that matters.

Probed:

```ts
sanitizeFilter({ NAME: "a", AGE: 3, X: null });          // { NAME: "a", AGE: 3, X: null }
sanitizeFilter(JSON.parse('{"NAME":{"$ne":"x"}}'));      // TypeError: [sanitizeFilter] "NAME": an object is not a plain value. …
sanitizeFilter({ A: ["1", "2"] });                       // TypeError: … "A": a list is not a plain value. …
```

Use (README "Filters from request input"):

```ts
await users.find({ ...sanitizeFilter(req.query), TENANT_ID: user.tenantId }).toArray();
```

Map the `TypeError` to a 400 at the HTTP layer. Tested: `test/security/security.test.ts`,
"SECURITY: sanitizeFilter keeps request input to equality (no $ne / $gtAny / $or)".

## `parseFilter(filter, tableAlias?, _counter?) → { whereClause, binds }`

The standalone builder. `whereClause` includes the word `WHERE`, or is `""` for
an empty filter. Pass `tableAlias` (`"t0"`) to resolve `"$outer.X"` / `"$X"`
references in subqueries.

Tested: `test/integration/query.test.ts`, "$exists / $notExists / $inSelect
subqueries agree with each other", "correlated $subquery comparison: salary
above department average", "$in with more than 1,000 values (ORA-01795 guard)
runs", "$now compares against the DATABASE clock".
