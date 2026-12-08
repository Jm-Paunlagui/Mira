# Testing code that uses Mira

`db` = a Mira db handle. Where an app keeps its own fakes and which module it
mocks are project facts (see the app's project profile). This file describes
the patterns Mira's own suite uses, cheapest first.

## 1. Pure SQL-shape tests (no database, no mocks)

The builders are exported, so a unit test can assert the SQL and binds a
query produces: `parseFilter`, `parseUpdate`, `sanitizeFilter`,
`buildAggregateSQL`, `buildJoinSQL`, `buildConnectBy`, `buildPivot`,
`buildUnpivot`, `buildWindowExpr`, and `await qb.explain()` for a `find()`
chain (it builds the SQL without touching the pool). Probed at 4.0.0:

```ts
import { parseFilter, parseUpdate, sanitizeFilter, buildAggregateSQL } from "@paunlagui/mira";

expect(parseFilter({ A: { $any: [1, 2] } }).whereClause).toBe('WHERE "A" = ANY(:where_A_0, :where_A_1)');
expect(() => parseUpdate({ $rename: { A: "B" } })).toThrow(/not supported/);
expect(() => sanitizeFilter(JSON.parse('{"NAME":{"$ne":"x"}}'))).toThrow(/sanitizeFilter/);
expect(() => buildAggregateSQL("T", [{ $unwind: "$TAGS" }], {})).toThrow(TypeError);   // 3.2.0+
```

For a collection method, build the collection on a stub handle and read the
SQL from `explain()`; `find()` never touches the handle until a terminal runs.

## 2. Stub connection injected into a collection

`new OracleCollection(name, db, conn)` takes its handle (and an optional
session connection) by injection. A stub whose `withConnection(cb)` calls
`cb(stubConn)` lets `stubConn.execute(sql, binds, opts)` record every
statement and return rows, or throw an ORA-shaped error on cue:

```ts
const oraError = (code: number, msg: string) =>
  Object.assign(new Error(`ORA-${String(code).padStart(5, "0")}: ${msg}`), { errorNum: code });
```

Mira's own helper with this shape is `test/helpers/stubs.ts` (`oraError`,
`stubConn`, `stubDb`); it does not ship in the package, so copy the shape,
not the import. A stub handle needs at least `connectionName`,
`withConnection`, `withTransaction` and `oracledb` (the driver module, for its
constants). Note that a stub `withConnection` skips Mira's error wrapping:
errors reach the test as the collection method's own `Error`, not as a
`MiraDbError`.

## 3. Module mock of the app's query module

For unit tests of app models: replace the module that re-exports Mira with a
recording fake that captures the filter, update and options a model hands to
Mira, and assert those. The module path and any existing fake are project
facts.

## 4. Real pools with injected faults

Mira's chaos and reliability suites run against a real Oracle through a TCP
proxy that drops, stalls or resets the link (`test/helpers/chaosProxy.ts`, not
shipped). For an app: assert `MiraDbError.kind` and `outcomeUnknown`, never
the message text alone.

## Fakes for `MiraDbError`

`new MiraDbError("x", { kind: "timeout", code: "MIRA_CALL_TIMEOUT" })`: only
`kind` is required; `outcomeUnknown` defaults to `false`.

## Mapping to the six test categories

- **Unit:** pattern 1 (SQL shape) and pattern 3 (what the app passes to Mira).
- **Security:** `sanitizeFilter` refusals; request input never reaches `$inSelect` as a string or picks column names unchecked; hostile values stay binds (`parseFilter` output contains no value text).
- **Chaos:** pattern 2 (ORA-shaped stub errors) or pattern 4 (link faults), asserting `MiraDbError` kinds.
- **Reliability:** a transaction rolls back on a throw; a stream releases its connection on `break`.
- **Performance:** `onQuery` events (count statements to catch N+1; `durationMs`).
- **Integration:** a real Oracle schema; Mira's own suite reads `MIRA_DB_*`.

Tested in Mira: `test/unit/builders.test.ts` (SQL shapes),
`test/unit/errorPaths.test.ts` (stub connections),
`test/chaos/network.test.ts` (proxy faults).
