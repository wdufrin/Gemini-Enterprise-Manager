import {
    ViewDefinition,
    assertSafeIdentifier,
    hasTable,
    getLogsSource,
    resolveSinkTable,
    USER_ACTIVITY_TABLE,
    INFERENCE_DETAILS_TABLE
} from "./helpers";

const buildConnectorUsageViewDdl = (
    projectId: string,
    dataset: string,
    tables: Set<string> | string[] | undefined,
    viewName: string,
    lookbackDays?: number
): string => {
    assertSafeIdentifier(projectId, 'project');
    assertSafeIdentifier(dataset, 'dataset');
    assertSafeIdentifier(viewName, 'view');

    const lookbackExpr = lookbackDays
        ? `TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL ${lookbackDays} DAY)`
        : null;

    const sinkInference = resolveSinkTable(projectId, dataset, INFERENCE_DETAILS_TABLE, tables, {
        requiredColumns: ['timestamp', 'insertId', 'trace', 'spanId'],
        lookbackDays,
    });
    const sinkActivity = resolveSinkTable(projectId, dataset, USER_ACTIVITY_TABLE, tables, {
        requiredColumns: ['timestamp', 'insertId', 'trace'],
        lookbackDays,
    });

    if (!sinkInference.hasAnyTable && !sinkActivity.hasAnyTable && hasTable(tables, '_AllLogs')) {
        const logsSource = getLogsSource(projectId, dataset, tables);
        const aliasedTimeFilter = lookbackExpr ? `\n    AND t.timestamp >= ${lookbackExpr}` : '';
        const unaliasedTimeFilter = lookbackExpr ? `\n    AND timestamp >= ${lookbackExpr}` : '';
        return `CREATE OR REPLACE VIEW \`${projectId}.${dataset}.${viewName}\` AS
WITH unified_calls AS (
  SELECT
    t.trace,
    t.timestamp,
    COALESCE(
      JSON_VALUE(p, "$.id"),
      TO_HEX(SHA256(CONCAT(COALESCE(t.trace, ''), COALESCE(t.span_id, ''), COALESCE(t.insert_id, ''), CAST(t.timestamp AS STRING), TO_JSON_STRING(p))))
    ) AS call_id,
    JSON_VALUE(p, "$.name") AS tool_name,
    "Agent Tool" AS connector_type
  FROM ${logsSource} t,
  UNNEST(JSON_QUERY_ARRAY(TO_JSON_STRING(t.json_payload), '$."gen_ai.output.messages"')) m,
  UNNEST(JSON_QUERY_ARRAY(m, '$.parts')) p
  WHERE t.log_name LIKE '%gen_ai.client.inference.operation.details%'${aliasedTimeFilter}
    AND JSON_VALUE(p, "$.name") IS NOT NULL

  UNION DISTINCT

  SELECT
    t.trace,
    t.timestamp,
    t.insert_id AS call_id,
    COALESCE(
      REGEXP_EXTRACT(COALESCE(JSON_VALUE(TO_JSON_STRING(t.json_payload), "$.logMetadata.name"), JSON_VALUE(TO_JSON_STRING(t.json_payload), "$.logmetadata.name")), r"/engines/([a-zA-Z0-9_-]+?)(?:[-_][0-9]{10,})"),
      REGEXP_EXTRACT(COALESCE(JSON_VALUE(TO_JSON_STRING(t.json_payload), "$.logMetadata.name"), JSON_VALUE(TO_JSON_STRING(t.json_payload), "$.logmetadata.name")), r"/engines/([^/]+)")
    ) AS tool_name,
    "Search Data Source" AS connector_type
  FROM ${logsSource} t
  WHERE t.log_name LIKE '%gemini_enterprise_user_activity%'${aliasedTimeFilter}
    AND REGEXP_EXTRACT(
      COALESCE(
        JSON_VALUE(TO_JSON_STRING(t.json_payload), "$.logMetadata.methodName"),
        JSON_VALUE(TO_JSON_STRING(t.json_payload), "$.logmetadata.methodname")
      ),
      r'([A-Za-z]+)$'
    ) = "Search"
),
user_map AS (
  SELECT
    trace,
    COALESCE(
      NULLIF(JSON_VALUE(TO_JSON_STRING(json_payload), '$.userIamPrincipal'), '<elided>'),
      NULLIF(JSON_VALUE(TO_JSON_STRING(json_payload), '$.useriamprincipal'), '<elided>'),
      JSON_VALUE(TO_JSON_STRING(json_payload), '$.request.userEvent.userPseudoId'),
      JSON_VALUE(TO_JSON_STRING(json_payload), '$.request.userInfo.userId')
    ) AS user_email
  FROM ${logsSource}
  WHERE log_name LIKE "%gemini_enterprise_user_activity%"${unaliasedTimeFilter}
    AND trace IS NOT NULL
    AND trace != ""
    AND COALESCE(
      NULLIF(JSON_VALUE(TO_JSON_STRING(json_payload), '$.userIamPrincipal'), '<elided>'),
      NULLIF(JSON_VALUE(TO_JSON_STRING(json_payload), '$.useriamprincipal'), '<elided>'),
      JSON_VALUE(TO_JSON_STRING(json_payload), '$.request.userEvent.userPseudoId'),
      JSON_VALUE(TO_JSON_STRING(json_payload), '$.request.userInfo.userId')
    ) IS NOT NULL
  QUALIFY ROW_NUMBER() OVER(PARTITION BY trace ORDER BY timestamp DESC) = 1
)
SELECT
  COALESCE(u.user_email, "Unattributed Service / Job") AS user_email,
  c.connector_type,
  INITCAP(REPLACE(
    REGEXP_REPLACE(
      COALESCE(
        REGEXP_EXTRACT(c.tool_name, r"^([a-zA-Z0-9_]+?)(?:_agent)?__"),
        REGEXP_EXTRACT(c.tool_name, r"^([a-zA-Z0-9_]+?)_tool$"),
        c.tool_name
      ),
      r"_agent$", ""
    ),
    "_", " "
  )) AS connector_name,
  COUNT(DISTINCT c.call_id) AS usage_count,
  MIN(c.timestamp) AS first_used_at,
  MAX(c.timestamp) AS last_used_at,
  STRING_AGG(DISTINCT c.tool_name, ", ") AS tools_used
FROM unified_calls c
LEFT JOIN user_map u ON c.trace = u.trace
WHERE NOT REGEXP_CONTAINS(c.tool_name, r"^(selfawareness|generate_memories|transfer_to|tool_code_executor|invalid_tool_call|google:python)")
GROUP BY user_email, connector_name, connector_type;`;
    }

    const includeInference = sinkInference.hasAnyTable || !sinkActivity.hasAnyTable;
    const includeActivity = sinkActivity.hasAnyTable || !sinkInference.hasAnyTable;
    const sinkWhereClause = lookbackExpr ? `\n    WHERE timestamp >= ${lookbackExpr}` : '';

    const rawActivityCte = includeActivity
        ? `raw_activity AS (
  SELECT
    timestamp,
    insertId,
    trace,
    REGEXP_EXTRACT(
      COALESCE(
        JSON_VALUE(payload, "$.logMetadata.methodName"),
        JSON_VALUE(payload, "$.logmetadata.methodname")
      ),
      r'([A-Za-z]+)$'
    ) AS method_name,
    COALESCE(
      JSON_VALUE(payload, "$.logMetadata.name"),
      JSON_VALUE(payload, "$.logmetadata.name")
    ) AS log_name_val,
    COALESCE(
      NULLIF(JSON_VALUE(payload, '$.userIamPrincipal'), '<elided>'),
      NULLIF(JSON_VALUE(payload, '$.useriamprincipal'), '<elided>'),
      JSON_VALUE(payload, '$.request.userEvent.userPseudoId'),
      JSON_VALUE(payload, '$.request.userInfo.userId')
    ) AS user_email
  FROM (
    SELECT timestamp, insertId, trace, TO_JSON_STRING(jsonPayload) AS payload
    FROM ${sinkActivity.tableRef}${sinkWhereClause}
  )
),\n`
        : '';

    const inferenceSql = `SELECT
    t.trace,
    t.timestamp,
    COALESCE(
      JSON_VALUE(p, "$.id"),
      TO_HEX(SHA256(CONCAT(COALESCE(t.trace, ''), COALESCE(t.spanId, ''), COALESCE(t.insertId, ''), CAST(t.timestamp AS STRING), TO_JSON_STRING(p))))
    ) AS call_id,
    JSON_VALUE(p, "$.name") AS tool_name,
    "Agent Tool" AS connector_type,
    CAST(NULL AS STRING) AS raw_user_email
  FROM (
    SELECT trace, timestamp, spanId, insertId, TO_JSON_STRING(jsonPayload) AS payload
    FROM ${sinkInference.tableRef}${sinkWhereClause}
  ) t,
  UNNEST(COALESCE(
    JSON_QUERY_ARRAY(t.payload, '$.gen_ai_output_messages'),
    JSON_QUERY_ARRAY(t.payload, '$."gen_ai.output.messages"')
  )) m,
  UNNEST(JSON_QUERY_ARRAY(m, '$.parts')) p
  WHERE JSON_VALUE(p, "$.name") IS NOT NULL`;

    const activitySql = `SELECT
    t.trace,
    IF(t.method_name = "Search", t.timestamp, CAST(NULL AS TIMESTAMP)) AS timestamp,
    IF(t.method_name = "Search", t.insertId, CAST(NULL AS STRING)) AS call_id,
    IF(
      t.method_name = "Search",
      COALESCE(
        REGEXP_EXTRACT(t.log_name_val, r"/engines/([a-zA-Z0-9_-]+?)(?:[-_][0-9]{10,})"),
        REGEXP_EXTRACT(t.log_name_val, r"/engines/([^/]+)")
      ),
      CAST(NULL AS STRING)
    ) AS tool_name,
    "Search Data Source" AS connector_type,
    t.user_email AS raw_user_email
  FROM raw_activity t
  WHERE t.method_name = "Search" OR t.user_email IS NOT NULL`;

    const unifiedCallsBody =
        includeInference && includeActivity
            ? `${inferenceSql}\n\n  UNION ALL\n\n  ${activitySql}`
            : includeInference
                ? inferenceSql
                : activitySql;

    return `CREATE OR REPLACE VIEW \`${projectId}.${dataset}.${viewName}\` AS
WITH ${rawActivityCte}unified_calls AS (
  ${unifiedCallsBody}
),
attributed_calls AS (
  SELECT
    call_id,
    timestamp,
    tool_name,
    connector_type,
    IF(
      trace IS NOT NULL AND trace != "",
      MAX(raw_user_email) OVER(PARTITION BY trace),
      raw_user_email
    ) AS user_email
  FROM unified_calls
)
SELECT
  COALESCE(c.user_email, "Unattributed Service / Job") AS user_email,
  c.connector_type,
  INITCAP(REPLACE(
    REGEXP_REPLACE(
      COALESCE(
        REGEXP_EXTRACT(c.tool_name, r"^([a-zA-Z0-9_]+?)(?:_agent)?__"),
        REGEXP_EXTRACT(c.tool_name, r"^([a-zA-Z0-9_]+?)_tool$"),
        c.tool_name
      ),
      r"_agent$", ""
    ),
    "_", " "
  )) AS connector_name,
  COUNT(DISTINCT c.call_id) AS usage_count,
  MIN(c.timestamp) AS first_used_at,
  MAX(c.timestamp) AS last_used_at,
  STRING_AGG(DISTINCT c.tool_name, ", ") AS tools_used
FROM attributed_calls c
WHERE c.tool_name IS NOT NULL
  AND NOT REGEXP_CONTAINS(c.tool_name, r"^(selfawareness|generate_memories|transfer_to|tool_code_executor|invalid_tool_call|google:python)")
GROUP BY user_email, connector_name, connector_type;`;
};

export const connectorViews: Record<string, ViewDefinition> = {
    v_user_connector_usage: {
        id: 'v_user_connector_usage',
        viewName: 'v_user_connector_usage',
        title: 'Connector Usage (All-Time)',
        description: 'Cumulative invocations across Sharepoint, Drive, Jira, Cosmere, Search, and custom agent tools.',
        category: 'Connectors & Tools',
        columns: [
            { key: 'user_email', header: 'User Email' },
            { key: 'connector_name', header: 'Connector Name', type: 'badge' },
            { key: 'connector_type', header: 'Type', type: 'badge' },
            { key: 'usage_count', header: 'Usage Count' },
            { key: 'tools_used', header: 'Tools Invoked', type: 'mono' },
            { key: 'first_used_at', header: 'First Used', type: 'timestamp' },
            { key: 'last_used_at', header: 'Last Used', type: 'timestamp' }
        ],
        getDdl: (projectId: string, dataset: string, tables?: Set<string> | string[]) =>
            buildConnectorUsageViewDdl(projectId, dataset, tables, 'v_user_connector_usage'),
        getQuery: (projectId: string, dataset: string) => `SELECT
  connector_name,
  connector_type,
  SUM(usage_count) AS total_usage,
  COUNT(DISTINCT user_email) AS unique_users
FROM \`${projectId}.${dataset}.v_user_connector_usage\`
GROUP BY connector_name, connector_type
ORDER BY total_usage DESC;`,
        getRowsQuery: (projectId: string, dataset: string) => `SELECT
  user_email,
  connector_name,
  connector_type,
  usage_count,
  tools_used,
  first_used_at,
  last_used_at
FROM \`${projectId}.${dataset}.v_user_connector_usage\`
ORDER BY CAST(usage_count AS INT64) DESC
LIMIT 100;`
    },

    v_user_connector_usage_30d: {
        id: 'v_user_connector_usage_30d',
        viewName: 'v_user_connector_usage_30d',
        title: 'Connector Usage (Past 30 Days)',
        description: 'Rolling 30-day active connector adoption with first and last usage timestamps.',
        category: 'Connectors & Tools',
        columns: [
            { key: 'user_email', header: 'User Email' },
            { key: 'connector_name', header: 'Connector Name', type: 'badge' },
            { key: 'connector_type', header: 'Type', type: 'badge' },
            { key: 'usage_count', header: 'Usage Count' },
            { key: 'tools_used', header: 'Tools Invoked', type: 'mono' },
            { key: 'first_used_at', header: 'First Used', type: 'timestamp' },
            { key: 'last_used_at', header: 'Last Used', type: 'timestamp' }
        ],
        getDdl: (projectId: string, dataset: string, tables?: Set<string> | string[]) =>
            buildConnectorUsageViewDdl(projectId, dataset, tables, 'v_user_connector_usage_30d', 30),
        getQuery: (projectId: string, dataset: string) => `SELECT
  connector_name,
  connector_type,
  SUM(usage_count) AS total_usage,
  COUNT(DISTINCT user_email) AS unique_users
FROM \`${projectId}.${dataset}.v_user_connector_usage_30d\`
GROUP BY connector_name, connector_type
ORDER BY total_usage DESC;`,
        getRowsQuery: (projectId: string, dataset: string) => `SELECT
  user_email,
  connector_name,
  connector_type,
  usage_count,
  tools_used,
  first_used_at,
  last_used_at
FROM \`${projectId}.${dataset}.v_user_connector_usage_30d\`
ORDER BY CAST(usage_count AS INT64) DESC
LIMIT 100;`
    },
};
