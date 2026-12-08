---
name: mira
description: Version-pinned usage reference for Mira (`@paunlagui/mira`), the MongoDB-style Oracle query library over `oracledb`. Use it for the exact signature, option, default, operator, pipeline stage, error code or TypeScript type of any Mira export, for what each call compiles to, and for how to test code that uses Mira. Trigger on "@paunlagui/mira", "Mira API", "which Mira operator", "Mira signature", "OracleCollection", "QueryBuilder", "createMira", "defineTable", "t.money", "sanitizeFilter", "sql tag", "MiraDbError", "outcomeUnknown", "withRecursiveCTE", "$lookup select", "$jsonTable", "$matchRecognize", "createPerformance", "mock Mira", "upgrade Mira". For designing or reviewing Oracle query logic itself (judgement, optimisation, bulkheads), an Oracle discipline skill such as senior-oracle-engineer owns the task and loads these references.
---

# Mira reference (`@paunlagui/mira`)

Verified against the Mira version in `VERSION` (source, tests and type tests
of that release). If the installed package differs
(`node_modules/@paunlagui/mira/package.json` `version`), say so before relying
on any reference, read `references/migration-notes.md`, and run
`scripts/check-mira-sync.ts` against the installed package.

This skill ships inside the npm package (`.claude/skills/mira/`). In an app
repo it is a synced copy: edit it upstream in the Mira repo, never in place.

Mira is **Oracle**. The syntax rhymes with MongoDB; the engine, errors and
semantics are Oracle's. Real MongoDB (`mongodb`, `mongoose`, `mongodb://`) is
a different stack and nothing here applies to it.

## Non-negotiables (each is expanded in a reference)

1. Import only from the package root `@paunlagui/mira`; `dist/...` paths are not in `exports`. → connection-and-pools.md
2. Identifiers are double-quoted, so **case-sensitive**: `{ status: 1 }` means column `"status"`, not `STATUS`. Write the column's stored case (usually UPPER). → filters.md
3. `find()` is lazy: SQL runs at a terminal (`toArray`, `next`, `hasNext`, `count`, `forEach`, `for await`, `await`). `explain()` builds the SQL without running it. Chaining after a terminal throws. `aggregate()` is **not** lazy: it starts running when called. → collections-and-crud.md
4. Request input never becomes a filter as it is: `sanitizeFilter(input)` and add operators in code. → security.md
5. Raw SQL only through the `sql` tag (values become binds; `sql.ident` for names). `$inSelect` refuses plain strings. → security.md
6. Some inputs are SQL text by design (DDL `type` / `default` / `check` / `t.raw`, view and materialized-view literal inlining, PIVOT `pivotValues`, `$facet` names, string SQL to `explainPlan` / `createView` / `createMaterializedView`): trusted code only. → security.md
7. `$lookup` against a table sharing column names: list `select: [...]` (ORA-00918). → joins-and-lookup.md
8. Set operations and `$facet` branches need equal column counts. → set-operations.md, aggregation.md
9. Atomic multi-statement work: `new Transaction(db).withTransaction(async (session) => …)`, and use `session.collection(...)` inside, never the outer collection. → transactions.md
10. Every error out of a db call is a `MiraDbError` (unless flagged `isOperational`): retry only `connectivity` / `saturation` with `outcomeUnknown === false`; never retry `statement`. → errors.md
11. Money: a scaled `NUMBER` reads back as an exact **string**; never `Number()` it. → typescript.md
12. Project facts (pool names, the app's db-handle factory, how many Mira instances, test-fake paths, schema-migration tool, HTTP mapping of errors) are **not** in this skill. If the project has a project profile (in this fleet layout `../project-manager-architect/references/project-profile.md`) or a `CLAUDE.md`, read them; otherwise read the app's code.

## Router: open only what the task needs

| Task | Open |
| --- | --- |
| "Which API do I use for …" | references/decision-table.md |
| Quick syntax lookup | references/cheat-sheet.md |
| Pools, createMira, fromEnv, driver mode, logger, health, shutdown | references/connection-and-pools.md |
| find / insert / update / delete / findOneAnd* / indexes / merge | references/collections-and-crud.md |
| Filter operators, JSON paths, $now, EXISTS / IN / ANY / ALL subqueries | references/filters.md |
| Update operators | references/updates.md |
| Aggregation stages and expressions | references/aggregation.md |
| Joins, $lookup, lateral, relations / include, updateFromJoin | references/joins-and-lookup.md |
| CTEs, recursive CTEs, series, CONNECT BY | references/ctes-and-hierarchies.md |
| Window functions, MATCH_RECOGNIZE | references/window-functions.md |
| UNION / INTERSECT / MINUS | references/set-operations.md |
| Transactions, savepoints, row locks, snapshots | references/transactions.md |
| insertMany, bulkUpdateByKeys, bulkWrite, INSERT…SELECT | references/bulk-operations.md |
| Paging, keyset, streaming | references/pagination-and-streaming.md |
| Explain plan, query events, materialized views | references/performance.md |
| Errors, ORA / NJS / DPI codes, retries | references/errors.md |
| TypeScript types, typed tables | references/typescript.md |
| Testing code that uses Mira | references/testing.md |
| Is this injectable? | references/security.md |
| DDL, grants, migrations, CLI | references/schema-ddl-migrations.md |
| Review for mistakes | references/anti-patterns.md |
| Upgrading Mira, open Mira findings | references/migration-notes.md |

If a task seems to need more than three references, it is design work: hand
it to the project's Oracle discipline skill (senior-oracle-engineer in this
fleet) and let it load what it needs.

## Authority

The Mira source of the installed version (`src/` in the Mira repo; an app has
`dist/*.d.ts`, then `dist/*.js`) > Mira's tests > the package README and
`docs/MIGRATION-*.md` > these references. Where they disagree, the code wins
and the disagreement belongs in `references/migration-notes.md` (open
findings). Project facts: the app's code > its `CLAUDE.md` > its project
profile > this skill.

Examples are labelled **tested** (from a Mira test, cited by file and
`it("…")` title), **probed** (SQL printed by the exported builder at this
version) or **illustrative** (type-checked against the package, not run).
