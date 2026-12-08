# Bulk operations

`db` = a Mira db handle. `T` = an `OracleCollection`. SQL is **probed** with a
stub connection.

| Need | API | Key facts |
| --- | --- | --- |
| many inserts | `insertMany(docs, { returning?, batchErrors? })` | Docs are grouped by their set of keys; one `INSERT … VALUES (:v0, …)` `executeMany` per group, all on one connection in one transaction. `returning` defaults to `["ID"]` (pass `[]` for a table without a returnable key). `batchErrors: true` needs `returning: []` and reports `[{ offset, message }]` while the other rows land. Empty input throws |
| many keyed updates | `bulkUpdateByKeys(rows, { keys: [...] })` | `UPDATE "T" SET "S" = :s0 WHERE "ID" = :k0`, one `executeMany`. The **first row's properties** define the SET columns. Returns `{ acknowledged, modifiedCount }`. `keys` is the only option read; others are ignored. Throws on empty `rows`, missing / empty `keys`, or a first row with no non-key column |
| mixed operations atomically | `bulkWrite([...])` | one transaction; typed-table hooks run per op |
| INSERT … SELECT | `insertFromQuery(targetTable, qb, { columns? })` | identity columns are left out automatically (ORA-32795 otherwise) |
| pipeline into a table | `$out: "TABLE"` / `$merge: {…}` (last stage) | aggregation.md |
| batch purge | `deleteMany(f, { limit: n })` in a loop | `DELETE … WHERE … AND ROWNUM <= :del_limit` |

Outside a session, `insertMany` / `bulkUpdateByKeys` commit their own work
(a one-statement `insertMany` commits with the execute). Inside
`session.collection(...)` they join the transaction. Bind sizes are computed in
a loop, so very large batches do not overflow the stack; how to chunk is the
caller's choice.

Tested (`test/integration/query.test.ts`, "session-bound insertMany / bulkUpdateByKeys / reads join the surrounding transaction"), shape:

```ts
await tx.withTransaction(async (s) => {
  const e = s.collection("EMP");
  await e.insertMany([{ ID: 120, NAME: "a" }, { ID: 121, NAME: "b" }], { returning: [] });
  await e.bulkUpdateByKeys([{ ID: 120, NAME: "A" }], { keys: ["ID"] });
  throw new Error("undo");   // everything above is rolled back
});
```

Also tested: `test/integration/collection.test.ts`, "insertMany without
batchErrors is all-or-nothing", "bulkUpdateByKeys: numeric, string and date
columns in one round trip", "bulkWrite rolls everything back on an unknown op /
failing op; empty is rejected", "insertFromQuery: explicit columns,
identity-aware auto columns, synonym target".

Typed-model behaviour (hooks, validation, timestamps, soft delete, version)
does **not** apply to `merge`, `mergeFrom`, `bulkUpdateByKeys`,
`updateFromJoin`, `insertFromQuery`, `connectBy`, `pivot` or raw SQL (README "Timestamps, Soft Delete, Hooks and Validation").
