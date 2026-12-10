/**
 * Copyright 2024 Google LLC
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

import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
    OPERATIONAL_VIEWS,
    FALLBACK_SNAPSHOT,
    DataSourceMode,
    hasMainTablesForView,
    rewriteViewQueryToMainTables,
    toggleWildcardInDdl,
    getEmptyViewDdl
} from '../components/dashboard/operational/analyticsData';
import { runBigQueryQuery, gapiRequest, BigQueryQueryResponse } from '../services/apiService';
import { toErrorMessage } from '../utils/errors';

interface BigQueryTableRow {
    f?: Array<{ v?: unknown }>;
    [key: string]: unknown;
}

/**
 * Overview cards/charts aggregate only the most recent N days. Previously these queries had
 * no time filter and re-scanned all retained history on every page load.
 */
export const OPERATIONAL_LOOKBACK_DAYS = 30;
const LOOKBACK_START_SQL = `TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL ${OPERATIONAL_LOOKBACK_DAYS} DAY)`;
/**
 * Max overview query tasks running at once. `globalApiLimiter` allows 6 in-flight API calls and
 * each BigQuery call may hold a slot for up to 30s, so 3 leaves headroom for the rest of the UI.
 */
export const OPERATIONAL_QUERY_CONCURRENCY = 3;

export interface SchemaValidationIssue {
    target: string;
    kind: 'table' | 'view';
    severity: 'error' | 'warning';
    message: string;
    remediationViewId?: string;
}

export interface SchemaValidationReport {
    checkedAt: string;
    tablesChecked: number;
    viewsChecked: number;
    healthyCount: number;
    issues: SchemaValidationIssue[];
}

export interface OperationalLiveData {
    dailyActivity?: Array<{ date: string; count: number }>;
    activitySummary?: {
        totalInteractions: number;
        uniqueSessions: number;
        uniqueUsers: number;
    };
    agentPopularity?: Array<{ name: string; value: number }>;
    genaiTokens?: Array<{
        agent: string;
        inputTokens: number;
        outputTokens: number;
        calls: number;
        inferenceCount?: number;
        avgStepLatencyMs?: number;
        p50LatencyMs?: number;
        p95LatencyMs?: number;
    }>;
    telemetrySummary?: {
        totalCalls: number;
        totalInputTokens: number;
        totalOutputTokens: number;
        totalToolCalls?: number;
        avgStepLatencyMs?: number;
        p50LatencyMs?: number;
        p95LatencyMs?: number;
        stopCount?: number;
    };
    toolInvocations?: Array<{ tool: string; count: number }>;
    connectorUsage?: Array<{ connector: string; calls: number }>;
    connectorSummary?: {
        totalInvocations: number;
        uniqueConnectors: number;
        uniqueUsers?: number;
    };
    topConnectorUsers?: Array<{ user: string; calls: number }>;
    aiChoices?: Array<{ name: string; value: number }>;
    feedback?: Array<{ agent: string; thumbsUp: number; thumbsDown: number; total: number }>;
}

const parseTelemetryTimestampMs = (raw: unknown): number | null => {
    if (typeof raw === 'number' && Number.isFinite(raw)) {
        if (raw <= 0) return null;
        return raw > 1e12 ? raw : raw * 1000;
    }
    if (typeof raw !== 'string' || !raw.trim()) return null;
    const trimmed = raw.trim();
    const num = Number(trimmed);
    if (Number.isFinite(num) && num > 0 && trimmed.length >= 10 && !trimmed.includes('-')) {
        return num > 1e12 ? Math.round(num) : Math.round(num * 1000);
    }
    const isoCandidate = trimmed.includes('T')
        ? trimmed
        : `${trimmed.replace(' ', 'T')}${trimmed.endsWith('Z') || /[+-]\d{2}:?\d{2}$/.test(trimmed) ? '' : 'Z'}`;
    const parsed = Date.parse(isoCandidate);
    return Number.isNaN(parsed) || parsed <= 0 ? null : parsed;
};

export type EnrichedTelemetryRow<T> = T & {
    step_index?: string | number;
    is_final_step?: string | boolean;
    step_latency_ms?: string | number | null;
    trace_duration_ms?: string | number | null;
};

export const enrichTelemetryRowsWithLatency = <T extends Record<string, unknown>>(
    rows: T[]
): Array<EnrichedTelemetryRow<T>> => {
    if (!Array.isArray(rows) || rows.length === 0) return rows;

    const traceGroups = new Map<string, Array<{ index: number; tsMs: number }>>();
    rows.forEach((row, index) => {
        const trace = typeof row.trace === 'string' ? row.trace.trim() : '';
        const tsMs = parseTelemetryTimestampMs(row.timestamp);
        if (!trace || tsMs === null) return;
        const group = traceGroups.get(trace) || [];
        group.push({ index, tsMs });
        traceGroups.set(trace, group);
    });

    const computedByIndex = new Map<
        number,
        {
            stepIndex: number;
            isFinalStep: boolean;
            stepLatencyMs: number | null;
            traceDurationMs: number | null;
        }
    >();

    for (const group of traceGroups.values()) {
        group.sort((a, b) => a.tsMs - b.tsMs || a.index - b.index);
        const minTs = group[0].tsMs;
        const maxTs = group[group.length - 1].tsMs;
        const rawTraceDurationMs = Math.max(0, maxTs - minTs);
        const traceDurationMs = group.length > 1 && rawTraceDurationMs > 0 ? rawTraceDurationMs : null;
        group.forEach((item, stepIdx) => {
            const prevTs = stepIdx > 0 ? group[stepIdx - 1].tsMs : item.tsMs;
            const rawStepDelta = stepIdx > 0 ? Math.max(0, item.tsMs - prevTs) : 0;
            computedByIndex.set(item.index, {
                stepIndex: stepIdx + 1,
                isFinalStep: stepIdx === group.length - 1,
                stepLatencyMs: stepIdx > 0 && rawStepDelta > 0 ? rawStepDelta : null,
                traceDurationMs,
            });
        });
    }

    return rows.map((row, index): EnrichedTelemetryRow<T> => {
        const existingStepIndex = row.step_index as string | number | undefined;
        const existingIsFinalStep = row.is_final_step as string | boolean | undefined;
        const existingStepLatency = row.step_latency_ms as string | number | null | undefined;
        const existingTraceDuration = row.trace_duration_ms as string | number | null | undefined;
        const numericExistingStep = Number(existingStepLatency);
        const numericExistingTrace = Number(existingTraceDuration);
        const hasPositiveStepLatency =
            existingStepLatency !== null &&
            existingStepLatency !== undefined &&
            existingStepLatency !== '' &&
            Number.isFinite(numericExistingStep) &&
            numericExistingStep > 0;
        const hasPositiveTraceDuration =
            existingTraceDuration !== null &&
            existingTraceDuration !== undefined &&
            existingTraceDuration !== '' &&
            Number.isFinite(numericExistingTrace) &&
            numericExistingTrace > 0;
        const computed = computedByIndex.get(index);
        if (!computed) {
            return {
                ...row,
                step_latency_ms: hasPositiveStepLatency ? existingStepLatency : null,
                trace_duration_ms: hasPositiveTraceDuration ? existingTraceDuration : null,
            };
        }
        return {
            ...row,
            step_index: existingStepIndex ?? computed.stepIndex,
            is_final_step: existingIsFinalStep ?? computed.isFinalStep,
            step_latency_ms: hasPositiveStepLatency ? existingStepLatency : (computed.stepLatencyMs ?? null),
            trace_duration_ms: hasPositiveTraceDuration ? existingTraceDuration : (computed.traceDurationMs ?? null),
        };
    });
};

interface UseOperationalDashboardStateParams {
    projectId: string;
    projectNumber: string;
    datasetId?: string;
    tables: Array<{
        tableReference?: { datasetId?: string; tableId?: string; [key: string]: unknown };
        [key: string]: unknown;
    }>;
    onRefreshTables?: () => Promise<void>;
}

export function useOperationalDashboardState({
    projectId: rawProjectId,
    projectNumber: _projectNumber,
    datasetId,
    tables = [],
    onRefreshTables
}: UseOperationalDashboardStateParams) {
    const projectId = rawProjectId || _projectNumber;
    const getViewFromLocation = (): string => {
        if (typeof window === 'undefined') return 'overview';
        const hash = window.location.hash || '';
        // 1. Check query parameter in hash: #/observability?view=v_admin_feedback_review
        const qIndex = hash.indexOf('?');
        if (qIndex !== -1) {
            const params = new URLSearchParams(hash.slice(qIndex + 1));
            const viewParam = params.get('view');
            if (viewParam && (OPERATIONAL_VIEWS[viewParam] || viewParam === 'overview')) {
                return viewParam;
            }
        }
        // 2. Check standard search params: ?view=...
        if (window.location.search) {
            const params = new URLSearchParams(window.location.search);
            const viewParam = params.get('view');
            if (viewParam && (OPERATIONAL_VIEWS[viewParam] || viewParam === 'overview')) {
                return viewParam;
            }
        }
        // 3. Support bare legacy hash: #v_admin_feedback_review or #/v_admin_feedback_review
        const bare = hash.replace(/^#\/?/, '').split('?')[0];
        if (OPERATIONAL_VIEWS[bare] || bare === 'overview') {
            return bare;
        }
        // 4. Check sessionStorage
        try {
            const saved = sessionStorage.getItem('agentspace-observability-view');
            if (saved && (OPERATIONAL_VIEWS[saved] || saved === 'overview')) {
                return saved;
            }
        } catch {
            // Ignore storage error
        }
        return 'overview';
    };

    const [activeViewId, setActiveViewId] = useState<string>(getViewFromLocation);

    const hasExplicitModePreferenceRef = useRef<boolean>(false);

    const [dataSourceMode, setDataSourceModeState] = useState<DataSourceMode>(() => {
        try {
            const saved = sessionStorage.getItem('agentspace-observability-source-mode');
            if (saved === 'tables' || saved === 'views') {
                hasExplicitModePreferenceRef.current = true;
                return saved;
            }
        } catch {
            // Ignore storage error
        }
        return 'views';
    });

    const [selectedCategory, setSelectedCategory] = useState<string>('all');
    const [operatingViewId, setOperatingViewId] = useState<string | null>(null);
    const [actionMessage, setActionMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
    const [selectedDrawerRow, setSelectedDrawerRow] = useState<Record<string, unknown> | null>(null);

    const [viewRows, setViewRows] = useState<Record<string, Array<Record<string, unknown>>>>({});
    const [rowsLoading, setRowsLoading] = useState<Record<string, boolean>>({});

    const [liveData, setLiveData] = useState<OperationalLiveData>({});
    const [liveDataLoading, setLiveDataLoading] = useState<boolean>(false);
    const [queryProgress, setQueryProgress] = useState<{
        completed: number;
        total: number;
        currentLabel: string;
    }>({ completed: 0, total: 0, currentLabel: '' });

    const [isValidatingSchema, setIsValidatingSchema] = useState<boolean>(false);
    const [schemaValidationReport, setSchemaValidationReport] = useState<SchemaValidationReport | null>(null);

    const [extraInstalledViews, setExtraInstalledViews] = useState<Set<string>>(new Set());
    const extraInstalledViewsRef = useRef<Set<string>>(new Set());
    const [droppedViews, setDroppedViews] = useState<Set<string>>(new Set());
    const droppedViewsRef = useRef<Set<string>>(new Set());
    const [brokenViews, setBrokenViews] = useState<Map<string, string>>(new Map());
    const brokenViewsRef = useRef<Map<string, string>>(new Map());
    const [stubViews, setStubViews] = useState<Set<string>>(new Set());
    const stubViewsRef = useRef<Set<string>>(new Set());
    const [showSamplePreview, setShowSamplePreview] = useState<boolean>(false);
    const liveDataGenRef = useRef<number>(0);
    const viewRowsGenRef = useRef<Record<string, number>>({});
    const datasetEpochRef = useRef<number>(0);

    const executeBigQueryWithPolling = useCallback(
        async (targetProject: string, query: string): Promise<BigQueryQueryResponse> => {
            let result = await runBigQueryQuery(targetProject, query, true);
            if (result?.error || (result?.errors && result.errors.length > 0)) {
                throw new Error(
                    result.error?.message || result.errors?.[0]?.message || 'BigQuery query failed'
                );
            }

            let attempt = 0;
            while (result?.jobComplete === false && attempt < 20 && typeof gapiRequest === 'function') {
                await new Promise((r) => setTimeout(r, 1000));
                const { jobId, location } = result.jobReference ?? {};
                if (!jobId) {
                    throw new Error(
                        'BigQuery reported the query as incomplete but returned no job reference to poll.'
                    );
                }
                const url = `https://bigquery.googleapis.com/bigquery/v2/projects/${targetProject}/queries/${jobId}${
                    location ? `?location=${encodeURIComponent(location)}` : ''
                }`;
                result = await gapiRequest<BigQueryQueryResponse>(
                    url,
                    'GET',
                    targetProject,
                    undefined,
                    undefined,
                    undefined,
                    true
                );
                if (result?.error || (result?.errors && result.errors.length > 0)) {
                    throw new Error(
                        result.error?.message || result.errors?.[0]?.message || 'BigQuery polling failed'
                    );
                }
                attempt++;
            }

            if (result?.jobComplete === false) {
                throw new Error('BigQuery query timed out after multiple polling attempts.');
            }
            return result;
        },
        []
    );

    const handleViewChange = (viewId: string) => {
        setActiveViewId(viewId);
        try {
            sessionStorage.setItem('agentspace-observability-view', viewId);
        } catch {
            // Ignore storage error
        }
        if (typeof window !== 'undefined') {
            const hash = window.location.hash || '';
            if (hash.startsWith('#/observability') || hash.startsWith('#/v_') || hash.startsWith('#v_')) {
                const qIndex = hash.indexOf('?');
                const params = new URLSearchParams(qIndex !== -1 ? hash.slice(qIndex + 1) : '');
                if (viewId === 'overview') {
                    params.delete('view');
                } else {
                    params.set('view', viewId);
                }
                const qs = params.toString();
                const targetHash = qs ? `#/observability?${qs}` : '#/observability';
                if (window.location.hash !== targetHash) {
                    window.history.replaceState(null, '', targetHash);
                }
            } else if (hash.startsWith('#/')) {
                const qIndex = hash.indexOf('?');
                const baseRoute = qIndex !== -1 ? hash.slice(0, qIndex) : hash;
                const params = new URLSearchParams(qIndex !== -1 ? hash.slice(qIndex + 1) : '');
                if (viewId === 'overview') {
                    params.delete('view');
                } else {
                    params.set('view', viewId);
                }
                const qs = params.toString();
                const targetHash = qs ? `${baseRoute}?${qs}` : baseRoute;
                if (window.location.hash !== targetHash) {
                    window.history.replaceState(null, '', targetHash);
                }
            }
        }
    };

    useEffect(() => {
        const onLocationChange = () => {
            if (typeof window !== 'undefined') {
                const view = getViewFromLocation();
                setActiveViewId(view);
            }
        };
        window.addEventListener('hashchange', onLocationChange);
        window.addEventListener('popstate', onLocationChange);
        return () => {
            window.removeEventListener('hashchange', onLocationChange);
            window.removeEventListener('popstate', onLocationChange);
        };
    }, []);

    const isNotFoundError = (msg: string) => {
        return (
            msg.includes('Not found: Table') ||
            msg.includes('404') ||
            msg.includes('NOT_FOUND') ||
            msg.includes('does not exist') ||
            msg.includes('Not found: Dataset')
        );
    };

    const isMissingSourceTableError = (msg: string) => {
        const lower = msg.toLowerCase();
        return (
            lower.includes('does not match any table') ||
            lower.includes('not found: table') ||
            lower.includes('was not found in location')
        );
    };

    const isViewSchemaError = (msg: string) => {
        const lower = msg.toLowerCase();
        return (
            lower.includes('cannot resolve field') ||
            lower.includes('cannot access field') ||
            lower.includes('unrecognized name') ||
            lower.includes('no matching signature') ||
            lower.includes('field name') ||
            lower.includes('does not match any table')
        );
    };

    // Reset per-dataset state only when projectId or datasetId actually changes. Running this on mount used to
    // replace droppedViews/extraInstalledViews with new (empty) objects, which recomputed
    // installedViews, re-created fetchLiveData, and executed every overview query twice.
    const datasetTargetKey = `${projectId || ''}:${datasetId || ''}`;
    const lastDatasetKeyRef = useRef<string>(datasetTargetKey);
    useEffect(() => {
        if (lastDatasetKeyRef.current === datasetTargetKey) return;
        lastDatasetKeyRef.current = datasetTargetKey;
        datasetEpochRef.current += 1;
        liveDataGenRef.current += 1;
        viewRowsGenRef.current = {};
        setLiveData({});
        setViewRows({});
        setRowsLoading({});
        setLiveDataLoading(false);
        setExtraInstalledViews(new Set());
        extraInstalledViewsRef.current = new Set();
        setDroppedViews(new Set());
        droppedViewsRef.current = new Set();
        setBrokenViews(new Map());
        brokenViewsRef.current = new Map();
        setStubViews(new Set());
        stubViewsRef.current = new Set();
        setShowSamplePreview(false);
        setSchemaValidationReport(null);
    }, [datasetTargetKey]);

    const VIEW_ALIASES: Record<string, string[]> = useMemo(
        () => ({
            v_consolidated_user_activity: ['v_consolidated_user_activity', 'v_user_activity'],
            v_gemini_genai_telemetry: ['v_gemini_genai_telemetry', 'v_genai_telemetry'],
            v_user_connector_usage: ['v_user_connector_usage'],
            v_user_connector_usage_30d: ['v_user_connector_usage_30d'],
            v_consolidated_ai_choices: ['v_consolidated_ai_choices', 'v_ai_choices'],
            v_agent_feedback: ['v_agent_feedback', 'v_feedback'],
            v_admin_feedback_review: ['v_admin_feedback_review'],
            v_agent_feedback_detailed: ['v_agent_feedback_detailed', 'v_detailed_feedback'],
            v_consolidated_user_messages: ['v_consolidated_user_messages', 'v_user_messages'],
            v_gemini_assist_activity: ['v_gemini_assist_activity', 'v_assist_activity'],
            v_gemini_search_activity: ['v_gemini_search_activity', 'v_search_activity']
        }),
        []
    );

    const currentDatasetTables = useMemo(() => {
        if (!datasetId) return [];
        return tables.filter((t) => !t.tableReference?.datasetId || t.tableReference.datasetId === datasetId);
    }, [tables, datasetId]);

    const installedViewsMap = useMemo(() => {
        const map = new Map<string, string>();
        const tableIds = new Set(currentDatasetTables.map((t) => t.tableReference?.tableId || ''));
        for (const [canonicalId, aliases] of Object.entries(VIEW_ALIASES)) {
            if (droppedViews.has(canonicalId)) continue;
            for (const alias of aliases) {
                if (tableIds.has(alias)) {
                    map.set(canonicalId, alias);
                    break;
                }
            }
        }
        return map;
    }, [currentDatasetTables, VIEW_ALIASES, droppedViews]);

    const installedViews = useMemo(() => {
        const set = new Set<string>();
        for (const key of installedViewsMap.keys()) {
            if (!droppedViews.has(key)) {
                set.add(key);
            }
        }
        extraInstalledViews.forEach((v) => {
            if (!droppedViews.has(v)) {
                set.add(v);
            }
        });
        return set;
    }, [installedViewsMap, extraInstalledViews, droppedViews]);

    const tableNames = useMemo(
        () => new Set(currentDatasetTables.map((t) => t.tableReference?.tableId || '')),
        [currentDatasetTables]
    );

    const availableMainTables = useMemo(() => {
        const set = new Set<string>();
        for (const viewId of Object.keys(OPERATIONAL_VIEWS)) {
            if (hasMainTablesForView(viewId, tableNames)) {
                set.add(viewId);
            }
        }
        return set;
    }, [tableNames]);

    const handleDataSourceModeChange = useCallback((mode: DataSourceMode) => {
        hasExplicitModePreferenceRef.current = true;
        datasetEpochRef.current += 1;
        liveDataGenRef.current += 1;
        viewRowsGenRef.current = {};
        setDataSourceModeState(mode);
        try {
            sessionStorage.setItem('agentspace-observability-source-mode', mode);
        } catch {
            // Ignore storage error
        }
        setLiveData({});
        setViewRows({});
        setRowsLoading({});
        brokenViewsRef.current = new Map();
        setBrokenViews(new Map());
        setShowSamplePreview(false);
        setActionMessage((prev) =>
            prev?.text.startsWith('Demo / Unprovisioned') ? null : prev
        );
    }, []);

    // On fresh projects with raw sink tables or Log Analytics `_AllLogs` (and zero deployed `v_*` views),
    // automatically default to Main Tables mode unless the user explicitly persisted a mode choice.
    useEffect(() => {
        if (
            !hasExplicitModePreferenceRef.current &&
            dataSourceMode === 'views' &&
            installedViews.size === 0 &&
            availableMainTables.size > 0
        ) {
            setDataSourceModeState('tables');
        }
    }, [dataSourceMode, installedViews.size, availableMainTables.size]);

    const executeCreateViewWithFallback = useCallback(
        async (targetViewId: string): Promise<{ usedEmptyFallback: boolean }> => {
            const viewDef = OPERATIONAL_VIEWS[targetViewId];
            if (!viewDef || !projectId || !datasetId) {
                return { usedEmptyFallback: false };
            }

            const runDdlQuery = async (ddlSql: string) => {
                const res = await runBigQueryQuery(projectId, ddlSql);
                if (res?.error || (res?.errors && res.errors.length > 0)) {
                    throw new Error(
                        res.error?.message || res.errors?.[0]?.message || 'Failed to create BigQuery view'
                    );
                }
                return res;
            };

            const primaryDdl = viewDef.getDdl(projectId, datasetId, tableNames);
            try {
                await runDdlQuery(primaryDdl);
                stubViewsRef.current.delete(targetViewId);
                setStubViews((prev) => {
                    if (!prev.has(targetViewId)) return prev;
                    const next = new Set(prev);
                    next.delete(targetViewId);
                    return next;
                });
                return { usedEmptyFallback: false };
            } catch (primaryErr: unknown) {
                const primaryMsg =
                    primaryErr instanceof Error ? primaryErr.message : String(primaryErr || '');
                if (!isMissingSourceTableError(primaryMsg)) {
                    throw primaryErr;
                }

                // 1. Retry by toggling between un-suffixed partitioned table and `_*` date-sharded wildcard
                // in case local `tableNames` state was stale relative to BigQuery.
                const alternateDdl = toggleWildcardInDdl(primaryDdl);
                if (alternateDdl && alternateDdl !== primaryDdl) {
                    try {
                        await runDdlQuery(alternateDdl);
                        stubViewsRef.current.delete(targetViewId);
                        setStubViews((prev) => {
                            if (!prev.has(targetViewId)) return prev;
                            const next = new Set(prev);
                            next.delete(targetViewId);
                            return next;
                        });
                        return { usedEmptyFallback: false };
                    } catch (altErr: unknown) {
                        const altMsg =
                            altErr instanceof Error ? altErr.message : String(altErr || '');
                        if (!isMissingSourceTableError(altMsg)) {
                            throw altErr;
                        }
                    }
                }

                // 2. Neither the un-suffixed table nor any `_YYYYMMDD` fragment exists yet
                // (e.g., a newly created log sink before Cloud Logging flushes the first log entry).
                // Provision an empty schema-compatible view so the view and downstream queries succeed,
                // and track it in stubViews so it is not falsely badged as LIVE until base tables arrive.
                const emptyDdl = getEmptyViewDdl(projectId, datasetId, targetViewId);
                if (emptyDdl) {
                    await runDdlQuery(emptyDdl);
                    stubViewsRef.current.add(targetViewId);
                    setStubViews((prev) => new Set(prev).add(targetViewId));
                    return { usedEmptyFallback: true };
                }

                throw primaryErr;
            }
        },
        [projectId, datasetId, installedViews, tableNames]
    );

    /**
     * Executes a read-only BigQuery query against a view. Never silently mutates production
     * BigQuery views via `CREATE OR REPLACE VIEW` during reads; if a view has schema drift,
     * falls back only to a read-only legacy SELECT (if supplied) or surfaces the error in
     * `brokenViews` so an administrator can explicitly trigger repair.
     */
    const queryViewReadOnly = useCallback(
        async (_viewId: string, querySql: string, fallbackQuerySql?: string): Promise<BigQueryQueryResponse> => {
            try {
                return await executeBigQueryWithPolling(projectId, querySql);
            } catch (initialErr) {
                const initialMsg = toErrorMessage(initialErr);
                if (isViewSchemaError(initialMsg) && fallbackQuerySql && fallbackQuerySql !== querySql) {
                    return await executeBigQueryWithPolling(projectId, fallbackQuerySql);
                }
                throw initialErr;
            }
        },
        [projectId, executeBigQueryWithPolling]
    );

    const queryOperationalSource = useCallback(
        async (viewId: string, querySql: string, fallbackQuerySql?: string): Promise<BigQueryQueryResponse> => {
            if (dataSourceMode === 'tables' && datasetId) {
                const actualView = installedViewsMap.get(viewId) || viewId;
                const directSql = rewriteViewQueryToMainTables(
                    querySql,
                    viewId,
                    projectId,
                    datasetId,
                    tableNames,
                    actualView
                );
                try {
                    return await executeBigQueryWithPolling(projectId, directSql);
                } catch (directErr) {
                    const directMsg = toErrorMessage(directErr);
                    if (isMissingSourceTableError(directMsg)) {
                        const altDirectSql = toggleWildcardInDdl(directSql);
                        if (altDirectSql && altDirectSql !== directSql) {
                            return await executeBigQueryWithPolling(projectId, altDirectSql);
                        }
                    }
                    throw directErr;
                }
            }
            return queryViewReadOnly(viewId, querySql, fallbackQuerySql);
        },
        [
            dataSourceMode,
            datasetId,
            installedViewsMap,
            projectId,
            tableNames,
            executeBigQueryWithPolling,
            queryViewReadOnly
        ]
    );

    const fetchViewRows = useCallback(
        async (viewId: string) => {
            if (!projectId || !datasetId || !OPERATIONAL_VIEWS[viewId]) return;
            const hasSourceInMode =
                dataSourceMode === 'tables'
                    ? availableMainTables.has(viewId)
                    : installedViews.has(viewId) || extraInstalledViewsRef.current.has(viewId);
            if (!hasSourceInMode) {
                // Never silently populate simulated rows; opt-in sample preview is handled explicitly in the UI.
                return;
            }
            const epoch = datasetEpochRef.current;
            const rowsGen = (viewRowsGenRef.current[viewId] || 0) + 1;
            viewRowsGenRef.current[viewId] = rowsGen;
            const isStale = () =>
                datasetEpochRef.current !== epoch || viewRowsGenRef.current[viewId] !== rowsGen;

            setRowsLoading((prev) => ({ ...prev, [viewId]: true }));
            try {
                const actualView = installedViewsMap.get(viewId) || viewId;
                const query = OPERATIONAL_VIEWS[viewId].getRowsQuery(projectId, datasetId);
                const actualQuery = actualView !== viewId
                    ? query.replace(new RegExp(`\\.${viewId}\`?`, 'g'), `.${actualView}\``)
                    : query;
                const legacyTelemetryRowsQuery =
                    viewId === 'v_gemini_genai_telemetry'
                        ? actualQuery
                              .replace(/\s*step_latency_ms,\n/g, '\n')
                              .replace(/\s*trace_duration_ms,\n/g, '\n')
                        : query;
                const res = await queryOperationalSource(viewId, actualQuery, legacyTelemetryRowsQuery);
                if (isStale()) return;

                const fields = res?.schema?.fields || [];
                const legacyTelemetryKeys = [
                    'timestamp',
                    'user_email',
                    'agent_name',
                    'step_index',
                    'is_final_step',
                    'finish_reason',
                    'input_tokens',
                    'output_tokens',
                    'tool_calls',
                    'user_prompt',
                    'model_response',
                    'trace',
                    'conversation_id'
                ];
                const rawRows = (res?.rows || []).map((r: BigQueryTableRow) => {
                    const obj: Record<string, unknown> = {};
                    const useLegacyTelemetryKeys =
                        fields.length === 0 &&
                        viewId === 'v_gemini_genai_telemetry' &&
                        r.f?.length === legacyTelemetryKeys.length;
                    r.f?.forEach((cell: { v?: unknown }, idx: number) => {
                        const colName = useLegacyTelemetryKeys
                            ? legacyTelemetryKeys[idx]
                            : fields[idx]?.name || OPERATIONAL_VIEWS[viewId].columns[idx]?.key || `col_${idx}`;
                        obj[colName] = cell?.v;
                    });
                    return obj;
                });
                const rows =
                    viewId === 'v_gemini_genai_telemetry'
                        ? enrichTelemetryRowsWithLatency(rawRows)
                        : rawRows;

                brokenViewsRef.current.delete(viewId);
                setBrokenViews((prev) => {
                    if (!prev.has(viewId)) return prev;
                    const next = new Map(prev);
                    next.delete(viewId);
                    return next;
                });
                setViewRows((prev) => ({ ...prev, [viewId]: rows }));
            } catch (err) {
                if (isStale()) return;
                console.warn(`[OperationalAnalytics] Could not fetch rows for ${viewId}:`, err);
                const errMsg = toErrorMessage(err);
                brokenViewsRef.current.set(viewId, errMsg);
                setBrokenViews((prev) => {
                    const next = new Map(prev);
                    next.set(viewId, errMsg);
                    return next;
                });
                setViewRows((prev) => ({ ...prev, [viewId]: [] }));
            } finally {
                if (!isStale()) {
                    setRowsLoading((prev) => ({ ...prev, [viewId]: false }));
                }
            }
        },
        [
            projectId,
            datasetId,
            dataSourceMode,
            availableMainTables,
            installedViews,
            installedViewsMap,
            queryOperationalSource
        ]
    );

    useEffect(() => {
        if (activeViewId !== 'overview' && !viewRows[activeViewId] && !rowsLoading[activeViewId]) {
            fetchViewRows(activeViewId);
        }
    }, [activeViewId, viewRows, rowsLoading, fetchViewRows]);

    const fetchLiveData = useCallback(async () => {
        if (!projectId || !datasetId) return;

        const gen = ++liveDataGenRef.current;
        const epoch = datasetEpochRef.current;
        const isStale = () => liveDataGenRef.current !== gen || datasetEpochRef.current !== epoch;

        const tasks: Array<{ label: string; run: () => Promise<void> }> = [];
        const canQueryView = (viewId: string): boolean => {
            if (brokenViewsRef.current.has(viewId)) return false;
            if (dataSourceMode === 'tables') {
                return availableMainTables.has(viewId);
            }
            return installedViews.has(viewId) && !droppedViewsRef.current.has(viewId);
        };

        const handleQueryError = (viewId: string, err: unknown) => {
            if (isStale()) return;
            const rawMsg = err instanceof Error ? err.message : String(err);
            const shortMsg = rawMsg.split('\n')[0].replace(/\[INVALID_INPUT\].*$/, '').trim();
            const actualView = installedViewsMap.get(viewId) || viewId;
            const isTargetViewMissing =
                isNotFoundError(shortMsg) &&
                (shortMsg.includes(`.${actualView}`) ||
                    shortMsg.includes(`.${viewId}`) ||
                    shortMsg.includes(`:${actualView}`) ||
                    shortMsg.includes(`:${viewId}`) ||
                    shortMsg.includes(` ${actualView}`) ||
                    shortMsg.includes(` ${viewId}`));
            if (dataSourceMode === 'views' && isTargetViewMissing) {
                droppedViewsRef.current.add(viewId);
                setDroppedViews((prev) => new Set(prev).add(viewId));
            } else {
                brokenViewsRef.current.set(viewId, shortMsg || 'Query error');
                setBrokenViews((prev) => new Map(prev).set(viewId, shortMsg || 'Query error'));
            }
        };

        // 1. User Activity View
        if (canQueryView('v_consolidated_user_activity')) {
            const actualView = installedViewsMap.get('v_consolidated_user_activity') || 'v_consolidated_user_activity';
            tasks.push({
                label: 'User Activity & Agent Popularity',
                run: async () => {
                    try {
                        const queryDaily = `SELECT CAST(event_time AS DATE) as dt, COUNT(1) as cnt
                            FROM \`${projectId}.${datasetId}.${actualView}\`
                            WHERE event_time >= ${LOOKBACK_START_SQL}
                            GROUP BY dt ORDER BY dt ASC;`;
                        const res = await queryOperationalSource('v_consolidated_user_activity', queryDaily);
                        if (isStale()) return;
                        const rows = (res?.rows || []) as BigQueryTableRow[];
                        const parsedDaily = rows.map((r: BigQueryTableRow) => ({
                            date: String(r.f?.[0]?.v || ''),
                            count: parseInt(String(r.f?.[1]?.v || '0'), 10) || 0
                        }));
                        setLiveData((prev) => ({ ...prev, dailyActivity: parsedDaily }));

                        const querySummary = `SELECT
                            COUNT(1) AS total_interactions,
                            COUNT(DISTINCT NULLIF(TRIM(CAST(session_id AS STRING)), '')) AS unique_sessions,
                            COUNT(DISTINCT NULLIF(TRIM(CAST(user_email AS STRING)), '')) AS unique_users
                            FROM \`${projectId}.${datasetId}.${actualView}\`
                            WHERE event_time >= ${LOOKBACK_START_SQL};`;
                        const resSummary = await queryOperationalSource('v_consolidated_user_activity', querySummary);
                        if (isStale()) return;
                        const summaryRow = (resSummary?.rows?.[0] || null) as BigQueryTableRow | null;
                        if (summaryRow?.f && summaryRow.f.length >= 3) {
                            setLiveData((prev) => ({
                                ...prev,
                                activitySummary: {
                                    totalInteractions: parseInt(String(summaryRow.f?.[0]?.v || '0'), 10) || 0,
                                    uniqueSessions: parseInt(String(summaryRow.f?.[1]?.v || '0'), 10) || 0,
                                    uniqueUsers: parseInt(String(summaryRow.f?.[2]?.v || '0'), 10) || 0
                                }
                            }));
                        }

                        const queryAgents = `SELECT
                            COALESCE(agent_name, 'Default Assistant') as agent,
                            COUNT(1) as cnt
                            FROM \`${projectId}.${datasetId}.${actualView}\`
                            WHERE event_time >= ${LOOKBACK_START_SQL}
                            GROUP BY agent ORDER BY cnt DESC LIMIT 6;`;
                        const resAgents = await queryOperationalSource('v_consolidated_user_activity', queryAgents);
                        if (isStale()) return;
                        const parsedAgents = ((resAgents?.rows || []) as BigQueryTableRow[]).map((r: BigQueryTableRow) => ({
                            name: String(r.f?.[0]?.v || 'Default'),
                            value: parseInt(String(r.f?.[1]?.v || '0'), 10) || 0
                        }));
                        setLiveData((prev) => ({ ...prev, agentPopularity: parsedAgents }));
                        brokenViewsRef.current.delete('v_consolidated_user_activity');
                        setBrokenViews((prev) => {
                            const next = new Map(prev);
                            next.delete('v_consolidated_user_activity');
                            return next;
                        });
                    } catch (err: unknown) {
                        handleQueryError('v_consolidated_user_activity', err);
                    }
                }
            });
        }

        // 2. GenAI Telemetry & Tokens View
        if (canQueryView('v_gemini_genai_telemetry')) {
            const actualView = installedViewsMap.get('v_gemini_genai_telemetry') || 'v_gemini_genai_telemetry';
            tasks.push({
                label: 'GenAI Telemetry & Tool Invocations',
                run: async () => {
                    try {
                        const queryTokens = `WITH base AS (
                            SELECT
                              COALESCE(agent_name, 'root_agent') AS agent_name,
                              input_tokens,
                              output_tokens,
                              step_latency_ms,
                              is_final_step,
                              trace_duration_ms,
                              finish_reason
                            FROM \`${projectId}.${datasetId}.${actualView}\`
                            WHERE timestamp >= ${LOOKBACK_START_SQL}
                        ),
                        by_agent AS (
                            SELECT
                              'agent' AS row_type,
                              agent_name,
                              COALESCE(SUM(input_tokens), 0) AS total_input,
                              COALESCE(SUM(output_tokens), 0) AS total_output,
                              COUNT(1) AS total_calls,
                              CAST(ROUND(AVG(IF(step_latency_ms > 0 AND step_latency_ms < 600000, step_latency_ms, NULL))) AS INT64) AS avg_step_latency_ms,
                              APPROX_QUANTILES(IF(is_final_step IS TRUE AND trace_duration_ms > 0 AND trace_duration_ms < 600000, trace_duration_ms, NULL), 100)[OFFSET(50)] AS p50_latency_ms,
                              APPROX_QUANTILES(IF(is_final_step IS TRUE AND trace_duration_ms > 0 AND trace_duration_ms < 600000, trace_duration_ms, NULL), 100)[OFFSET(95)] AS p95_latency_ms,
                              COUNTIF(UPPER(COALESCE(finish_reason, '')) = 'STOP') AS stop_count
                            FROM base
                            GROUP BY agent_name
                            ORDER BY (total_input + total_output) DESC
                            LIMIT 50
                        ),
                        fleet AS (
                            SELECT
                              'fleet' AS row_type,
                              '__FLEET__' AS agent_name,
                              COALESCE(SUM(input_tokens), 0) AS total_input,
                              COALESCE(SUM(output_tokens), 0) AS total_output,
                              COUNT(1) AS total_calls,
                              CAST(ROUND(AVG(IF(step_latency_ms > 0 AND step_latency_ms < 600000, step_latency_ms, NULL))) AS INT64) AS avg_step_latency_ms,
                              APPROX_QUANTILES(IF(is_final_step IS TRUE AND trace_duration_ms > 0 AND trace_duration_ms < 600000, trace_duration_ms, NULL), 100)[OFFSET(50)] AS p50_latency_ms,
                              APPROX_QUANTILES(IF(is_final_step IS TRUE AND trace_duration_ms > 0 AND trace_duration_ms < 600000, trace_duration_ms, NULL), 100)[OFFSET(95)] AS p95_latency_ms,
                              COUNTIF(UPPER(COALESCE(finish_reason, '')) = 'STOP') AS stop_count
                            FROM base
                        )
                        SELECT * FROM by_agent
                        UNION ALL
                        SELECT * FROM fleet;`;
                        const legacyQueryTokens = `SELECT
                            COALESCE(agent_name, 'root_agent') as agent_name,
                            SUM(input_tokens) as total_input,
                            SUM(output_tokens) as total_output,
                            COUNT(1) as total_calls
                            FROM \`${projectId}.${datasetId}.${actualView}\`
                            WHERE timestamp >= ${LOOKBACK_START_SQL}
                            GROUP BY agent_name ORDER BY (total_input + total_output) DESC LIMIT 50;`;
                        const res = await queryOperationalSource('v_gemini_genai_telemetry', queryTokens, legacyQueryTokens);
                        if (isStale()) return;
                        const rows = (res?.rows || []) as BigQueryTableRow[];
                        const parsedTokens: NonNullable<OperationalLiveData['genaiTokens']> = [];
                        let parsedSummary: OperationalLiveData['telemetrySummary'] | undefined;

                        for (const r of rows) {
                            const firstVal = String(r.f?.[0]?.v ?? '');
                            if (firstVal === 'fleet') {
                                parsedSummary = {
                                    totalInputTokens: parseInt(String(r.f?.[2]?.v || '0'), 10) || 0,
                                    totalOutputTokens: parseInt(String(r.f?.[3]?.v || '0'), 10) || 0,
                                    totalCalls: parseInt(String(r.f?.[4]?.v || '0'), 10) || 0,
                                    avgStepLatencyMs:
                                        r.f?.[5]?.v != null ? parseInt(String(r.f[5].v), 10) || undefined : undefined,
                                    p50LatencyMs:
                                        r.f?.[6]?.v != null ? parseInt(String(r.f[6].v), 10) || undefined : undefined,
                                    p95LatencyMs:
                                        r.f?.[7]?.v != null ? parseInt(String(r.f[7].v), 10) || undefined : undefined,
                                    stopCount:
                                        r.f?.[8]?.v != null ? parseInt(String(r.f[8].v), 10) || 0 : undefined
                                };
                            } else if (firstVal === 'agent') {
                                parsedTokens.push({
                                    agent: String(r.f?.[1]?.v || 'Unknown'),
                                    inputTokens: parseInt(String(r.f?.[2]?.v || '0'), 10) || 0,
                                    outputTokens: parseInt(String(r.f?.[3]?.v || '0'), 10) || 0,
                                    calls: parseInt(String(r.f?.[4]?.v || '0'), 10) || 0,
                                    avgStepLatencyMs:
                                        r.f?.[5]?.v != null ? parseInt(String(r.f[5].v), 10) || undefined : undefined,
                                    p50LatencyMs:
                                        r.f?.[6]?.v != null ? parseInt(String(r.f[6].v), 10) || undefined : undefined,
                                    p95LatencyMs:
                                        r.f?.[7]?.v != null ? parseInt(String(r.f[7].v), 10) || undefined : undefined
                                });
                            } else {
                                // Legacy 4-column fallback shape
                                parsedTokens.push({
                                    agent: String(r.f?.[0]?.v || 'Unknown'),
                                    inputTokens: parseInt(String(r.f?.[1]?.v || '0'), 10) || 0,
                                    outputTokens: parseInt(String(r.f?.[2]?.v || '0'), 10) || 0,
                                    calls: parseInt(String(r.f?.[3]?.v || '0'), 10) || 0,
                                    avgStepLatencyMs:
                                        r.f?.[4]?.v != null ? parseInt(String(r.f[4].v), 10) || undefined : undefined,
                                    p50LatencyMs:
                                        r.f?.[5]?.v != null ? parseInt(String(r.f[5].v), 10) || undefined : undefined,
                                    p95LatencyMs:
                                        r.f?.[6]?.v != null ? parseInt(String(r.f[6].v), 10) || undefined : undefined
                                });
                            }
                        }
                        setLiveData((prev) => ({
                            ...prev,
                            genaiTokens: parsedTokens,
                            ...(parsedSummary ? { telemetrySummary: { ...prev.telemetrySummary, ...parsedSummary } } : {})
                        }));

                        const queryTools = `WITH raw_tools AS (
                            SELECT
                              TRIM(SPLIT(TRIM(tool_item), '(')[OFFSET(0)]) AS tool
                            FROM \`${projectId}.${datasetId}.${actualView}\`,
                            UNNEST(SPLIT(tool_calls, '; ')) AS tool_item
                            WHERE tool_calls IS NOT NULL AND TRIM(tool_calls) != ''
                              AND timestamp >= ${LOOKBACK_START_SQL}
                        ),
                        cleaned_tools AS (
                            SELECT tool FROM raw_tools WHERE tool IS NOT NULL AND tool != ''
                        ),
                        top_tools AS (
                            SELECT 'tool' AS row_type, tool, COUNT(1) AS cnt
                            FROM cleaned_tools
                            GROUP BY tool
                            ORDER BY cnt DESC
                            LIMIT 6
                        ),
                        total_tools AS (
                            SELECT 'total' AS row_type, '__TOTAL__' AS tool, COUNT(1) AS cnt
                            FROM cleaned_tools
                        )
                        SELECT * FROM top_tools
                        UNION ALL
                        SELECT * FROM total_tools;`;
                        const resTools = await queryOperationalSource('v_gemini_genai_telemetry', queryTools);
                        if (isStale()) return;
                        const parsedTools: NonNullable<OperationalLiveData['toolInvocations']> = [];
                        let totalToolCalls: number | undefined;
                        for (const r of (resTools?.rows || []) as BigQueryTableRow[]) {
                            const firstVal = String(r.f?.[0]?.v ?? '');
                            if (firstVal === 'total') {
                                totalToolCalls = parseInt(String(r.f?.[2]?.v || '0'), 10) || 0;
                            } else if (firstVal === 'tool') {
                                parsedTools.push({
                                    tool: String(r.f?.[1]?.v || ''),
                                    count: parseInt(String(r.f?.[2]?.v || '0'), 10) || 0
                                });
                            } else if (firstVal) {
                                parsedTools.push({
                                    tool: firstVal,
                                    count: parseInt(String(r.f?.[1]?.v || '0'), 10) || 0
                                });
                            }
                        }
                        setLiveData((prev) => ({
                            ...prev,
                            toolInvocations: parsedTools,
                            ...(totalToolCalls !== undefined
                                ? {
                                      telemetrySummary: {
                                          totalCalls: prev.telemetrySummary?.totalCalls ?? 0,
                                          totalInputTokens: prev.telemetrySummary?.totalInputTokens ?? 0,
                                          totalOutputTokens: prev.telemetrySummary?.totalOutputTokens ?? 0,
                                          ...prev.telemetrySummary,
                                          totalToolCalls
                                      }
                                  }
                                : {})
                        }));
                        brokenViewsRef.current.delete('v_gemini_genai_telemetry');
                        setBrokenViews((prev) => {
                            const next = new Map(prev);
                            next.delete('v_gemini_genai_telemetry');
                            return next;
                        });
                    } catch (err: unknown) {
                        handleQueryError('v_gemini_genai_telemetry', err);
                    }
                }
            });
        }

        // 3. Connector Usage View
        const connectorViewKey =
            dataSourceMode === 'tables'
                ? availableMainTables.has('v_user_connector_usage_30d')
                    ? 'v_user_connector_usage_30d'
                    : availableMainTables.has('v_user_connector_usage')
                        ? 'v_user_connector_usage'
                        : null
                : installedViews.has('v_user_connector_usage_30d')
                    ? 'v_user_connector_usage_30d'
                    : installedViews.has('v_user_connector_usage')
                        ? 'v_user_connector_usage'
                        : null;

        if (connectorViewKey && canQueryView(connectorViewKey)) {
            const actualView = installedViewsMap.get(connectorViewKey) || connectorViewKey;
            tasks.push({
                label: 'Connector Usage (30d)',
                run: async () => {
                    try {
                        const queryUsage = `WITH base AS (
                            SELECT connector_name, usage_count
                            FROM \`${projectId}.${datasetId}.${actualView}\`
                        ),
                        by_connector AS (
                            SELECT 'connector' AS row_type, connector_name, COALESCE(SUM(usage_count), 0) AS cnt, 0 AS unique_cnt
                            FROM base
                            GROUP BY connector_name
                            ORDER BY cnt DESC
                            LIMIT 50
                        ),
                        summary AS (
                            SELECT
                              'summary' AS row_type,
                              '__SUMMARY__' AS connector_name,
                              COALESCE(SUM(usage_count), 0) AS cnt,
                              COUNT(DISTINCT connector_name) AS unique_cnt
                            FROM base
                        )
                        SELECT * FROM by_connector
                        UNION ALL
                        SELECT * FROM summary;`;
                        const legacyQueryUsage = `SELECT
                            connector_name,
                            COUNT(1) as cnt
                            FROM \`${projectId}.${datasetId}.${actualView}\`
                            GROUP BY connector_name ORDER BY cnt DESC LIMIT 50;`;
                        const res = await queryOperationalSource(connectorViewKey, queryUsage, legacyQueryUsage);
                        if (isStale()) return;
                        const rows = (res?.rows || []) as BigQueryTableRow[];
                        const parsedUsage: NonNullable<OperationalLiveData['connectorUsage']> = [];
                        let connSummary: OperationalLiveData['connectorSummary'] | undefined;
                        for (const r of rows) {
                            const firstVal = String(r.f?.[0]?.v ?? '');
                            if (firstVal === 'summary') {
                                connSummary = {
                                    totalInvocations: parseInt(String(r.f?.[2]?.v || '0'), 10) || 0,
                                    uniqueConnectors: parseInt(String(r.f?.[3]?.v || '0'), 10) || 0
                                };
                            } else if (firstVal === 'connector') {
                                parsedUsage.push({
                                    connector: String(r.f?.[1]?.v || ''),
                                    calls: parseInt(String(r.f?.[2]?.v || '0'), 10) || 0
                                });
                            } else if (firstVal) {
                                parsedUsage.push({
                                    connector: firstVal,
                                    calls: parseInt(String(r.f?.[1]?.v || '0'), 10) || 0
                                });
                            }
                        }
                        setLiveData((prev) => ({
                            ...prev,
                            connectorUsage: parsedUsage,
                            ...(connSummary
                                ? { connectorSummary: { ...prev.connectorSummary, ...connSummary } }
                                : {})
                        }));

                        const queryTopUsers = `WITH base AS (
                            SELECT user_email, usage_count
                            FROM \`${projectId}.${datasetId}.${actualView}\`
                            WHERE user_email IS NOT NULL AND user_email != ''
                        ),
                        top_users AS (
                            SELECT 'user' AS row_type, user_email, COALESCE(SUM(usage_count), 0) AS cnt
                            FROM base
                            GROUP BY user_email
                            ORDER BY cnt DESC
                            LIMIT 5
                        ),
                        total_users AS (
                            SELECT 'summary' AS row_type, '__USERS__' AS user_email, COUNT(DISTINCT user_email) AS cnt
                            FROM base
                        )
                        SELECT * FROM top_users
                        UNION ALL
                        SELECT * FROM total_users;`;
                        const legacyQueryTopUsers = `SELECT
                            user_email,
                            COUNT(1) as cnt
                            FROM \`${projectId}.${datasetId}.${actualView}\`
                            WHERE user_email IS NOT NULL AND user_email != ''
                            GROUP BY user_email ORDER BY cnt DESC LIMIT 5;`;
                        const resUsers = await queryOperationalSource(connectorViewKey, queryTopUsers, legacyQueryTopUsers);
                        if (isStale()) return;
                        const parsedTopUsers: NonNullable<OperationalLiveData['topConnectorUsers']> = [];
                        let uniqueUsersCount: number | undefined;
                        for (const r of (resUsers?.rows || []) as BigQueryTableRow[]) {
                            const firstVal = String(r.f?.[0]?.v ?? '');
                            if (firstVal === 'summary') {
                                uniqueUsersCount = parseInt(String(r.f?.[2]?.v || '0'), 10) || 0;
                            } else if (firstVal === 'user') {
                                parsedTopUsers.push({
                                    user: String(r.f?.[1]?.v || ''),
                                    calls: parseInt(String(r.f?.[2]?.v || '0'), 10) || 0
                                });
                            } else if (firstVal) {
                                parsedTopUsers.push({
                                    user: firstVal,
                                    calls: parseInt(String(r.f?.[1]?.v || '0'), 10) || 0
                                });
                            }
                        }
                        setLiveData((prev) => ({
                            ...prev,
                            topConnectorUsers: parsedTopUsers,
                            ...(uniqueUsersCount !== undefined
                                ? {
                                      connectorSummary: {
                                          totalInvocations: prev.connectorSummary?.totalInvocations ?? 0,
                                          uniqueConnectors: prev.connectorSummary?.uniqueConnectors ?? 0,
                                          ...prev.connectorSummary,
                                          uniqueUsers: uniqueUsersCount
                                      }
                                  }
                                : {})
                        }));
                        brokenViewsRef.current.delete(connectorViewKey);
                        setBrokenViews((prev) => {
                            const next = new Map(prev);
                            next.delete(connectorViewKey);
                            return next;
                        });
                    } catch (err: unknown) {
                        handleQueryError(connectorViewKey, err);
                    }
                }
            });
        }

        // 4. AI Choices View
        if (canQueryView('v_consolidated_ai_choices')) {
            const actualView = installedViewsMap.get('v_consolidated_ai_choices') || 'v_consolidated_ai_choices';
            tasks.push({
                label: 'AI Model Finish Reasons',
                run: async () => {
                    try {
                        const queryChoices = `SELECT
                            UPPER(COALESCE(NULLIF(TRIM(CAST(finish_reason AS STRING)), ''), 'UNSPECIFIED')) as finish_reason,
                            COUNT(1) as cnt
                            FROM \`${projectId}.${datasetId}.${actualView}\`
                            WHERE timestamp >= ${LOOKBACK_START_SQL}
                            GROUP BY finish_reason ORDER BY cnt DESC;`;
                        const res = await queryOperationalSource('v_consolidated_ai_choices', queryChoices);
                        if (isStale()) return;
                        const rows = (res?.rows || []) as BigQueryTableRow[];
                        const parsedChoices = rows.map((r: BigQueryTableRow) => ({
                            name: String(r.f?.[0]?.v || 'UNSPECIFIED').toUpperCase(),
                            value: parseInt(String(r.f?.[1]?.v || '0'), 10) || 0
                        }));
                        setLiveData((prev) => ({ ...prev, aiChoices: parsedChoices }));
                        brokenViewsRef.current.delete('v_consolidated_ai_choices');
                        setBrokenViews((prev) => {
                            const next = new Map(prev);
                            next.delete('v_consolidated_ai_choices');
                            return next;
                        });
                    } catch (err: unknown) {
                        handleQueryError('v_consolidated_ai_choices', err);
                    }
                }
            });
        }

        // 5. Agent Feedback View
        if (canQueryView('v_agent_feedback')) {
            const actualView = installedViewsMap.get('v_agent_feedback') || 'v_agent_feedback';
            tasks.push({
                label: 'Agent User Feedback',
                run: async () => {
                    try {
                        const query = `SELECT
                          agent_name,
                          COUNTIF(UPPER(CAST(feedback AS STRING)) IN ('LIKE', 'THUMBS_UP', 'POSITIVE', 'UP')) AS thumbs_up,
                          COUNTIF(UPPER(CAST(feedback AS STRING)) IN ('DISLIKE', 'THUMBS_DOWN', 'NEGATIVE', 'DOWN')) AS thumbs_down,
                          COUNT(1) AS total
                        FROM \`${projectId}.${datasetId}.${actualView}\`
                        WHERE event_time >= ${LOOKBACK_START_SQL}
                        GROUP BY agent_name
                        ORDER BY total DESC;`;
                        const res = await queryOperationalSource('v_agent_feedback', query);
                        if (isStale()) return;
                        const rows = (res?.rows || []) as BigQueryTableRow[];
                        const parsedFeedback = rows.map((r: BigQueryTableRow) => ({
                            agent: String(r.f?.[0]?.v || 'General'),
                            thumbsUp: parseInt(String(r.f?.[1]?.v || '0'), 10) || 0,
                            thumbsDown: parseInt(String(r.f?.[2]?.v || '0'), 10) || 0,
                            total: parseInt(String(r.f?.[3]?.v || '0'), 10) || 0
                        }));
                        setLiveData((prev) => ({ ...prev, feedback: parsedFeedback }));
                        brokenViewsRef.current.delete('v_agent_feedback');
                        setBrokenViews((prev) => {
                            const next = new Map(prev);
                            next.delete('v_agent_feedback');
                            return next;
                        });
                    } catch (err: unknown) {
                        handleQueryError('v_agent_feedback', err);
                    }
                }
            });
        }

        if (tasks.length === 0) return;

        setLiveDataLoading(true);
        let completedCount = 0;
        setQueryProgress({
            completed: 0,
            total: tasks.length,
            currentLabel: tasks[0].label
        });

        try {
            // Tasks hit independent views, so run them with bounded concurrency instead of one
            // after another. Each task.run() catches its own errors and records them in brokenViews.
            let nextIndex = 0;
            const worker = async () => {
                while (nextIndex < tasks.length) {
                    if (isStale()) return;
                    const task = tasks[nextIndex++];
                    setQueryProgress({
                        completed: completedCount,
                        total: tasks.length,
                        currentLabel: task.label
                    });
                    await task.run();
                    if (isStale()) return;
                    completedCount += 1;
                    setQueryProgress({
                        completed: completedCount,
                        total: tasks.length,
                        currentLabel: task.label
                    });
                }
            };
            await Promise.all(
                Array.from({ length: Math.min(OPERATIONAL_QUERY_CONCURRENCY, tasks.length) }, () => worker())
            );
        } finally {
            if (!isStale()) {
                setLiveDataLoading(false);
            }
        }
    }, [
        projectId,
        datasetId,
        dataSourceMode,
        availableMainTables,
        installedViews,
        installedViewsMap,
        queryOperationalSource
    ]);

    useEffect(() => {
        fetchLiveData();
    }, [fetchLiveData]);

    const validateSchemasAndViews = useCallback(async () => {
        if (!projectId || !datasetId) return null;

        setIsValidatingSchema(true);
        setActionMessage(null);
        const issues: SchemaValidationIssue[] = [];
        let tablesChecked = 0;
        let viewsChecked = 0;

        try {
            // 1. Validate Base Log Table Columns via INFORMATION_SCHEMA.COLUMNS
            const colsQuery = `SELECT table_name, column_name, data_type
                FROM \`${projectId}.${datasetId}.INFORMATION_SCHEMA.COLUMNS\`
                WHERE NOT STARTS_WITH(table_name, 'v_')`;
            const colsRes = await executeBigQueryWithPolling(projectId, colsQuery);
            const tableColumnsMap = new Map<string, Set<string>>();

            for (const row of (colsRes?.rows || []) as BigQueryTableRow[]) {
                const rawTableName = String(row.f?.[0]?.v || '');
                const colName = String(row.f?.[1]?.v || '');
                if (!rawTableName || !colName) continue;
                const baseTableName = rawTableName.replace(/_\d{8}$/, '');
                if (!tableColumnsMap.has(baseTableName)) {
                    tableColumnsMap.set(baseTableName, new Set());
                }
                tableColumnsMap.get(baseTableName)!.add(colName);
            }

            const requiredBaseCols = ['timestamp', 'jsonPayload', 'trace', 'insertId'];
            for (const [baseTable, colSet] of tableColumnsMap.entries()) {
                if (
                    baseTable.includes('gemini_enterprise_user_activity') ||
                    baseTable.includes('gen_ai_')
                ) {
                    tablesChecked++;
                    const missing = requiredBaseCols.filter((c) => !colSet.has(c));
                    if (missing.length > 0) {
                        issues.push({
                            target: baseTable,
                            kind: 'table',
                            severity: 'error',
                            message: `Base log table \`${baseTable}\` is missing expected Cloud Logging column(s): ${missing.join(', ')}. Schema may have drifted.`
                        });
                    }
                }
            }

            // 2. Inspect View Definitions via INFORMATION_SCHEMA.VIEWS
            const viewsQuery = `SELECT table_name, view_definition
                FROM \`${projectId}.${datasetId}.INFORMATION_SCHEMA.VIEWS\``;
            const viewsRes = await executeBigQueryWithPolling(projectId, viewsQuery);
            const viewDefMap = new Map<string, string>();
            for (const row of (viewsRes?.rows || []) as BigQueryTableRow[]) {
                const vName = String(row.f?.[0]?.v || '');
                const vDef = String(row.f?.[1]?.v || '');
                if (vName) viewDefMap.set(vName, vDef);
            }

            const hasAnyBaseTable =
                tableColumnsMap.size > 0 ||
                Array.from(tableNames).some((t) => t && !t.startsWith('v_'));

            for (const canonicalViewId of Array.from(installedViews)) {
                const actualViewName = installedViewsMap.get(canonicalViewId) || canonicalViewId;
                viewsChecked++;
                const sqlDef = viewDefMap.get(actualViewName) || '';

                if (sqlDef.includes('FROM (SELECT 1) WHERE FALSE')) {
                    stubViewsRef.current.add(canonicalViewId);
                    setStubViews((prev) => new Set(prev).add(canonicalViewId));
                    issues.push({
                        target: actualViewName,
                        kind: 'view',
                        severity: 'warning',
                        message: hasAnyBaseTable
                            ? `View \`${actualViewName}\` is still bound to an empty placeholder stub (\`WHERE FALSE\`) even though base log tables now exist in \`${datasetId}\`. Re-deploy this view to query live data.`
                            : `View \`${actualViewName}\` is currently an empty placeholder stub (\`WHERE FALSE\`) awaiting the first Cloud Logging sink flush into \`${datasetId}\`.`,
                        remediationViewId: canonicalViewId
                    });
                } else {
                    stubViewsRef.current.delete(canonicalViewId);
                    setStubViews((prev) => {
                        if (!prev.has(canonicalViewId)) return prev;
                        const next = new Set(prev);
                        next.delete(canonicalViewId);
                        return next;
                    });
                }

                // Dry-run / zero-row schema probe on each installed view to catch schema drift or broken column references
                try {
                    const probeQuery = `SELECT * FROM \`${projectId}.${datasetId}.${actualViewName}\` LIMIT 0;`;
                    await executeBigQueryWithPolling(projectId, probeQuery);
                } catch (probeErr: unknown) {
                    const rawMsg = probeErr instanceof Error ? probeErr.message : String(probeErr);
                    const shortMsg = rawMsg.split('\n')[0].replace(/\[INVALID_INPUT\].*$/, '').trim();
                    brokenViewsRef.current.set(canonicalViewId, shortMsg || 'View schema validation failed');
                    setBrokenViews((prev) =>
                        new Map(prev).set(canonicalViewId, shortMsg || 'View schema validation failed')
                    );
                    issues.push({
                        target: actualViewName,
                        kind: 'view',
                        severity: 'error',
                        message: `View \`${actualViewName}\` failed schema probe: ${shortMsg || 'Query execution error'}`,
                        remediationViewId: canonicalViewId
                    });
                }
            }

            const totalChecked = tablesChecked + viewsChecked;
            const report: SchemaValidationReport = {
                checkedAt: new Date().toLocaleTimeString(),
                tablesChecked,
                viewsChecked,
                healthyCount: Math.max(0, totalChecked - issues.length),
                issues
            };
            setSchemaValidationReport(report);
            return report;
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err || 'Schema validation failed');
            const report: SchemaValidationReport = {
                checkedAt: new Date().toLocaleTimeString(),
                tablesChecked,
                viewsChecked,
                healthyCount: 0,
                issues: [
                    {
                        target: datasetId,
                        kind: 'table',
                        severity: 'error',
                        message: `Could not query INFORMATION_SCHEMA in \`${datasetId}\`: ${msg}`
                    }
                ]
            };
            setSchemaValidationReport(report);
            return report;
        } finally {
            setIsValidatingSchema(false);
        }
    }, [projectId, datasetId, installedViews, installedViewsMap, tableNames, executeBigQueryWithPolling]);

    const handleCreateView = async (viewId: string) => {
        if (!projectId || !datasetId) return;
        const viewDef = OPERATIONAL_VIEWS[viewId];
        if (!viewDef) return;

        setOperatingViewId(viewId);
        setActionMessage(null);
        try {
            const { usedEmptyFallback } = await executeCreateViewWithFallback(viewId);
            droppedViewsRef.current.delete(viewId);
            setDroppedViews((prev) => {
                const next = new Set(prev);
                next.delete(viewId);
                return next;
            });
            extraInstalledViewsRef.current.add(viewId);
            setExtraInstalledViews((prev) => new Set(prev).add(viewId));
            brokenViewsRef.current.delete(viewId);
            setBrokenViews((prev) => {
                const next = new Map(prev);
                next.delete(viewId);
                return next;
            });
            setActionMessage({
                type: 'success',
                text: usedEmptyFallback
                    ? `Successfully created view \`${datasetId}.${viewDef.viewName}\` in BigQuery (initialized with empty schema while waiting for first log sync entries)!`
                    : `Successfully created view \`${datasetId}.${viewDef.viewName}\` in BigQuery!`
            });
            if (onRefreshTables) {
                await onRefreshTables();
            }
            await fetchLiveData();
            fetchViewRows(viewId);
        } catch (err: unknown) {
            setActionMessage({
                type: 'error',
                text: `Failed to create view: ${err instanceof Error ? err.message : String(err || 'Unknown error')}`
            });
        } finally {
            setOperatingViewId(null);
        }
    };

    const handleRepairAllBrokenViews = async () => {
        if (!projectId || !datasetId || brokenViews.size === 0) return;
        setOperatingViewId('all');
        setActionMessage(null);
        try {
            const viewIds = Array.from(brokenViews.keys());
            for (const vId of viewIds) {
                const viewDef = OPERATIONAL_VIEWS[vId];
                if (viewDef) {
                    await executeCreateViewWithFallback(vId);
                    brokenViewsRef.current.delete(vId);
                    droppedViewsRef.current.delete(vId);
                }
            }
            setBrokenViews(new Map());
            setDroppedViews((prev) => {
                const next = new Set(prev);
                viewIds.forEach((id) => next.delete(id));
                return next;
            });
            setActionMessage({
                type: 'success',
                text: `Successfully repaired and upgraded ${viewIds.length} view(s) in BigQuery!`
            });
            if (onRefreshTables) {
                await onRefreshTables();
            }
            await fetchLiveData();
        } catch (err: unknown) {
            setActionMessage({
                type: 'error',
                text: `Failed to repair views: ${err instanceof Error ? err.message : String(err || 'Unknown error')}`
            });
        } finally {
            setOperatingViewId(null);
        }
    };

    const handleDropView = async (viewId: string) => {
        if (!projectId || !datasetId) return;
        const viewDef = OPERATIONAL_VIEWS[viewId];
        if (!viewDef) return;

        setOperatingViewId(viewId);
        setActionMessage(null);
        try {
            const actualView = installedViewsMap.get(viewId) || viewDef.viewName;
            const dropQuery = `DROP VIEW IF EXISTS \`${projectId}.${datasetId}.${actualView}\`;`;
            const res = await runBigQueryQuery(projectId, dropQuery);
            if (res?.error || (res?.errors && res.errors.length > 0)) {
                throw new Error(
                    res.error?.message || res.errors?.[0]?.message || 'Failed to drop BigQuery view'
                );
            }

            droppedViewsRef.current.add(viewId);
            setDroppedViews((prev) => new Set(prev).add(viewId));
            extraInstalledViewsRef.current.delete(viewId);
            setExtraInstalledViews((prev) => {
                const next = new Set(prev);
                next.delete(viewId);
                return next;
            });
            brokenViewsRef.current.delete(viewId);
            setBrokenViews((prev) => {
                const next = new Map(prev);
                next.delete(viewId);
                return next;
            });
            stubViewsRef.current.delete(viewId);
            setStubViews((prev) => {
                if (!prev.has(viewId)) return prev;
                const next = new Set(prev);
                next.delete(viewId);
                return next;
            });

            setLiveData((prev) => {
                const next = { ...prev };
                if (viewId === 'v_consolidated_user_activity') {
                    delete next.dailyActivity;
                    delete next.agentPopularity;
                } else if (viewId === 'v_gemini_genai_telemetry') {
                    delete next.genaiTokens;
                    delete next.telemetrySummary;
                    delete next.toolInvocations;
                } else if (viewId === 'v_user_connector_usage_30d' || viewId === 'v_user_connector_usage') {
                    delete next.connectorUsage;
                    delete next.connectorSummary;
                    delete next.topConnectorUsers;
                } else if (viewId === 'v_consolidated_ai_choices') {
                    delete next.aiChoices;
                } else if (viewId === 'v_agent_feedback') {
                    delete next.feedback;
                }
                return next;
            });

            setActionMessage({
                type: 'success',
                text: `Successfully dropped view \`${datasetId}.${actualView}\` from BigQuery.`
            });
            if (onRefreshTables) {
                await onRefreshTables();
            }
        } catch (err: unknown) {
            setActionMessage({
                type: 'error',
                text: `Failed to drop view: ${err instanceof Error ? err.message : String(err || 'Unknown error')}`
            });
        } finally {
            setOperatingViewId(null);
        }
    };

    const retryFailedQueries = useCallback(async () => {
        brokenViewsRef.current = new Map();
        setBrokenViews(new Map());
        await fetchLiveData();
        if (activeViewId !== 'overview') {
            await fetchViewRows(activeViewId);
        }
    }, [fetchLiveData, fetchViewRows, activeViewId]);

    const isViewLive = useCallback(
        (viewId: string): boolean => {
            if (brokenViews.has(viewId)) return false;
            if (dataSourceMode === 'tables') {
                return availableMainTables.has(viewId);
            }
            return installedViews.has(viewId) && !stubViews.has(viewId);
        },
        [dataSourceMode, availableMainTables, installedViews, brokenViews, stubViews]
    );

    const isUserActivityLive = isViewLive('v_consolidated_user_activity');
    const isGenAiTelemetryLive = isViewLive('v_gemini_genai_telemetry');
    const isConnectorUsageLive =
        isViewLive('v_user_connector_usage_30d') || isViewLive('v_user_connector_usage');
    const isAiChoicesLive = isViewLive('v_consolidated_ai_choices');
    const isFeedbackLive = isViewLive('v_agent_feedback');

    const isUserActivityBroken = brokenViews.has('v_consolidated_user_activity');
    const isGenAiTelemetryBroken = brokenViews.has('v_gemini_genai_telemetry');
    const isConnectorUsageBroken =
        brokenViews.has('v_user_connector_usage_30d') || brokenViews.has('v_user_connector_usage');
    const isAiChoicesBroken = brokenViews.has('v_consolidated_ai_choices');
    const isFeedbackBroken = brokenViews.has('v_agent_feedback');
    const hasQueryErrors = brokenViews.size > 0;

    const shouldShowMockForFeed = (isLive: boolean, _isBroken: boolean): boolean => {
        if (isLive) return false;
        // Strict opt-in matching Live Activity: never silently substitute FALLBACK_SNAPSHOT
        // mock metrics for unprovisioned or broken feeds unless the user explicitly enables Sample Preview.
        return showSamplePreview;
    };

    const unprovisionedOverviewFeeds = useMemo(() => {
        const missing: string[] = [];
        if (!isUserActivityLive && !isUserActivityBroken) missing.push('User Activity');
        if (!isGenAiTelemetryLive && !isGenAiTelemetryBroken) missing.push('GenAI Telemetry');
        if (!isConnectorUsageLive && !isConnectorUsageBroken) missing.push('Connector Usage');
        if (!isAiChoicesLive && !isAiChoicesBroken) missing.push('AI Finish Reasons');
        if (!isFeedbackLive && !isFeedbackBroken) missing.push('Agent Feedback');
        return missing;
    }, [
        isUserActivityLive,
        isUserActivityBroken,
        isGenAiTelemetryLive,
        isGenAiTelemetryBroken,
        isConnectorUsageLive,
        isConnectorUsageBroken,
        isAiChoicesLive,
        isAiChoicesBroken,
        isFeedbackLive,
        isFeedbackBroken
    ]);

    const hasUnprovisionedSources =
        !datasetId ||
        unprovisionedOverviewFeeds.length > 0 ||
        (activeViewId !== 'overview' && !isViewLive(activeViewId) && !brokenViews.has(activeViewId));

    const isUsingFallbackData = showSamplePreview && (hasUnprovisionedSources || hasQueryErrors);

    const fallbackDataNotice = useMemo<string | null>(() => {
        if (!isUsingFallbackData) return null;
        if (!datasetId) {
            return 'Sample Preview Enabled: No BigQuery log sink dataset is configured. Displaying opt-in simulated FALLBACK_SNAPSHOT data — not live production telemetry.';
        }
        if (activeViewId !== 'overview' && !isViewLive(activeViewId)) {
            return `Sample Preview Enabled: \`${datasetId}.${activeViewId}\` is not live in BigQuery. Displaying opt-in simulated FALLBACK_SNAPSHOT data — not live production telemetry.`;
        }
        if (hasQueryErrors) {
            return `Sample Preview Enabled: Displaying opt-in simulated FALLBACK_SNAPSHOT data for failed BigQuery queries in \`${datasetId}\` — not live production telemetry.`;
        }
        if (unprovisionedOverviewFeeds.length > 0) {
            return `Sample Preview Enabled: Unprovisioned BigQuery feeds (${unprovisionedOverviewFeeds.join(', ')}) in \`${datasetId}\` are displaying opt-in simulated FALLBACK_SNAPSHOT data — not live production telemetry.`;
        }
        return null;
    }, [isUsingFallbackData, datasetId, activeViewId, isViewLive, unprovisionedOverviewFeeds, hasQueryErrors]);

    const dailyActivityData = isUserActivityLive
        ? liveData.dailyActivity || []
        : shouldShowMockForFeed(isUserActivityLive, isUserActivityBroken)
            ? FALLBACK_SNAPSHOT.dailyActivity
            : [];
    const agentPopularityData = isUserActivityLive
        ? liveData.agentPopularity || []
        : shouldShowMockForFeed(isUserActivityLive, isUserActivityBroken)
            ? FALLBACK_SNAPSHOT.agentPopularity
            : [];
    const genaiTokensData = isGenAiTelemetryLive
        ? liveData.genaiTokens || []
        : shouldShowMockForFeed(isGenAiTelemetryLive, isGenAiTelemetryBroken)
            ? FALLBACK_SNAPSHOT.genaiTelemetryTokens
            : [];
    const toolInvocationsData = isGenAiTelemetryLive
        ? liveData.toolInvocations || []
        : shouldShowMockForFeed(isGenAiTelemetryLive, isGenAiTelemetryBroken)
            ? FALLBACK_SNAPSHOT.toolInvocations
            : [];
    const connectorUsageData = isConnectorUsageLive
        ? liveData.connectorUsage || []
        : shouldShowMockForFeed(isConnectorUsageLive, isConnectorUsageBroken)
            ? FALLBACK_SNAPSHOT.connectorUsage30d
            : [];
    const topConnectorUsersData = isConnectorUsageLive
        ? liveData.topConnectorUsers || []
        : shouldShowMockForFeed(isConnectorUsageLive, isConnectorUsageBroken)
            ? FALLBACK_SNAPSHOT.topConnectorUsers
            : [];
    const aiChoicesData = isAiChoicesLive
        ? liveData.aiChoices || []
        : shouldShowMockForFeed(isAiChoicesLive, isAiChoicesBroken)
            ? FALLBACK_SNAPSHOT.aiFinishReasons
            : [];
    const agentFeedbackData = isFeedbackLive
        ? liveData.feedback || []
        : shouldShowMockForFeed(isFeedbackLive, isFeedbackBroken)
            ? FALLBACK_SNAPSHOT.agentFeedback
            : [];

    const totalInteractions = useMemo(() => {
        if (isUserActivityLive) {
            return (liveData.dailyActivity || []).reduce((acc, curr) => acc + (curr.count || 0), 0);
        }
        if (showSamplePreview) {
            return FALLBACK_SNAPSHOT.overviewKpis.totalInteractions;
        }
        return 0;
    }, [isUserActivityLive, showSamplePreview, liveData.dailyActivity]);

    const totalTelemetry = useMemo(() => {
        if (isGenAiTelemetryLive) {
            if (liveData.telemetrySummary?.totalCalls !== undefined) {
                return liveData.telemetrySummary.totalCalls;
            }
            return (liveData.genaiTokens || []).reduce((acc, curr) => acc + (curr.inferenceCount || curr.calls || 0), 0);
        }
        if (showSamplePreview) {
            return FALLBACK_SNAPSHOT.overviewKpis.totalTelemetry;
        }
        return 0;
    }, [isGenAiTelemetryLive, showSamplePreview, liveData.telemetrySummary, liveData.genaiTokens]);

    const tokensTrackedStr = useMemo(() => {
        if (isGenAiTelemetryLive) {
            const sum =
                liveData.telemetrySummary !== undefined
                    ? (liveData.telemetrySummary.totalInputTokens || 0) + (liveData.telemetrySummary.totalOutputTokens || 0)
                    : (liveData.genaiTokens || []).reduce(
                          (acc, curr) => acc + (curr.inputTokens || 0) + (curr.outputTokens || 0),
                          0
                      );
            if (sum >= 1_000_000) return `${(sum / 1_000_000).toFixed(1)}M`;
            if (sum >= 1_000) return `${(sum / 1_000).toFixed(1)}K`;
            return sum.toLocaleString();
        }
        if (isGenAiTelemetryBroken && !showSamplePreview) {
            return 'Error';
        }
        if (showSamplePreview) {
            return '35.7M';
        }
        return '—';
    }, [isGenAiTelemetryLive, isGenAiTelemetryBroken, showSamplePreview, liveData.telemetrySummary, liveData.genaiTokens]);

    const activeConnectorsCount = useMemo(() => {
        if (isConnectorUsageLive) {
            if (liveData.connectorSummary?.uniqueConnectors !== undefined) {
                return liveData.connectorSummary.uniqueConnectors;
            }
            return (liveData.connectorUsage || []).length;
        }
        if (showSamplePreview) {
            return FALLBACK_SNAPSHOT.overviewKpis.activeConnectors;
        }
        return 0;
    }, [isConnectorUsageLive, showSamplePreview, liveData.connectorSummary, liveData.connectorUsage]);

    return {
        activeViewId,
        dataSourceMode,
        availableMainTables,
        isViewLive,
        selectedCategory,
        operatingViewId,
        actionMessage,
        selectedDrawerRow,
        viewRows,
        rowsLoading,
        liveData,
        liveDataLoading,
        queryProgress,
        isValidatingSchema,
        schemaValidationReport,
        brokenViews,
        stubViews,
        hasQueryErrors,
        hasUnprovisionedSources,
        unprovisionedOverviewFeeds,
        showSamplePreview,
        installedViews,
        installedViewsMap,
        tableNames,
        isUserActivityLive,
        isGenAiTelemetryLive,
        isConnectorUsageLive,
        isAiChoicesLive,
        isFeedbackLive,
        isUserActivityBroken,
        isGenAiTelemetryBroken,
        isConnectorUsageBroken,
        isAiChoicesBroken,
        isFeedbackBroken,
        isUsingFallbackData,
        fallbackDataNotice,
        dailyActivityData,
        agentPopularityData,
        genaiTokensData,
        toolInvocationsData,
        connectorUsageData,
        topConnectorUsersData,
        aiChoicesData,
        agentFeedbackData,
        totalInteractions,
        totalTelemetry,
        tokensTrackedStr,
        activeConnectorsCount,
        handleViewChange,
        handleDataSourceModeChange,
        handleCreateView,
        handleDropView,
        handleRepairAllBrokenViews,
        retryFailedQueries,
        setShowSamplePreview,
        validateSchemasAndViews,
        setSchemaValidationReport,
        fetchViewRows,
        setSelectedCategory,
        setSelectedDrawerRow,
        setActionMessage
    };
}
