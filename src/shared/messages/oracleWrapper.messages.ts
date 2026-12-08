

/**
 * @fileoverview Oracle-Mongo-Wrapper parser/schema validation messages.
 * `wrapError` is thrown as `new Error(...)` at all 45 call sites across the
 * wrapper (never a logger call itself) and reaches `error.log` only via
 * `ErrorHandlerMiddleware:32-46`'s generic `logger.error(err.message, ...)`;
 * it is never sent to clients. Bind VALUES are redacted before they ever
 * reach that string (CWE-532 — insertion of sensitive information into a
 * log file) — see `describeBinds` below.
 */

/**
 * Cap on the number of bind entries individually described in a
 * `wrapError` message. This is the only length bound on the `Binds:`
 * segment — `LOG_MAX_SAFESTR_LENGTH` does NOT apply here: `logger.js:358`
 * short-circuits truncation for string values (`if (typeof value ===
 * "string") return value;`), and `wrapError`'s output is the log
 * **message**, not a meta object value.
 * @type {number}
 */
const MAX_DESCRIBED_BINDS: number = 40;

/**
 * Describes a single bind value's *shape* — never its content. Kept
 * information (type, length, array/buffer size, bind direction) is exactly
 * what diagnoses the Oracle errors this wrapper throws for: ORA-01008 (not
 * all variables bound — arity), ORA-01722 (invalid number — type),
 * ORA-12899 (value too large for column — length). The value itself is
 * never diagnostic and is exactly what must never reach a log file.
 *
 * ⚠ Recursion is capped at one level (`depth > 0` short-circuits to
 * `"<object>"`) so this stays provably bounded in a logging path — it must
 * never be able to walk an attacker- or data-shaped object indefinitely.
 *
 * @param {*} v - The raw bind value (primitive, Buffer, Date, array, or a
 *   node-oracledb `{ val, dir, type }` bind descriptor).
 * @param {number} [depth=0] - Recursion depth guard.
 * @returns {string} A value-free shape description, e.g. `<string:11>`.
 */
/** The message of a thrown value (anything can be thrown; non-objects have none). */
const messageOf = (err: unknown): unknown =>
  err !== null && typeof err === "object" && "message" in err ? err.message : undefined;

function describeBindValue(v: unknown, depth: number = 0): string {
  if (v === null) return "<null>";
  if (v === undefined) return "<undefined>";
  if (Buffer.isBuffer(v)) return `<buffer:${v.length}>`;
  if (v instanceof Date) return "<date>";
  if (Array.isArray(v)) return `<array:${v.length}>`;
  if (typeof v === "string") return `<string:${v.length}>`;
  if (typeof v === "number") return "<number>";
  if (typeof v === "boolean") return "<boolean>";
  if (typeof v === "object") {
    if (depth > 0) return "<object>";
    if (v !== null && ("val" in v || "dir" in v)) {
      const bind = v as { dir?: unknown; val?: unknown }; // an oracledb bind definition object
      return `<bind dir:${bind.dir ?? "IN"} ${describeBindValue(bind.val, depth + 1)}>`;
    }
    return "<object>";
  }
  return "<object>";
}

/**
 * Describes an entire `binds` argument (object or array form accepted by
 * the wrapper's execute calls) as a value-free, length-bounded summary
 * suitable for `error.log`. Never includes a bind's actual value.
 *
 * @param {object|Array|null|undefined} binds - Named binds object or
 *   positional binds array.
 * @returns {string} e.g. `"3 bind(s): where_GID=<string:11>, where_CUTOFF_ID=<number>"`,
 *   `"0 bind(s)"`, or `"<none>"`.
 */
function describeBinds(binds: unknown): string {
  if (binds === null || typeof binds !== "object") return "<none>";

  const entries = Array.isArray(binds)
    ? binds.map((v, i) => [String(i), v])
    : Object.entries(binds);

  if (entries.length === 0) return "0 bind(s)";

  const shown = entries
    .slice(0, MAX_DESCRIBED_BINDS)
    .map(([name, v]) => `${name}=${describeBindValue(v)}`)
    .join(", ");

  const remaining = entries.length - MAX_DESCRIBED_BINDS;
  const suffix = remaining > 0 ? `, …+${remaining} more` : "";

  return `${entries.length} bind(s): ${shown}${suffix}`;
}

const oracleMongoWrapperMessages = {
  // ── Error formatter ──────────────────────────────────────────────────────
  wrapError: (scope: unknown, err: unknown, sql: unknown, binds?: unknown) =>
    `[${scope}] ${messageOf(err)}\nSQL: ${sql}${binds !== undefined ? `\nBinds: ${describeBinds(binds)}` : ""}`,

  // ── Privilege / DCL ──────────────────────────────────────────────────────
  INSUFFICIENT_PRIVILEGES: (scope: unknown, requiredPrivilege: unknown, err: unknown, sql: unknown) =>
    `[${scope}] Insufficient privileges. ${requiredPrivilege}\nOriginal: ${messageOf(err)}\nSQL: ${sql}`,
  DCL_GRANT_INSUFFICIENT: (err: unknown, sql: unknown) =>
    `[OracleDCL.grant] Insufficient privileges to GRANT. Requires GRANT OPTION or DBA role.\nOriginal: ${messageOf(err)}\nSQL: ${sql}`,
  DCL_REVOKE_INSUFFICIENT: (err: unknown, sql: unknown) =>
    `[OracleDCL.revoke] Insufficient privileges to REVOKE. Requires GRANT OPTION or DBA role.\nOriginal: ${messageOf(err)}\nSQL: ${sql}`,

  // ── Privilege requirement descriptions ───────────────────────────────────
  PRIV_PLAN_TABLE: "Requires SELECT on PLAN_TABLE and EXECUTE on DBMS_XPLAN.",
  PRIV_DBMS_STATS:
    "Requires EXECUTE on DBMS_STATS (typically granted via DBA role or explicit GRANT).",
  PRIV_CREATE_MVIEW: "Requires CREATE MATERIALIZED VIEW privilege.",
  PRIV_REFRESH_MVIEW: "Requires EXECUTE on DBMS_MVIEW.",
  PRIV_DROP_MVIEW: "Requires DROP MATERIALIZED VIEW privilege.",

  // ── Validation messages ──────────────────────────────────────────────────
  CREATEDB_INVALID_CONNECTION_NAME:
    "createDb: connectionName must be a non-empty string",
  MERGE_BINDS_KEY_COLLISION: (key: unknown) =>
    `Bind key collision: "${key}" exists in both bind objects.`,
  FILTER_UNSUPPORTED_OPERATOR: (op: unknown) =>
    `[filterParser] Unsupported operator: ${JSON.stringify(String(op).slice(0, 64))}`,
  UPDATE_EMPTY: "[updateParser] Update object must not be empty.",
  UPDATE_RENAME_NOT_SUPPORTED:
    "[updateParser] $rename is not supported. Use ALTER TABLE to rename columns.",
  UPDATE_UNSUPPORTED_OPERATOR: (op: unknown) =>
    `[updateParser] Unsupported update operator: ${op}`,
  UPDATE_CURRENT_DATE_INVALID: (field: unknown) =>
    `[updateParser] $currentDate.${field} must be true, { $type: "date" } or { $type: "timestamp" }.`,
  FOR_UPDATE_INVALID_MODE: (mode: unknown) =>
    `[QueryBuilder.forUpdate] Invalid lock mode: ${typeof mode === "string" ? `"${mode}"` : typeof mode}. Use true, "nowait", "skip locked" or { of?: string[], wait?: number, nowait?: boolean, skipLocked?: boolean }.`,
  QUERY_BUILDER_CHAIN_AFTER_TERMINAL:
    "Cannot chain after terminal method has been called.",
  INSERT_MANY_EMPTY:
    "[OracleCollection.insertMany] Documents array must not be empty.",
  INSERT_MANY_RETURNING_WITH_BATCH_ERRORS:
    "[OracleCollection.insertMany] options.returning and options.batchErrors are mutually exclusive — pass returning: [] when batchErrors is enabled.",
  BULK_UPDATE_EMPTY:
    "[OracleCollection.bulkUpdateByKeys] Rows array must not be empty.",
  BULK_UPDATE_KEYS_REQUIRED:
    "[OracleCollection.bulkUpdateByKeys] options.keys must be a non-empty array of key column names.",
  BULK_UPDATE_NO_SET_COLUMNS:
    "[OracleCollection.bulkUpdateByKeys] Rows must contain at least one non-key column to update.",
  BULK_WRITE_EMPTY:
    "[OracleCollection.bulkWrite] Operations must be a non-empty array.",
  BULK_WRITE_UNKNOWN_OP: (keys: unknown) =>
    `[OracleCollection.bulkWrite] Unknown operation type: ${JSON.stringify(keys)}`,
  SCHEMA_ALTER_TABLE_UNKNOWN_OP: "[OracleSchema.alterTable] Unknown operation.",
  SCHEMA_CREATE_VIEW_INVALID_INPUT:
    "[OracleSchema.createView] Expected a QueryBuilder or SQL string.",
  PERF_EXPLAIN_PLAN_INVALID_INPUT:
    "[performance.explainPlan] Expected a QueryBuilder or SQL string.",
  PERF_CREATE_MVIEW_INVALID_INPUT:
    "[performance.createMaterializedView] Expected a QueryBuilder or SQL string.",
  SET_OP_COLUMN_COUNT_MISMATCH:
    "[SetResultBuilder] Column counts differ between queries",
  COLLECTION_INVALID_TABLE_NAME: (name: unknown) =>
    `[OracleCollection] tableName must be a non-empty string, got ${JSON.stringify(name)?.slice(0, 40) ?? typeof name}.`,
  INVALID_ROW_COUNT: (scope: unknown, what: unknown, value: unknown) =>
    `[${scope}] ${what} must be a non-negative integer, got ${typeof value === "number" ? value : (JSON.stringify(value)?.slice(0, 40) ?? typeof value)}.`,
  PIPELINE_UNKNOWN_STAGE: (stage: unknown) =>
    `[aggregatePipeline] Unsupported stage: ${String(stage)}.`,
  CTE_SET_UNKNOWN_COLUMN: (col: unknown, table: unknown) =>
    `[withRecursiveCTE] set.${String(col)}: ${String(table)} has no such column (set can only compute the anchor table's columns).`,
  CTE_ANCHOR_INCLUDE: (t: unknown) =>
    `[withRecursiveCTE] The anchor query on ${String(t).slice(0, 40)} uses include(): its JSON column has no value on the recursive levels. Remove include() from the anchor and fetch the relation for the returned rows with a second query.`,
  CTE_ANCHOR_COMPUTED: (key: unknown) =>
    `[withRecursiveCTE] anchor project().${JSON.stringify(String(key).slice(0, 40))}: a recursive CTE can only carry table columns (value 1); a computed column has no value on the recursive levels. Compute it with .aggregate() on the result.`,
  CTE_PROJECT_UNKNOWN_COLUMN: (col: unknown, t: unknown) =>
    `[withRecursiveCTE] anchor project().${JSON.stringify(String(col).slice(0, 40))}: ${String(t).slice(0, 40)} has no such column (names are matched exactly as USER_TAB_COLUMNS stores them, usually upper case).`,
  CTE_ANCHOR_NOTHING_CARRIED: (t: unknown) =>
    `[withRecursiveCTE] The anchor's projection leaves no table column to carry: its exclusion removes every column of ${JSON.stringify(String(t).slice(0, 40))}. Keep at least one column (drop it from the exclusion, or project the columns you want with value 1).`,
  CTE_JOIN_NOT_PROJECTED: (col: unknown, cols: string[]) =>
    `[withRecursiveCTE] joinOn uses the parent's ${JSON.stringify(String(col).slice(0, 40))}, which is not among the anchor's projected columns (${cols.join(", ")}). Add it to project().`,
  CTE_SET_NOT_PROJECTED: (col: unknown) =>
    `[withRecursiveCTE] set.${JSON.stringify(String(col).slice(0, 40))}: the anchor's project() leaves this column out. Add it to project().`,
  CTE_PRIOR_NOT_PROJECTED: (col: unknown, cols: string[]) =>
    `[withRecursiveCTE] $prior.${JSON.stringify(String(col).slice(0, 40))}: the parent row carries only the anchor's columns (${cols.join(", ")}) and LVL. Add it to project() (or drop it from the exclusion).`,
  CTE_SORT_NOT_PROJECTED: (col: unknown, cols: string[]) =>
    `[withRecursiveCTE] sort ${JSON.stringify(String(col).slice(0, 40))}: the CTE carries only the anchor's columns (${cols.join(", ")}) and LVL. Add it to project() (or drop it from the exclusion).`,
  CTE_FREE_NEEDS_WHILE: "[withRecursiveCTE] an empty joinOn recurses on every row at each level: give a while condition so it stops.",
  SERIES_INVALID: (why: unknown) => `[series] ${String(why)}.`,
  PIPELINE_NESTED_WRITE: "[aggregatePipeline] $merge / $out cannot be used inside a $facet or $lookup pipeline.",
  PIPELINE_LOOKUP_PIPELINE: "[aggregatePipeline] $lookup.pipeline must be an array of stages.",
  PIPELINE_MATCH_RECOGNIZE: (why: unknown) =>
    `[aggregatePipeline] $matchRecognize: ${String(why)}.`,
  PIPELINE_EXPRESSION_ARGS: (op: unknown, expected: unknown) =>
    `[aggregatePipeline] ${String(op)} expects ${String(expected)}.`,
  ANY_ALL_OPERAND_INVALID: (op: unknown, got: string) =>
    `[filterParser] ${String(op).slice(0, 40)} takes { collection, field } (compare with every value of one column of another table), not ${got}. Before 4.0 this built SELECT "undefined" FROM "undefined", which Oracle refused. For a list of values use $in / $nin, or compare with the list's smallest or largest value.`,
  ANY_ALL_WHERE_UNSUPPORTED: (op: unknown) =>
    `[filterParser] ${String(op).slice(0, 40)}.where is not supported: it was ignored, so the subquery read the whole column. For a filtered subquery compare with an aggregate ($max or $min, to match the operator): { $gt: { $subquery: { collection, aggregate: "$max", field, where: { … } } } }.`,
  ANY_ALL_COMPARISON_INVALID: (got: unknown) =>
    `[subqueryBuilder] buildAnyAllSubquery: comparison must be "ANY", "ALL" or "SOME", not ${JSON.stringify(String(got).slice(0, 40))}. It is written into the SQL, so no other text is accepted.`,
  IN_SELECT_INVALID: (got: string) =>
    `[filterParser] $inSelect takes a query (collection.find(…).project(…)), a sql\`…\` statement or an array of values, not ${/^[aeiou]/.test(got) ? "an" : "a"} ${got}. A plain SQL string is no longer run: write it as sql\`SELECT … WHERE X = \${value}\`.`,
  FIELD_NOT_OPERAND_INVALID: (field: unknown, got: string) =>
    `[filterParser] $not on ${JSON.stringify(String(field).slice(0, 128))} takes an object of operators ({ $gt: 1 }, { $in: [...] }, { $regex: "..." }), not ${got}. For "not equal to a value" use $ne. A row whose column is NULL never matches $not (SQL NOT): add { COL: null } in an $or to include it.`,
  SUBQUERY_BARE_CONDITION: (field: unknown) =>
    `[filterParser] ${JSON.stringify(String(field).slice(0, 128))}: a $subquery is a value, not a condition: compare it, e.g. { A: { $gt: { $subquery: … } } }`,
  OPTIONS_WITHOUT_REGEX: (field: unknown) =>
    `[filterParser] ${JSON.stringify(String(field).slice(0, 128))}: $options sets the flags of a sibling $regex and was given without one. Write { A: { $regex: "…", $options: "i" } }.`,
  FIELD_NOT_IN_NOT_LIST: (field: unknown, op: string, got: string) =>
    `[filterParser] $not on ${JSON.stringify(String(field).slice(0, 128))}: ${op} takes a list of values, not ${got}. Under $not a non-list would match every row, so it is refused.`,
  UNTRUSTED_FILTER: (path: string, why: string) =>
    `[sanitizeFilter] ${path}: ${why}. Untrusted input may only give plain values (string, number, boolean, null, Date); build operators in code.`,
  QUERY_TOO_LARGE: (where: string, max: number) =>
    `[${where}] the query holds more than ${max} objects and arrays (a value reused under several keys is counted once per use).`,
  QUERY_TOO_DEEP: (where: string, max: number) =>
    `[${where}] The input is nested more than ${max} levels deep (or refers to itself). Flatten it, e.g. combine conditions in one $and / $or list.`,
  PIPELINE_OPERAND_INVALID: (val: unknown) =>
    `[aggregatePipeline] Unsupported operand of type ${val === null ? "null" : Array.isArray(val) ? "array" : typeof val === "object" ? (val as object).constructor?.name ?? "object" : typeof val}: give a "$COLUMN", an expression, or a string, number, boolean, bigint, Date or Buffer value.`,
  SCHEMA_SQL_TYPE_INVALID: (where: string, col: unknown, type: unknown) =>
    `[OracleSchema.${where}] Column ${JSON.stringify(String(col))}: ${JSON.stringify(typeof type === "string" ? type : typeof type)} is not a column type. A type is words, numbers, parentheses and commas only (e.g. "VARCHAR2(100 CHAR)", "NUMBER(19,4)", "TIMESTAMP(6) WITH TIME ZONE").`,
  SCHEMA_SQL_FRAGMENT_INVALID: (where: string, what: string, reason: string) =>
    `[OracleSchema.${where}] ${what}: ${reason}. It is written into the DDL as SQL, so it must be one balanced expression with no ";" or comments.`,
  DCL_PRIVILEGE_INVALID: (where: string, priv: unknown) =>
    `[OracleDCL.${where}] ${JSON.stringify(typeof priv === "string" ? priv : typeof priv)} is not an object privilege. Use SELECT, INSERT, UPDATE, DELETE, ALTER, INDEX, REFERENCES, EXECUTE, READ, WRITE, DEBUG, FLASHBACK, UNDER, ON COMMIT REFRESH, QUERY REWRITE, ALL or ALL PRIVILEGES.`,
  PIPELINE_UNKNOWN_EXPRESSION: (op: unknown) =>
    `[aggregatePipeline] Unsupported expression operator "${String(op)}".`,
  INLINE_BIND_UNSUPPORTED: (where: unknown, key: unknown, type: unknown) =>
    `[${where}] the filter value ${String(key)} (${String(type)}) cannot be written into a view: views cannot take bind values, and only numbers, strings and null have an exact literal form. Pass the view as SQL text instead.`,
  PIPELINE_MERGE_INVALID: (reason: unknown) =>
    `[aggregatePipeline] Invalid $merge: ${reason}.`,
  PIPELINE_HAVING_WITHOUT_GROUP:
    "[aggregatePipeline] $having must directly follow a $group stage.",
  PIPELINE_REPLACE_ROOT_UNSUPPORTED: (newRoot: unknown) =>
    `[aggregatePipeline] $replaceRoot { newRoot: ${JSON.stringify(String(newRoot)).slice(0, 40)} } is not supported: a column cannot become the row (Oracle has no embedded document to promote). Pick columns with $project, or turn a JSON array column into rows with $jsonTable.`,
  PIPELINE_GROUP_NO_COLUMNS:
    '[aggregatePipeline] $group produces no columns (it would build "SELECT  FROM …"). Give _id a column ("$COL") or an object of columns, or add at least one accumulator (e.g. { _id: null, N: { $count: "*" } }). An array _id is not supported.',
  JOIN_UNKNOWN_TYPE: (scope: unknown, type: unknown) =>
    `[${scope}] Unknown joinType "${String(type)}". Use left, right, full, inner, cross, self or natural.`,
  WINDOW_UNKNOWN_FUNCTION: (fn: unknown) =>
    `[windowFunctions] Unsupported window function: ${String(fn)}.`,
  WINDOW_INVALID_ARGUMENT: (name: unknown, value: unknown) =>
    `[windowFunctions] ${name} must be a positive integer, got ${typeof value === "number" ? value : (JSON.stringify(value)?.slice(0, 40) ?? typeof value)}.`,
  INCLUDE_UNKNOWN_RELATION: (table: unknown, name: unknown, known: string[]) =>
    `[QueryBuilder.include] ${String(table)} has no relation named ${String(name).slice(0, 40)}${known.length ? ` (it has: ${known.join(", ")})` : ""}. Declare relations with relations() on a defineTable() table, and bind that table with .on(db).`,
  INCLUDE_TWICE: (name: unknown) =>
    `[QueryBuilder.include] ${String(name)} is already included.`,
  SQL_TAG_INVALID: (why: unknown) =>
    `[sql] ${String(why)}.`,
  AFTER_NEEDS_SORT: (table: unknown) =>
    `[QueryBuilder.after] ${String(table)}: keyset pagination needs a sort(); after() continues from a row in that order.`,
  AFTER_INVALID_CURSOR: (value: unknown) =>
    `[QueryBuilder.after] the cursor must be an object of sort-key values (or the previous page's last row), got ${String(value)}.`,
  AFTER_NULL_VALUE: (column: unknown) =>
    `[QueryBuilder.after] ${String(column)} is null or missing in the cursor: keyset pagination needs non-null sort keys.`,
  JSON_PATH_INVALID: (why: unknown) =>
    `[JSON path] ${String(why)}.`,
  JSON_TYPE_NEEDS_21C: (table: unknown, columns: unknown, version: unknown) =>
    `[OracleSchema.createTable] ${String(table)}: ${String(columns)} use the JSON type, which needs Oracle Database 21c or later (this is ${String(version)}). Use t.json() without { native: true } (JSON text with an IS JSON check) on 19c.`,
  WINDOW_INVALID_OPTION: (why: unknown) =>
    `[windowFunctions] ${String(why)}.`,
  SORT_INVALID: (col: unknown, why: unknown) =>
    `[sort] ${String(col).slice(0, 40)}: ${String(why)}.`,
  ACCUMULATOR_INVALID: (op: unknown, why: unknown) =>
    `[aggregatePipeline] ${String(op)}: ${String(why)}.`,
  WITH_TIES_NEEDS_SORT: (where: unknown) =>
    `[${String(where)}] withTies needs a sort: FETCH … WITH TIES without ORDER BY silently returns exactly n rows.`,
  WITH_TIES_AFTER_SORT:
    "[aggregatePipeline] { $limit: { withTies: true } } must come directly after a $sort stage, whose order it repeats.",
  WINDOW_INVALID_FRAME: (frame: unknown) =>
    `[windowFunctions] Invalid frame "${String(frame).slice(0, 80)}". Use ROWS|RANGE with UNBOUNDED PRECEDING / n PRECEDING / CURRENT ROW / n FOLLOWING / UNBOUNDED FOLLOWING.`,
  AGGREGATE_UNKNOWN_FUNCTION: (scope: unknown, fn: unknown) =>
    `[${scope}] Unsupported aggregate function: ${String(fn).slice(0, 40)}. Use SUM, AVG, MIN, MAX or COUNT.`,
  SUBQUERY_FIELD_REQUIRED: (fn: unknown) =>
    `[QueryBuilder.project] $subquery fn "${String(fn)}" needs a field.`,
  PIPELINE_HAVING_UNKNOWN_OPERATOR: (col: unknown, op: unknown) =>
    `[aggregatePipeline] $having.${String(col).slice(0, 40)}: unsupported operator ${String(op).slice(0, 40)}. Use $gt, $gte, $lt, $lte, $eq or $ne.`,
  PIPELINE_COND_UNKNOWN_OPERATOR: (op: unknown) =>
    `[aggregatePipeline] Unsupported condition operator "${String(op).slice(0, 40)}". Use $gt, $gte, $lt, $lte, $eq or $ne, as { COL: { $gt: value } } or { $gt: ["$COL", value] }, combined with $and / $or / $not.`,
  PIPELINE_COND_SEVERAL:
    "[aggregatePipeline] A condition written as { COL: { $op: value } } holds one column and one operator. Combine several with { $and: [ … ] }.",
  PIPELINE_COND_INVALID: (got: unknown) =>
    `[aggregatePipeline] A condition ($cond.if, a $switch case, a $matchRecognize define, a recursive while) is { COL: { $op: value } }, { COL: value }, { $op: ["$COL", value] }, $and / $or / $not of those, or true for "always"; got ${describeBindValue(got)}. Before, this was read as 1=1 (always true) or failed with an engine error.`,
  PIPELINE_COND_NO_COLUMN: (op: unknown) =>
    `[aggregatePipeline] The condition { ${String(op).slice(0, 40)}: … } names no column (it was read as a column named "${String(op).slice(1, 40)}"). Write { COL: { ${String(op).slice(0, 40)}: value } } or { ${String(op).slice(0, 40)}: ["$COL", value] }; $and / $or take a non-empty list of conditions.`,
  PIPELINE_HAVING_VALUE_INVALID: (where: unknown, got: unknown, col?: unknown) =>
    `[aggregatePipeline] ${String(where).slice(0, 48)}${col === undefined ? "" : `.${JSON.stringify(String(col).slice(0, 40))}`} takes an object of operators ($gt, $gte, $lt, $lte, $eq or $ne), e.g. { $having: { TOTAL: { $gte: 10 } } }; got ${describeBindValue(got)}. Before, it was ignored and every group was returned.`,
  PIPELINE_UNWIND_UNSUPPORTED:
    "[aggregatePipeline] $unwind is not supported: Oracle rows hold no arrays to unwind, and it used to pass the rows through unchanged. For one row per element of a JSON array column use { $jsonTable: { column, path, columns } }.",
  PIPELINE_REPLACE_ROOT_INVALID: (newRoot: unknown) =>
    `[aggregatePipeline] $replaceRoot { newRoot: ${JSON.stringify(newRoot)?.slice(0, 40) ?? typeof newRoot} } is not supported: rows are flat, so only "$" (keep the rows as they are) is accepted, and any other value used to pass the rows through unchanged. Build the columns you want with $project.`,
  PIPELINE_GROUP_ID_ARRAY:
    '[aggregatePipeline] $group: an array _id is not supported (it was ignored, so the accumulators ran over all rows as one group). Use _id: "$COL" for one column, an object of columns _id: { A: "$COL1", B: "$COL2" }, or _id: null for one group over all rows.',
  SUBQUERY_PROJECTION_FN_UNKNOWN: (fn: unknown) =>
    `[QueryBuilder.project] $subquery fn ${JSON.stringify(String(fn).slice(0, 40))} is not supported. Use "count" (the default, any case), "sum", "avg", "min" or "max" in lower case.`,
  SUBQUERY_PROJECTION_SHAPE: (key: unknown) =>
    `[QueryBuilder.project] $subquery.${String(key)} belongs to the filter form of $subquery and was ignored here. In a projection write { collection, fn: "count" | "sum" | "avg" | "min" | "max", field, filter: { COL: "$OUTER_COL" } }.`,
  SUBQUERY_FILTER_SHAPE: (key: unknown) =>
    `[filterParser.$subquery] $subquery.${String(key)} belongs to the projection form of $subquery and was ignored here. In a filter write { collection, aggregate: "$avg", field, where: { COL: "$outer.OUTER_COL" } }.`,
  SET_OP_NESTED:
    "[SetResultBuilder] Nested set operations are not supported: each operand must be a find() query, not a union / intersect / minus. Combine the conditions in one find() ($or), or write the statement with sql`…`.",
  CTE_NO_COLUMNS: (t: unknown) =>
    `[withRecursiveCTE] Found no columns for the anchor table ${String(t).slice(0, 40)}. Mira reads them from USER_TAB_COLUMNS (TABLE_NAME = UPPER(name)), which has none for a synonym, another schema's table or a quoted mixed-case name, and Oracle needs the column list for a recursive WITH (ORA-32039). Anchor on a table of your own schema with an upper-case name.`,
  LOOKUP_SELF_NOT_FIRST: (from: unknown) =>
    `[aggregatePipeline] $lookup joinType "self" joins ${String(from).slice(0, 40)} to itself and ignores the rows so far, so it must be the first stage of an aggregate on ${String(from).slice(0, 40)}. Later in a pipeline (or from another collection) use joinType "inner" or "left" with as and select; its ON is <rows>.localField = <as>.foreignField.`,
  JOIN_SELECT_UNSUPPORTED: (type: unknown) =>
    `[buildJoinSQL] joinType "${String(type)}" does not apply select (it returns every column of the joined table). Leave select out and pick columns with a $project after the $lookup.`,
  NULL_ORDERING: (op: unknown, field: unknown) =>
    `[null comparison] ${String(op).slice(0, 40)} on ${JSON.stringify(String(field).slice(0, 64))} compares with null: an ordering comparison with NULL is never true in SQL. Test for null with $eq: null / $ne: null (IS NULL / IS NOT NULL) or $exists, and compare with a non-null value.`,
  CONNECT_BY_NO_PRIOR:
    '[connectBy] connectBy needs at least one "$PRIOR parentColumn" value, e.g. { MANAGER_ID: "$PRIOR ID" } (child column → "$PRIOR parent column"). Without PRIOR, Oracle compares two columns of the same row and returns only the start rows, with no error.',
};

export { oracleMongoWrapperMessages };
