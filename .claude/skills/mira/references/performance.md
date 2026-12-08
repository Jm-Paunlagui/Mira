# Performance: seeing SQL, plans, query events, materialized views

`db` = a Mira db handle.

## See the SQL

- A `find()`: `await qb.explain()` returns the SQL string; nothing runs, and the builder is sealed.
- A pipeline: `buildAggregateSQL(tableName, pipeline, {})` returns `{ sql, binds, arrays? }` without running anything. `T.aggregate(p)._buildSQL()` returns the same text, but `aggregate()` has **already started the query** when it returns.
- Filters and updates alone: `parseFilter(f)` / `parseUpdate(u)`.

## `createPerformance(db) → MiraPerformance` (typed since 4.0.0)

```ts
type MiraPerformance = {
  explainPlan(queryBuilderOrSQL: QueryBuilder | TypedQuery | string): Promise<ExplainPlanRow[]>;
  analyze(tableName: string): Promise<void>;
  createMaterializedView(name: string, queryBuilderOrSQL: QueryBuilder | TypedQuery | string, options?: MaterializedViewOptions): Promise<{ acknowledged: boolean }>;
  refreshMaterializedView(name: string, mode?: string): Promise<void>;
  dropMaterializedView(name: string): Promise<{ acknowledged: boolean }>;
};
type ExplainPlanRow = { PLAN_TABLE_OUTPUT: string | null };
type MaterializedViewOptions = { refreshMode?: "fast" | "complete" | "force"; refreshOn?: "commit" | "demand"; buildMode?: "immediate" | "deferred"; orReplace?: boolean };
```

- `explainPlan` runs `EXPLAIN PLAN FOR …` then `SELECT * FROM TABLE(DBMS_XPLAN.DISPLAY('PLAN_TABLE', NULL, 'ALL'))`. Binds are passed in Thin mode only (Thick refuses them with ORA-01036; Thin needs them, NJS-098). Needs a PLAN_TABLE; a privilege error is rewritten into a message naming the privilege. A typed-table query is accepted as it is (4.0.0).
- `analyze(table)` runs `DBMS_STATS.GATHER_TABLE_STATS(USER, UPPER(:tbl), CASCADE => TRUE)`.
- `createMaterializedView`: defaults `refreshMode: "force"`, `refreshOn: "demand"`, `buildMode: "immediate"`, `orReplace: false` (`orReplace` drops first and ignores the error). A query's binds are **inlined as literals** (DDL cannot bind): trusted input only. `refreshMaterializedView(name, mode = "complete")`.
- No cast is needed any more; 3.x casts to a compatible shape still compile and can be removed.

Illustrative (type-checked):

```ts
const plan = await createPerformance(db).explainPlan(users.find({ STATUS: "A" }));
console.log(plan.map((r) => r.PLAN_TABLE_OUTPUT).join("\n"));
```

## Query events: `onQuery(listener) → unsubscribe`

`QueryEvent`: `operation` (`"execute" | "executeMany"`), `sql`, `bindCount`,
`batchSize?`, `durationMs`, `rowCount?`, `rowsAffected?`, `error?`. **Bind
values are never included.** It is built on node-oracledb's trace handler and
chains to one installed before it (e.g. OpenTelemetry). A throwing listener is
ignored; a non-function is refused.

```ts
const off = onQuery((e) => { if (e.durationMs > 500) log.warn(`slow ${e.operation} (${e.durationMs} ms): ${e.sql}`); });
```

## Built-in behaviour worth knowing

- `$in` lists up to 1000 values are padded to power-of-two lengths (cursor reuse); longer lists use one collection bind.
- `insertMany` skips `RETURNING` when every doc supplies a safe-integer `ID` and the table cannot change it.
- The statement cache defaults to 50 per connection (`stmtCacheSize`).
- `find(f, { sample: { percentage, seed? } })` → `SAMPLE(p) SEED(s)`; `find(f, { asOf: { scn } | { timestamp } })` → flashback `AS OF`.

## Optimizer hints

Mira 4.0.0 has **no hint API** (no hint option anywhere in `src/`). If a hint is
truly required, write the statement with the `sql` tag. Whether a project
allows that is a project rule.

Tested: `test/integration/queryTools.test.ts`, "one event per execute /
executeMany with SQL, bind count, timing, rows and errors; never bind values",
"chains to a trace handler installed before it (e.g. OpenTelemetry), and puts
it back afterwards".
