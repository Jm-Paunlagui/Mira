# Set operations: UNION, INTERSECT, MINUS

`db` = a Mira db handle.

`OracleCollection.union(qb1, qb2, { all?: true })`, `OracleCollection.intersect(qb1, qb2)`
and `OracleCollection.minus(qb1, qb2)` return a `SetResultBuilder`.

- Chain `.sort()`, `.limit()`, `.skip()` (numeric only). Terminal `.toArray()`, or `await` it directly (it is thenable).
- Binds of the second query are renamed (`set2_…`), so both may filter the same column.
- **Both queries must return the same number of columns.** The constructor checks this when both column counts are known: it counts `1`-valued projection keys and `$subquery` columns, and skips the check for `SELECT *` (no projection), an exclusion projection and `include()`. A mismatch throws `Error` "[SetResultBuilder] Column counts differ between queries". When the check is skipped (two `SELECT *` from different tables) Oracle refuses the statement at run time (ORA-01789), surfaced as a `MiraDbError` of kind `statement`.
- Write projections with `1`: a `true` value is not counted.
- **No nesting.** An operand that is itself a set operation throws `TypeError` "Nested set operations are not supported" (3.2.0). For three or more branches combine the conditions in one `find()` (`$or`), use `withCTE`, or write the statement with the `sql` tag.

Probed:

```ts
OracleCollection.union(users.find({ C: "M" }).project({ NAME: 1 }), users.find({ S: "a" }).project({ NAME: 1 }));
// (SELECT "NAME" FROM "USERS" t0 WHERE "C" = :where_C_0)
// UNION
// (SELECT "NAME" FROM "USERS" t0 WHERE "S" = :set2_where_S_0)
```

Tested (`test/integration/query.test.ts`, "UNION / UNION ALL / INTERSECT / MINUS give set-correct results"):

```ts
const a = () => users.find({ CITY: "Manila" }).project({ NAME: 1 });
const b = () => users.find({ STATUS: "active" }).project({ NAME: 1 });
await OracleCollection.union(a(), b()).toArray();                    // distinct
await OracleCollection.union(a(), b(), { all: true }).toArray();     // duplicates kept
await OracleCollection.intersect(a(), b());                          // thenable
await OracleCollection.minus(b(), a()).sort({ NAME: 1 }).skip(0).limit(100);
```

Also tested: "M-09: a scalar-subquery column counts as a column: a 2-vs-2
union runs" (same file).
