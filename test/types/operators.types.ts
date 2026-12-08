/**
 * TYPE TESTS for the typed operators changed in Mira 4.0 ($rename, ANY / ALL, field-level $not). Checked by `bun run typecheck`, never run.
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

// ── field-level $not refuses what _fieldNot throws on ───────────────────────
// @ts-expect-error a number: write { SALARY: { $ne: 5 } }
void emp.find({ SALARY: { $not: 5 } });
// @ts-expect-error a string
void emp.find({ NAME: { $not: "x" } });
// @ts-expect-error null
void emp.find({ SALARY: { $not: null } });
// @ts-expect-error a list: write { SALARY: { $nin: [...] } }
void emp.find({ SALARY: { $not: [] } });
// @ts-expect-error an empty object has no condition
void emp.find({ SALARY: { $not: {} } });
// @ts-expect-error $options alone has no condition
void emp.find({ NAME: { $not: { $options: "i" } } });
// @ts-expect-error a RegExp: write { $not: { $regex: "^J" } }
void emp.find({ NAME: { $not: /^J/ } });
// @ts-expect-error nested: the inner operand is checked too
void emp.find({ SALARY: { $not: { $not: 5 } } });
void emp.find({ SALARY: { $not: { $not: { $gt: 1 } } } });

// ── a column takes its own value type, not any primitive ────────────────────
// @ts-expect-error SALARY is a number
void emp.find({ SALARY: "abc" });
// @ts-expect-error NAME is a string
void emp.find({ NAME: 5 });
// @ts-expect-error SALARY is a number
void emp.find({ SALARY: true });
// @ts-expect-error a list: write { SALARY: { $in: [1, 2] } }
void emp.find({ SALARY: [1, 2] });
void emp.find({ SALARY: 5, NAME: "x" });
