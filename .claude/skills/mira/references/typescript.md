# TypeScript: typed reads, typed tables, exported types

`db` = a Mira db handle. Examples here are **illustrative**: type-checked
with `tsc --strict` against the 4.1.0 declarations.

## Generic reads on the untyped API

`findOne<T>()`, `toArray<T>()`, `next<T>()`, `findOneAndUpdate<T>()`,
`findOneAndDelete<T>()`, `findOneAndReplace<T>()`, `` sql`…`.rows<T>(db) ``,
`conn.execute<T>()`. Declare the row interface and get it without a cast:

```ts
interface OrderRow { ID: number; TOTAL: string; STATUS: string }
const rows = await orders.find({ STATUS: "open" }).toArray<OrderRow>();
```

`aggregate()` returns `Record<string, unknown>[]`; narrow its rows yourself.

## Typed tables

```ts
defineTable<C>(name: string, columns: C, options?: { validate?: boolean; hooks?: TableHooks<C> }): TypedTable<C>
```

`TypedTable` members: `$row` and `$insert` (type-only), `name`, `columns`,
`relations`, `options`, `on(target: db | session | hook ctx) → CollectionOf<C, Rel>`,
`ddl() → column spec`, `create(db, { ifNotExists? })`.

Column builders `t` (read type / write type):

| Builder | Oracle type | Read | Write |
| --- | --- | --- | --- |
| `t.id()` | `NUMBER` identity primary key | `number` | not writable |
| `t.number()`, `t.number(p)`, `t.number(p, 0)` | `NUMBER`, `NUMBER(p)`, `NUMBER(p,0)` | `number` | `number` |
| `t.number(p, s > 0)`, `t.decimal(p, s)`, `t.money()` (`NUMBER(19,4)`) | `NUMBER(p,s)` | **`string`** (exact) | `string \| number` |
| `t.text(n, "byte" \| "char")`, `t.char(n)` | `VARCHAR2(n [CHAR])`, `CHAR(n)` | `string` | `string` |
| `t.clob()` / `t.blob()` | `CLOB` / `BLOB` | `string` / `Buffer` | same |
| `t.date()`, `t.timestamp(p?)`, `t.timestampTz(p?)` | `DATE` / `TIMESTAMP` / `TIMESTAMP WITH TIME ZONE` | `Date` | `Date` |
| `t.json<T>({ native? })` | `CLOB` + `IS JSON` check (19c+), or `JSON` with `native: true` (23ai) | `T` | `T` |
| `t.createdAt()`, `t.updatedAt()` | `TIMESTAMP(6) WITH TIME ZONE DEFAULT SYSTIMESTAMP NOT NULL` | `Date` | optional |
| `t.deletedAt()` | nullable `TIMESTAMP(6) WITH TIME ZONE`; enables soft delete | `Date \| null` | — |
| `t.version()` | `NUMBER(10) DEFAULT 1`; enables optimistic locking | `number` | optional |
| `t.raw<R, W = R>("TYPE")` | any type text (trusted code only) | `R` | `W` |

Modifiers: `.nullable()`, `.default(sqlExpr)`, `.primaryKey()`, `.check(sqlCond)`,
`.references(table, col)`, `.identity()`, `.identityByDefault()`. One identity
column per table.

```ts
import { defineTable, t, type RowOf, type InsertOf } from "@paunlagui/mira";

const Orders = defineTable("ORDERS", {
  ID: t.id(),
  CUSTOMER_ID: t.number(10),
  TOTAL: t.money(),
  STATUS: t.text(20),
  CREATED_AT: t.createdAt(),
});
type Order = RowOf<typeof Orders.columns>;           // TOTAL: string
type NewOrder = InsertOf<typeof Orders.columns>;     // ID not writable, CREATED_AT optional

const open = await Orders.on(db).find({ STATUS: "open", TOTAL: { $gte: "100.00" } }).toArray();
await Orders.on(db).insertOne({ CUSTOMER_ID: 7, TOTAL: "19.9900", STATUS: "new" });
```

The typed layer is **compile-time only**: `on()` returns the same
`OracleCollection` at run time (or a `ModelCollection` when timestamps, soft
delete, hooks, validation or a version column are used). `.untyped` gives the
untyped signatures. Write a filter on a typed table the typed way; for forms
the types do not offer (for example `$gt: { $subquery: … }`, where `$gt` is
typed as the column's value) use `.untyped` or an `OracleCollection`.

Typed-layer facts at 4.1.0 (`FieldOperators` / `NotOperand` / `Filter` in `src/typed/table.ts`; type-tested in `test/types/operators.types.ts`):

- `$rename` is not in `Update` (compile error, `TS2353`).
- `$gtAny` … `$lteAll` take `AnyAllSubquery` = `{ collection: string; field: string }`; a list is a compile error (and a run-time `TypeError`).
- Field-level `$not` takes an object holding **at least one operator**: `{ SALARY: { $not: { $gt: 1, $lt: 9 } } }`, `{ NAME: { $not: { $regex: "^J", $options: "i" } } }`. A bare value (`$not: 5`), `{}`, `$options` alone, `null`, `[]` or a `RegExp` is a compile error (4.1.0; 4.0 compiled these and threw at run time). For "not equal to a value" use `$ne`. A typed field-level `$not` builds the same SQL as the untyped one (filters.md).
- A column value of the wrong primitive type is a compile error: `{ NAME: 5 }`, `{ SALARY: "abc" }`, `{ SALARY: [1, 2] }` (4.1.0; before, `Record<never, never>` in `FieldOperators` disabled TypeScript's weak-type check and any value compiled). For a list write `{ SALARY: { $in: [1, 2] } }`; cast only where the mismatch is intended. Types only: runtime and SQL are unchanged.

## Exported types

`RowOf`, `InsertOf`, `AnyAllSubquery`, `Filter`, `Update`, `Sort`, `Projection`,
`Projected`, `TypedCollection`, `TypedQuery`, `TableTarget`, `IncludeOptionsOf`,
`TableOptions`, `TableHooks`, `SoftDeleteMethods`, `CollectionOf`, `HookContext`,
`SqlTarget`, `QueryEvent`, `QueryListener`, `ValidationIssue`, `Relation`,
`NestedRow`, `IncludeOptions`, `Column`, `ColumnMeta`, `GenerateOptions`,
`Migration`, `MigrationContext`, `MigratorOptions`, `MigrationStatus`,
`MigrationState`, `MigrationRun`, `Migrator`, `Mira`, `MiraHealth`,
`MiraAbandoned`, `MiraErrorKind`, `MiraErrorCode`, `MiraDb`, `DbConnection`,
`MiraConfig`, `PoolConfig`, `ResolvedMiraConfig`, `DriverMode`, `DriverOptions`,
`MiraLogger`, `FromEnvOptions`, `MiraPerformance`, `ExplainPlanRow`,
`MaterializedViewOptions`.

Not exported: `Session` (derive it as
`Parameters<Parameters<Transaction["withTransaction"]>[0]>[0]`), the internal
`WrapperDb` and `DbBinds`.

## Generating types from an existing schema

`npx mira generate types --out src/db/tables.ts [--tables A,B,SIM_%] [--import <path>] [--env <file>]`
(connects with `MIRA_DB_*`), or `generateTableTypes(db, { tables?, importFrom? }) → Promise<string>`.

## Utility functions (exported)

`quoteIdentifier(name)` (doubles `"`, wraps in quotes); `convertTypes(row)` /
`rowToDoc(row)` (convert only pure-integer strings that are safe integers;
decimals stay strings; do not apply them to money); `mergeBinds(a, b)` (throws
on a key collision); `buildOrderBy(sort)` → `'ORDER BY …'` or `""`;
`buildProjection(p)` → `{ columns, isExclusion, excludedCols }`.
