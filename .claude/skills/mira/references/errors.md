# Errors, ORA / NJS / DPI codes, retries

`db` = a Mira db handle. How an app maps these to HTTP statuses is a project
rule (see the app's project profile).

## `MiraDbError`

Every error that leaves `withConnection` / `withTransaction`, and so every
collection method, is a `MiraDbError`, except an error with a truthy
`isOperational`, which is rethrown unchanged.

| Field | Meaning |
| --- | --- |
| `name` | `"MiraDbError"` |
| `kind` | `"connectivity" \| "saturation" \| "timeout" \| "statement"` |
| `code?` | Mira's own code: `MIRA_CALL_TIMEOUT`, `MIRA_OUTCOME_UNKNOWN`, `MIRA_CONNECTION_DEAD`, `MIRA_ACQUIRE_TIMEOUT`, `MIRA_POOL_OPENING`, `MIRA_POOL_OPEN_TIMEOUT`, `MIRA_CREATE_DEFERRED`, `MIRA_CHECK_TIMEOUT`, `MIRA_CLOSE_TIMEOUT`, `MIRA_CIRCUIT_OPEN`. `undefined` for a plain driver error. Every Mira code is of kind `connectivity`, and Mira's own messages end with ` [MIRA_CODE]` |
| `outcomeUnknown` | `true`: a commit, an auto-committed write, DDL or PL/SQL was cut and may have happened; check by a natural or idempotency key before repeating. `false`: nothing was committed by the failed call, so a retry is safe |
| `connectionName`, `durationMs`, `originalError` | the pool, how long it ran, the caught error |

`kind` is decided in this order (`errorKind` in `src/driver/oracle.ts`): an
inner `MiraDbError`'s kind; a Mira code's kind; then the message chain:
saturation (NJS-040 / NJS-076), timeout (DPI-1067 / NJS-123 / ORA-03156),
connectivity; anything else is `statement`.

**Wrapping chain.** A collection method catches the driver error and throws
`new Error("[Scope] <driver message> … SQL: … Binds: <shapes, never values>")`;
`withConnection` wraps that in a `MiraDbError` whose message embeds it and whose
`originalError` is that `Error`. The ORA- / NJS- / DPI- code survives in the
message text; the driver's numeric `errorNum` is not guaranteed on
`originalError`. Match codes on the text:

```ts
import { MiraDbError } from "@paunlagui/mira";

function oraCode(err: unknown): string | undefined {
  const parts: string[] = [];
  if (err instanceof Error) parts.push(err.message);
  if (err instanceof MiraDbError && err.originalError instanceof Error) parts.push(err.originalError.message);
  return /\b(ORA|NJS|DPI)-\d{3,5}\b/.exec(parts.join("\n"))?.[0];
}
```

**Your own errors inside a callback.** Any error you throw inside a
`withConnection` / `withTransaction` callback (including a plain
`new Error("undo")` or a `TypeError`) is logged at `critical` and rethrown as
a `MiraDbError`: `kind` is computed from its message (usually `statement`),
`originalError` is your error, and the message keeps your text, so
`rejects.toThrow("undo")` still matches. Give domain errors
`isOperational = true` (as `MiraValidationError` and `MiraConcurrencyError`
do) to keep them unwrapped and out of critical logs.

`MiraDbError` has a public constructor and read-only fields; only `kind` is
required: `new MiraDbError("x", { kind: "timeout", code: "MIRA_CALL_TIMEOUT" })`
(`outcomeUnknown` defaults to `false`). Tested in `test/types/errors.types.ts`.

## Retry policy (README "Errors and retries")

Retry with backoff only when `kind` is `connectivity` or `saturation` **and**
`outcomeUnknown === false`. Never retry `statement` blindly. Mira itself
retries only a transient failure to *get* a connection, never a statement.

## Other error classes

| Class | When | Fields |
| --- | --- | --- |
| `MiraConfigError` | `createMira`, `defineConfig`, `fromEnv`, `configureDriver` with a bad config | `issues: readonly string[]` (keys, never values) |
| `MiraValidationError` | typed table with `validate: true`, before any SQL | `isOperational: true`, `statusCode: 422`, `issues: { column, message }[]` |
| `MiraConcurrencyError` | typed table with `t.version()`: a stale version on `updateOne` / `findOneAndUpdate` / `replaceOne` / `findOneAndReplace` / `deleteOne` / `findOneAndDelete` | `isOperational: true`, `statusCode: 409`, `table`, `expectedVersion`, `currentVersion` |
| `RangeError` | filter / update / pipeline deeper than 100 levels, more than 100,000 nodes, or self-referencing | — |
| `TypeError` | the 3.2.0 / 4.0.0 / 4.1.0 build-time refusals (migration-notes.md), including `[null comparison] …` (an ordering operator with `null`), a bare `$subquery`, `$options` without `$regex`, a bad field-level `$not` operand, a pipeline condition that is not a condition, a non-object `$having` value, and the `withRecursiveCTE` projection refusals; a bad window frame, a bad expression operand, `sanitizeFilter` refusals, `setLogger` with a non-logger, `buildAnyAllSubquery` comparison | message names the value and the form to use; since 4.1.0 a caller's key is JSON-quoted and length-capped in these messages |
| `Error` | unknown operator (`[filterParser] Unsupported operator: "$x"`, quoted and cut at 64 characters since 4.1.0) or stage; `$not` on a JSON path; `$rename`; empty update; `withTies` or `after()` without sort; chaining after a terminal; `sql` tag refusals; `$merge` not last, without `fields`, or with an `on` that is not an object of columns (an array `on` since 4.1.0); set-operation column-count mismatch | message names the problem |

Build-time `TypeError` / `Error` refusals happen before any SQL is sent. Thrown
from inside a collection call they may reach you wrapped as a `MiraDbError` of
kind `statement` (the message keeps the text).

## ORA / NJS / DPI codes that appear in Mira's behaviour

| Code | Meaning in Mira context |
| --- | --- |
| ORA-00001 | unique constraint (e.g. `insertMany` `batchErrors` entries) |
| ORA-00054 | resource busy (`forUpdate("nowait")`) |
| ORA-00904 | invalid identifier: wrong column case, `_id` after `$group`, a column not yet created |
| ORA-00918 | column ambiguously defined: `$lookup` without `select` |
| ORA-00942 | table or view does not exist |
| ORA-01456 / ORA-01555 / ORA-01466 | read-only transaction: write attempted / snapshot too old / started right after DDL |
| ORA-01789 / ORA-01790 | set operation or `$facet` with unequal column counts / types (a projected recursive-CTE anchor no longer causes it since 4.1.0) |
| ORA-01795 | more than 1000 IN-list expressions (Mira avoids it) |
| ORA-02014 | FETCH FIRST + FOR UPDATE (Mira uses a ROWID subquery) |
| ORA-30006 | `forUpdate({ wait })` expired |
| ORA-32034 | nested WITH (Mira hoists sub-pipelines) |
| ORA-32039 | recursive WITH without a column list (Mira now throws `TypeError` before sending) |
| ORA-32044 | cycle in a recursive CTE |
| ORA-32795 | insert into an identity column (`insertFromQuery` leaves them out) |
| ORA-38104 | MERGE updating an ON column (`$merge` leaves them out) |
| ORA-01036 / NJS-098 | explain-plan binds in Thick / Thin mode (handled) |
| ORA-01805 | Thick mode + daylight-saving zone file mismatch |
| ORA-03113 | end-of-file on the link: on a write, `outcomeUnknown: true` |
| ORA-03156, DPI-1067, NJS-123 | call timeout → kind `timeout` |
| NJS-040 / NJS-076 | queue timeout / queue full → kind `saturation` |
| NJS-503 | circuit open (`MIRA_CIRCUIT_OPEN`) |
| ORA-40569 | native JSON with a 19c client library |
| DPI-1047 | Oracle Client library not found (Thick mode) |

Tested: `test/integration/queryTools.test.ts`, "execute(): DML commits outside
a transaction and rolls back inside one; Oracle errors are wrapped";
`test/security/security.test.ts`, "error messages describe bind SHAPES, never
bind VALUES"; `test/unit/adapter.test.ts`; `test/unit/errorPaths.test.ts`.
