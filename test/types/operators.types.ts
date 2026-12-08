/**
 * TYPE TESTS for the typed operators changed in Mira 4.0 ($rename, ANY / ALL). Checked by `bun run typecheck`, never run.
 */
import { defineTable, t, type AnyAllSubquery, type Update } from "../../src";
import { db } from "./_db";

const Emp = defineTable("EMP", { ID: t.id(), NAME: t.text(50), SALARY: t.number() });
const emp = Emp.on(db);

// ── $rename is not offered: parseUpdate always throws on it ─────────────────
// @ts-expect-error Oracle renames columns with DDL (schema.alterTable)
void emp.updateOne({ ID: 1 }, { $rename: { NAME: "FULL_NAME" } });
// @ts-expect-error the Update type has no $rename
const rename: Update<typeof Emp.$insert, typeof Emp.$row> = { $rename: { NAME: "X" } };
void rename;
void emp.updateOne({ ID: 1 }, { $set: { NAME: "FULL_NAME" } });

// ── $gtAny … $lteAll take { collection, field }, not a list of values ───────
// @ts-expect-error a list of values: use $in, or compare with its smallest / largest value
void emp.find({ SALARY: { $gtAny: [100, 200] } });
// @ts-expect-error a list of values
void emp.find({ SALARY: { $lteAll: [3] } });
// @ts-expect-error the subquery has no WHERE
void emp.find({ SALARY: { $gtAll: { collection: "BONUS", field: "AMT", where: { DEPT: "X" } } } });
// @ts-expect-error field is required
void emp.find({ SALARY: { $gtAll: { collection: "BONUS" } } });

void emp.find({ SALARY: { $gtAny: { collection: "BONUS", field: "AMT" } } });
void emp.find({ SALARY: { $not: { $lteAll: { collection: "BONUS", field: "AMT" } } } });
const spec: AnyAllSubquery = { collection: "ALIASES", field: "NAME" };
void emp.find({ NAME: { $gteAny: spec, $ltAll: spec } });

// ── field-level $not takes operators ────────────────────────────────────────
void emp.find({ SALARY: { $not: { $gt: 1, $lt: 9 } } });
void emp.find({ NAME: { $not: { $regex: "^J", $options: "i" } } });
