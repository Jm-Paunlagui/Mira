# Security policy

## Supported versions

| Version | Supported |
| ------- | --------- |
| 4.x     | Yes       |
| 3.x     | Security fixes only, on the 3.2.x line (latest: 3.2.1, which carries the `buildAnyAllSubquery` injection fix; see CHANGELOG.md, 3.2.1). Security fixes are backported to 3.2.x; no new features or other bug fixes. Upgrade path: 4.x ([docs/MIGRATION-4.0.md](docs/MIGRATION-4.0.md), then [docs/MIGRATION-4.1.md](docs/MIGRATION-4.1.md)) |
| 2.x     | No: upgrade to 4.x ([docs/MIGRATION-3.0.md](docs/MIGRATION-3.0.md), then [docs/MIGRATION-4.0.md](docs/MIGRATION-4.0.md) and [docs/MIGRATION-4.1.md](docs/MIGRATION-4.1.md)) |

## Reporting a vulnerability

Please do **not** open a public issue. Report it privately through GitHub's
**Security → Report a vulnerability** form on this repository. Include the Mira
version, the call that misbehaves, and the SQL or error it produces. Leave out
credentials and real data.

Expect an acknowledgement within 3 working days. A fix ships in a patch release
with a regression test in `test/security/`; the report is credited unless you ask otherwise.

## What Mira guarantees, and what it does not

Mira binds every **value**: filter values, update values, inserted rows, aggregate
literals and `sql\`…\`` interpolations. It quotes every **name** it is given (tables,
columns, pools, savepoints) and validates every keyword-like option (sort directions,
window frames, privileges, constraint types, connect-string parts). The fuzzer in
`test/security/fuzz.test.ts` checks that no caller string reaches SQL unquoted.

Some inputs **are SQL** by design and must come from your code, never from a request:

- `createView(name, "SELECT …")` and `Session.execute(sql)` / migrations' `execute`, which run their text as written
- column types, `default` and `check` in `createTable` / `alterTable` (checked to be one balanced fragment, but still SQL)
- `sql.ident(...)` names (checked to be plain identifiers)
- `explainPlan("SELECT …")` and `createMaterializedView(name, "SELECT …")` in `createPerformance`, which run their text as written
- the query given to `createView` or `createMaterializedView` as a query builder: DDL cannot take binds, so its filter values are written into the SQL as literals (strings quote-doubled)
- `pivotValues` in `collection.pivot()` / `buildPivot` (PIVOT `IN` cannot take binds; each value is written as a quote-doubled string literal)
- `$facet` branch names (written as quote-doubled string literals in the `facet_name` column)
- the `format` of `$dateToString` (written as a quote-doubled string literal in `TO_CHAR`)

A Mongo-style filter is itself a small query language. **Never pass request input
straight into a filter.** A body or query string can carry operators
(`{ "NAME": { "$ne": "" } }`). Reduce it to equality first:

```ts
import { sanitizeFilter } from "@paunlagui/mira";
users.find({ ...sanitizeFilter(req.query), TENANT_ID: tenantId });
```

Least privilege still matters: run the app's pool as a schema user with no `ANY`
or `DBA` privileges (the security suite asserts this for the test account).
