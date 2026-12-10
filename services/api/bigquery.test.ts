/**
 * Copyright 2026 Google LLC
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { gapiRequest } from './core';
import {
  runBigQueryQuery,
  dryRunBigQueryQuery,
  getDataset,
  updateDatasetAccess,
  listBigQueryDatasets,
  listBigQueryTables,
  createBigQueryTable,
  insertBigQueryRows,
  BIGQUERY_QUERY_TIMEOUT_MS,
  BIGQUERY_POLL_TIMEOUT_MS,
  BIGQUERY_MAX_POLLS,
  BIGQUERY_MAX_PAGES,
  BIGQUERY_MAX_ROWS,
  BIGQUERY_MAX_LIST_PAGES,
} from './bigquery';
import {
  OPERATIONAL_VIEWS,
  VIEW_CATEGORIES,
  USER_ACTIVITY_TABLE,
  USER_MESSAGE_TABLE,
  AI_CHOICE_TABLE,
  INFERENCE_DETAILS_TABLE,
  applyRawSinkPartitionPruning,
  buildMainTableSubqueryForView,
  hasShardedTable,
  hasMainTablesForView,
  resolveSinkTable,
  assertSafeIdentifier,
} from '../../components/dashboard/operational/analyticsData';
import { OPERATIONAL_VIEWS_METADATA } from '../../components/dashboard/operational/analyticsMetadata';

vi.mock('./core', () => ({
  gapiRequest: vi.fn(),
}));

const mockedGapi = vi.mocked(gapiRequest);

describe('runBigQueryQuery', () => {
  beforeEach(() => {
    mockedGapi.mockReset();
  });

  it('sends timeoutMs with the jobs.query request and returns immediately when the job is complete', async () => {
    mockedGapi.mockResolvedValueOnce({ jobComplete: true, rows: [{ f: [{ v: '1' }] }] });

    const res = await runBigQueryQuery('proj-a', 'SELECT 1');

    expect(res.rows).toEqual([{ f: [{ v: '1' }] }]);
    expect(mockedGapi).toHaveBeenCalledTimes(1);
    const [url, method, project, , body] = mockedGapi.mock.calls[0];
    expect(url).toBe('https://bigquery.googleapis.com/bigquery/v2/projects/proj-a/queries');
    expect(method).toBe('POST');
    expect(project).toBe('proj-a');
    expect(body).toEqual({ query: 'SELECT 1', useLegacySql: false, timeoutMs: BIGQUERY_QUERY_TIMEOUT_MS });
  });

  it('long-polls jobs.getQueryResults with location until jobComplete is true', async () => {
    mockedGapi
      .mockResolvedValueOnce({ jobComplete: false, jobReference: { projectId: 'proj-a', jobId: 'job_1', location: 'US' } })
      .mockResolvedValueOnce({ jobComplete: false, jobReference: { projectId: 'proj-a', jobId: 'job_1', location: 'US' } })
      .mockResolvedValueOnce({ jobComplete: true, rows: [{ f: [{ v: '42' }] }] });

    const res = await runBigQueryQuery('proj-a', 'SELECT 42');

    expect(res.rows).toEqual([{ f: [{ v: '42' }] }]);
    expect(mockedGapi).toHaveBeenCalledTimes(3);
    for (const call of mockedGapi.mock.calls.slice(1)) {
      expect(call[0]).toBe(
        `https://bigquery.googleapis.com/bigquery/v2/projects/proj-a/queries/job_1?timeoutMs=${BIGQUERY_POLL_TIMEOUT_MS}&location=US`
      );
      expect(call[1]).toBe('GET');
    }
  });

  it('throws when an incomplete job has no jobReference to poll', async () => {
    mockedGapi.mockResolvedValueOnce({ jobComplete: false });
    await expect(runBigQueryQuery('proj-a', 'SELECT 1')).rejects.toThrow(/no job reference/i);
  });

  it('throws an explicit error when a polled result contains a BigQuery error', async () => {
    mockedGapi
      .mockResolvedValueOnce({ jobComplete: false, jobReference: { projectId: 'proj-a', jobId: 'job_2' } })
      .mockResolvedValueOnce({ error: { message: 'Resources exceeded during query execution' } });

    await expect(runBigQueryQuery('proj-a', 'SELECT 1')).rejects.toThrow('Resources exceeded during query execution');
  });

  it('stops after BIGQUERY_MAX_POLLS and reports the stuck job instead of looping forever', async () => {
    mockedGapi.mockResolvedValue({ jobComplete: false, jobReference: { projectId: 'proj-a', jobId: 'job_stuck' } });

    await expect(runBigQueryQuery('proj-a', 'SELECT 1')).rejects.toThrow(
      `BigQuery job job_stuck did not complete after ${BIGQUERY_MAX_POLLS} polling attempts.`
    );
    expect(mockedGapi).toHaveBeenCalledTimes(1 + BIGQUERY_MAX_POLLS);
  });

  it('waits at least 10 minutes in total before giving up (30-day raw scans measured 235s at 80k users)', () => {
    expect(BIGQUERY_QUERY_TIMEOUT_MS + BIGQUERY_MAX_POLLS * BIGQUERY_POLL_TIMEOUT_MS).toBeGreaterThanOrEqual(600000);
  });

  it('returns an embedded error from the initial request to the caller without polling', async () => {
    mockedGapi.mockResolvedValueOnce({ error: { message: 'Unrecognized name: foo' } });
    const res = await runBigQueryQuery('proj-a', 'SELECT foo');
    expect(res.error?.message).toBe('Unrecognized name: foo');
    expect(mockedGapi).toHaveBeenCalledTimes(1);
  });

  it('follows pageToken pagination across multiple pages and combines all rows', async () => {
    mockedGapi
      .mockResolvedValueOnce({
        jobComplete: true,
        jobReference: { projectId: 'proj-a', jobId: 'job_paged', location: 'EU' },
        rows: [{ f: [{ v: 'row-1' }] }],
        pageToken: 'tok_2',
      })
      .mockResolvedValueOnce({
        jobComplete: true,
        rows: [{ f: [{ v: 'row-2' }] }],
        pageToken: 'tok_3',
      })
      .mockResolvedValueOnce({
        jobComplete: true,
        rows: [{ f: [{ v: 'row-3' }] }],
      });

    const res = await runBigQueryQuery('proj-a', 'SELECT x FROM large_table');

    expect(res.rows).toEqual([{ f: [{ v: 'row-1' }] }, { f: [{ v: 'row-2' }] }, { f: [{ v: 'row-3' }] }]);
    expect(res.pageToken).toBeUndefined();
    expect(mockedGapi).toHaveBeenCalledTimes(3);
    expect(mockedGapi.mock.calls[1][0]).toContain('pageToken=tok_2');
    expect(mockedGapi.mock.calls[1][0]).toContain('location=EU');
    expect(mockedGapi.mock.calls[2][0]).toContain('pageToken=tok_3');
  });

  it('caps pagination safely at BIGQUERY_MAX_PAGES and propagates pagination errors (negative test)', async () => {
    mockedGapi.mockImplementation(async () => ({
      jobComplete: true,
      jobReference: { projectId: 'proj-a', jobId: 'job_huge', location: 'US' },
      rows: [{ f: [{ v: 'r' }] }],
      pageToken: 'always_more',
    }));

    const capped = await runBigQueryQuery('proj-a', 'SELECT * FROM huge_table');
    expect(mockedGapi).toHaveBeenCalledTimes(BIGQUERY_MAX_PAGES);
    expect(capped.rows).toHaveLength(BIGQUERY_MAX_PAGES);
    expect(capped.pageToken).toBe('always_more');
    expect(capped.truncated).toBe(true);

    mockedGapi.mockReset();
    mockedGapi
      .mockResolvedValueOnce({
        jobComplete: true,
        jobReference: { projectId: 'proj-a', jobId: 'job_err_page' },
        rows: [{ f: [{ v: 'r1' }] }],
        pageToken: 'tok_fail',
      })
      .mockResolvedValueOnce({
        error: { message: '429 Quota exceeded during pagination' },
      });

    await expect(runBigQueryQuery('proj-a', 'SELECT * FROM t')).rejects.toThrow(
      '429 Quota exceeded during pagination',
    );
  });

  it('sets truncated=true when page rows exceed BIGQUERY_MAX_ROWS even if final page has no nextToken, and truncated=false when complete', async () => {
    const bigRow = { f: [{ v: 'x' }] };
    const firstPageRows = Array.from({ length: BIGQUERY_MAX_ROWS - 1 }, () => bigRow);
    const secondPageRows = [bigRow, bigRow, bigRow]; // exceeds remainingCapacity (1)

    mockedGapi
      .mockResolvedValueOnce({
        jobComplete: true,
        jobReference: { projectId: 'proj-a', jobId: 'job_rowcap', location: 'US' },
        rows: firstPageRows,
        pageToken: 'page_2',
      })
      .mockResolvedValueOnce({
        jobComplete: true,
        rows: secondPageRows,
        // no pageToken — last page, yet we had to slice rows!
      });

    const res = await runBigQueryQuery('proj-a', 'SELECT x FROM cap_table');
    expect(res.rows).toHaveLength(BIGQUERY_MAX_ROWS);
    expect(res.pageToken).toBeUndefined();
    expect(res.truncated).toBe(true);

    mockedGapi.mockReset();
    mockedGapi.mockResolvedValueOnce({
      jobComplete: true,
      rows: [{ f: [{ v: 'ok' }] }],
    });
    const complete = await runBigQueryQuery('proj-a', 'SELECT 1');
    expect(complete.truncated).toBe(false);
  });

  it('forwards location on initial POST and GET polls and aborts polling cleanly when AbortSignal fires', async () => {
    const controller = new AbortController();

    mockedGapi
      .mockResolvedValueOnce({
        jobComplete: false,
        jobReference: { projectId: 'proj-a', jobId: 'job_eu' },
      })
      .mockImplementationOnce(async () => {
        controller.abort();
        return {
          jobComplete: false,
          jobReference: { projectId: 'proj-a', jobId: 'job_eu' },
        };
      });

    await expect(
      runBigQueryQuery('proj-a', 'SELECT 1', { location: 'EU', signal: controller.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' });

    expect(mockedGapi).toHaveBeenCalledTimes(2);
    expect(mockedGapi.mock.calls[0][4]).toEqual({
      query: 'SELECT 1',
      useLegacySql: false,
      timeoutMs: BIGQUERY_QUERY_TIMEOUT_MS,
      location: 'EU',
    });
    expect(mockedGapi.mock.calls[1][0]).toContain('location=EU');

    // Already-aborted signal rejects before making any network call
    mockedGapi.mockReset();
    await expect(
      runBigQueryQuery('proj-a', 'SELECT 1', { signal: controller.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(mockedGapi).not.toHaveBeenCalled();
  });

  it('URL-encodes projectId, datasetId, and tableId in REST paths and caps list pagination at 50 pages', async () => {
    mockedGapi.mockResolvedValueOnce({ datasetReference: { projectId: 'p/1', datasetId: 'd?2' } });
    await getDataset('p/1', 'd?2');
    expect(mockedGapi.mock.calls[0][0]).toBe(
      'https://bigquery.googleapis.com/bigquery/v2/projects/p%2F1/datasets/d%3F2',
    );

    mockedGapi.mockResolvedValueOnce({ datasetReference: { projectId: 'p/1', datasetId: 'd#2' } });
    await updateDatasetAccess('p/1', 'd#2', []);
    expect(mockedGapi.mock.calls[1][0]).toBe(
      'https://bigquery.googleapis.com/bigquery/v2/projects/p%2F1/datasets/d%232',
    );

    mockedGapi.mockResolvedValueOnce({ tableReference: { projectId: 'p/1', datasetId: 'd/2', tableId: 't/3' } });
    await createBigQueryTable('p/1', 'd/2', 't/3');
    expect(mockedGapi.mock.calls[2][0]).toBe(
      'https://bigquery.googleapis.com/bigquery/v2/projects/p%2F1/datasets/d%2F2/tables',
    );

    mockedGapi.mockResolvedValueOnce({});
    await insertBigQueryRows('p/1', 'd/2', 't?3&x=1', [{ a: 1 }]);
    expect(mockedGapi.mock.calls[3][0]).toBe(
      'https://bigquery.googleapis.com/bigquery/v2/projects/p%2F1/datasets/d%2F2/tables/t%3F3%26x%3D1/insertAll',
    );

    // Cap listBigQueryDatasets at BIGQUERY_MAX_LIST_PAGES (50)
    mockedGapi.mockReset();
    mockedGapi.mockImplementation(async () => ({
      datasets: [{ datasetReference: { projectId: 'proj-a', datasetId: 'ds' } }],
      nextPageToken: 'infinite_token',
    }));
    const dsRes = await listBigQueryDatasets('proj-a');
    expect(BIGQUERY_MAX_LIST_PAGES).toBe(50);
    expect(mockedGapi).toHaveBeenCalledTimes(50);
    expect(dsRes.datasets).toHaveLength(50);
    expect(dsRes.nextPageToken).toBe('infinite_token');

    // Cap listBigQueryTables at BIGQUERY_MAX_LIST_PAGES (50)
    mockedGapi.mockReset();
    mockedGapi.mockImplementation(async () => ({
      tables: [{ tableReference: { projectId: 'proj-a', datasetId: 'ds', tableId: 'tbl' } }],
      nextPageToken: 'infinite_tbl_token',
    }));
    const tblRes = await listBigQueryTables('proj-a', 'ds/sub');
    expect(mockedGapi).toHaveBeenCalledTimes(50);
    expect(mockedGapi.mock.calls[0][0]).toContain('/datasets/ds%2Fsub/tables');
    expect(tblRes.tables).toHaveLength(50);
    expect(tblRes.nextPageToken).toBe('infinite_tbl_token');
  });
});

describe('dryRunBigQueryQuery', () => {
  beforeEach(() => {
    mockedGapi.mockReset();
  });

  it('sends dryRun: true and parses totalBytesProcessed as a number', async () => {
    mockedGapi.mockResolvedValueOnce({ totalBytesProcessed: '123456789' });
    const res = await dryRunBigQueryQuery('proj-a', 'SELECT 1');
    expect(res.totalBytesProcessed).toBe(123456789);
    expect(mockedGapi.mock.calls[0][4]).toEqual({ query: 'SELECT 1', useLegacySql: false, dryRun: true });
  });

  it('rejects a missing or non-numeric totalBytesProcessed instead of reporting 0 bytes', async () => {
    mockedGapi.mockResolvedValueOnce({});
    await expect(dryRunBigQueryQuery('proj-a', 'SELECT 1')).rejects.toThrow(/invalid totalBytesProcessed/);
    mockedGapi.mockResolvedValueOnce({ totalBytesProcessed: 'NaN_bytes' });
    await expect(dryRunBigQueryQuery('proj-a', 'SELECT 1')).rejects.toThrow(/invalid totalBytesProcessed/);
  });

  it('throws the BigQuery validation error for an invalid query', async () => {
    mockedGapi.mockResolvedValueOnce({ error: { message: 'Syntax error: Unexpected end of script' } });
    await expect(dryRunBigQueryQuery('proj-a', 'SELECT')).rejects.toThrow('Syntax error: Unexpected end of script');
  });
});

describe('BigQuery operational views, partition pruning & sink resolution', () => {
  it('parenthesizes OR clauses during raw sink partition pruning so AND > OR cannot bypass timestamp pruning', () => {
    const rawOrQuery = `SELECT timestamp
FROM \`proj.ds._AllLogs\`
WHERE log_name LIKE '%gen_ai.user_message%' OR log_name LIKE '%gen_ai_user_message%'
QUALIFY ROW_NUMBER() OVER(PARTITION BY insert_id, timestamp ORDER BY timestamp DESC) = 1`;

    const pruned = applyRawSinkPartitionPruning(rawOrQuery, 30);
    expect(pruned).toContain(
      "WHERE timestamp >= TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 30 DAY) AND (log_name LIKE '%gen_ai.user_message%' OR log_name LIKE '%gen_ai_user_message%')",
    );

    const msgSubquery = buildMainTableSubqueryForView(
      'v_consolidated_user_messages',
      'proj',
      'ds',
      new Set(['_AllLogs']),
    );
    expect(msgSubquery).toContain("WHERE timestamp >= TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 30 DAY) AND ((log_name LIKE '%gen_ai.user.message%' OR log_name LIKE '%gen_ai.user_message%' OR log_name LIKE '%gen_ai_user_message%'))");

    const choiceSubquery = buildMainTableSubqueryForView(
      'v_consolidated_ai_choices',
      'proj',
      'ds',
      new Set(['_AllLogs']),
    );
    expect(choiceSubquery).toContain("WHERE timestamp >= TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 30 DAY) AND ((log_name LIKE '%gen_ai.choice%' OR log_name LIKE '%gen_ai_choice%'))");
  });

  it('keeps v_user_connector_usage All-Time unpruned while pruning v_user_connector_usage_30d and its expired shards', () => {
    const tables = new Set([
      `${USER_ACTIVITY_TABLE}_20240101`,
      `${USER_ACTIVITY_TABLE}_20261120`,
      `${USER_ACTIVITY_TABLE}_20261129`,
    ]);
    const allTimeQuery = OPERATIONAL_VIEWS.v_user_connector_usage.getQuery('proj', 'ds');
    const allTimeRows = OPERATIONAL_VIEWS.v_user_connector_usage.getRowsQuery('proj', 'ds');
    const allTimeSubquery = buildMainTableSubqueryForView('v_user_connector_usage', 'proj', 'ds', tables);
    expect(allTimeQuery).not.toContain('TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 30 DAY)');
    expect(allTimeRows).not.toContain('TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 30 DAY)');
    expect(allTimeSubquery).not.toContain('TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 30 DAY)');
    expect(allTimeSubquery).toContain(`${USER_ACTIVITY_TABLE}_20240101`);

    const d30Subquery = buildMainTableSubqueryForView('v_user_connector_usage_30d', 'proj', 'ds', tables);
    expect(d30Subquery).toContain('TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 30 DAY)');
    expect(d30Subquery).not.toContain(`${USER_ACTIVITY_TABLE}_20240101`);
  });

  it('validates YYYYMMDD shards in hasShardedTable, projects only requiredColumns, prunes expired shards, and rejects unsafe identifiers', () => {
    const backupOnly = new Set([`${USER_ACTIVITY_TABLE}_backup`, `${USER_ACTIVITY_TABLE}_2026110X`]);
    expect(hasShardedTable(backupOnly, USER_ACTIVITY_TABLE)).toBe(false);
    const resolvedBackup = resolveSinkTable('proj', 'ds', USER_ACTIVITY_TABLE, backupOnly);
    expect(resolvedBackup.isWildcard).toBe(false);
    expect(resolvedBackup.hasAnyTable).toBe(false);

    const multiShards = new Set([
      `${USER_ACTIVITY_TABLE}_20250101`,
      `${USER_ACTIVITY_TABLE}_20261120`,
      `${USER_ACTIVITY_TABLE}_20261129`,
    ]);
    const resolved = resolveSinkTable('proj', 'ds', USER_ACTIVITY_TABLE, multiShards, {
      requiredColumns: ['timestamp', 'insertId', 'trace'],
      lookbackDays: 30,
      now: new Date('2026-11-30T00:00:00Z'),
    });
    expect(resolved.tableRef).toContain('SELECT timestamp, insertId, trace, PARSE_JSON');
    expect(resolved.tableRef).not.toContain('spanId');
    expect(resolved.tableRef).not.toContain('severity');
    expect(resolved.tableRef).toContain(`${USER_ACTIVITY_TABLE}_20261129`);
    expect(resolved.tableRef).toContain(`${USER_ACTIVITY_TABLE}_20261120`);
    expect(resolved.tableRef).not.toContain(`${USER_ACTIVITY_TABLE}_20250101`);

    // Adversarial SQL injection rejection
    expect(() => assertSafeIdentifier('proj`; DROP TABLE x; --', 'project')).toThrow(/Invalid BigQuery project/);
    expect(() => resolveSinkTable('proj', 'ds; DELETE FROM x', USER_ACTIVITY_TABLE)).toThrow(/Invalid BigQuery dataset/);
    expect(() => resolveSinkTable('proj', 'ds', "tbl' OR 1=1")).toThrow(/Invalid BigQuery table/);
    expect(() => OPERATIONAL_VIEWS.v_consolidated_user_activity.getDdl('proj`; --', 'ds')).toThrow(/Invalid BigQuery project/);
  });

  it('enforces standardized source precedence (dedicated sink > _AllLogs > legacy tables) and fixes gemini_genai_telemetry mismatch', () => {
    const allSources = new Set([
      USER_ACTIVITY_TABLE,
      USER_MESSAGE_TABLE,
      AI_CHOICE_TABLE,
      INFERENCE_DETAILS_TABLE,
      '_AllLogs',
      'gemini_assist_activity',
      'gemini_genai_telemetry',
    ]);

    // When dedicated sink tables exist alongside _AllLogs and legacy tables, every view prefers the sink table
    for (const [viewId, def] of Object.entries(OPERATIONAL_VIEWS)) {
      const ddl = def.getDdl('proj', 'ds', allSources);
      expect(ddl, `${viewId} should prefer dedicated sink over _AllLogs`).not.toContain('._AllLogs`');
    }
    expect(OPERATIONAL_VIEWS.v_consolidated_user_activity.getDdl('proj', 'ds', allSources)).not.toContain('FROM `proj.ds.gemini_assist_activity`');
    expect(OPERATIONAL_VIEWS.v_consolidated_ai_choices.getDdl('proj', 'ds', allSources)).not.toContain('FROM `proj.ds.gemini_genai_telemetry`');

    // When sink tables are absent and _AllLogs + legacy exist, _AllLogs wins over legacy
    const allLogsAndLegacy = new Set(['_AllLogs', 'gemini_assist_activity', 'gemini_genai_telemetry']);
    expect(OPERATIONAL_VIEWS.v_consolidated_user_activity.getDdl('proj', 'ds', allLogsAndLegacy)).toContain('._AllLogs`');
    expect(OPERATIONAL_VIEWS.v_consolidated_ai_choices.getDdl('proj', 'ds', allLogsAndLegacy)).toContain('._AllLogs`');

    // Legacy tables used only when neither sink tables nor _AllLogs exist
    const legacyOnly = new Set(['gemini_assist_activity', 'gemini_genai_telemetry']);
    expect(OPERATIONAL_VIEWS.v_consolidated_user_activity.getDdl('proj', 'ds', legacyOnly)).toContain('FROM `proj.ds.gemini_assist_activity`');
    expect(OPERATIONAL_VIEWS.v_consolidated_ai_choices.getDdl('proj', 'ds', legacyOnly)).toContain('FROM `proj.ds.gemini_genai_telemetry`');

    // Main Tables mode must NOT claim v_gemini_genai_telemetry is available from legacy gemini_genai_telemetry alone
    expect(hasMainTablesForView('v_gemini_genai_telemetry', new Set(['gemini_genai_telemetry']))).toBe(false);
    expect(hasMainTablesForView('v_gemini_genai_telemetry', new Set([INFERENCE_DETAILS_TABLE]))).toBe(true);
  });

  it('includes timestamp in QUALIFY dedup windows, uses latest-row feedback coherence, SAFE_CAST tokens, and syncs metadata/categories', () => {
    // 1. Partition-pruning-friendly QUALIFY keys across all 5 deduped views
    for (const viewId of [
      'v_consolidated_user_messages',
      'v_gemini_assist_activity',
      'v_gemini_search_activity',
      'v_consolidated_ai_choices',
      'v_gemini_genai_telemetry',
    ]) {
      const sinkDdl = OPERATIONAL_VIEWS[viewId].getDdl('proj', 'ds', new Set([USER_ACTIVITY_TABLE, USER_MESSAGE_TABLE, AI_CHOICE_TABLE, INFERENCE_DETAILS_TABLE]));
      const allLogsDdl = OPERATIONAL_VIEWS[viewId].getDdl('proj', 'ds', new Set(['_AllLogs']));
      expect(sinkDdl, `${viewId} sink QUALIFY missing timestamp`).toMatch(/PARTITION BY (?:t\.)?insertId,\s*(?:t\.)?timestamp/);
      expect(allLogsDdl, `${viewId} _AllLogs QUALIFY missing timestamp`).toMatch(/PARTITION BY (?:t\.)?insert_id,\s*(?:t\.)?timestamp/);
    }

    // 2. Feedback views in sink mode use interaction_events QUALIFY ROW_NUMBER (no lexicographical MAX OVER)
    for (const fbView of ['v_agent_feedback', 'v_admin_feedback_review', 'v_agent_feedback_detailed']) {
      const sinkDdl = OPERATIONAL_VIEWS[fbView].getDdl('proj', 'ds', new Set([USER_ACTIVITY_TABLE]));
      expect(sinkDdl, `${fbView} must not use MAX(...) OVER`).not.toMatch(/MAX\s*\(IF\(/);
      expect(sinkDdl).toContain('interaction_events AS');
      expect(sinkDdl).toContain('PARTITION BY assist_token');
    }

    // 3. GenAI telemetry SQL correctness
    const telemetryDdl = OPERATIONAL_VIEWS.v_gemini_genai_telemetry.getDdl('proj', 'ds', new Set([INFERENCE_DETAILS_TABLE]));
    expect(telemetryDdl).toContain("WHERE JSON_VALUE(m, '$.role') = 'user'");
    expect(telemetryDdl).toContain("r'(?:[-_][0-9]{10,})$'");
    expect(telemetryDdl).toContain('SAFE_CAST(SAFE_CAST(');
    expect(telemetryDdl).not.toMatch(/\bCAST\s*\(\s*COALESCE\(\s*JSON_VALUE\([^)]*tokens/);

    const telemetryQuery = OPERATIONAL_VIEWS.v_gemini_genai_telemetry.getQuery('proj', 'ds');
    expect(telemetryQuery).toContain('[SAFE_OFFSET(50)]');
    expect(telemetryQuery).toContain('[SAFE_OFFSET(95)]');
    expect(telemetryQuery).toContain('ORDER BY (COALESCE(total_input_tokens, 0) + COALESCE(total_output_tokens, 0)) DESC');

    // 4. Assist/Search/Feedback extractions & row queries
    expect(OPERATIONAL_VIEWS.v_gemini_assist_activity.getDdl('proj', 'ds', new Set([USER_ACTIVITY_TABLE]))).toContain('groundedContent.content.text');
    expect(OPERATIONAL_VIEWS.v_agent_feedback_detailed.getDdl('proj', 'ds', new Set([USER_ACTIVITY_TABLE]))).toContain('groundedContent.content.text');
    expect(OPERATIONAL_VIEWS.v_gemini_search_activity.getDdl('proj', 'ds', new Set([USER_ACTIVITY_TABLE]))).toContain('$.request.searchquery');
    expect(OPERATIONAL_VIEWS.v_gemini_search_activity.getDdl('proj', 'ds', new Set([USER_ACTIVITY_TABLE]))).toContain('searchInfo.searchQuery');
    expect(OPERATIONAL_VIEWS.v_agent_feedback.getQuery('proj', 'ds')).toContain("COALESCE(agent_name, 'General Assistant') AS agent_name");

    const adminRows = OPERATIONAL_VIEWS.v_admin_feedback_review.getRowsQuery('proj', 'ds');
    expect(adminRows.indexOf('feedback_comment')).toBeLessThan(adminRows.indexOf('feedback_reasons'));
    const detailedRows = OPERATIONAL_VIEWS.v_agent_feedback_detailed.getRowsQuery('proj', 'ds');
    expect(detailedRows).toContain('underlying_agent_id');
    expect(detailedRows).toContain('gemini_enterprise_app_id');
    expect(detailedRows).toContain('feedback_reasons');

    // 5. Categories & metadata alignment
    for (const section of VIEW_CATEGORIES) {
      for (const item of section.items) {
        expect(item.count, `Static mock count should be removed from ${item.id}`).toBeUndefined();
      }
    }
    expect(OPERATIONAL_VIEWS.v_gemini_genai_telemetry.category).toBe('Model & Telemetry');
    expect(OPERATIONAL_VIEWS.v_consolidated_ai_choices.category).toBe('Model & Telemetry');
    expect(OPERATIONAL_VIEWS_METADATA.live_activity.sourceTables.some((s) => s.includes('gem_accel_user_activity'))).toBe(true);
    expect(OPERATIONAL_VIEWS_METADATA.v_user_connector_usage_30d.sourceTables).not.toContain('v_user_connector_usage');
    expect(JSON.stringify(OPERATIONAL_VIEWS_METADATA)).not.toMatch(/JSON_VALUE\(json_payload\./);
  });
});
