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
| `{ A: v }` / `$eq` | `"A" = :where_A_0` | `{ A: null }` → `"A" IS NULL` |
| `$ne` | `"A" <> :…` | `{ $ne: null }` → `IS NOT NULL` |
| `$gt` `$gte` `$lt` `$lte` | `> >= < <=` | |
| `$in` | `"A" IN (:where_A_0, …)` | `[]` → `1=0`. Up to 1000 values the list is padded to a power-of-two length by repeating the last value (cursor reuse): `[1, 2, 3]` → 4 binds. Over 1000: one collection bind, `"A" IN (SELECT COLUMN_VALUE FROM TABLE(:where_A_0))` |
| `$nin` | `NOT IN (…)` | `[]` → `1=1`; same large-list handling |
| `$between` / `$notBetween` | `"A" BETWEEN :where_A_min_0 AND :where_A_max_1` | value `[low, high]` |
| `$exists: true \| false` | `"A" IS NOT NULL` / `"A" IS NULL` | field level |
| `$like` | `"A" LIKE :…` | |
| `$regex` (+ sibling `$options`) | `REGEXP_LIKE("B", :where_B_1, :where_B_opts_2)` | pattern and options are bound |
| `$any` | `"A" = ANY(:where_A_0, :where_A_1)` | |
| `$coalesce: ["$B", "$C", 0]` | `"A" = COALESCE("B", "C", :where_A_0)` | `"$col"` is a column, anything else a bound value |
| `$nullif: ["B", 0]` | `"A" = NULLIF("B", :where_A_0)` | |
| `$case` + `$else` | `"A" = CASE WHEN "B" = :… THEN :… ELSE :… END` | `{ $case: [{ when: filter, then: v }], $else: v }` |
| `$inSelect` | `"A" IN (SELECT …)` | a `QueryBuilder` (its binds are renamed), an array (acts like `$in`), or a `sql` statement. **A plain string throws `TypeError`** |
| `$gtAny` `$gteAny` `$ltAny` `$lteAny` `$gtAll` `$gteAll` `$ltAll` `$lteAll` | `"S" > ANY (SELECT "AMT" FROM "B")`, `"S" >= ALL (SELECT "AMT" FROM "B")` | operand `{ collection, field }` (type `AnyAllSubquery`). The subquery has **no WHERE**. A list, `null`, a missing/empty `collection` or `field`, or a `where` key throws `TypeError` (4.0.0) |
| `$now` (as a value) | `"A" >= CAST(SYSTIMESTAMP AS TIMESTAMP) - NUMTODSINTERVAL(:where_A_now_0, 'MINUTE')` | the database clock. `{ $now: true }` or `{ $now: { minus \| plus: { days?, hours?, minutes?, seconds? }, withTimeZone?: true } }`; an unknown unit throws `TypeError` |

**Caution (open at 4.0.0): field-level `$not` throws at run time.**
`{ A: { $not: { $gt: 5 } } }` throws `Error: [filterParser] Unsupported operator: $not`,
although the typed `FieldOperators` type accepts it and compiles. Use the
top-level form: `{ $not: { A: { $gt: 5 } } }` → `WHERE NOT ("A" > :…)`.

## Logical and top-level operators

- `$and: [...]`, `$or: [...]` → `("A" = :… OR "B" = :…)`, `$nor: [...]` → `NOT ("C" = :… OR "D" = :…)`, `$not: { … }` → `NOT (…)`.
- `$exists: { collection, match: { FK: "$PK" } }` → `EXISTS (SELECT 1 FROM "O" WHERE "USER_ID" = t0."ID")`; `$notExists` is the `NOT EXISTS` form. `"$col"` in `match` is the outer row.
- An unknown operator throws `Error` "Unsupported operator: $…".

## Two `$subquery` shapes (they are not interchangeable)

| Where | Shape | Probed SQL |
| --- | --- | --- |
| filter, as a comparison operand | `{ SAL: { $gt: { $subquery: { collection: "E", aggregate: "$avg", field: "SAL", where: { DEPT: "$outer.DEPT" } } } } }` | `"SAL" > (SELECT AVG("SAL") FROM "E" WHERE "DEPT" = t0."DEPT")`; a literal `where` value is bound |
| projection (`project()`) | `{ N: { $subquery: { collection: "O", fn: "count", filter: { USER_ID: "$ID" } } } }` | `(SELECT COUNT(*) FROM "O" WHERE "USER_ID" = t0."ID") AS "N"` |

- Filter form: `aggregate` is `$avg | $sum | $min | $max | $count` (anything else throws "Unsupported aggregate function"). Writing the projection form's `fn` or a non-empty `filter` in a filter throws `TypeError` (3.2.0).
- Projection form: `fn` is `count` (default, any case) or lower-case `sum | avg | min | max`; `sum`/`avg`/`min`/`max` need `field`. Anything else, or the filter form's `aggregate` / non-empty `where`, throws `TypeError` (3.2.0).
- **Caution (open, M-07):** the bare filter form `{ SAL: { $subquery: { collection: "E" } } }` builds `WHERE (SELECT * FROM "E")`, which is not a predicate. Always use `$subquery` as the operand of a comparison.

## JSON-column paths

A key containing a dot is always a JSON path: `"PREFS.addr.city"`. A column
whose name contains a dot cannot be filtered by name.

- `{ "PREFS.addr.city": "Rome", "PREFS.n": { $gt: 3 } }` → `JSON_VALUE("PREFS", '$.addr.city' RETURNING VARCHAR2(4000)) = :… AND JSON_VALUE("PREFS", '$.n' RETURNING NUMBER) > :…` (the `RETURNING` type follows the value).
- `$elemMatch`: `{ "PREFS.tags": { $elemMatch: { $eq: "x" } } }` → `JSON_EXISTS("PREFS", '$.tags[*]?(@ == $p0)' PASSING :… AS "p0")`.
- Supported on a path: `$eq $ne $gt $gte $lt $lte $in $nin $between $exists`, `null`, `$elemMatch`.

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
