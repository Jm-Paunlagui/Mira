# Collections and CRUD

`db` = a Mira db handle. `T` = an `OracleCollection`.

## `new OracleCollection(tableName, db, _conn?)`

Creates a table reference; nothing runs. `_conn` is internal (set by
`session.collection()`). Every method runs standalone (borrowing a pooled
connection, writes auto-committed) or, when the collection came from
`session.collection()`, on the session's connection inside its transaction.

## Reads

| Method | Signature | Behaviour |
| --- | --- | --- |
| `find` | `(filter = {}, options?: { sort, limit, skip, projection, forUpdate, sample: { percentage, seed? }, asOf: { scn } \| { timestamp } }) → QueryBuilder` | Lazy. `sample` adds `SAMPLE(p) SEED(s)`; `asOf` adds flashback `AS OF SCN n` / `AS OF TIMESTAMP` |
| `findOne<T>` | `(filter, _options?) → Promise<T \| null>` | `… FETCH FIRST 1 ROW ONLY`; the second argument is unused |
| `countDocuments` | `(filter = {}) → Promise<number>` | `SELECT COUNT(*) …` |
| `estimatedDocumentCount` | `() → Promise<number>` | `SELECT NUM_ROWS FROM USER_TABLES WHERE TABLE_NAME = UPPER(:name)`: optimizer statistics. **0** when stats were never gathered, for a synonym or another schema's table, or for a mixed-case name; stale after later writes |
| `distinct` | `(field, filter = {}) → Promise<unknown[]>` | `SELECT DISTINCT "field" …` |
| `aggregate` | `(pipeline) → Promise<rows> & { _buildSQL() }` | **Runs when called** (not lazy). See aggregation.md |

## `QueryBuilder` chain (each returns the builder)

- `sort(spec)`: `{ COL: 1 | -1 }` or `{ COL: { order: 1 | -1, nulls: "first" | "last" } }`.
- `limit(n, { withTies? })`: `withTies` gives `FETCH FIRST n ROWS WITH TIES` and needs a `sort()` (otherwise `Error` "withTies needs a sort").
- `skip(n)`: `OFFSET n ROWS`.
- `project(spec)`: include `{ A: 1 }` or exclude `{ B: 0 }`. Also `{ X: { $subquery: { collection, fn?, field?, filter? } } }`, a correlated scalar subquery (filters.md "Two `$subquery` shapes").
- `after(cursor)`: keyset paging (pagination-and-streaming.md).
- `forUpdate(mode)`: `true`, `"nowait"`, `"skip locked"`, or `{ of?: string[]; wait?: number; nowait?: boolean; skipLocked?: boolean }` with at most one of `wait` / `nowait` / `skipLocked` (otherwise `TypeError`). See transactions.md for the SQL it builds.
- `include(name, { where, sort, limit })`: typed relations only (joins-and-lookup.md).

Terminals (each seals the builder; chaining afterwards throws "Cannot chain
after terminal method has been called"): `toArray<T>()`, `next<T>()` (first
row or `null`), `hasNext()`, `count()` (ignores sort, skip and limit),
`forEach(fn)` (streamed), `for await (const row of qb)`, `explain()` (SQL
string, nothing runs), and `await qb` (same as `toArray()`). Promise values
inside a filter are awaited before the SQL is built.

## Writes

| Method | Signature (returns) | Behaviour |
| --- | --- | --- |
| `insertOne` | `(doc, { returning?: string[] }) → { acknowledged, insertedId, returning? }` | Adds `RETURNING "ID"` unless the doc supplies `ID`. A table without an `ID` column is retried without it and gives `insertedId: null` |
| `insertMany` | `(docs, { returning?, batchErrors? }) → { acknowledged, insertedCount, insertedIds, returning?, batchErrors? }` | One transaction. Docs are **grouped by their set of keys**: one `executeMany` per group, an omitted column keeps its DEFAULT, results in the caller's order. `returning` defaults to `["ID"]`; pass `[]` for tables without a returnable key. `batchErrors: true` with a non-empty `returning` throws |
| `updateOne` | `(filter, update, { upsert?, returning? }) → { acknowledged, matchedCount, modifiedCount, upsertedCount?, returning? }` | One row: `WHERE ROWID = (SELECT ROWID … AND ROWNUM = 1)`. An empty filter still touches one row |
| `updateMany` | `(filter, update, { returning? }) → { …, returning?: [] }` | `UPDATE "T" t0 SET … WHERE …` |
| `replaceOne` | `(filter, replacement) → { acknowledged, matchedCount, modifiedCount }` | Sets every given column except `ID`, on one row |
| `deleteOne` | `(filter, { returning? }) → { acknowledged, deletedCount, returning? }` | One row via ROWID |
| `deleteMany` | `(filter, { limit?, returning? }) → { acknowledged, deletedCount, returning? }` | `limit` adds `ROWNUM <= :del_limit`. **`{}` deletes every row** |
| `findOneAndUpdate<T>` | `(filter, update, { returnDocument?: "before" \| "after", upsert? }) → T \| null` | Locks the row (`FOR UPDATE`), then updates it by ROWID. Default `"before"` |
| `findOneAndDelete<T>` | `(filter) → T \| null` | Returns the deleted row |
| `findOneAndReplace<T>` | `(filter, replacement, { returnDocument? }) → T \| null` | Default `"before"` |
| `bulkWrite` | `(ops) → { acknowledged, results }` | Ops: `insertOne { document }`, `updateOne { filter, update, options? }`, `updateMany`, `deleteOne { filter, options? }`, `deleteMany { filter }`, `replaceOne { filter, replacement, options? }`. One transaction; joins a session's transaction |
| `drop` | `() → { acknowledged }` | `DROP TABLE … CASCADE CONSTRAINTS`. Irreversible |

## Upsert and MERGE

- `merge(sourceData, { localField, foreignField }, { whenMatched?: Update, whenNotMatched?: "insert", whenMatchedDelete?: Filter }) → { acknowledged }`: `MERGE INTO "T" tgt USING (SELECT :merge_0 AS "ID", … FROM DUAL) src ON (…) WHEN MATCHED THEN UPDATE SET … WHEN NOT MATCHED THEN INSERT …` (probed).
- `mergeFrom(sourceTable, { localField, foreignField }, { whenMatched?: { $set } }) → { acknowledged }`: positional arguments. `$set` values may name the source as `"$src.COL"`; other values are bound. **There is no insert branch**: a `whenNotMatched` option is ignored without an error (probed: the SQL has only `WHEN MATCHED`). For inserts use `merge()` per row or a pipeline `$merge`.

## Indexes

`createIndex(fields, { name?, unique?, type?: "bitmap" }) → { acknowledged, indexName }`
(default name `IDX_<table>_<cols>`; probed `CREATE UNIQUE INDEX "IDX_T_A_B" ON "T" ("A" ASC, "B" DESC)`),
`createIndexes([{ fields, … }]) → { acknowledged, indexNames }`,
`dropIndex(name)`, `dropIndexes() → { acknowledged, dropped }` (all except the
primary key), `getIndexes() → [{ indexName, columns, unique, type }]`,
`reIndex()` (rebuild all).

## Oracle-only collection methods

`connectBy(spec)` (ctes-and-hierarchies.md), `pivot(spec)` / `unpivot(spec)`
(aggregation.md), `insertFromQuery` (bulk-operations.md), `updateFromJoin`
(joins-and-lookup.md), and the statics `union`, `intersect`, `minus`
(set-operations.md).

Tested (`test/integration/query.test.ts`, "forUpdate inside a transaction locks rows: a second session gets ORA-00054"):

```ts
await tx.withTransaction(async (s) => {
  const locked = await s.collection(E).find({ ID: 1 }).forUpdate("nowait").limit(1).toArray();   // 1 row, locked
  await expect(emp.find({ ID: 1 }).forUpdate("nowait").toArray()).rejects.toThrow(/ORA-00054/); // another session: busy
});
```

Other tested behaviour, `test/integration/collection.test.ts`: "updateOne with
an empty filter still touches one row (ROWNUM guard)", "insertMany
batchErrors: duplicate keys rejected per row, the rest land", "findOneAndUpdate
returns before by default, after on request", "mergeFrom: $src references and
literals", "estimatedDocumentCount reads optimizer stats (exact after gathering
them)".
