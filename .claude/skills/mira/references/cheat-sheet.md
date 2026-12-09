# Cheat sheet

`db` = a Mira db handle (`mira.db(pool)`, or however the app hands one out:
see the app's project profile). Column names are written in their stored
case; most Oracle schemas store UPPERCASE.

## Setup

```ts
import { createMira, OracleCollection, Transaction, sql, sanitizeFilter, MiraDbError } from "@paunlagui/mira";

const mira = createMira({ pools: { appDb: { user, password, connectString: "db-host:1521/APP" } } });
const db = mira.db();                                   // handle for the default pool
await mira.db().withConnection((conn) => conn.ping());  // optional fail-fast at boot
await mira.close();                                     // shutdown (idempotent)
```

`mira.collection("ORDERS")` is the same as `new OracleCollection("ORDERS", mira.db())`.

## Read

```ts
const orders = new OracleCollection("ORDERS", db);
await orders.findOne({ ID: 7 });                                   // row | null
await orders.find({ STATUS: "open", TOTAL: { $gte: 100 } })        // lazy until a terminal
  .sort({ CREATED_AT: -1, ID: 1 }).skip(20).limit(10)
  .project({ ID: 1, TOTAL: 1 }).toArray();
await orders.find(f).next();   await orders.find(f).hasNext();   await orders.find(f).count();
await orders.countDocuments(f); await orders.distinct("STATUS", f);
await orders.find(f).explain();                                    // SQL text; nothing runs
for await (const row of orders.find(f).sort({ ID: 1 })) { /* one row at a time */ }
```

Probed: the chain above builds
`SELECT "ID", "TOTAL" FROM "ORDERS" t0 WHERE "STATUS" = :where_STATUS_0 AND "TOTAL" >= :where_TOTAL_1 ORDER BY "CREATED_AT" DESC, "ID" ASC OFFSET 20 ROWS FETCH FIRST 10 ROWS ONLY`.

## Write

```ts
await orders.insertOne(doc, { returning: ["CREATED_AT"] });             // { acknowledged, insertedId, returning? }
await orders.insertMany(docs, { returning: [] });                       // one transaction
await orders.updateOne({ ID: 7 }, { $set: { STATUS: "paid" }, $inc: { N: 1 } }, { upsert: true });
await orders.updateMany(f, { $currentDate: { UPDATED_AT: { $type: "timestamp" } } });
await orders.deleteOne({ ID: 7 });   await orders.deleteMany(f, { limit: 500 });
await orders.findOneAndUpdate(f, u, { returnDocument: "after" });      // default "before"
await orders.bulkUpdateByKeys(rows, { keys: ["ID"] });                  // one executeMany
```

## Aggregate (runs as soon as it is called)

```ts
await orders.aggregate([
  { $match: { STATUS: "done" } },
  { $group: { _id: "$REGION", TOTAL: { $sum: "$AMOUNT" }, N: { $count: "*" } } },
  { $having: { TOTAL: { $gt: 10000 } } },
  { $sort: { TOTAL: -1 } }, { $limit: 5 },
]);   // rows have keys REGION, TOTAL, N
```

## Transaction

```ts
await new Transaction(db).withTransaction(async (s) => {
  await s.collection("ORDERS").insertOne(o);
  await s.savepoint("sp1");
  try { await s.collection("PAYMENTS").insertOne(p); } catch { await s.rollbackTo("sp1"); }
});   // commits when the callback returns, rolls back when it throws
```

## Raw SQL (every value is a bind)

```ts
await sql`SELECT ID FROM ${sql.ident("ORDERS")} WHERE ID IN (${ids}) AND TOTAL >= ${min}`.rows<{ ID: number }>(db);
```

## Top gotchas (4.1.0)

1. Identifiers are quoted, so case-sensitive (`quoteIdentifier` wraps in `"…"`).
2. `$group` with `_id: "$COL"` outputs the column `COL`, not `_id`. Sorting or matching on `_id` afterwards is ORA-00904.
3. Computed aliases (`$group` accumulators, `$project` / `$addFields` expressions, `$count`, `$bucket.output`) are upper-cased, and pipeline `$sort` upper-cases its keys. Read results with UPPERCASE keys.
4. `$unwind` throws a `TypeError` (since 3.2.0). Use `$jsonTable` for one row per JSON array element.
5. `$facet` returns `UNION ALL` rows tagged `facet_name`, not one document; every facet must return the same column count.
6. `$merge` (stage) must be last and needs `fields`.
7. `$in: []` is `1=0`; `$nin: []` is `1=1`.
8. The `sql` tag refuses `undefined`, functions, plain objects and empty arrays.
9. Money (`NUMBER` with scale > 0) reads back as an exact string.
10. `deleteMany({})` deletes every row (`DELETE FROM "T" t0` with no WHERE).
11. `aggregate()` runs immediately; it is a Promise, not a lazy builder. To see its SQL without running it, use `buildAggregateSQL(table, pipeline, {})`.
12. A filter or stage that an earlier version silently misread now throws a `TypeError` before any SQL is sent (see migration-notes.md).
13. An ordering comparison with `null` (`$gt: null`, a `null` `$between` bound) throws a `TypeError` (4.1.0); test null with `$eq: null` / `$ne: null` / `$exists`.
14. Field-level `$not` (`{ A: { $not: { $gt: 5 } } }`) is plain SQL `NOT`: rows where `A` is NULL never match.
