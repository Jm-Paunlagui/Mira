# Transactions, savepoints, row locks, snapshots

`db` = a Mira db handle.

## `new Transaction(db)`

- `withTransaction<T>(fn: (session) => T | Promise<T>) → Promise<T>`: one connection. **Commits when `fn` resolves, rolls back when it throws.** Never commit or roll back by hand.
- `withReadOnlyTransaction<T>(fn) → Promise<T>`: sends `SET TRANSACTION READ ONLY` first (probed), so every read sees the same snapshot; always ends with a rollback. A write inside fails with ORA-01456. A snapshot older than undo retention fails with ORA-01555; the caller decides what to do. Started within moments of DDL on a table it reads, Oracle can refuse it with ORA-01466.

Also: `mira.transaction(pool?)` is a `Transaction` on a named pool, and
`db.withTransaction(cb)` gives a raw-connection transaction (commit on return,
rollback on throw).

## The session

`Session` is not exported as a value. Its type:
`Parameters<Parameters<Transaction["withTransaction"]>[0]>[0]`.

- `collection(table) → OracleCollection` bound to the session's connection. **Use it for every statement of the transaction.** A collection built outside on `db` borrows another connection and auto-commits.
- `execute<T>(sql, binds?, opts?) → oracledb Result<T>`: raw SQL on the same connection (for example `LOCK TABLE … NOWAIT`, `SELECT SEQ.NEXTVAL FROM DUAL`). Always bind. Prefer `` sql`…`.execute(session) `` / `.rows(session)`, which accept a session.
- `savepoint(name)` → `SAVEPOINT name`; `rollbackTo(name)` → `ROLLBACK TO SAVEPOINT name`: partial rollback, the transaction stays active. Names are validated (no injection).
- `releaseSavepoint(name)` is a **no-op** (Oracle has no RELEASE SAVEPOINT).

## Errors inside a transaction

An error with a truthy `isOperational` (for example `MiraValidationError`,
`MiraConcurrencyError`, or an app error flagged that way) reaches the caller
**unchanged**. Every other error thrown inside a `withConnection` /
`withTransaction` callback, including your own `Error`, is logged at
`critical` and rethrown as a `MiraDbError` whose message keeps your text and
whose `originalError` is your error (errors.md).

## Row locks (`find(f).forUpdate(mode)` inside the transaction)

Probed SQL:

| Call | SQL |
| --- | --- |
| `.forUpdate({ of: ["S"], wait: 5 })` | `SELECT * FROM "T" t0 WHERE "S" = :where_S_0 FOR UPDATE OF t0."S" WAIT 5` |
| `.sort({ ID: 1 }).limit(1).forUpdate("skip locked")` | `… ORDER BY "ID" ASC FOR UPDATE SKIP LOCKED`, fetching at most `limit` rows (the cursor locks rows as it fetches them, so each worker gets the next free row) |
| `forUpdate` with `skip` / a non-skip-locked mode and paging | the page's ROWIDs are picked in a subquery and locked in the outer query (Oracle refuses `FETCH FIRST` + `FOR UPDATE`, ORA-02014) |

`wait: n` expiring gives ORA-30006; `nowait` on a busy row gives ORA-00054.
Locking reads never auto-commit.

## What joins the transaction

- Everything called on `session.collection(...)`, including `insertMany`, `bulkUpdateByKeys`, `bulkWrite` and `for await` streaming. Outside a session each of those opens and commits its own transaction.
- Typed-table hooks get `ctx`; `Table.on(ctx)` / `ctx.collection(name)` run on the same connection, so hook writes commit or roll back with the caller.
- **DDL is not transactional**: each DDL statement commits by itself.

Adapted from the test `test/integration/query.test.ts`, "read-only transaction: consistent snapshot, writes refused" (table names changed):

```ts
const snap = await new Transaction(db).withReadOnlyTransaction(async (s) => ({
  orders: await s.collection("ORDERS").countDocuments(),
  lines: await s.collection("ORDER_LINES").countDocuments(),
}));
await new Transaction(db).withReadOnlyTransaction((s) => s.collection("PROMOS").insertOne({ CODE: "X" })); // rejects: ORA-01456
```

Also tested there: "commit on success, rollback on throw", "savepoints:
partial rollback keeps earlier work", "session-bound insertMany /
bulkUpdateByKeys / reads join the surrounding transaction", "session.execute
runs raw SQL inside the transaction", "forUpdate inside a transaction locks
rows: a second session gets ORA-00054".
