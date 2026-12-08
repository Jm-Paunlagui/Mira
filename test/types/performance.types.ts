/**
 * TYPE TESTS for createPerformance (Mira 4.0). Checked by `bun run typecheck`, never run.
 */
import { createPerformance, defineTable, t, type ExplainPlanRow, type MaterializedViewOptions, type MiraPerformance } from "../../src";
import { db } from "./_db";

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
const assert = <T extends true>(_ok?: T) => {};

const Emp = defineTable("EMP", { ID: t.id(), NAME: t.text(50), SALARY: t.number() });
const emp = Emp.on(db);

async function usage() {
  const perf = createPerformance(db);
  assert<Equal<typeof perf, MiraPerformance>>();

  const query = emp.find({ NAME: "x" });
  const plan = await perf.explainPlan(query);
  assert<Equal<typeof plan, ExplainPlanRow[]>>();
  assert<Equal<(typeof plan)[number]["PLAN_TABLE_OUTPUT"], string | null>>();
  await perf.explainPlan(query.untyped);
  await perf.explainPlan(emp.find().sort({ ID: 1 }).limit(5));
  await perf.explainPlan('SELECT * FROM "EMP"');
  // @ts-expect-error a query or SQL text
  await perf.explainPlan(42);

  const options: MaterializedViewOptions = { refreshMode: "complete", refreshOn: "demand" };
  await perf.createMaterializedView("EMP_MV", emp.find().project({ ID: 1, NAME: 1 }), options);
  // @ts-expect-error not a refresh mode
  await perf.createMaterializedView("EMP_MV", query, { refreshMode: "sometimes" });
  // @ts-expect-error no such method
  await perf.vacuum("EMP");
}
void usage;

// ── 3.x casts still compile (MiraPerformance is a type alias, not an interface) ──
const byName = createPerformance(db) as Record<string, (...a: unknown[]) => Promise<unknown>>;
const shaped = createPerformance(db) as {
  explainPlan: (q: unknown) => Promise<Record<string, unknown>[]>;
  analyze: (t: string) => Promise<void>;
  createMaterializedView: (n: string, q: unknown, o?: Record<string, unknown>) => Promise<{ acknowledged: boolean }>;
  refreshMaterializedView: (n: string, m?: string) => Promise<void>;
  dropMaterializedView: (n: string) => Promise<{ acknowledged: boolean }>;
};
const record: Record<string, unknown> = createPerformance(db);
void [byName, shaped, record];
