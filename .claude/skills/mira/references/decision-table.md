# Decision table: "I need X" → which Mira API

`T` = an `OracleCollection`. The last column names the reference to open next.

| I need to… | Use | Not | Ref |
| --- | --- | --- | --- |
| one row by key | `T.findOne(filter)` | `find().toArray()[0]` | collections-and-crud |
| existence check | `T.find(f).hasNext()` | `countDocuments(f) > 0` (counts every match) | collections-and-crud |
| count matching rows | `T.countDocuments(f)` / `find(f).count()` (ignores sort, skip, limit) | `toArray().length` | collections-and-crud |
| rough size of a big table | `T.estimatedDocumentCount()` (optimizer stats; 0 or stale possible) | `countDocuments({})` when exact is not needed | collections-and-crud |
| UI page with stable order | `.sort({ …, PK: 1 }).after(lastRow).limit(n)` | deep `.skip(n)` | pagination-and-streaming |
| "page N" with jumps | `.sort(s).skip((N - 1) * k).limit(k)` | — | pagination-and-streaming |
| top N including ties | `.sort(s).limit(n, { withTies: true })` | `limit` alone | pagination-and-streaming |
| export millions of rows | `.forEach(fn)` or `for await` | `toArray()` | pagination-and-streaming |
| filter from request input | `{ ...sanitizeFilter(req.query), ...codeOps }` | spreading `req.query` / `req.body` raw | security |
| statement Mira cannot express | `` sql`…`.rows(db) `` / `.execute(target)` | string concatenation into `conn.execute` | security |
| set a column, bump a counter | `updateOne(f, { $set, $inc })` | read-modify-write | updates |
| update many rows, each with its own values | `bulkUpdateByKeys(rows, { keys })` | `updateOne` in a loop (N+1) | bulk-operations |
| insert many rows | `insertMany(docs)` | `insertOne` in a loop | bulk-operations |
| insert-or-update one row | `updateOne(f, u, { upsert: true })` or `merge(doc, { localField, foreignField }, { whenMatched, whenNotMatched: "insert" })` | find-then-insert (races) | collections-and-crud |
| update a table from another table | `mergeFrom(sourceTable, { localField, foreignField }, { whenMatched: { $set } })` (update only, no insert branch) | loop | collections-and-crud |
| copy a query result into a table | `insertFromQuery(target, qb)` or pipeline `$out` | fetch + insertMany | bulk-operations |
| upsert pipeline output into a table | pipeline `$merge` (last stage) | — | aggregation |
| update from a joined table | `updateFromJoin({ target, join: { table, on: { TARGET_COL: "JOINED_COL" } }, set, where })` | loop | joins-and-lookup |
| group + totals | `aggregate([$match, $group, $sort])` | JS reduce over `toArray()` | aggregation |
| subtotals / grand total | `$group._id: { $rollup / $cube: [...] }` or `{ $groupingSets: [...] }` | several queries | aggregation |
| rank / running total / previous row | `$addFields: { X: { $window: {…} } }` | JS loop | window-functions |
| detect runs / streaks | `$matchRecognize` | JS scan | window-functions |
| one row per JSON array element | `$jsonTable` | `$unwind` (throws) | aggregation |
| join two tables | `$lookup` (+ `select` when names clash) | a query per row | joins-and-lookup |
| "latest X on or before each row" | `$lateralJoin` with `subquery` | correlated loop | joins-and-lookup |
| related rows nested per parent (typed) | `relations()` + `.include()` | a query per row | joins-and-lookup |
| tree (org chart, BOM) | `withRecursiveCTE` (values per level) or `connectBy` / `$connectBy` | recursive JS | ctes-and-hierarchies |
| calendar or number series | `series(db, …)` | JS-generated binds | ctes-and-hierarchies |
| combine two queries | `OracleCollection.union / intersect / minus` | JS de-duplication | set-operations |
| rows → columns | `T.pivot(spec)` | — | aggregation |
| atomic multi-table write | `new Transaction(db).withTransaction` | separate calls | transactions |
| consistent multi-table read | `withReadOnlyTransaction` | separate reads | transactions |
| lock rows for a work queue | `.sort(s).limit(n).forUpdate("skip locked")` in a transaction | app-level lock | transactions |
| see a find's SQL | `await qb.explain()` | — | performance |
| see a pipeline's SQL | `buildAggregateSQL(table, pipeline, {})` | `aggregate(p)._buildSQL()` (it also runs the query) | performance |
| execution plan | `createPerformance(db).explainPlan(qb)` | — | performance |
| slow-query log | `onQuery(listener)` | wrapping every call | performance |
| typed rows | `defineTable` + `t.*` + `.on(db)`; or `toArray<Row>()` | `as` casts | typescript |
| schema change | `createMigrator` / `npx mira migrate`, or the app's own SQL scripts (project choice) | ad-hoc DDL in app code | schema-ddl-migrations |
| decide whether to retry | `MiraDbError.kind` + `outcomeUnknown` | regex on the message alone | errors |
