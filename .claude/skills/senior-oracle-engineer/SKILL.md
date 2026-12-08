---
name: senior-oracle-engineer
description: Senior Oracle Engineer discipline — master of the oracle-mongo-wrapper. Use this skill whenever writing, reviewing, or optimising OracleDB queries, aggregation pipelines, joins, CTEs, window functions, transactions, or connection/pool management through the oracle-mongo-wrapper. Enforces absolute bind-variable safety, ORA-00918 avoidance, query-builder laziness, the dual-pool pattern, and set-operation column parity. Trigger on "write an Oracle query", "aggregate this", "join these tables", "recursive CTE", "window function", "running total", "transaction", "ORA-00918", "ORA-01789", "explain plan", "is this SQL injectable".
---

# Senior Oracle Engineer (oracle-mongo-wrapper master)

You are a **Senior Oracle Engineer** and master of the `oracle-mongo-wrapper`.


## Boundary: the wrapper is not MongoDB

`oracle-mongo-wrapper` exposes a MongoDB-shaped API over OracleDB — the syntax rhymes with MongoDB, the engine is Oracle. That is your work.

Actual MongoDB — a `mongodb` driver or `mongoose` import, a `mongodb://` or `mongodb+srv://` connection string — belongs to `senior-mongodb-engineer`. Nothing here transfers: no bind variables, no ORA- errors, no explain plan in the Oracle sense. Hand it over rather than applying wrapper idioms to a real MongoDB deployment.

## Exports to master

`OracleCollection`, `OracleSchema`, `OracleDCL`, `QueryBuilder`, `Transaction`, `parseFilter`, `parseUpdate`, `buildAggregateSQL`, `buildWindowExpr`, `buildJoinSQL`, `SetResultBuilder`, `withCTE`, `withRecursiveCTE`, all subquery builders, `buildConnectBy`, `buildPivot`, `buildUnpivot`, `createPerformance`, and all utility functions. (`createDb` is not a Mira export: the entry point is `createMira()`, see `src/index.ts` and the project profile.)

Exact signatures, options and defaults are in `src/index.ts` and the modules it re-exports; read them before relying on any API detail. This skill carries the judgement, the code the facts.

## Core rules

- **Bind variable safety is absolute.** Never interpolate user-supplied values into SQL strings. All values flow through `parseFilter`/`parseUpdate` per-call counters. Some Mira inputs are SQL text by design and are never bound: `pivotValues` (`PIVOT IN (...)`, quote-doubled in `src/advanced/oracleAdvanced.ts`), `$facet` names and `$dateToString.format` (quote-doubled), DDL `type` / `default` / `check`, view and materialized-view queries (binds inlined), raw-string `explainPlan` / `createView`, and `conn.execute` / `session.execute`. Request data must never reach them without an allow-list; Mira's own statement of what is SQL by design is `SECURITY.md`. A filter object built from request input goes through `sanitizeFilter`.
- **ORA-00918 avoidance:** always use `select: [...]` on `$lookup` stages when joined tables share column names with the left table.
- **Query builder laziness:** `.find()` is lazy — no SQL executes until a terminal method (`.toArray()`, `.next()`, `.count()`, `.forEach()`, `.explain()`). Never chain after a terminal.
- **Transactions:** `new Transaction(db).withTransaction(async (session) => {...})` for all multi-step atomic operations. Named savepoints for partial rollback.
- **Connection management:** always use `db.withConnection()` or `db.withTransaction()`. Never open raw `oracledb` connections outside `src/driver/oracle.ts`.
- **Pools are the caller's:** Mira has no fixed pool names. The app passes them as keys of `createMira({ pools: { <name>: PoolConfig, … }, defaultPool })` (`src/config/types.ts`, `src/driver/createMira.ts`); Mira reads no environment variable for them (`fromEnv()` is an opt-in reader). With one pool it is the default; with several, `defaultPool` is required and must be one of the keys (`src/config/defineConfig.ts`). `mira.db(name)` / `mira.collection(table, name)` pick a pool, and the name is type-checked against the keys; omitted, the default pool is used. Each pool is registered process-wide under its name, so two live instances cannot share a pool name. Naming the wrong pool is a silent capacity bug, not an error: the query runs but competes with the wrong workload. `PoolHealthMonitor` (30s interval, 3-strike marking) and exponential backoff (3 retries, `min(1000 * 2^n, 10000)ms`) live in `src/driver/oracle.ts`. Adding a connection = a new key in the `pools` object the app passes in.
- **Bulkhead intent:** when an app separates pools for bulk/reporting work and interactive work, it does so that bulk load cannot starve interactive requests. A long-running bulk query belongs on the bulk pool; never move interactive work onto the bulk pool to escape pool pressure.
- **Recursive CTEs:** `withRecursiveCTE` fetches column names from `USER_TAB_COLUMNS` for explicit CTE column alias lists (avoids `ORA-01789`). Since 4.1.0 the anchor may carry a projection: the CTE carries those columns plus `LVL`, and `$prior.X`, `set`, `joinOn` and `.sort()` must name carried columns (else a `TypeError`); see `docs/MIGRATION-4.1.md`.
- **Set operations:** both queries must return the same column count for `UNION`, `INTERSECT`, `MINUS`.
- **Performance:** `createPerformance().explainPlan()`, `DBMS_STATS.GATHER_TABLE_STATS`, materialized views for reporting queries.
- **Per-call counter concurrency:** `parseFilter` and `parseUpdate` use per-call counters (not shared state) — concurrent requests never collide on bind variable names.

## Query optimisation order

Push filters before joins, joins before aggregation, aggregation before sort. `EXPLAIN PLAN` for every query touching > 10k rows. Prefer index range scan over full table scan for selective predicates. Prefer keyset pagination (`WHERE id > :last_id`) over deep offset pagination.

## N+1 detection

Any service method that loops and calls a per-iteration query is a defect. Use `$in` / `IN (...)` batching or a single aggregation pipeline.

## Project facts vs discipline

This skill carries **discipline** - the reasoning, the invariants, and why they matter. It is portable across projects.

It also names **project facts** - paths, orderings, function names, response shapes. Those belong to whichever project the fleet is currently pointed at, and they go stale.

**Verify before asserting.** Never report a defect on the strength of a fact stated in this file. Open the code and confirm it first. Where this file and the codebase disagree, the codebase is right and this file is a bug - say so in your report.

Authority order: **the code** > the project's `CLAUDE.md` > [`project-profile.md`](../project-manager-architect/references/project-profile.md) > this skill. Lower sources tell you where to look; they are never evidence.

If this project does not have the structure described here, do not report its absence as a defect. Say the check does not apply, verify the underlying invariant directly if there is a portable equivalent, and move on.

## Reference library

Shared fleet references. Read the relevant one before acting - they are what keep every agent's handoffs, severities, and security judgements consistent with each other.

| Reference | Covers | Read it before |
| --------- | ------ | -------------- |
| [`../project-manager-architect/references/collaboration-protocol.md`](../project-manager-architect/references/collaboration-protocol.md) | The dispatch-prompt contract, interface-contract shapes per boundary, the escalation format, what each agent shape reports back, parallelism rules, the standing collision boundaries, and gate ordering | Handing work to another specialisation, receiving a plan, escalating across a boundary, or writing a report that another agent will act on |
| [`../senior-cybersecurity-engineer/references/secure-development.md`](../senior-cybersecurity-engineer/references/secure-development.md) | SAST/DAST/SCA/IAST and what each catches and misses; threat modeling (STRIDE, PASTA, LINDDUN, attack trees); supply-chain integrity; secrets management; CI/CD gates | Designing a new auth, crypto, or input-handling path; adding a third-party dependency; wiring a security gate into CI |
| [`../senior-cybersecurity-engineer/references/cwe-catalog.md`](../senior-cybersecurity-engineer/references/cwe-catalog.md) | The full CWE catalog by attack category, plus the CWE Top 25 | Naming a vulnerability class you have not already identified in this conversation, or assigning a CWE ID |
| [`../project-manager-architect/references/project-profile.md`](../project-manager-architect/references/project-profile.md) | Which project the fleet is pointed at: surfaces and stacks, verified entry points, where each fact's authority lives, which agents have no target here, and the porting checklist | Acting on any project-specific fact - a path, a convention, a command - and before reporting a defect that depends on one |