# Pagination and streaming

`db` = a Mira db handle. SQL is **probed** with `qb.explain()`.

- **Offset:** `.sort(s).skip(k * (p - 1)).limit(k)` → `… OFFSET n ROWS FETCH FIRST k ROWS ONLY`. Cost grows with the offset.
- **Keyset:** `.sort({ SCORE: -1, ID: 1 }).after(lastRow).limit(4)` →
  `WHERE ((t0."SCORE" < :after_0) OR (t0."SCORE" = :after_0 AND t0."ID" > :after_1)) ORDER BY "SCORE" DESC, "ID" ASC FETCH FIRST 4 ROWS ONLY`.
  Rules: `after()` needs a `sort()` (otherwise `Error` "keyset pagination needs a sort()"); every sort key must be present and non-null in the cursor (otherwise `Error`); end the sort with a unique column. A cursor holding just the sort keys is enough. The `{ order, nulls }` sort form works.
- **Ties:** `.limit(n, { withTies: true })` → `FETCH FIRST n ROWS WITH TIES`; needs a `sort()`.
- **Count for a pager:** `find(f).count()` ignores sort, skip and limit.
- **Streaming:** `.forEach(fn)` or `for await (const row of qb)` holds one connection while iterating and fetches rows as they are consumed. `forEach` awaits an async callback (one row in flight). The connection is released when the loop ends, `break`s or throws; inside a transaction the session's connection is used. With `callTimeout` set, each fetch round trip is bounded; a consumer that stops reading is not timed out by Mira.

Tested (`test/integration/queryTools.test.ts`, "pages of 4, each after the previous page's last row, give every row once in sort order"), shape:

```ts
let last: { ID: number; SCORE: number } | undefined;
for (;;) {
  const q = pages.find().sort({ SCORE: -1, ID: 1 }).limit(4);
  const page = await (last ? q.after(last) : q).toArray<{ ID: number; SCORE: number }>();
  if (page.length === 0) break;
  last = page[page.length - 1];
}
```

Also tested in the same file: "works with a filter, ascending keys and the {
order } sort form; a cursor of just the keys is enough", "refuses: no sort, a
null / missing sort key, a cursor that is not an object", "break and throw end
the stream and give the connection back", "inside a transaction it reads on
the session's connection (sees its uncommitted row)"; and
`test/integration/query.test.ts`, "forEach awaits an async consumer: one row
in flight at a time, all rows delivered".
