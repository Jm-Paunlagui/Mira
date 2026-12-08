# Schema, DDL, grants, migrations

`db` = a Mira db handle. Whether an app uses `createMigrator` or its own SQL
scripts is a project choice (see the app's project profile).

**DDL is not transactional:** every DDL statement commits by itself, inside a
transaction or not.

## `new OracleSchema(db)` (or `mira.schema(pool?)`)

All methods return `{ acknowledged }`.

- `createTable(name, { COL: { type, autoIncrement?, primaryKey?, notNull?, default?, check?, references?: { table, column } } }, { ifNotExists? })`. `ifNotExists` wraps the DDL in PL/SQL that ignores ORA-00955.
- `alterTable(name, { addColumn?: { COL: "TYPE" }, dropColumn?: "COL", modifyColumn?: { COL: "TYPE" }, renameColumn?: { from, to }, addConstraint?: { type: "UNIQUE" | "PRIMARY KEY", columns, name? }, dropConstraint?: "NAME" })`. This is how to rename a column (`$rename` is not supported).
- `dropTable(name, { cascade?, ifExists? })`: `cascade` adds `CASCADE CONSTRAINTS PURGE`.
- `truncateTable(name)`, `renameTable(old, new)`.
- `createView(name, qbOrSql, { orReplace?, force? })`: a query's binds are inlined as literals. A typed-table query needs `.untyped` here. `dropView(name, { ifExists? })` ignores ORA-00942.
- `createSequence(name, { startWith?, incrementBy?, maxValue?, minValue?, cycle?, cache? })`, `createSchema(name)` (`CREATE SCHEMA AUTHORIZATION`).
- `type`, `default` and `check` are SQL text: one balanced fragment, no `;`, comments, top-level `,` or `q'…'` / `nq'…'` (refused before any SQL runs). Trusted code only.

## `new OracleDCL(db)` (or `mira.dcl(pool?)`)

`grant(privileges: string[], on, to)`, `revoke(privileges, on, from)`. Object
privileges only (allow-listed): SELECT, INSERT, UPDATE, DELETE, ALTER, INDEX,
REFERENCES, EXECUTE, READ, WRITE, DEBUG, FLASHBACK, UNDER, ON COMMIT REFRESH,
QUERY REWRITE, ALL [PRIVILEGES].

## Migrations: `createMigrator(db, options?) → Migrator`

- Options: `{ dir?: "migrations", migrations?: Migration[], table?: "MIRA_MIGRATIONS" }` (files `.ts`, `.js`, `.cjs`, `.mjs`; the lock table is `<table>_LOCK`).
- `Migrator`: `up({ to?, dryRun? })`, `down({ steps?, to?, dryRun? })`, `status()`, `list()`.
- `Migration = { name, up(ctx), down?(ctx), checksum? }`. `MigrationContext = { db, schema, collection(name), createTable(typedTable, { ifNotExists? }), execute(sql, binds?), dryRun }`.
- States: `applied`, `pending`, `changed`, `missing`. A changed or deleted applied migration makes `status` report it and `up` refuse to run.
- One run at a time (lock row); a second concurrent run fails at once.
- A half-failed migration is **not** undone (DDL auto-commits). Keep each migration small.

CLI:

```
npx mira migrate new <name> [--dir migrations]
npx mira migrate status [--dir <dir>]
npx mira migrate up [--to <name>] [--dry-run]
npx mira migrate down [--steps <n> | --to <name> | --all] [--dry-run]
```

Connection for the CLI: `MIRA_DB_USER`, `MIRA_DB_PASSWORD`,
`MIRA_DB_CONNECT_STRING` (or `MIRA_DB_HOST` + `MIRA_DB_SERVICE` [+
`MIRA_DB_PORT`]) from the environment or `--env <file>` (default `./.env`
when present). `--table <name>` changes the history table.

Typed tables: `Table.create(db, { ifNotExists })` and `Table.ddl()`.

Tested: `test/integration/migrations.test.ts`; `test/security/hardening.test.ts`
("createTable / alterTable refuse a hostile type, DEFAULT or CHECK before any
SQL runs", "grant / revoke accept only Oracle object privileges").
