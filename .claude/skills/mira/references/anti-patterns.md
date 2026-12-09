# Anti-patterns

`T` = an `OracleCollection`.

| Anti-pattern | Why it is wrong | Do instead | Ref |
| --- | --- | --- | --- |
| `T.find(req.query)` / spreading request input into a filter | operator injection; `$inSelect` / `$exists` / `$gtAny` can read other tables | `sanitizeFilter` + operators built in code | security |
| `conn.execute("… " + value)` / a template string with `${value}` | SQL injection | the `sql` tag | security |
| `$inSelect: "SELECT …"` | refused since 3.1.0 | a `QueryBuilder`, an array, or a `sql` statement | filters |
| lower-case keys for UPPER-case columns (`{ status: … }`) | quoted identifier → ORA-00904 | the stored case | filters |
| sorting or reading `_id` after `$group` on one column | the output column is `COL` | use `COL` | aggregation |
| `$unwind` | throws since 3.2.0 (it was a silent no-op) | `$jsonTable` | aggregation |
| `$facet` expecting one document | `UNION ALL` rows + `facet_name` | group by `facet_name` in code | aggregation |
| `$first` / `$last` expecting order | `MIN` / `MAX` | `$window` FIRST_VALUE / LAST_VALUE, or `$push` with `orderBy` | aggregation |
| `$cond.if` / `$having` written loosely (`if: "x"`, `if: {}`, `{ $gt: 5 }` with no column, `{ total: 5 }`) | `TypeError` since 4.1.0 (it was read as `1=1`, a column named `gt`, or ignored) | `{ COL: { $op: v } }` or `{ $op: ["$COL", v] }`; `true` for "always" | aggregation |
| `$gt` / `$lt` / `$between` … with a value that can be `null` | `TypeError` since 4.1.0 (it compared with NULL and returned nothing; on a JSON path it returned the wrong rows) | branch in code: `$eq: null` / `$exists` for the null case | filters |
| `{ COL: { $eq: null } }` relied on to match nothing in a pipeline condition / `$having` | since 4.1.0 it is `IS NULL` (it bound NULL: never true) | review totals built on it | aggregation |
| `$group._id: { K: 5 }` or `_id: "R"` | a literal is read as a column name (M-18c) | `"$COL"` for every member | aggregation |
| bare filter `{ SAL: { $subquery: … } }` | `TypeError` since 4.1.0 (M-07; it put the subquery itself in `WHERE`) | use `$subquery` as the operand of `$gt` etc. | filters |
| `{ A: { $options: "i" } }` without `$regex`, or beside `$like` | `TypeError` since 4.1.0 (the flags were dropped) | `{ A: { $regex: "…", $options: "i" } }` | filters |
| field-level `{ A: { $not: { … } } }` expecting NULL rows to match | plain SQL `NOT`: a NULL column never matches | add `{ A: null }` in an `$or` | filters |
| matching the text `Unsupported operator: $x` | since 4.1.0 the key is quoted: `Unsupported operator: "$x"` | match the error class, or allow the quotes | filters |
| `$lookup` without `select` on overlapping column names | ORA-00918 | `select: [...]` | joins-and-lookup |
| `updateOne` / `insertOne` in a loop | N+1 round trips, N commits | `bulkUpdateByKeys` / `insertMany` | bulk-operations |
| the outer collection inside `withTransaction` | another connection, auto-committed, not atomic | `session.collection()` | transactions |
| manual commit / rollback inside `withTransaction` | double ending | return or throw | transactions |
| retrying every `MiraDbError` | duplicate writes when `outcomeUnknown` | the policy in errors.md | errors |
| reading money with `Number()` / `convertTypes` | float rounding | keep the string; use a decimal type | typescript |
| `deleteMany({})` from an empty optional-params filter | deletes every row | refuse an empty filter before the call | collections-and-crud |
| deep `skip()` on large tables | cost grows with the offset | `after()` keyset paging | pagination-and-streaming |
| `toArray()` on an unbounded export | memory | `forEach` / `for await` | pagination-and-streaming |
| `aggregate(p)._buildSQL()` "just to see the SQL" | `aggregate()` has already started the query | `buildAggregateSQL(table, p, {})` | performance |
| a second `createMira()` naming the same pools | refused (the pool name is held) | one instance per process | connection-and-pools |
| request data in `pivotValues`, `$facet` names, `$dateToString.format`, DDL fragments, view or MV queries | SQL text | allow-list | security |
| `mergeFrom(…, { whenNotMatched: "insert" })` | silently ignored: no insert branch | `merge()` or a pipeline `$merge` | collections-and-crud |
| `updateFromJoin({ join: { on: { localField, foreignField } } })` (JSDoc form) | builds `"T"."localField" = …` | `on: { TARGET_COL: "JOINED_COL" }` | joins-and-lookup |
| a recursive-CTE `$prior.X` / `.sort()` / `joinOn` / `set` on a column the projected anchor does not carry | `TypeError` since 4.1.0 | add the column to `project()`, or drop it from the exclusion | ctes-and-hierarchies |
| Thick-mode alerts on `stats().connectionsOpen` | an estimate since 4.1.0 (`countsApproximate: true`) | alert on `connectionsInUse` and `queueLength` | connection-and-pools |
| nested set operations | `TypeError` since 3.2.0 | one `find()` with `$or`, `withCTE`, or `sql` | set-operations |
| a recursive CTE over a synonym or another schema's table | `TypeError` since 3.2.0 | anchor on an upper-case table in your own schema | ctes-and-hierarchies |
| `@paunlagui/mira/dist/...` imports | not in `exports` | the package root | connection-and-pools |
| optimizer hints through Mira | no hint API | the `sql` tag, if the project allows it | performance |
