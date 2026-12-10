import {
    ViewDefinition,
    assertSafeIdentifier,
    hasTable,
    getLogsSource,
    resolveSinkTable,
    USER_ACTIVITY_TABLE,
    USER_MESSAGE_TABLE
} from "./helpers";

export const userViews: Record<string, ViewDefinition> = {
    v_consolidated_user_activity: {
        id: 'v_consolidated_user_activity',
        viewName: 'v_consolidated_user_activity',
        title: 'User Activity & Sessions',
        description: 'Interactive session logs with agent attribution, method calls, and user activity timelines.',
        category: 'User Interactions',
        columns: [
            { key: 'event_time', header: 'Event Time', type: 'timestamp' },
            { key: 'user_email', header: 'User Email' },
            { key: 'agent_name', header: 'Agent Name', type: 'badge' },
            { key: 'method_name', header: 'Method', type: 'badge' },
            { key: 'session_id', header: 'Session ID', type: 'mono' }
        ],
        getDdl: (projectId: string, dataset: string, tables?: Set<string> | string[]) => {
            assertSafeIdentifier(projectId, 'project');
            assertSafeIdentifier(dataset, 'dataset');

            // Source precedence: dedicated Discovery Engine sink table > _AllLogs > legacy gemini_assist_activity.
            // Notes for large tenants:
            // - jsonPayload is serialized ONCE per row (as `jp`) instead of once per JSON_VALUE call.
            // - Dedup partitions by (insertId, timestamp). Cloud Logging duplicate exports of the same
            //   LogEntry share both values, and because `timestamp` is a window partition key, an outer
            //   `WHERE event_time >= ...` filter cannot change ROW_NUMBER() results, so BigQuery is
            //   allowed to apply it before the window instead of deduplicating all history first.
            const sinkActivity = resolveSinkTable(projectId, dataset, USER_ACTIVITY_TABLE, tables, {
                requiredColumns: ['timestamp', 'insertId', 'trace'],
            });
            if (!sinkActivity.hasAnyTable && hasTable(tables, '_AllLogs')) {
                const logsSource = getLogsSource(projectId, dataset, tables);
                return `CREATE OR REPLACE VIEW \`${projectId}.${dataset}.v_consolidated_user_activity\` AS
SELECT
  COALESCE(
    NULLIF(JSON_VALUE(jp, '$.useriamprincipal'), '<elided>'),
    NULLIF(JSON_VALUE(jp, '$.userIamPrincipal'), '<elided>'),
    JSON_VALUE(jp, '$.request.userEvent.userPseudoId'),
    JSON_VALUE(jp, '$.request.userevent.userpseudoid'),
    JSON_VALUE(jp, '$.request.userInfo.userId'),
    JSON_VALUE(jp, '$.request.userinfo.userid')
  ) AS user_email,
  timestamp AS event_time,
  COALESCE(
    NULLIF(JSON_VALUE(jp, '$.response.agentinfo.displayname'), '<elided>'),
    NULLIF(JSON_VALUE(jp, '$.response.agentInfo.displayName'), '<elided>'),
    NULLIF(JSON_VALUE(jp, '$.request.agent.displayname'), '<elided>'),
    NULLIF(JSON_VALUE(jp, '$.request.agent.displayName'), '<elided>'),
    NULLIF(JSON_VALUE(jp, '$.request.userevent.agentspaceinfo.agentinfo.name'), '<elided>'),
    NULLIF(JSON_VALUE(jp, '$.request.userEvent.agentspaceInfo.agentInfo.name'), '<elided>'),
    IF(JSON_VALUE(jp, '$.response.agentInfo.coreAssistant') = 'true' OR JSON_VALUE(jp, '$.response.agentinfo.coreassistant') = 'true', 'Core Assistant', NULL),
    REGEXP_EXTRACT(JSON_VALUE(jp, '$.request.userevent.engine'), r'/engines/([^/]+)'),
    REGEXP_EXTRACT(JSON_VALUE(jp, '$.request.userEvent.engine'), r'/engines/([^/]+)'),
    REGEXP_EXTRACT(JSON_VALUE(jp, '$.logmetadata.name'), r'/engines/([^/]+)'),
    REGEXP_EXTRACT(JSON_VALUE(jp, '$.logMetadata.name'), r'/engines/([^/]+)')
  ) AS agent_name,
  COALESCE(
    JSON_VALUE(jp, '$.request.agentsspec.agentspecs[0].agentid'),
    JSON_VALUE(jp, '$.request.agentsSpec.agentSpecs[0].agentId'),
    REGEXP_EXTRACT(JSON_VALUE(jp, '$.response.agentinfo.agent'), r'/agents/([^/]+)'),
    REGEXP_EXTRACT(JSON_VALUE(jp, '$.response.agentInfo.agent'), r'/agents/([^/]+)'),
    JSON_VALUE(jp, '$.request.userevent.agentspaceinfo.agentinfo.agentid'),
    JSON_VALUE(jp, '$.request.userEvent.agentspaceInfo.agentInfo.agentId')
  ) AS agent_id,
  COALESCE(
    REGEXP_EXTRACT(JSON_VALUE(jp, '$.response.answer.name'), r'sessions/([^/]+)'),
    trace
  ) AS session_id,
  REGEXP_EXTRACT(
    COALESCE(
      JSON_VALUE(jp, '$.logmetadata.methodname'),
      JSON_VALUE(jp, '$.logMetadata.methodName')
    ),
    r'([A-Za-z]+)$'
  ) AS method_name,
  insert_id AS insertId
FROM (
  SELECT timestamp, trace, insert_id, TO_JSON_STRING(json_payload) AS jp
  FROM ${logsSource}
  WHERE log_name LIKE '%gemini_enterprise_user_activity%'
)
QUALIFY ROW_NUMBER() OVER(PARTITION BY insert_id, timestamp ORDER BY timestamp DESC) = 1;`;
            }

            if (!sinkActivity.hasAnyTable && hasTable(tables, 'gemini_assist_activity')) {
                return `CREATE OR REPLACE VIEW \`${projectId}.${dataset}.v_consolidated_user_activity\` AS
SELECT 
  user_email, 
  timestamp AS event_time, 
  COALESCE(REGEXP_EXTRACT(answer_name, r'/engines/([^/]+)'), 'General Assistant') AS agent_name, 
  REGEXP_EXTRACT(answer_name, r'/engines/([^/]+)') AS agent_id, 
  COALESCE(REGEXP_EXTRACT(answer_name, r'sessions/([^/]+)'), trace) AS session_id, 
  method_name, 
  CONCAT(trace, '-', CAST(timestamp AS STRING)) AS insertId 
FROM \`${projectId}.${dataset}.gemini_assist_activity\`;`;
            }

            return `CREATE OR REPLACE VIEW \`${projectId}.${dataset}.v_consolidated_user_activity\` AS
SELECT
  COALESCE(
    NULLIF(JSON_VALUE(jp, '$.useriamprincipal'), '<elided>'),
    NULLIF(JSON_VALUE(jp, '$.userIamPrincipal'), '<elided>'),
    JSON_VALUE(jp, '$.request.userEvent.userPseudoId'),
    JSON_VALUE(jp, '$.request.userevent.userpseudoid'),
    JSON_VALUE(jp, '$.request.userInfo.userId'),
    JSON_VALUE(jp, '$.request.userinfo.userid')
  ) AS user_email,
  timestamp AS event_time,
  COALESCE(
    NULLIF(JSON_VALUE(jp, '$.response.agentinfo.displayname'), '<elided>'),
    NULLIF(JSON_VALUE(jp, '$.response.agentInfo.displayName'), '<elided>'),
    NULLIF(JSON_VALUE(jp, '$.request.agent.displayname'), '<elided>'),
    NULLIF(JSON_VALUE(jp, '$.request.agent.displayName'), '<elided>'),
    NULLIF(JSON_VALUE(jp, '$.request.userevent.agentspaceinfo.agentinfo.name'), '<elided>'),
    NULLIF(JSON_VALUE(jp, '$.request.userEvent.agentspaceInfo.agentInfo.name'), '<elided>'),
    IF(JSON_VALUE(jp, '$.response.agentInfo.coreAssistant') = 'true' OR JSON_VALUE(jp, '$.response.agentinfo.coreassistant') = 'true', 'Core Assistant', NULL),
    REGEXP_EXTRACT(JSON_VALUE(jp, '$.request.userevent.engine'), r'/engines/([^/]+)'),
    REGEXP_EXTRACT(JSON_VALUE(jp, '$.request.userEvent.engine'), r'/engines/([^/]+)'),
    REGEXP_EXTRACT(JSON_VALUE(jp, '$.logmetadata.name'), r'/engines/([^/]+)'),
    REGEXP_EXTRACT(JSON_VALUE(jp, '$.logMetadata.name'), r'/engines/([^/]+)')
  ) AS agent_name,
  COALESCE(
    JSON_VALUE(jp, '$.request.agentsspec.agentspecs[0].agentid'),
    JSON_VALUE(jp, '$.request.agentsSpec.agentSpecs[0].agentId'),
    REGEXP_EXTRACT(JSON_VALUE(jp, '$.response.agentinfo.agent'), r'/agents/([^/]+)'),
    REGEXP_EXTRACT(JSON_VALUE(jp, '$.response.agentInfo.agent'), r'/agents/([^/]+)'),
    JSON_VALUE(jp, '$.request.userevent.agentspaceinfo.agentinfo.agentid'),
    JSON_VALUE(jp, '$.request.userEvent.agentspaceInfo.agentInfo.agentId')
  ) AS agent_id,
  COALESCE(
    REGEXP_EXTRACT(JSON_VALUE(jp, '$.response.answer.name'), r'sessions/([^/]+)'),
    trace
  ) AS session_id,
  REGEXP_EXTRACT(
    COALESCE(
      JSON_VALUE(jp, '$.logmetadata.methodname'),
      JSON_VALUE(jp, '$.logMetadata.methodName')
    ),
    r'([A-Za-z]+)$'
  ) AS method_name,
  insertId
FROM (
  SELECT timestamp, trace, insertId, TO_JSON_STRING(jsonPayload) AS jp
  FROM ${sinkActivity.tableRef}
)
QUALIFY ROW_NUMBER() OVER(PARTITION BY insertId, timestamp ORDER BY timestamp DESC) = 1;`;
        },
        getQuery: (projectId: string, dataset: string) => `SELECT
  DATE(event_time) AS event_date,
  COALESCE(agent_name, 'General Assistant') AS agent_name,
  COUNT(1) AS activity_count,
  COUNT(DISTINCT session_id) AS session_count,
  COUNT(DISTINCT user_email) AS unique_users
FROM \`${projectId}.${dataset}.v_consolidated_user_activity\`
GROUP BY 1, 2
ORDER BY 1 DESC, 3 DESC
LIMIT 100;`,
        getRowsQuery: (projectId: string, dataset: string) => `SELECT
  event_time,
  user_email,
  COALESCE(agent_name, 'General Assistant') AS agent_name,
  method_name,
  session_id
FROM \`${projectId}.${dataset}.v_consolidated_user_activity\`
ORDER BY event_time DESC
LIMIT 100;`
    },

    v_consolidated_user_messages: {
        id: 'v_consolidated_user_messages',
        viewName: 'v_consolidated_user_messages',
        title: 'Consolidated User Messages',
        description: 'Chat turn histories, role payloads, and multi-shard message volumes across agent sessions.',
        category: 'User Interactions',
        columns: [
            { key: 'timestamp', header: 'Timestamp', type: 'timestamp' },
            { key: 'severity', header: 'Severity', type: 'badge' },
            { key: 'role', header: 'Role', type: 'badge' },
            { key: 'parts_count', header: 'Parts Count' },
            { key: 'table_date', header: 'Date Shard' },
            { key: 'trace', header: 'Trace ID', type: 'mono' }
        ],
        getDdl: (projectId: string, dataset: string, tables?: Set<string> | string[]) => {
            const sinkMessages = resolveSinkTable(projectId, dataset, USER_MESSAGE_TABLE, tables, {
                requiredColumns: ['timestamp', 'insertId', 'trace', 'spanId', 'severity'],
            });
            if (!sinkMessages.hasAnyTable && hasTable(tables, '_AllLogs')) {
                const logsSource = getLogsSource(projectId, dataset, tables);
                return `CREATE OR REPLACE VIEW \`${projectId}.${dataset}.v_consolidated_user_messages\` AS
SELECT 
  timestamp,
  severity,
  trace,
  span_id AS spanId,
  COALESCE(JSON_VALUE(TO_JSON_STRING(json_payload), '$.content.role'), 'user') AS role,
  COALESCE(ARRAY_LENGTH(JSON_QUERY_ARRAY(TO_JSON_STRING(json_payload), '$.content.parts')), 0) AS parts_count,
  FORMAT_TIMESTAMP('%Y%m%d', timestamp) AS table_date
FROM ${logsSource}
WHERE (log_name LIKE '%gen_ai.user.message%' OR log_name LIKE '%gen_ai.user_message%' OR log_name LIKE '%gen_ai_user_message%')
QUALIFY ROW_NUMBER() OVER(PARTITION BY insert_id, timestamp ORDER BY timestamp DESC) = 1;`;
            }

            const tableDateExpr = sinkMessages.isWildcard
                ? '_TABLE_SUFFIX AS table_date'
                : "FORMAT_TIMESTAMP('%Y%m%d', timestamp) AS table_date";

            return `CREATE OR REPLACE VIEW \`${projectId}.${dataset}.v_consolidated_user_messages\` AS
SELECT 
  timestamp,
  severity,
  trace,
  spanId,
  COALESCE(JSON_VALUE(TO_JSON_STRING(jsonPayload), '$.content.role'), 'user') AS role,
  COALESCE(ARRAY_LENGTH(JSON_QUERY_ARRAY(TO_JSON_STRING(jsonPayload), '$.content.parts')), 0) AS parts_count,
  ${tableDateExpr}
FROM ${sinkMessages.tableRef}
QUALIFY ROW_NUMBER() OVER(PARTITION BY insertId, timestamp ORDER BY timestamp DESC) = 1;`;
        },
        getQuery: (projectId: string, dataset: string) => `SELECT
  DATE(timestamp) AS message_date,
  COALESCE(severity, 'DEFAULT') AS severity,
  COUNT(1) AS message_count
FROM \`${projectId}.${dataset}.v_consolidated_user_messages\`
GROUP BY 1, 2
ORDER BY 1 DESC
LIMIT 100;`,
        getRowsQuery: (projectId: string, dataset: string) => `SELECT
  timestamp,
  severity,
  role,
  parts_count,
  table_date,
  trace
FROM \`${projectId}.${dataset}.v_consolidated_user_messages\`
ORDER BY timestamp DESC
LIMIT 100;`
    },

    v_gemini_assist_activity: {
        id: 'v_gemini_assist_activity',
        viewName: 'v_gemini_assist_activity',
        title: 'Gemini Assist Activity',
        description: 'Assist-level queries, answers, and completion states from Enterprise assistants.',
        category: 'Gemini Enterprise',
        columns: [
            { key: 'timestamp', header: 'Timestamp', type: 'timestamp' },
            { key: 'user_email', header: 'User Email' },
            { key: 'method_name', header: 'Method', type: 'badge' },
            { key: 'answer_state', header: 'State', type: 'badge' },
            { key: 'user_query', header: 'User Query' },
            { key: 'assistant_response', header: 'Assistant Response' }
        ],
        getDdl: (projectId: string, dataset: string, tables?: Set<string> | string[]) => {
            const sinkActivity = resolveSinkTable(projectId, dataset, USER_ACTIVITY_TABLE, tables, {
                requiredColumns: ['timestamp', 'insertId', 'trace'],
            });
            if (!sinkActivity.hasAnyTable && hasTable(tables, '_AllLogs')) {
                const logsSource = getLogsSource(projectId, dataset, tables);
                return `CREATE OR REPLACE VIEW \`${projectId}.${dataset}.v_gemini_assist_activity\` AS
SELECT
  timestamp,
  trace,
  COALESCE(
    NULLIF(JSON_VALUE(TO_JSON_STRING(json_payload), '$.userIamPrincipal'), '<elided>'),
    NULLIF(JSON_VALUE(TO_JSON_STRING(json_payload), '$.useriamprincipal'), '<elided>'),
    JSON_VALUE(TO_JSON_STRING(json_payload), '$.request.userEvent.userPseudoId'),
    JSON_VALUE(TO_JSON_STRING(json_payload), '$.request.userInfo.userId')
  ) AS user_email,
  REGEXP_EXTRACT(
    COALESCE(
      JSON_VALUE(TO_JSON_STRING(json_payload), '$.logMetadata.methodName'),
      JSON_VALUE(TO_JSON_STRING(json_payload), '$.logmetadata.methodname')
    ),
    r'([A-Za-z]+)$'
  ) AS method_name,
  COALESCE(
    JSON_VALUE(TO_JSON_STRING(json_payload), '$.request.query.text'),
    (SELECT STRING_AGG(JSON_VALUE(p, '$.text'), '\\n') FROM UNNEST(JSON_QUERY_ARRAY(TO_JSON_STRING(json_payload), '$.request.query.parts')) p),
    JSON_VALUE(JSON_VALUE(TO_JSON_STRING(json_payload), '$.request.query'), '$.text'),
    (SELECT STRING_AGG(JSON_VALUE(p, '$.text'), '\\n') FROM UNNEST(JSON_QUERY_ARRAY(JSON_VALUE(TO_JSON_STRING(json_payload), '$.request.query'), '$.parts')) p),
    JSON_VALUE(TO_JSON_STRING(json_payload), '$.request.query')
  ) AS user_query,
  COALESCE(
    JSON_VALUE(TO_JSON_STRING(json_payload), '$.serviceTextReply'),
    JSON_VALUE(TO_JSON_STRING(json_payload), '$.servicetextreply'),
    JSON_VALUE(TO_JSON_STRING(json_payload), '$.response.answer.replies[0].content.text'),
    JSON_VALUE(TO_JSON_STRING(json_payload), '$.response.answer.replies[0].groundedContent.content.text'),
    JSON_VALUE(TO_JSON_STRING(json_payload), '$.response.answer.replies[0].groundedcontent.content.text')
  ) AS assistant_response,
  JSON_VALUE(TO_JSON_STRING(json_payload), '$.response.answer.name') AS answer_name,
  JSON_VALUE(TO_JSON_STRING(json_payload), '$.response.answer.state') AS answer_state
FROM ${logsSource}
WHERE log_name LIKE "%gemini_enterprise_user_activity%"
  AND REGEXP_EXTRACT(
    COALESCE(
      JSON_VALUE(TO_JSON_STRING(json_payload), '$.logMetadata.methodName'),
      JSON_VALUE(TO_JSON_STRING(json_payload), '$.logmetadata.methodname')
    ),
    r'([A-Za-z]+)$'
  ) IN ("StreamAssist", "Assist")
QUALIFY ROW_NUMBER() OVER(PARTITION BY insert_id, timestamp ORDER BY timestamp DESC) = 1;`;
            }

            return `CREATE OR REPLACE VIEW \`${projectId}.${dataset}.v_gemini_assist_activity\` AS
SELECT
  timestamp,
  trace,
  COALESCE(
    NULLIF(JSON_VALUE(TO_JSON_STRING(jsonPayload), '$.userIamPrincipal'), '<elided>'),
    NULLIF(JSON_VALUE(TO_JSON_STRING(jsonPayload), '$.useriamprincipal'), '<elided>'),
    JSON_VALUE(TO_JSON_STRING(jsonPayload), '$.request.userEvent.userPseudoId'),
    JSON_VALUE(TO_JSON_STRING(jsonPayload), '$.request.userInfo.userId')
  ) AS user_email,
  REGEXP_EXTRACT(
    COALESCE(
      JSON_VALUE(TO_JSON_STRING(jsonPayload), '$.logMetadata.methodName'),
      JSON_VALUE(TO_JSON_STRING(jsonPayload), '$.logmetadata.methodname')
    ),
    r'([A-Za-z]+)$'
  ) AS method_name,
  COALESCE(
    JSON_VALUE(TO_JSON_STRING(jsonPayload), '$.request.query.text'),
    (SELECT STRING_AGG(JSON_VALUE(p, '$.text'), '\\n') FROM UNNEST(JSON_QUERY_ARRAY(TO_JSON_STRING(jsonPayload), '$.request.query.parts')) p),
    JSON_VALUE(JSON_VALUE(TO_JSON_STRING(jsonPayload), '$.request.query'), '$.text'),
    (SELECT STRING_AGG(JSON_VALUE(p, '$.text'), '\\n') FROM UNNEST(JSON_QUERY_ARRAY(JSON_VALUE(TO_JSON_STRING(jsonPayload), '$.request.query'), '$.parts')) p),
    JSON_VALUE(TO_JSON_STRING(jsonPayload), '$.request.query')
  ) AS user_query,
  COALESCE(
    JSON_VALUE(TO_JSON_STRING(jsonPayload), '$.serviceTextReply'),
    JSON_VALUE(TO_JSON_STRING(jsonPayload), '$.servicetextreply'),
    JSON_VALUE(TO_JSON_STRING(jsonPayload), '$.response.answer.replies[0].content.text'),
    JSON_VALUE(TO_JSON_STRING(jsonPayload), '$.response.answer.replies[0].groundedContent.content.text'),
    JSON_VALUE(TO_JSON_STRING(jsonPayload), '$.response.answer.replies[0].groundedcontent.content.text')
  ) AS assistant_response,
  JSON_VALUE(TO_JSON_STRING(jsonPayload), '$.response.answer.name') AS answer_name,
  JSON_VALUE(TO_JSON_STRING(jsonPayload), '$.response.answer.state') AS answer_state
FROM ${sinkActivity.tableRef}
WHERE REGEXP_EXTRACT(
  COALESCE(
    JSON_VALUE(TO_JSON_STRING(jsonPayload), '$.logMetadata.methodName'),
    JSON_VALUE(TO_JSON_STRING(jsonPayload), '$.logmetadata.methodname')
  ),
  r'([A-Za-z]+)$'
) IN ("StreamAssist", "Assist")
QUALIFY ROW_NUMBER() OVER(PARTITION BY insertId, timestamp ORDER BY timestamp DESC) = 1;`;
        },
        getQuery: (projectId: string, dataset: string) => `SELECT
  DATE(timestamp) AS assist_date,
  method_name,
  COUNT(1) AS query_count
FROM \`${projectId}.${dataset}.v_gemini_assist_activity\`
GROUP BY 1, 2
ORDER BY 1 DESC
LIMIT 100;`,
        getRowsQuery: (projectId: string, dataset: string) => `SELECT
  timestamp,
  user_email,
  method_name,
  answer_state,
  user_query,
  assistant_response,
  trace
FROM \`${projectId}.${dataset}.v_gemini_assist_activity\`
ORDER BY timestamp DESC
LIMIT 100;`
    },

    v_gemini_search_activity: {
        id: 'v_gemini_search_activity',
        viewName: 'v_gemini_search_activity',
        title: 'Gemini Search Operations',
        description: 'Enterprise Search queries, data source retrieval operations, and caller emails.',
        category: 'Gemini Enterprise',
        columns: [
            { key: 'timestamp', header: 'Timestamp', type: 'timestamp' },
            { key: 'user_email', header: 'User Email' },
            { key: 'method_name', header: 'Method', type: 'badge' },
            { key: 'search_query', header: 'Search Query' },
            { key: 'attribution_token', header: 'Attribution Token', type: 'mono' }
        ],
        getDdl: (projectId: string, dataset: string, tables?: Set<string> | string[]) => {
            const sinkActivity = resolveSinkTable(projectId, dataset, USER_ACTIVITY_TABLE, tables, {
                requiredColumns: ['timestamp', 'insertId', 'trace'],
            });
            if (!sinkActivity.hasAnyTable && hasTable(tables, '_AllLogs')) {
                const logsSource = getLogsSource(projectId, dataset, tables);
                return `CREATE OR REPLACE VIEW \`${projectId}.${dataset}.v_gemini_search_activity\` AS
SELECT
  timestamp,
  COALESCE(trace, insert_id) AS trace,
  COALESCE(
    NULLIF(JSON_VALUE(TO_JSON_STRING(json_payload), '$.userIamPrincipal'), '<elided>'),
    NULLIF(JSON_VALUE(TO_JSON_STRING(json_payload), '$.useriamprincipal'), '<elided>'),
    JSON_VALUE(TO_JSON_STRING(json_payload), '$.request.userEvent.userPseudoId'),
    JSON_VALUE(TO_JSON_STRING(json_payload), '$.request.userInfo.userId')
  ) AS user_email,
  REGEXP_EXTRACT(
    COALESCE(
      JSON_VALUE(TO_JSON_STRING(json_payload), '$.logMetadata.methodName'),
      JSON_VALUE(TO_JSON_STRING(json_payload), '$.logmetadata.methodname')
    ),
    r'([A-Za-z]+)$'
  ) AS method_name,
  COALESCE(
    JSON_VALUE(TO_JSON_STRING(json_payload), '$.request.query'),
    JSON_VALUE(TO_JSON_STRING(json_payload), '$.request.searchQuery'),
    JSON_VALUE(TO_JSON_STRING(json_payload), '$.request.searchquery'),
    JSON_VALUE(TO_JSON_STRING(json_payload), '$.request.userEvent.searchInfo.searchQuery'),
    JSON_VALUE(TO_JSON_STRING(json_payload), '$.request.userevent.searchinfo.searchquery')
  ) AS search_query,
  COALESCE(
    JSON_VALUE(TO_JSON_STRING(json_payload), '$.response.attributionToken'),
    JSON_VALUE(TO_JSON_STRING(json_payload), '$.response.attributiontoken')
  ) AS attribution_token,
  ARRAY(
    SELECT JSON_VALUE(r, '$.id')
    FROM UNNEST(JSON_QUERY_ARRAY(TO_JSON_STRING(json_payload), '$.response.results')) r
  ) AS result_ids
FROM ${logsSource}
WHERE log_name LIKE "%gemini_enterprise_user_activity%"
  AND REGEXP_EXTRACT(
    COALESCE(
      JSON_VALUE(TO_JSON_STRING(json_payload), '$.logMetadata.methodName'),
      JSON_VALUE(TO_JSON_STRING(json_payload), '$.logmetadata.methodname')
    ),
    r'([A-Za-z]+)$'
  ) = "Search"
QUALIFY ROW_NUMBER() OVER(PARTITION BY insert_id, timestamp ORDER BY timestamp DESC) = 1;`;
            }

            return `CREATE OR REPLACE VIEW \`${projectId}.${dataset}.v_gemini_search_activity\` AS
SELECT
  timestamp,
  COALESCE(trace, insertId) AS trace,
  COALESCE(
    NULLIF(JSON_VALUE(TO_JSON_STRING(jsonPayload), '$.userIamPrincipal'), '<elided>'),
    NULLIF(JSON_VALUE(TO_JSON_STRING(jsonPayload), '$.useriamprincipal'), '<elided>'),
    JSON_VALUE(TO_JSON_STRING(jsonPayload), '$.request.userEvent.userPseudoId'),
    JSON_VALUE(TO_JSON_STRING(jsonPayload), '$.request.userInfo.userId')
  ) AS user_email,
  REGEXP_EXTRACT(
    COALESCE(
      JSON_VALUE(TO_JSON_STRING(jsonPayload), '$.logMetadata.methodName'),
      JSON_VALUE(TO_JSON_STRING(jsonPayload), '$.logmetadata.methodname')
    ),
    r'([A-Za-z]+)$'
  ) AS method_name,
  COALESCE(
    JSON_VALUE(TO_JSON_STRING(jsonPayload), '$.request.query'),
    JSON_VALUE(TO_JSON_STRING(jsonPayload), '$.request.searchQuery'),
    JSON_VALUE(TO_JSON_STRING(jsonPayload), '$.request.searchquery'),
    JSON_VALUE(TO_JSON_STRING(jsonPayload), '$.request.userEvent.searchInfo.searchQuery'),
    JSON_VALUE(TO_JSON_STRING(jsonPayload), '$.request.userevent.searchinfo.searchquery')
  ) AS search_query,
  COALESCE(
    JSON_VALUE(TO_JSON_STRING(jsonPayload), '$.response.attributionToken'),
    JSON_VALUE(TO_JSON_STRING(jsonPayload), '$.response.attributiontoken')
  ) AS attribution_token,
  ARRAY(
    SELECT JSON_VALUE(r, '$.id')
    FROM UNNEST(JSON_QUERY_ARRAY(TO_JSON_STRING(jsonPayload), '$.response.results')) r
  ) AS result_ids
FROM ${sinkActivity.tableRef}
WHERE REGEXP_EXTRACT(
  COALESCE(
    JSON_VALUE(TO_JSON_STRING(jsonPayload), '$.logMetadata.methodName'),
    JSON_VALUE(TO_JSON_STRING(jsonPayload), '$.logmetadata.methodname')
  ),
  r'([A-Za-z]+)$'
) = "Search"
QUALIFY ROW_NUMBER() OVER(PARTITION BY insertId, timestamp ORDER BY timestamp DESC) = 1;`;
        },
        getQuery: (projectId: string, dataset: string) => `SELECT
  DATE(timestamp) AS search_date,
  COUNT(1) AS search_count
FROM \`${projectId}.${dataset}.v_gemini_search_activity\`
GROUP BY 1
ORDER BY 1 DESC
LIMIT 100;`,
        getRowsQuery: (projectId: string, dataset: string) => `SELECT
  timestamp,
  user_email,
  method_name,
  search_query,
  attribution_token,
  trace
FROM \`${projectId}.${dataset}.v_gemini_search_activity\`
ORDER BY timestamp DESC
LIMIT 100;`
    },
};
