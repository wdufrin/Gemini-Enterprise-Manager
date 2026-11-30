// BigQuery View DDLs, Column Definitions, and Fallback Snapshot Data for Operational Analytics
import {
  ViewDefinition,
  assertSafeIdentifier,
  getNonViewTableSet,
  extractViewSelectBody,
} from "./views/helpers";
import { userViews } from "./views/userViews";
import { telemetryFeedbackViews } from "./views/telemetryFeedbackViews";
import { connectorViews } from "./views/connectorViews";

export * from "./views/helpers";
export * from "./views/categories";
export { FALLBACK_ROWS } from "./fallbackRows";
export { FALLBACK_SNAPSHOT } from "./fallbacks/fallbackSnapshot";

export const DEFAULT_PARTITION_PRUNING_DAYS = 30;

const VIEW_TIME_COLUMNS: Record<string, string> = {
  v_consolidated_user_activity: "event_time",
  v_consolidated_user_messages: "timestamp",
  v_gemini_assist_activity: "timestamp",
  v_gemini_search_activity: "timestamp",
  v_gemini_genai_telemetry: "timestamp",
  v_consolidated_ai_choices: "timestamp",
  v_agent_feedback: "event_time",
  v_admin_feedback_review: "feedback_time",
  v_agent_feedback_detailed: "feedback_time",
  v_user_connector_usage_30d: "last_used_at",
};

/**
 * Injects a 30-day partition-pruning filter into a flat BigQuery view query if no
 * TIMESTAMP_SUB lookback clause is already present.
 *
 * Note: Uses Regex Pattern Matching on structured template SQL clauses (WHERE / GROUP BY / ORDER BY / LIMIT).
 * Known limits: Designed for single-SELECT view queries in OPERATIONAL_VIEWS rather than arbitrary nested SQL ASTs.
 */
export const applyPartitionPruningToQuery = (
  sql: string,
  timeColumn: string = "timestamp",
  lookbackDays: number = DEFAULT_PARTITION_PRUNING_DAYS,
): string => {
  if (/TIMESTAMP_SUB\s*\(\s*CURRENT_TIMESTAMP\s*\(\s*\)/i.test(sql)) {
    return sql;
  }
  const condition = `${timeColumn} >= TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL ${lookbackDays} DAY)`;
  const tailClauseMatch = sql.match(/\n\s*(GROUP\s+BY|ORDER\s+BY|LIMIT)\b/i);
  if (tailClauseMatch && tailClauseMatch.index !== undefined) {
    const head = sql.slice(0, tailClauseMatch.index);
    const tail = sql.slice(tailClauseMatch.index);
    const hasWhere = /\bWHERE\b/i.test(head);
    return hasWhere
      ? `${head}\n  AND ${condition}${tail}`
      : `${head}\nWHERE ${condition}${tail}`;
  }
  const trimmed = sql.replace(/;\s*$/, "");
  const hasWhere = /\bWHERE\b/i.test(trimmed);
  return hasWhere ? `${trimmed}\n  AND ${condition};` : `${trimmed}\nWHERE ${condition};`;
};

const CLAUSE_TERMINATOR_RE = /^(?:QUALIFY|GROUP\s+BY|ORDER\s+BY|HAVING|LIMIT|UNION)\b/i;

/**
 * Scans forward from the start of a SQL `WHERE` predicate using balanced-parenthesis
 * and quote tracking to locate the end of the predicate (before a closing `)`, `;`, or
 * top-level `QUALIFY`/`GROUP BY`/`ORDER BY`/`HAVING`/`LIMIT`/`UNION` clause).
 */
const findWherePredicateEnd = (sql: string, startIdx: number): number => {
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let inBacktick = false;

  for (let i = startIdx; i < sql.length; i++) {
    const ch = sql[i];
    if (inSingle) {
      if (ch === "\\" && i + 1 < sql.length) {
        i++;
      } else if (ch === "'") {
        inSingle = false;
      }
      continue;
    }
    if (inDouble) {
      if (ch === "\\" && i + 1 < sql.length) {
        i++;
      } else if (ch === '"') {
        inDouble = false;
      }
      continue;
    }
    if (inBacktick) {
      if (ch === "`") {
        inBacktick = false;
      }
      continue;
    }

    if (ch === "'") {
      inSingle = true;
    } else if (ch === '"') {
      inDouble = true;
    } else if (ch === "`") {
      inBacktick = true;
    } else if (ch === "(") {
      depth++;
    } else if (ch === ")") {
      if (depth === 0) {
        return i;
      }
      depth--;
    } else if (depth === 0) {
      if (ch === ";") {
        return i;
      }
      if (i === startIdx || /\s/.test(sql[i - 1])) {
        if (CLAUSE_TERMINATOR_RE.test(sql.slice(i))) {
          return i;
        }
      }
    }
  }
  return sql.length;
};

/**
 * Finds all matches of `headerRegex` (which must end immediately after `WHERE\s+`) and
 * parenthesizes the existing predicate so injected `timestamp >= ... AND (...)` cannot be
 * bypassed by top-level `OR` clauses due to SQL `AND > OR` operator precedence.
 */
const injectTimestampFilterIntoWhere = (
  sql: string,
  headerRegex: RegExp,
  timestampColumn: string,
  tsFilter: string,
): string => {
  const flags = headerRegex.flags.includes("g") ? headerRegex.flags : `${headerRegex.flags}g`;
  const re = new RegExp(headerRegex.source, flags);
  const alreadyPrunedRe = new RegExp(
    `\\b${timestampColumn.replace(".", "\\.")}\\s*>=\\s*TIMESTAMP_SUB\\s*\\(`,
    "i",
  );

  let output = "";
  let cursor = 0;
  let match: RegExpExecArray | null;

  while ((match = re.exec(sql)) !== null) {
    const predStart = match.index + match[0].length;
    if (predStart < cursor) {
      continue;
    }
    const predEnd = findWherePredicateEnd(sql, predStart);
    const rawPred = sql.slice(predStart, predEnd);
    const trimmedPred = rawPred.trimEnd();
    const trailingWs = rawPred.slice(trimmedPred.length);

    output += sql.slice(cursor, predStart);
    if (trimmedPred.length === 0 || alreadyPrunedRe.test(trimmedPred)) {
      output += rawPred;
    } else {
      output += `${timestampColumn} >= ${tsFilter} AND (${trimmedPred})${trailingWs}`;
    }
    cursor = predEnd;
    re.lastIndex = predEnd;
  }

  output += sql.slice(cursor);
  return output;
};

/**
 * Injects `timestamp >= TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 30 DAY)` partition pruning
 * onto raw Cloud Logging BigQuery sink table scans inside an inline subquery.
 *
 * Note: Uses Regex Pattern Matching with balanced-parenthesis clause scanning on known Cloud Logging
 * sink table SQL templates; does not parse arbitrary SQL ASTs.
 */
export const applyRawSinkPartitionPruning = (
  subqueryBody: string,
  lookbackDays: number = DEFAULT_PARTITION_PRUNING_DAYS,
): string => {
  const tsFilter = `TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL ${lookbackDays} DAY)`;
  let pruned = subqueryBody;

  // 1. _AllLogs scans aliased as `t` (parenthesizes existing predicate to guard against AND > OR precedence)
  pruned = injectTimestampFilterIntoWhere(
    pruned,
    /FROM\s+`[^`]+\._AllLogs`\s+t[\s\S]*?\bWHERE\s+/g,
    "t.timestamp",
    tsFilter,
  );

  // 2. Unaliased _AllLogs scans (parenthesizes existing predicate to guard against AND > OR precedence)
  pruned = injectTimestampFilterIntoWhere(
    pruned,
    /FROM\s+`[^`]+\._AllLogs`\s*\n\s*WHERE\s+/g,
    "timestamp",
    tsFilter,
  );

  // 3. Per-shard UNION ALL branches (`SELECT timestamp, ... PARSE_JSON(TO_JSON_STRING(jsonPayload)) AS jsonPayload, 'YYYYMMDD' AS _TABLE_SUFFIX FROM \`proj.ds.table_YYYYMMDD\``)
  pruned = pruned.replace(
    /(SELECT\s+timestamp,[^;\n]*?PARSE_JSON\(TO_JSON_STRING\(jsonPayload\)\)\s+AS\s+jsonPayload,\s+'[0-9]{8}'\s+AS\s+_TABLE_SUFFIX\s+FROM\s+`[^`]+`)(?!\s+WHERE)/g,
    `$1 WHERE timestamp >= ${tsFilter}`,
  );

  // 4. Inner projection subqueries `(SELECT ... FROM \`proj.ds.sink_table\`\n  )` without a WHERE clause
  pruned = pruned.replace(
    /(FROM\s+`[^`]+\.(?:discoveryengine_googleapis_com_[a-z0-9_*]+|gemini_assist_activity|gemini_genai_telemetry)`)(\s*\n\s*\))/g,
    `$1\n    WHERE timestamp >= ${tsFilter}$2`,
  );

  // 5. Direct sink scans followed immediately by WHERE or QUALIFY
  pruned = injectTimestampFilterIntoWhere(
    pruned,
    /FROM\s+`[^`]+\.(?:discoveryengine_googleapis_com_[a-z0-9_*]+|gemini_assist_activity|gemini_genai_telemetry)`\s*\n\s*WHERE\s+/g,
    "timestamp",
    tsFilter,
  );
  pruned = pruned.replace(
    /(FROM\s+`[^`]+\.(?:discoveryengine_googleapis_com_[a-z0-9_*]+|gemini_assist_activity|gemini_genai_telemetry)`\s*\n)(\s*QUALIFY\b)/g,
    `$1WHERE timestamp >= ${tsFilter}\n$2`,
  );
  pruned = pruned.replace(
    /(FROM\s+`[^`]+\.gemini_assist_activity`)(\s*)$/,
    `$1\nWHERE timestamp >= ${tsFilter}$2`,
  );

  return pruned;
};

const RAW_OPERATIONAL_VIEWS: Record<string, ViewDefinition> = {
  ...userViews,
  ...telemetryFeedbackViews,
  ...connectorViews,
};

const resolveViewProject = (projectId: string): string => {
  // UI SQL preview panels may render before projectId is populated; fall back to placeholder
  // only for exact empty string while still validating non-empty inputs strictly.
  const effective = projectId === "" ? "your-project" : projectId;
  assertSafeIdentifier(effective, "project");
  return effective;
};

export const OPERATIONAL_VIEWS: Record<string, ViewDefinition> = Object.fromEntries(
  Object.entries(RAW_OPERATIONAL_VIEWS).map(([viewId, def]) => {
    const timeCol = VIEW_TIME_COLUMNS[viewId];
    return [
      viewId,
      {
        ...def,
        getDdl: (projectId: string, dataset: string, tables?: Set<string> | string[]) => {
          const safeProject = resolveViewProject(projectId);
          assertSafeIdentifier(dataset, "dataset");
          return def.getDdl(safeProject, dataset, tables);
        },
        getQuery: (projectId: string, dataset: string) => {
          const safeProject = resolveViewProject(projectId);
          assertSafeIdentifier(dataset, "dataset");
          const rawSql = def.getQuery(safeProject, dataset);
          return timeCol ? applyPartitionPruningToQuery(rawSql, timeCol) : rawSql;
        },
        getRowsQuery: (projectId: string, dataset: string) => {
          const safeProject = resolveViewProject(projectId);
          assertSafeIdentifier(dataset, "dataset");
          const rawSql = def.getRowsQuery(safeProject, dataset);
          return timeCol ? applyPartitionPruningToQuery(rawSql, timeCol) : rawSql;
        },
      },
    ];
  }),
);

/**
 * Builds an inline parenthesized subquery `(WITH ... SELECT ...)` that reads directly
 * from the main Cloud Logging BigQuery sink tables for `viewId` without requiring any
 * `v_*` views to be created in the dataset, applying 30-day partition pruning on base tables
 * for time-windowed views (and preserving full history for All-Time views such as
 * `v_user_connector_usage`).
 */
export const buildMainTableSubqueryForView = (
  viewId: string,
  projectId: string,
  dataset: string,
  tables?: Set<string> | string[],
): string => {
  const safeProject = resolveViewProject(projectId);
  assertSafeIdentifier(dataset, "dataset");
  const viewDef = OPERATIONAL_VIEWS[viewId];
  if (!viewDef) {
    assertSafeIdentifier(viewId, "view");
    return `\`${safeProject}.${dataset}.${viewId}\``;
  }
  const baseTables = getNonViewTableSet(tables);
  let body = extractViewSelectBody(viewDef.getDdl(safeProject, dataset, baseTables));

  // Inline upstream view reference if present; otherwise apply 30-day raw sink pruning
  // only for time-pruned views (never inject 30-day pruning into All-Time views).
  const upstreamViewRef = `\`${safeProject}.${dataset}.v_user_connector_usage\``;
  if (viewId === "v_user_connector_usage_30d" && body.includes(upstreamViewRef)) {
    const upstreamSubquery = buildMainTableSubqueryForView(
      "v_user_connector_usage",
      safeProject,
      dataset,
      baseTables,
    );
    body = body.split(upstreamViewRef).join(upstreamSubquery);
  } else if (VIEW_TIME_COLUMNS[viewId]) {
    body = applyRawSinkPartitionPruning(body);
  }

  return `(\n${body}\n)`;
};

/**
 * Rewrites any SQL query targeting `\`projectId.dataset.viewName\`` so that it queries
 * the underlying main Cloud Logging sink tables directly via an inline subquery.
 */
export const rewriteViewQueryToMainTables = (
  sql: string,
  viewId: string,
  projectId: string,
  dataset: string,
  tables?: Set<string> | string[],
  actualViewName?: string,
): string => {
  if (!OPERATIONAL_VIEWS[viewId]) return sql;
  const safeProject = resolveViewProject(projectId);
  const subquery = buildMainTableSubqueryForView(viewId, safeProject, dataset, tables);
  let rewritten = sql;

  const targetNames = Array.from(
    new Set([actualViewName, OPERATIONAL_VIEWS[viewId].viewName, viewId].filter(Boolean) as string[]),
  );

  for (const name of targetNames) {
    const fullRef = `\`${safeProject}.${dataset}.${name}\``;
    if (rewritten.includes(fullRef)) {
      rewritten = rewritten.split(fullRef).join(subquery);
    }
  }

  return rewritten;
};


