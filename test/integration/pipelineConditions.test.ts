/**
 * INTEGRATION — pipeline conditions (M-22) and $merge column names against a
 * live Oracle schema. Each DEFECT test shows the wrong rows Oracle returns today.
 *
 * Tests named "SECURITY:" / "DEFECT:" assert the behaviour the library SHOULD
 * have; they fail today and are listed in the run report as open defects.
 */
import { describe, it, expect, beforeAll, afterAll } from "bun:test";
import { schema, coll, createUsers, dropIfExists, rawExec } from "../helpers/db";

const U = "MIRA_PC_USERS";
const EV = "MIRA_PC_EVENTS";
const MS = "MIRA_PC_MSRC";
const MD = "MIRA_PC_MDST";

beforeAll(async () => {
  await dropIfExists(MD, MS, EV, U);
  await createUsers(U);
  await schema.createTable(EV, { ID: { type: "NUMBER", primaryKey: true }, AT: { type: "TIMESTAMP" } });
  await coll(EV).insertMany(
    [1, 2, 3].map((i) => ({ ID: i, AT: new Date(Date.UTC(2026, 2, i)) })),
    { returning: [] },
  );
  // Raw DDL: the column names must stay exact-case lower-case.
  for (const t of [MS, MD]) await rawExec(`CREATE TABLE "${t}" ("ID" NUMBER PRIMARY KEY, "constructor" NUMBER, "toString" NUMBER)`);
  await rawExec('INSERT INTO "MIRA_PC_MSRC" VALUES (1, 10, 20)');
  await rawExec('INSERT INTO "MIRA_PC_MDST" VALUES (1, 1, 2)');
});

afterAll(async () => {
  await dropIfExists(MD, MS, EV, U);
});

/** Rows on success, the error on a build throw or an Oracle rejection. */
const outcome = async (t: string, p: unknown[]): Promise<{ rows?: unknown[]; error?: Error }> => {
  try {
    return { rows: await coll(t).aggregate(p as never) };
  } catch (e) {
    return { error: e as Error };
  }
};

describe("integration: pipeline conditions that returned every row (M-22)", () => {
  it('DEFECT: M-22a/d: a $cond.if that is not a condition is refused (Oracle took "then" for every row)', async () => {
    for (const x of ["$STATUS", "active", {}, false, { $and: [] }]) {
      const o = await outcome(U, [{ $group: { _id: null, N: { $sum: { $cond: { if: x, then: 1, else: 0 } } } } }]);
      expect(o.rows).toBeUndefined();
      expect(o.error).toBeInstanceOf(TypeError);
    }
  });

  it("DEFECT: M-22b: a scalar $having is refused (Oracle returned every group)", async () => {
    const o = await outcome(U, [{ $group: { _id: "$CITY", N: { $count: "*" } } }, { $having: { N: 3 } }]);
    expect(o.rows).toBeUndefined();
    expect(o.error).toBeInstanceOf(TypeError);
    // The correct rewrite: Manila and Cebu have 3 users each.
    const rows = await coll(U).aggregate([{ $group: { _id: "$CITY", N: { $count: "*" } } }, { $having: { N: { $eq: 3 } } }] as never);
    expect(rows).toHaveLength(2);
  });

  it("DEFECT: M-22c: a Date operand in $cond matches only the row with that timestamp", async () => {
    const rows = await coll(EV).aggregate([
      { $project: { ID: 1, HIT: { $cond: { if: { AT: new Date(Date.UTC(2026, 2, 2)) }, then: 1, else: 0 } } } },
      { $sort: { ID: 1 } },
    ] as never);
    expect(rows.map((r) => Number((r as Record<string, unknown>).HIT))).toEqual([0, 1, 0]);
  });
});

describe("integration: $merge column names", () => {
  it('DEFECT: $merge updates a matched row\'s "constructor" and "toString" columns', async () => {
    await coll(MS).aggregate([{ $merge: { into: MD, on: { ID: "ID" }, fields: ["ID", "constructor", "toString"] } }] as never);
    const r = await rawExec<{ C: number; S: number }>('SELECT "constructor" AS C, "toString" AS S FROM "MIRA_PC_MDST" WHERE "ID" = 1');
    expect(r.rows?.[0]).toEqual({ C: 10, S: 20 });
  });
});
