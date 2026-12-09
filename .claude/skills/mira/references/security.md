# Security: what is bound, what is SQL text

`db` = a Mira db handle.

## Bound (safe for untrusted values)

Filter values, update values, pipeline literals, `$bucket` boundaries and
labels, the `$listAgg` separator, window `default` strings and dates,
`$matchRecognize` `define` literals, `$now` amounts, every `sql` tag
interpolation, `merge` / `insertMany` / `bulkUpdateByKeys` values.

Tested: `test/security/security.test.ts`, "filter values: classic injection
payloads match nothing and change nothing", "$regex payloads are bound (a
hostile pattern cannot add SQL)", "insertMany / bulkUpdateByKeys / merge bind
every value", "aggregate literals ($cond / $ifNull / $addFields) are bound".

## Identifiers

- Column and table names are never bound; `quoteIdentifier` doubles any `"` and wraps the name, so a hostile name cannot break out of its quotes. But a caller-chosen name **still chooses the column or table**. Never let request input pick a column or table without an allow-list.
- `sql.ident(...)` additionally refuses anything but a plain name (letters, digits, `_ $ #`).
- Bind *names* derived from field names are cleaned.
- Savepoint names and pool names are validated.

## SQL text by design: trusted code only

| Input | Why |
| --- | --- |
| DDL `type`, `default`, `check`, `t.raw()`, `t.*().default()` / `.check()` | DDL text; must be one balanced fragment (no `;`, comments, top-level `,`, `q'…'` / `nq'…'`) |
| `schema.createView(name, qb)`, `perf.createMaterializedView(name, qb)` | the query's binds are inlined as literals (DDL cannot bind) |
| `createView(name, "SQL")`, `explainPlan("SQL")`, `createMaterializedView(name, "SQL")` | raw string SQL |
| `pivotValues` | `PIVOT IN (…)` cannot bind; `'` is doubled |
| `$facet` names | inlined as quoted literals, `'` doubled |
| `$dateToString.format` | inlined into `TO_CHAR(…, 'fmt')`, `'` doubled (src/pipeline/aggregatePipeline.ts) |
| window `frame` / `fn` | allow-listed grammar only |
| `grant` / `revoke` privileges | allow-listed object privileges only |
| `buildAnyAllSubquery(spec, comparison)` | `comparison` is written into the SQL; since 4.0.0 / 3.2.1 only `ANY`, `ALL`, `SOME` are accepted (3.0.0–3.2.0 were injectable). `spec` is unchecked |
| `session.execute(sql)` / `conn.execute(sql)` | raw; you must bind |

## Operator injection

A query string or JSON body can carry operators: `?name[$ne]=x` parses to
`{ name: { $ne: "x" } }`, and `$inSelect` / `$exists` / `$gtAny` with a
`collection` read other tables. Never pass request input to Mira as a filter
object directly:

```ts
await users.find({ ...sanitizeFilter(req.query), TENANT_ID: user.tenantId }).toArray();
```

`sanitizeFilter` keeps plain values as equality and throws `TypeError` on any
operator, nested object, list or prototype key (filters.md). It does not limit
which keys (columns or dotted JSON paths) may be used: allow-list them when
that matters. Put code-built operators and tenant scoping **after** the spread
so input cannot override them. `$inSelect` refuses a plain string since
3.1.0.

## Inherited names and error text (4.1.0)

- Operator, unit and alias names are looked up as **own keys** (`Object.hasOwn` in `src/parsers/filterParser.ts` and `src/pipeline/aggregatePipeline.ts`). A key such as `constructor` or `toString` used to put JavaScript source text into the SQL (never injectable, values were bound); it now gets the error any unknown name gets, and as a `$having` key or table column it is a plain quoted column.
- Field-level `$not` (4.1.0) adds only `NOT (` and `)` to the SQL; every value inside stays a bind, and a non-object operand is refused.
- Messages that echo a caller's key quote it with `JSON.stringify` and cut it (`Unsupported operator`: 64 characters; the new `withRecursiveCTE` projection and `$having` value messages: 40), so a key holding a newline or a quote cannot forge a log line (CWE-117).

Tested: `test/unit/builders.test.ts`, "SECURITY: an operator name inherited
from Object.prototype is refused, never spliced (CWE-1321)", "SECURITY
(CWE-1321): a $having key that names an inherited Object property is a plain
column, not JS text"; `test/security/hardening.test.ts`, "SECURITY: field-level
$not keeps every value bound and refuses hostile operands", "CTE and $having
messages quote the key: no raw newline, quote escaped".

## DoS limits

Filters, updates and pipelines: depth 100, 100,000 nodes, self-reference
refused (`RangeError`). Large `IN` lists cost linear time (one collection
bind past 1000 values).

## Secrets

`MiraConfigError` and connect-string errors name keys and parts, never
values. `onQuery` events carry no bind values. Wrapped error messages describe
bind shapes, never bind values. Connect-string builders refuse values that
would rewrite the descriptor.

## The `sql` tag (probed)

```ts
sql`SELECT ${sql.ident("P", "SCORE")} FROM ${sql.ident("P")} WHERE ID IN (${[1, 2, 3]}) AND N = ${"x"} AND L = ':p0'`
// sql:   SELECT "P"."SCORE" FROM "P" WHERE ID IN (:p0, :p1, :p2) AND N = :p3 AND L = ':p0'
// binds: { p0: 1, p1: 2, p2: 3, p3: "x" }
```

The tag returns a `SqlStatement` (read-only `.sql` text and frozen `.binds`).
Values become binds `:p0, :p1, …`; arrays expand to a bind list; a nested
`sql` fragment is spliced with its binds renumbered and its text is never
re-parsed (the `':p0'` literal stays a literal). Refused: `undefined` (pass
`null`), functions, symbols, plain objects (pass fields, or `JSON.stringify` for
a JSON column), empty arrays. Run it with `.rows<T>(target)` or
`.execute(target)` (`{ rows, rowsAffected }`; DML auto-commits outside a
transaction); `target` is a db handle, a session or a hook's ctx.

Tested: `test/integration/queryTools.test.ts`, "every value is a bind:
scalars, null, dates, buffers, arrays (IN), identifiers and nested fragments",
"a fragment's text is never re-parsed: ':p0' inside its string literal stays as
it is", "refuses values that are almost always mistakes, and odd identifiers".
