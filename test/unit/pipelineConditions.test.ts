/**
 * UNIT — pipeline conditions (M-22) and $merge column names. No database round
 * trip: every assertion is on the SQL text and bind object a builder returns.
 *
 * Tests named "SECURITY:" / "DEFECT:" assert the behaviour the library SHOULD
 * have; they fail today and are listed in the run report as open defects.
 */
import { describe, it, expect } from "bun:test";
import { buildAggregateSQL, withRecursiveCTE, OracleCollection } from "../../src";
import { createDb } from "../../src/driver/db";

const db = createDb("appDb");
const c = new OracleCollection("T_U", db);
const agg = (p: unknown[]) => buildAggregateSQL("T", p as never, {});

/** A $project whose only column is a $cond on the condition under test. */
const cond = (x: unknown) => [{ $project: { X: { $cond: { if: x, then: 1, else: 0 } } } }];
/** A $switch with one branch whose case is the condition under test. */
const sw = (x: unknown) => [{ $project: { X: { $switch: { branches: [{ case: x, then: 1 }], default: 0 } } } }];
/** A $matchRecognize whose define for A is the condition under test. */
const mr = (x: unknown) => [{ $matchRecognize: { orderBy: { D: 1 }, pattern: "A", define: { A: x } } }];
/** A recursive CTE whose while is the condition under test. */
const rec = (w: unknown) =>
  withRecursiveCTE(db, "org", { anchor: c.find({}), recursive: { collection: "T_U", joinOn: {}, while: w as never } })._buildSQL(["ID"]);

const g = { $group: { _id: "$R", t: { $sum: "$A" } } };

describe("unit: pipeline conditions (M-22)", () => {
  it("M-22a: a $cond.if / $switch case / $matchRecognize define / recursive while that is not a condition throws TypeError (was 1=1)", () => {
    for (const x of ["abc", "$FLAG", {}, false, 0, [], new Date(0), undefined, null, { D: {} }, { D: null }]) {
      expect(() => agg(cond(x))).toThrow(TypeError);
      expect(() => agg(cond(x))).toThrow(/read as 1=1/);
    }
    expect(() => agg(sw({}))).toThrow(/read as 1=1/);
    expect(() => agg(sw("abc"))).toThrow(/read as 1=1/);
    expect(() => agg(mr({}))).toThrow(/read as 1=1/);
    expect(() => agg(mr(false))).toThrow(/read as 1=1/);
    expect(() => rec("abc")).toThrow(/read as 1=1/);
    expect(() => rec({})).toThrow(/read as 1=1/);
    expect(() => rec(false)).toThrow(/read as 1=1/);
  });

  it("M-22b: a $having value that is not an object of operators throws TypeError (was ignored: every group returned)", () => {
    for (const h of [
      { t: 5 },
      { t: "x" },
      { t: true },
      { t: null },
      { t: [] },
      { t: [5] },
      { t: new Date(0) },
      { t: { $gt: 1 }, SKIP: 3 },
      5,
      "x",
      [5],
      true,
    ]) {
      expect(() => agg([g, { $having: h }])).toThrow(TypeError);
      expect(() => agg([g, { $having: h }])).toThrow(/takes an object of operators/);
    }
  });

  it("M-22c: a Date operand in a simple condition is bound as a value, not read as 1=1", () => {
    const d = new Date("2026-03-02T00:00:00Z");
    const r = agg(cond({ D: d }));
    expect(r.sql).toBe('SELECT CASE WHEN "D" = :cond_0 THEN :agg_1 ELSE :agg_2 END AS "X" FROM "T"');
    expect(r.binds.cond_0).toBeInstanceOf(Date);
    expect((r.binds.cond_0 as Date).getTime()).toBe(d.getTime());
    expect(agg(sw({ D: d })).sql).toContain('CASE WHEN "D" = :cond_0 THEN');
    expect(agg(mr({ D: d })).sql).toContain('DEFINE A AS "D" = :cond_0');
    const w = rec({ D: d });
    expect(w.sql).toContain('WHERE e."D" = :rw_cond_0');
    expect(w.binds.rw_cond_0).toBeInstanceOf(Date);
  });

  it('M-22d: an operator with no column ({ $gt: 5 }, { $and: [] }) throws TypeError (was a column named "gt" / 1=1)', () => {
    for (const x of [{ $gt: 5 }, { $gte: 1 }, { $lt: 1 }, { $lte: new Date(0) }, { $eq: "x" }, { $ne: null }, { $and: [] }, { $or: "x" }, { $and: {} }]) {
      expect(() => agg(cond(x))).toThrow(TypeError);
      expect(() => agg(cond(x))).toThrow(/names no column/);
    }
    expect(() => agg(sw({ $gt: 5 }))).toThrow(/names no column/);
    expect(() => agg(mr({ $eq: 1 }))).toThrow(/names no column/);
    expect(() => rec({ $gt: 5 })).toThrow(/names no column/);
  });

  it("M-22: behaviour lock: true, $COL keys, scalar / operator / expression conditions and empty $having build the same SQL", () => {
    const d = new Date("2026-03-02T00:00:00Z");
    expect(agg(cond(true)).sql).toBe('SELECT CASE WHEN 1=1 THEN :agg_0 ELSE :agg_1 END AS "X" FROM "T"');
    expect(agg(cond({ $A: 5 })).sql).toContain('CASE WHEN "A" = :cond_0');
    // { gt: 5 } (no $) is how a real column named gt is reached.
    expect(agg(cond({ gt: 5 })).sql).toContain('CASE WHEN "gt" = :cond_0');
    expect(agg(cond({ D: 5 })).sql).toContain('"D" = :cond_0');
    const op = agg(cond({ D: { $gt: d } }));
    expect(op.sql).toContain('"D" > :cond_0');
    expect(op.binds.cond_0).toBeInstanceOf(Date);
    expect(agg(cond({ $gt: ["$A", 1] })).sql).toBe('SELECT CASE WHEN "A" > :agg_0 THEN :agg_1 ELSE :agg_2 END AS "X" FROM "T"');
    expect(agg(cond({ $not: { A: { $gt: 1 } } })).sql).toContain('CASE WHEN NOT ("A" > :cond_0)');
    expect(agg(mr(true)).sql).toContain("DEFINE A AS 1=1");
    expect(agg([g, { $having: {} }]).sql).toBe('SELECT "R", SUM("A") AS "T" FROM "T" GROUP BY "R"');
    expect(agg([g, { $having: { t: { $gte: 2 } } }]).sql).toBe('SELECT "R", SUM("A") AS "T" FROM "T" GROUP BY "R" HAVING SUM("A") >= :having_0');
  });

  it("M-22e: { COL: { $eq: null } } / { COL: { $ne: null } } build IS NULL / IS NOT NULL with no bind (was = :cond_0 / <> :cond_0 bound to NULL: never true)", () => {
    const eq = agg(cond({ D: { $eq: null } }));
    expect(eq.sql).toBe('SELECT CASE WHEN "D" IS NULL THEN :agg_0 ELSE :agg_1 END AS "X" FROM "T"');
    expect(eq.binds).toEqual({ agg_0: 1, agg_1: 0 });
    const ne = agg(cond({ D: { $ne: null } }));
    expect(ne.sql).toBe('SELECT CASE WHEN "D" IS NOT NULL THEN :agg_0 ELSE :agg_1 END AS "X" FROM "T"');
    expect(ne.binds).toEqual({ agg_0: 1, agg_1: 0 });
    // The same shape through every caller of the condition builder.
    expect(agg(sw({ D: { $eq: null } })).sql).toContain('CASE WHEN "D" IS NULL THEN');
    expect(agg(mr({ D: { $ne: null } })).sql).toContain('DEFINE A AS "D" IS NOT NULL');
    const w = rec({ D: { $eq: null } });
    expect(w.sql).toContain('WHERE e."D" IS NULL');
    expect(Object.values(w.binds)).not.toContain(null);
    // Parity with the expression form, which already gets it right.
    expect(agg(cond({ $eq: ["$D", null] })).sql).toBe(eq.sql);
    expect(agg(cond({ $ne: ["$D", null] })).sql).toBe(ne.sql);
  });

  it("M-22f: a Buffer / Uint8Array operand in a simple condition is bound as a value (was PIPELINE_COND_SEVERAL: its byte indexes read as operators)", () => {
    const buf = Buffer.from("ab");
    const r = agg(cond({ D: buf }));
    expect(r.sql).toBe('SELECT CASE WHEN "D" = :cond_0 THEN :agg_1 ELSE :agg_2 END AS "X" FROM "T"');
    expect(r.binds.cond_0).toBeInstanceOf(Buffer);
    expect(r.binds.cond_0).toBe(buf);
    const u8 = new Uint8Array([1, 2]);
    const u = agg(cond({ D: u8 }));
    expect(u.sql).toBe('SELECT CASE WHEN "D" = :cond_0 THEN :agg_1 ELSE :agg_2 END AS "X" FROM "T"');
    expect(u.binds.cond_0).toBe(u8);
    expect(agg(sw({ D: buf })).sql).toContain('CASE WHEN "D" = :cond_0 THEN');
    expect(agg(mr({ D: buf })).sql).toContain('DEFINE A AS "D" = :cond_0');
    const w = rec({ D: buf });
    expect(w.sql).toContain('WHERE e."D" = :rw_cond_0');
    expect(w.binds.rw_cond_0).toBe(buf);
  });
});

/** Ordering operators: a comparison with NULL through any of them is never true in SQL. */
const ORDERING = ["$gt", "$gte", "$lt", "$lte"] as const;
const esc = (s: string) => s.replace(/[$.*+?^()[\]{}|\\]/g, "\\$&");
/** The refusal W8 asks for: names the operator (not a longer one: $gt is not $gte) and the quoted column, and says null. */
const nullOrder = (op: string, col: string) =>
  new RegExp(`^(?=[\\s\\S]*${esc(op)}(?![A-Za-z]))(?=[\\s\\S]*"${esc(col)}[^"]*")(?=[\\s\\S]*\\bnull\\b)`, "i");
/** Asserts f throws a TypeError whose message matches nullOrder(op, col); label names the shape on failure. */
const refusesNull = (label: string, f: () => unknown, op: string, col: string) => {
  let err: unknown;
  try {
    f();
  } catch (e) {
    err = e;
  }
  expect([label, err instanceof TypeError ? "TypeError" : `no TypeError (${err === undefined ? "built SQL" : String(err)})`]).toEqual([label, "TypeError"]);
  expect([label, (err as Error).message]).toEqual([label, expect.stringMatching(nullOrder(op, col))]);
};

describe("unit: ordering comparison with null (W8)", () => {
  it('W8a: simple form { COL: { $gt | $gte | $lt | $lte: null } } throws TypeError naming the operator and "COL" (was "COL" > :cond_0 bound to NULL: never true)', () => {
    for (const op of ORDERING) {
      refusesNull(`$cond ${op}`, () => agg(cond({ D: { [op]: null } })), op, "D");
      refusesNull(`$cond $D-key ${op}`, () => agg(cond({ $D: { [op]: null } })), op, "D");
      refusesNull(`$switch ${op}`, () => agg(sw({ D: { [op]: null } })), op, "D");
      refusesNull(`$matchRecognize ${op}`, () => agg(mr({ D: { [op]: null } })), op, "D");
      refusesNull(`recursive while ${op}`, () => rec({ D: { [op]: null } }), op, "D");
      refusesNull(`$and ${op}`, () => agg(cond({ $and: [{ A: 1 }, { D: { [op]: null } }] })), op, "D");
      refusesNull(`$not ${op}`, () => agg(cond({ $not: { D: { [op]: null } } })), op, "D");
    }
  });

  it('W8b: expression form { $gt: ["$COL", null] } / { $gt: [null, "$COL"] } throws TypeError naming the operator and "COL" (was "COL" > NULL spliced as a literal: never true)', () => {
    for (const op of ORDERING) {
      for (const [side, pair] of [["right", ["$D", null]], ["left", [null, "$D"]]] as const) {
        refusesNull(`$cond ${op} null ${side}`, () => agg(cond({ [op]: pair })), op, "D");
        refusesNull(`$switch ${op} null ${side}`, () => agg(sw({ [op]: pair })), op, "D");
        refusesNull(`$matchRecognize ${op} null ${side}`, () => agg(mr({ [op]: pair })), op, "D");
        refusesNull(`recursive while ${op} null ${side}`, () => rec({ [op]: pair }), op, "D");
        refusesNull(`$or ${op} null ${side}`, () => agg(cond({ $or: [{ A: 1 }, { [op]: pair }] })), op, "D");
      }
      // The other operand is not a column: the message says so instead of naming one.
      refusesNull(`$cond ${op} expression vs null`, () => agg(cond({ [op]: [{ $add: ["$D", 1] }, null] })), op, "an expression");
    }
  });

  it('W8c: $having { alias: { $gt | $gte | $lt | $lte: null } } throws TypeError naming the operator and the alias (was HAVING SUM("A") > :having_0 bound to NULL: no group returned)', () => {
    for (const op of ORDERING) {
      refusesNull(`$having ${op}`, () => agg([g, { $having: { t: { [op]: null } } }]), op, "t");
      refusesNull(`$having ${op} beside a valid bound`, () => agg([g, { $having: { t: { $gte: 1, [op]: null } } }]), op, "t");
    }
  });

  it('W8h: $having { alias: { $eq: null } } / { $ne: null } builds HAVING <expr> IS NULL / IS NOT NULL with no bind (was = :having_0 / <> :having_0 bound to NULL: no group returned)', () => {
    const eq = agg([g, { $having: { t: { $eq: null } } }]);
    expect(eq.sql).toBe('SELECT "R", SUM("A") AS "T" FROM "T" GROUP BY "R" HAVING SUM("A") IS NULL');
    expect(eq.binds).toEqual({});
    const ne = agg([g, { $having: { t: { $ne: null } } }]);
    expect(ne.sql).toBe('SELECT "R", SUM("A") AS "T" FROM "T" GROUP BY "R" HAVING SUM("A") IS NOT NULL');
    expect(ne.binds).toEqual({});
    // Beside a valid bound, and on a column that is not an alias.
    const both = agg([g, { $having: { t: { $gte: 1, $ne: null } } }]);
    expect(both.sql).toBe('SELECT "R", SUM("A") AS "T" FROM "T" GROUP BY "R" HAVING SUM("A") >= :having_0 AND SUM("A") IS NOT NULL');
    expect(both.binds).toEqual({ having_0: 1 });
    expect(agg([g, { $having: { r: { $eq: null } } }]).sql).toBe('SELECT "R", SUM("A") AS "T" FROM "T" GROUP BY "R" HAVING "R" IS NULL');
  });

  it('W8i: expression form with null on the LEFT { $eq: [null, "$D"] } / { $ne: [null, "$D"] } builds "D" IS NULL / IS NOT NULL through every caller (was NULL = "D" / NULL <> "D": never true)', () => {
    for (const [op, test] of [["$eq", "IS NULL"], ["$ne", "IS NOT NULL"]] as const) {
      const left = { [op]: [null, "$D"] };
      // Same SQL as null on the right (M-22e), which already gets it right.
      expect(agg(cond(left)).sql).toBe(`SELECT CASE WHEN "D" ${test} THEN :agg_0 ELSE :agg_1 END AS "X" FROM "T"`);
      expect(agg(cond(left)).sql).toBe(agg(cond({ [op]: ["$D", null] })).sql);
      expect(agg(sw(left)).sql).toBe(`SELECT CASE WHEN "D" ${test} THEN :agg_0 ELSE :agg_1 END AS "X" FROM "T"`);
      expect(agg(mr(left)).sql).toBe(`SELECT * FROM "T" MATCH_RECOGNIZE (ORDER BY "D" ASC ONE ROW PER MATCH AFTER MATCH SKIP PAST LAST ROW PATTERN (A) DEFINE A AS "D" ${test})`);
      const w = rec(left);
      expect(w.sql).toContain(`WHERE e."D" ${test}`);
      expect(w.sql).not.toContain("NULL =");
      expect(w.sql).not.toContain("NULL <>");
      expect(w.binds).toEqual({});
    }
  });

  it("W8: behaviour lock: $eq / $ne null stay IS [NOT] NULL; a non-null ordering operand still binds", () => {
    expect(agg(cond({ D: { $eq: null } })).sql).toContain('CASE WHEN "D" IS NULL THEN');
    expect(agg(cond({ D: { $ne: null } })).sql).toContain('CASE WHEN "D" IS NOT NULL THEN');
    expect(agg(cond({ $eq: ["$D", null] })).sql).toContain('CASE WHEN "D" IS NULL THEN');
    expect(agg(cond({ $ne: ["$D", null] })).sql).toContain('CASE WHEN "D" IS NOT NULL THEN');
    for (const op of ORDERING) {
      const r = agg(cond({ D: { [op]: 0 } }));
      expect(r.sql).toMatch(/CASE WHEN "D" [<>]=? :cond_0 THEN/);
      expect(r.binds.cond_0).toBe(0);
      expect(agg(cond({ [op]: ["$D", 0] })).sql).toMatch(/CASE WHEN "D" [<>]=? :agg_0 THEN/);
      expect(agg(cond({ [op]: ["$D", "$E"] })).sql).toMatch(/CASE WHEN "D" [<>]=? "E" THEN/);
      expect(agg([g, { $having: { t: { [op]: 0 } } }]).binds.having_0).toBe(0);
    }
  });
});

describe("unit: $merge column names", () => {
  it("$merge updates columns named like Object.prototype members (constructor, toString)", () => {
    expect(agg([{ $merge: { into: "D", on: { ID: "ID" }, fields: ["ID", "constructor", "toString"] } }]).sql).toBe(
      'MERGE INTO "D" tgt USING (SELECT * FROM "T") src ON (tgt."ID" = src."ID") WHEN MATCHED THEN UPDATE SET tgt."constructor" = src."constructor", tgt."toString" = src."toString" WHEN NOT MATCHED THEN INSERT ("ID", "constructor", "toString") VALUES (src."ID", src."constructor", src."toString")',
    );
    expect(agg([{ $merge: { into: "D", on: { ID: "ID" }, fields: ["ID", "constructor"], whenNotMatched: "discard" } }]).sql).toBe(
      'MERGE INTO "D" tgt USING (SELECT * FROM "T") src ON (tgt."ID" = src."ID") WHEN MATCHED THEN UPDATE SET tgt."constructor" = src."constructor"',
    );
  });

  it('$merge refuses an on list (it built tgt."0" = src."ID")', () => {
    expect(() => agg([{ $merge: { into: "D", on: ["ID"], fields: ["ID", "X"] } }])).toThrow(/on must map/);
  });
});
