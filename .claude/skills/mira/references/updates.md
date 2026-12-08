# Update operators

`db` = a Mira db handle. SQL below is **probed** with `parseUpdate`.

An update compiles to a `SET` clause; values become binds named
`upd_<col>_<n>`. Several operators combine in one call. An empty update throws
"Update object must not be empty"; an unknown operator throws "Unsupported
update operator: $…".

| Operator | Probed SQL | Notes |
| --- | --- | --- |
| `$set` | `"A" = :upd_A_0` | |
| `$unset` | `"U" = NULL` | value `1`, `true` or `""` |
| `$inc` | `"N" = "N" + :upd_N_1` | |
| `$mul` | `"M" = "M" * :upd_M_2` | |
| `$min` / `$max` | `"L" = LEAST("L", :…)` / `"H" = GREATEST("H", :…)` | |
| `$currentDate` | `{ A: true }` → `"A" = SYSDATE`; `{ B: { $type: "timestamp" } }` → `"B" = SYSTIMESTAMP`; `{ $type: "date" }` → `SYSDATE` | the database clock |
| `$set` / `$unset` on `"COL.a.b"` | `"PREFS" = JSON_MERGEPATCH(JSON_SERIALIZE("PREFS" RETURNING CLOB), :upd_json_PREFS_0 RETURNING CLOB)` | one merge patch per column, missing objects created. `$set` of `null` on a path throws (merge-patch would delete the key): use `$unset` |
| `$push` (JSON column) | rebuilds the array with `JSON_TABLE` + `JSON_ARRAYAGG` | a value or `{ $each: [...] }` |
| `$pull` (JSON column) | rebuilds the array without the values | a value or `{ $in: [...] }`; pulling everything leaves `[]` |
| `$rename` | — | **throws** "[updateParser] $rename is not supported. Use ALTER TABLE to rename columns." Since 4.0.0 it is also absent from the typed `Update`, so it is a compile error on a typed table. Rename with `schema.alterTable(t, { renameColumn: { from, to } })` |

`parseUpdate(update) → { setClause, binds }` is the standalone builder.

Money: bind a money value as its fixed-scale **string** so it never passes
through a JS double. `t.money()` reads as `string` and accepts
`string | number` on write (typescript.md).

Typed tables add behaviour on top (typescript.md): `t.updatedAt()` is set on
every update unless the update sets it, and `t.version()` is incremented.

Verified example (README "Update Operators", columns in stored case):

```ts
await users.updateOne({ ID: 1 }, { $set: { STATUS: "premium" }, $inc: { LOGIN_COUNT: 1 }, $currentDate: { UPDATED_AT: true } });
```

Tested: `test/integration/collection.test.ts`, "updateMany with every operator
and multi-row RETURNING".
