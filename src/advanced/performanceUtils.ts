

/**
 * ============================================================================
 * performanceUtils.js — Oracle Performance & Materialized View Utilities
 * ============================================================================
 *
 * WHAT THIS FILE DOES:
 *   Provides tools for analyzing and optimizing Oracle queries:
 *
 *   explainPlan()               — Show the execution plan for a query
 *   analyze()                   — Gather table statistics (DBMS_STATS)
 *   createMaterializedView()    — Create a materialized view from a query
 *   refreshMaterializedView()   — Refresh a materialized view
 *   dropMaterializedView()      — Drop a materialized view
 *
 * USAGE:
 *   const { createPerformance } = require("./performanceUtils");
 *   const perf = createPerformance(db);
 *
 *   // See how Oracle will execute a query
 *   const plan = await perf.explainPlan(users.find({ status: "active" }));
 *
 *   // Gather fresh statistics for the optimizer
 *   await perf.analyze("users");
 *
 *   // Create a materialized view for a complex report
 *   await perf.createMaterializedView("active_users_mv",
 *     users.find({ status: "active" }).project({ id: 1, name: 1 }),
 *     { refreshMode: "fast", refreshOn: "commit" }
 *   );
 *
 * PRIVILEGE HANDLING:
 *   All methods detect Oracle privilege errors (ORA-01031, ORA-00942, etc.)
 *   and throw descriptive error messages explaining what privilege is needed.
 * ============================================================================
 */

import type { DbConnection } from "../driver/db";
import type { QueryBuilder } from "../core/QueryBuilder";
import type { TypedQuery } from "../typed/table";
import { quoteIdentifier, inlineBinds } from "../shared/utils";
import { oracleMongoWrapperMessages as MSG } from "../shared/messages";

/**
 * Oracle error codes that indicate missing privileges or inaccessible objects.
 */
const PRIVILEGE_ERROR_CODES = [1031, 942, 1039, 1219, 12003];

/**
 * Wrap an Oracle error with a helpful privilege message.
 * Detects common privilege-related ORA errors and re-throws with
 * a message explaining what privilege the user needs.
 *
 * @param {string} method - Method name for context
 * @param {Error} err - Original Oracle error
 * @param {string} sql - SQL that was attempted
 * @param {string} requiredPrivilege - Description of the required privilege
 */
function _wrapPrivilegeError(method: string, err: Error & { errorNum?: number; code?: string }, sql: string, requiredPrivilege: string) {
  const code = err.errorNum || err.code;
  if (typeof code === "number" && PRIVILEGE_ERROR_CODES.includes(code)) {
    throw new Error(
      MSG.INSUFFICIENT_PRIVILEGES(method, requiredPrivilege, err, sql),
    );
  }
  throw new Error(MSG.wrapError(method, err, sql));
}

/** SQL text, a query, or a typed-table query. */
type PerfQuery = QueryBuilder | TypedQuery<unknown, unknown, unknown> | string;

/** One line of an execution plan, as DBMS_XPLAN.DISPLAY returns it. */
export type ExplainPlanRow = { PLAN_TABLE_OUTPUT: string | null };

/** Options of createMaterializedView(). */
export type MaterializedViewOptions = {
  refreshMode?: "fast" | "complete" | "force";
  refreshOn?: "commit" | "demand";
  buildMode?: "immediate" | "deferred";
  orReplace?: boolean;
};

/**
 * What createPerformance() returns. A type alias on purpose: an interface has no
 * implicit index signature, so 3.x casts to Record<string, …> would stop compiling.
 */
export type MiraPerformance = {
  explainPlan(queryBuilderOrSQL: PerfQuery): Promise<ExplainPlanRow[]>;
  analyze(tableName: string): Promise<void>;
  createMaterializedView(name: string, queryBuilderOrSQL: PerfQuery, options?: MaterializedViewOptions): Promise<{ acknowledged: boolean }>;
  refreshMaterializedView(name: string, mode?: string): Promise<void>;
  dropMaterializedView(name: string): Promise<{ acknowledged: boolean }>;
};

/**
 * Create a performance utility instance bound to a database connection.
 *
 * @param {Object} db - db handle from mira.db()
 * @returns {MiraPerformance} Object with: explainPlan(), analyze(),
 *   createMaterializedView(), refreshMaterializedView(), dropMaterializedView()
 *
 * @example
 *   const perf = createPerformance(db);
 *   const plan = await perf.explainPlan(users.find({ active: true }));
 *   console.log(plan.map((r) => r.PLAN_TABLE_OUTPUT).join("\n"));
 *
 * @example
 *   // A typed-table query is passed as it is.
 *   await perf.explainPlan(Emp.on(db).find({ SALARY: { $gt: 1000 } }));
 */
function createPerformance(db: Record<string, any>): MiraPerformance {
  return {
    /**
     * Get the execution plan for a query.
     * @param {QueryBuilder|TypedQuery|string} queryBuilderOrSQL
     * @returns {Promise<ExplainPlanRow[]>}
     */
    async explainPlan(queryBuilderOrSQL: PerfQuery): Promise<ExplainPlanRow[]> {
      return db.withConnection(async (conn: DbConnection) => {
        let sql;
        let binds: Record<string, unknown> = {};

        if (typeof queryBuilderOrSQL === "string") {
          sql = queryBuilderOrSQL;
        } else if (
          queryBuilderOrSQL &&
          // A TypedQuery is this QueryBuilder (typed/table.ts); the cast only drops the typed view.
          typeof (queryBuilderOrSQL as QueryBuilder)._buildSQL === "function"
        ) {
          const built = (queryBuilderOrSQL as QueryBuilder)._buildSQL();
          sql = built.sql;
          binds = built.binds;
        } else {
          throw new Error(MSG.PERF_EXPLAIN_PLAN_INVALID_INPUT);
        }

        // EXPLAIN PLAN FOR ...
        const explainSql = `EXPLAIN PLAN FOR ${sql}`;
        try {
          // EXPLAIN PLAN never evaluates bind values, and the two driver modes
          // disagree about them: Thin refuses unbound placeholders (NJS-098),
          // Thick (OCI) refuses bound values (ORA-01036). Bind only in Thin.
          const isThick = Boolean(db.oracledb?.oracleClientVersion);
          await conn.execute(explainSql, isThick ? {} : binds, { autoCommit: true });

          // Retrieve the plan
          const planResult = await conn.execute(
            `SELECT * FROM TABLE(DBMS_XPLAN.DISPLAY('PLAN_TABLE', NULL, 'ALL'))`,
            {},
            {
              outFormat: db.oracledb.OUT_FORMAT_OBJECT,
              autoCommit: true,
            },
          );
          return planResult.rows || [];
        } catch (err) {
          _wrapPrivilegeError(
            "performance.explainPlan",
            err,
            explainSql,
            MSG.PRIV_PLAN_TABLE,
          );
        }
      });
    },

    /**
     * Gather table statistics.
     * @param {string} tableName
     * @returns {Promise<void>}
     */
    async analyze(tableName: string): Promise<void> {
      return db.withConnection(async (conn: DbConnection) => {
        const sql = `BEGIN DBMS_STATS.GATHER_TABLE_STATS(USER, UPPER(:tbl), CASCADE => TRUE); END;`;
        try {
          await conn.execute(sql, { tbl: tableName }, { autoCommit: true });
        } catch (err) {
          _wrapPrivilegeError(
            "performance.analyze",
            err,
            sql,
            MSG.PRIV_DBMS_STATS,
          );
        }
      });
    },

    /**
     * Create a materialized view.
     * @param {string} name
     * @param {QueryBuilder|TypedQuery|string} queryBuilderOrSQL
     * @param {MaterializedViewOptions} [options] - refreshMode, refreshOn, buildMode, orReplace
     * @returns {Promise<{ acknowledged: boolean }>}
     */
    async createMaterializedView(name: string, queryBuilderOrSQL: PerfQuery, options: MaterializedViewOptions = {}): Promise<{ acknowledged: boolean; }> {
      return db.withConnection(async (conn: DbConnection) => {
        let selectSql;

        if (typeof queryBuilderOrSQL === "string") {
          selectSql = queryBuilderOrSQL;
        } else if (
          queryBuilderOrSQL &&
          // A TypedQuery is this QueryBuilder (typed/table.ts); the cast only drops the typed view.
          typeof (queryBuilderOrSQL as QueryBuilder)._buildSQL === "function"
        ) {
          // DDL cannot take bind values: the filter values become literals.
          const built = (queryBuilderOrSQL as QueryBuilder)._buildSQL();
          selectSql = inlineBinds(built.sql, built.binds, "performance.createMaterializedView");
        } else {
          throw new Error(MSG.PERF_CREATE_MVIEW_INVALID_INPUT);
        }

        const {
          refreshMode = "force",
          refreshOn = "demand",
          buildMode = "immediate",
          orReplace = false,
        } = options;

        const refreshModeClause =
          {
            fast: "FAST",
            complete: "COMPLETE",
            force: "FORCE",
          }[refreshMode] || "FORCE";

        const refreshOnClause =
          {
            commit: "ON COMMIT",
            demand: "ON DEMAND",
          }[refreshOn] || "ON DEMAND";

        const buildModeClause =
          {
            immediate: "BUILD IMMEDIATE",
            deferred: "BUILD DEFERRED",
          }[buildMode] || "BUILD IMMEDIATE";

        // Oracle does not support CREATE OR REPLACE for materialized views.
        // If orReplace, drop existing MV first (ignore error if not exists).
        if (orReplace) {
          try {
            await conn.execute(
              `DROP MATERIALIZED VIEW ${quoteIdentifier(name)}`,
              [],
              { autoCommit: true },
            );
          } catch (_) {
            // Ignore — MV may not exist
          }
        }

        const sql = `CREATE MATERIALIZED VIEW ${quoteIdentifier(name)} ${buildModeClause} REFRESH ${refreshModeClause} ${refreshOnClause} AS ${selectSql}`;

        try {
          await conn.execute(sql, {}, { autoCommit: true });
          return { acknowledged: true };
        } catch (err) {
          _wrapPrivilegeError(
            "performance.createMaterializedView",
            err,
            sql,
            MSG.PRIV_CREATE_MVIEW,
          );
        }
      });
    },

    /**
     * Refresh a materialized view.
     * @param {string} name
     * @param {string} [mode='complete'] - 'fast' | 'complete' | 'force'
     * @returns {Promise<void>}
     */
    async refreshMaterializedView(name: string, mode: string = "complete"): Promise<void> {
      return db.withConnection(async (conn: DbConnection) => {
        const modeChar = { fast: "F", complete: "C", force: "?" }[mode] || "C";
        const sql = `BEGIN DBMS_MVIEW.REFRESH(:mvName, :mvMode); END;`;
        try {
          await conn.execute(
            sql,
            { mvName: name.toUpperCase(), mvMode: modeChar },
            { autoCommit: true },
          );
        } catch (err) {
          _wrapPrivilegeError(
            "performance.refreshMaterializedView",
            err,
            sql,
            MSG.PRIV_REFRESH_MVIEW,
          );
        }
      });
    },

    /**
     * Drop a materialized view.
     * @param {string} name
     * @returns {Promise<{ acknowledged: boolean }>}
     */
    async dropMaterializedView(name: string): Promise<{ acknowledged: boolean; }> {
      return db.withConnection(async (conn: DbConnection) => {
        const sql = `DROP MATERIALIZED VIEW ${quoteIdentifier(name)}`;
        try {
          await conn.execute(sql, {}, { autoCommit: true });
          return { acknowledged: true };
        } catch (err) {
          _wrapPrivilegeError(
            "performance.dropMaterializedView",
            err,
            sql,
            MSG.PRIV_DROP_MVIEW,
          );
        }
      });
    },
  };
}

export { createPerformance };
