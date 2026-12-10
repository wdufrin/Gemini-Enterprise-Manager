import React, { useMemo, useState, useRef, useEffect } from 'react';
import {
    BarChart,
    Bar,
    LineChart,
    Line,
    XAxis,
    YAxis,
    CartesianGrid,
    Tooltip,
    Legend,
    ResponsiveContainer,
    AreaChart,
    Area
} from 'recharts';
import { KPI_METRICS_INFO, CHARTS_METADATA } from './operational/analyticsMetadata';
import { MetricInfoTooltip } from './operational/MetricInfoTooltip';
import { ACCELERATION_TABLE_ID } from '../../services/observabilityAcceleration';
import { EngineMonitoringSummary } from '../../services/apiService';

export interface AgentDataItem {
    name: string;
    count: number;
    id?: string;
    avgLatency?: number;
    p50?: number;
    p95?: number;
}

export interface LatencyTimeSeriesPoint {
    date: string;
    rawDate?: string;
    p50: number | null;
    p95: number | null;
    count?: number;
}

interface Props {
    datasetId?: string;
    isAccelerated?: boolean;
    customData?: {
        volumeData?: { time: string, requests: number, errors: number }[];
        latencyData?: LatencyTimeSeriesPoint[];
        agentData?: AgentDataItem[];
        uniqueUsers?: number;
        uniqueAgents?: number;
        totalRequests?: number;
        totalSessions?: number;
        p50LatencyMs?: number;
        p95LatencyMs?: number;
        queries?: {
            volumeQuery?: string;
            latencyQuery?: string;
            agentQuery?: string;
            summaryQuery?: string;
            userCountQuery?: string;
        };
    } | null;
    timeRange: number;
    setTimeRange: (range: number) => void;
    isLoading?: boolean;
    onPreviewModeChange?: (isPreview: boolean) => void;
    engineMonitoring?: EngineMonitoringSummary | null;
    engineMonitoringLoading?: boolean;
    engineMonitoringError?: string | null;
}

const QueryTooltip: React.FC<{ query: string }> = ({ query }) => {
    const [isVisible, setIsVisible] = useState(false);
    const [copied, setCopied] = useState(false);
    const tooltipRef = useRef<HTMLDivElement>(null);

    const handleCopy = () => {
        navigator.clipboard?.writeText(query).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
        }).catch(() => {
            // Clipboard write rejected
        });
    };

    useEffect(() => {
        const handleClickOutside = (event: MouseEvent) => {
            if (tooltipRef.current && !tooltipRef.current.contains(event.target as Node)) {
                setIsVisible(false);
            }
        };

        if (isVisible) {
            document.addEventListener('mousedown', handleClickOutside);
        }

        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
        };
    }, [isVisible]);

    return (
        <div className="relative inline-block" ref={tooltipRef}>
            <button
                type="button"
                aria-label="View BigQuery SQL query"
                aria-expanded={isVisible}
                className="cursor-help text-gray-400 hover:text-blue-400 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded p-0.5"
                onClick={() => setIsVisible(!isVisible)}
            >
                <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8.228 9c.549-1.165 2.03-2 3.772-2 2.21 0 4 1.343 4 3 0 1.4-1.278 2.575-3.006 2.907-.542.104-.994.54-.994 1.093m0 3h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
            </button>
            {isVisible && (
                <div className="absolute top-full right-0 mt-2 w-96 md:w-[480px] p-3 bg-gray-900 text-white text-xs rounded shadow-lg border border-gray-700 z-50">
                    <div className="flex justify-between items-center mb-1">
                        <p className="font-semibold text-blue-400">BigQuery Query</p>
                        <button 
                            onClick={handleCopy}
                            className="text-[10px] px-1.5 py-0.5 rounded bg-gray-800 hover:bg-gray-700 text-gray-300 border border-gray-600 transition-colors"
                        >
                            {copied ? 'Copied!' : 'Copy'}
                        </button>
                    </div>
                    <div className="max-h-60 overflow-y-auto mt-2 bg-gray-800 p-2 rounded">
                        <pre className="font-mono text-[10px] whitespace-pre-wrap break-all">
                            {query}
                        </pre>
                    </div>
                    <div className="absolute bottom-full right-2 transform w-2 h-2 bg-gray-900 border-l border-t border-gray-700 rotate-45 -mb-1"></div>
                </div>
            )}
        </div>
    );
};

const CustomXAxisTick = (props: any) => {
    const { x, y, payload } = props;
    if (x === null || y === null || isNaN(x) || isNaN(y) || !payload) return null;
    const parts = (payload.value || '').split('|');
    const shortName = parts[0] && parts[0].length > 14 ? `${parts[0].slice(0, 13)}…` : (parts[0] || '');
    const shortId = parts[1] && parts[1].length > 14 ? `${parts[1].slice(0, 13)}…` : parts[1];
    return (
        <g transform={`translate(${x},${y})`}>
            <text x={0} y={0} dy={16} textAnchor="middle" fill="#CBD5E1" fontSize={11}>
                {shortName}
            </text>
            {shortId && (
                <text x={0} y={0} dy={30} textAnchor="middle" fill="#94A3B8" fontSize={9}>
                    {shortId}
                </text>
            )}
        </g>
    );
};

const ObservabilityDashboard: React.FC<Props> = ({
    datasetId,
    isAccelerated = false,
    customData,
    timeRange,
    setTimeRange,
    isLoading = false,
    onPreviewModeChange,
    engineMonitoring = null,
    engineMonitoringLoading = false,
    engineMonitoringError = null,
}) => {
    const [forceMockPreview, setForceMockPreview] = useState(false);
    const [agentChartMode, setAgentChartMode] = useState<'volume' | 'latency'>('volume');

    const togglePreviewMode = (nextValue: boolean) => {
        setForceMockPreview(nextValue);
        onPreviewModeChange?.(nextValue);
    };

    // Sample data used ONLY when forceMockPreview === true (explicit opt-in)
    const defaultVolumeData = useMemo(() => [
        { time: '00:00', requests: 2 },
        { time: '04:00', requests: 1 },
        { time: '08:00', requests: 5 },
        { time: '12:00', requests: 8 },
        { time: '16:00', requests: 4 },
        { time: '18:00', requests: 12 },
        { time: '20:00', requests: 3 },
        { time: '24:00', requests: 1 },
    ], []);

    const defaultSampleAgents = useMemo<AgentDataItem[]>(() => [
        { name: 'core_assistant', id: 'core_assistant', count: 18, p50: 850, p95: 2450 },
        { name: 'support_agent', id: 'support_agent', count: 9, p50: 620, p95: 1800 },
        { name: 'search_agent', id: 'search_agent', count: 6, p50: 1200, p95: 3500 },
        { name: 'routing_agent', id: 'routing_agent', count: 3, p50: 320, p95: 900 },
    ], []);

    const hasLiveResponse = Boolean(customData) && !forceMockPreview;
    const isLiveZero =
        Boolean(customData) &&
        !forceMockPreview &&
        (customData?.totalRequests ?? 0) === 0 &&
        (customData?.volumeData?.length ?? 0) === 0 &&
        (customData?.agentData?.length ?? 0) === 0;
    const isUnconfiguredOrEmpty = (!hasLiveResponse || isLiveZero) && !forceMockPreview;

    const volumeData = hasLiveResponse
        ? (customData?.volumeData || [])
        : forceMockPreview
            ? defaultVolumeData
            : [];

    const agentData = useMemo<AgentDataItem[]>(() => {
        if (hasLiveResponse) return customData?.agentData || [];
        if (forceMockPreview) return defaultSampleAgents;
        return [];
    }, [customData?.agentData, hasLiveResponse, forceMockPreview, defaultSampleAgents]);

    const totalRequests = hasLiveResponse
        ? (customData?.totalRequests !== undefined
            ? customData.totalRequests
            : (volumeData.length > 0 ? volumeData.reduce((acc, curr) => acc + curr.requests, 0) : 0))
        : forceMockPreview
            ? defaultVolumeData.reduce((acc, curr) => acc + curr.requests, 0)
            : 0;

    const usedAgentsCount = hasLiveResponse
        ? (customData?.uniqueAgents !== undefined ? customData.uniqueAgents : agentData.length)
        : forceMockPreview
            ? defaultSampleAgents.length
            : 0;

    const uniqueUsers = hasLiveResponse
        ? (customData?.uniqueUsers ?? 0)
        : forceMockPreview
            ? 2
            : 0;
    const isUsersLive = hasLiveResponse && customData?.uniqueUsers !== undefined;
    const totalSessions = hasLiveResponse ? customData?.totalSessions : undefined;
    const isSessionsLive = hasLiveResponse && totalSessions !== undefined;

    const avgMessagesPerSession = isSessionsLive && customData?.totalRequests !== undefined && totalSessions !== undefined && totalSessions > 0
        ? (totalRequests / totalSessions).toFixed(1)
        : forceMockPreview
            ? '5.2'
            : '0.0';

    const queries = customData?.queries;

    // Top 10 agents for the bar chart visualization
    const topAgentChartData = useMemo(() => {
        if (!hasLiveResponse || !agentData || agentData.length === 0) return null;
        return agentData.slice(0, 10).map((a: AgentDataItem) => {
            const truncatedName = a.name.length > 20 ? a.name.substring(0, 20) + '...' : a.name;
            return {
                name: `${truncatedName}|${a.id || a.name}`,
                count: a.count
            };
        });
    }, [agentData, hasLiveResponse]);

    const hasLiveLatency = useMemo(() => {
        if (!hasLiveResponse) return false;
        if ((customData?.p50LatencyMs || 0) > 0 || (customData?.p95LatencyMs || 0) > 0) return true;
        if ((customData?.latencyData || []).some((d) => (d.p50 || 0) > 0 || (d.p95 || 0) > 0)) return true;
        return agentData.some((a) => (a.p50 || 0) > 0 || (a.p95 || 0) > 0 || (a.avgLatency || 0) > 0);
    }, [hasLiveResponse, customData?.p50LatencyMs, customData?.p95LatencyMs, customData?.latencyData, agentData]);

    const hasDailyLatencyPoints = useMemo(() => {
        if (!hasLiveResponse) return false;
        return (customData?.latencyData || []).some((d) => (d.p50 != null && d.p50 > 0) || (d.p95 != null && d.p95 > 0));
    }, [hasLiveResponse, customData?.latencyData]);

    // Daily latency time-series spanning the full selected timeRange duration
    const latencySeriesData = useMemo<LatencyTimeSeriesPoint[]>(() => {
        const daysCount = Math.max(1, timeRange);
        const anchorNow = new Date();

        if (forceMockPreview) {
            const samplePoints: LatencyTimeSeriesPoint[] = [];
            for (let i = daysCount - 1; i >= 0; i--) {
                const d = new Date(anchorNow);
                d.setUTCDate(d.getUTCDate() - i);
                const isoDay = d.toISOString().slice(0, 10);
                const idx = daysCount - 1 - i;
                samplePoints.push({
                    date: isoDay.slice(5),
                    rawDate: isoDay,
                    p50: 780 + ((idx * 110) % 420),
                    p95: 2150 + ((idx * 260) % 980),
                    count: 8 + (idx % 7)
                });
            }
            return samplePoints;
        }

        if (!hasLiveResponse || !hasDailyLatencyPoints) return [];

        const byIsoOrShortDate = new Map<string, LatencyTimeSeriesPoint>();
        for (const item of customData?.latencyData || []) {
            const key = item.rawDate || item.date;
            if (key) {
                byIsoOrShortDate.set(key, item);
                if (item.rawDate) {
                    byIsoOrShortDate.set(item.rawDate.slice(5), item);
                }
            }
        }

        const liveSpanDays = timeRange === 1 ? 2 : daysCount;
        const spineIsoDates: string[] = [];
        const seenIso = new Set<string>();
        for (let i = liveSpanDays - 1; i >= 0; i--) {
            const d = new Date(anchorNow);
            d.setUTCDate(d.getUTCDate() - i);
            const isoDay = d.toISOString().slice(0, 10);
            seenIso.add(isoDay);
            spineIsoDates.push(isoDay);
        }

        for (const item of customData?.latencyData || []) {
            if (item.rawDate && /^\d{4}-\d{2}-\d{2}$/.test(item.rawDate) && !seenIso.has(item.rawDate)) {
                seenIso.add(item.rawDate);
                spineIsoDates.push(item.rawDate);
            }
        }

        spineIsoDates.sort((a, b) => a.localeCompare(b));
        const boundedSpineDates = spineIsoDates.slice(-liveSpanDays);

        return boundedSpineDates.map((isoDay) => {
            const shortDay = isoDay.slice(5);
            const matched = byIsoOrShortDate.get(isoDay) || byIsoOrShortDate.get(shortDay);
            return {
                date: shortDay,
                rawDate: isoDay,
                p50: matched ? (matched.p50 ?? null) : null,
                p95: matched ? (matched.p95 ?? null) : null,
                count: matched?.count ?? 0
            };
        });
    }, [timeRange, forceMockPreview, hasLiveResponse, hasDailyLatencyPoints, customData?.latencyData]);

    const hasNonNullSeriesPoint = useMemo(
        () => latencySeriesData.some((pt) => pt.p50 != null || pt.p95 != null),
        [latencySeriesData]
    );

    return (
        <div className="space-y-6">
            {/* Opt-In Simulated Preview Mode Banner */}
            {forceMockPreview && (
                <div
                    role="region"
                    aria-label="Simulated Sample Preview Mode"
                    data-testid="observability-simulated-banner"
                    className="p-4 rounded-xl bg-amber-950/60 border border-amber-700/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                    <div className="flex items-start gap-3">
                        <span className="px-2 py-0.5 rounded text-[11px] font-bold uppercase tracking-wider bg-amber-800 text-amber-100 shrink-0 mt-0.5">
                            SIMULATED SAMPLE PREVIEW (OPT-IN)
                        </span>
                        <p className="text-xs text-amber-200/90 leading-relaxed">
                            Displaying synthetic sample telemetry for layout demonstration only. These metrics are not from your live BigQuery dataset.
                        </p>
                    </div>
                    <button
                        type="button"
                        data-testid="observability-preview-exit"
                        onClick={() => togglePreviewMode(false)}
                        className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-amber-800 hover:bg-amber-700 text-white border border-amber-600 shrink-0 transition-colors"
                    >
                        Switch Back to Live Data
                    </button>
                </div>
            )}

            {/* Honest Empty / Unconnected / 0-Row State Banner when no customData or 0 rows and not in preview */}
            {!isLoading && isUnconfiguredOrEmpty && (
                <div
                    data-testid="observability-empty-state"
                    className="p-5 rounded-xl bg-gray-800/90 border border-gray-700 flex flex-col md:flex-row md:items-center justify-between gap-4"
                >
                    <div className="space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                            <span className="w-2.5 h-2.5 rounded-full bg-gray-500"></span>
                            <h3 className="text-sm font-semibold text-white">
                                Live BigQuery Telemetry Not Connected / 0 Rows Returned
                            </h3>
                            {isLiveZero && (
                                <span className="px-2 py-0.5 rounded text-[11px] font-medium bg-gray-900 text-amber-300 border border-gray-700">
                                    No Live Telemetry Found in Current Window
                                </span>
                            )}
                        </div>
                        <p className="text-xs text-gray-400 leading-relaxed max-w-3xl">
                            No live BigQuery analytics payload is currently loaded. Verify that a Cloud Logging sink routes{' '}
                            <code className="text-amber-300 font-mono">discoveryengine.googleapis.com/gemini_enterprise_user_activity</code>{' '}
                            events to your BigQuery dataset, or opt in below to inspect a simulated sample layout.
                        </p>
                    </div>
                    <button
                        type="button"
                        data-testid="observability-preview-toggle"
                        onClick={() => togglePreviewMode(true)}
                        className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-gray-900 hover:bg-gray-700 text-amber-300 border border-amber-700/70 shrink-0 transition-colors"
                    >
                        Preview Sample Telemetry (Simulated)
                    </button>
                </div>
            )}

            {/* Active Query Execution Banner */}
            {isLoading && (
                <div
                    role="status"
                    aria-live="polite"
                    className="p-4 rounded-xl bg-blue-950/40 border border-blue-800/80 flex items-center justify-between gap-4"
                >
                    <div className="flex items-center gap-3">
                        <div className="animate-spin rounded-full h-5 w-5 border-t-2 border-b-2 border-blue-400 shrink-0"></div>
                        <div>
                            <p className="text-sm font-semibold text-blue-200">
                                Running BigQuery Analytics Queries...
                            </p>
                            <p className="text-xs text-blue-300/80 mt-0.5">
                                Scanning {timeRange}-day partitioned log shards in{' '}
                                <code className="font-mono text-blue-200">{datasetId || 'BigQuery'}</code>. Please wait...
                            </p>
                        </div>
                    </div>
                    <span className="text-[11px] font-mono px-2.5 py-1 rounded bg-blue-900/60 text-blue-200 border border-blue-700/60 shrink-0">
                        Query in progress
                    </span>
                </div>
            )}

            {/* Header with Dataset & Source Table Indicator */}
            <div className="flex justify-between items-center mb-4 bg-gray-800 p-4 rounded-lg border border-gray-700 flex-wrap gap-3">
                <div>
                    <div className="flex items-center gap-2 flex-wrap">
                        {datasetId ? (
                            <p className="text-sm text-gray-300">
                                Dataset: <code className="text-green-400 font-mono font-semibold">{datasetId}</code>
                                {isLoading
                                    ? ' (Querying BigQuery...)'
                                    : hasLiveResponse && !isLiveZero
                                        ? ' (Using live data)'
                                        : forceMockPreview
                                            ? ' (Simulated sample preview — opt-in)'
                                            : ' (Awaiting live query / 0 rows)'}
                            </p>
                        ) : (
                            <p className="text-sm text-gray-400">
                                {forceMockPreview
                                    ? 'No specific dataset identified. Showing opt-in simulated sample data.'
                                    : 'No specific dataset identified. Connect a BigQuery sink dataset to query live logs.'}
                            </p>
                        )}
                    </div>
                    <div className="mt-1.5 flex items-center gap-1.5 flex-wrap text-xs text-gray-400">
                        <span className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider flex items-center gap-1">
                            <svg className="w-3.5 h-3.5 text-amber-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 7v10c0 2 1.5 3 3.5 3h9c2 0 3.5-1 3.5-3V7c0-2-1.5-3-3.5-3h-9C5.5 4 4 5 4 7zM4 7c0 2 1.5 3 3.5 3h9c2 0 3.5-1 3.5-3M4 12c0 2 1.5 3 3.5 3h9c2 0 3.5-1 3.5-3" />
                            </svg>
                            Source Tables:
                        </span>
                        {isAccelerated && !forceMockPreview ? (
                            <>
                                <code
                                    data-testid="source-table-accelerated"
                                    className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-950/70 text-emerald-300 border border-emerald-700/60"
                                >
                                    {ACCELERATION_TABLE_ID}
                                </code>
                                <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-900/40 text-emerald-300 border border-emerald-800/50">
                                    Accelerated
                                </span>
                            </>
                        ) : (
                            <code className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-gray-900 text-amber-300 border border-gray-700">
                                discoveryengine_googleapis_com_gemini_enterprise_user_activity_*
                            </code>
                        )}
                    </div>
                </div>

                {/* Controls when live query returned 0 events in current window */}
                {!isLoading && isLiveZero && timeRange < 30 && !forceMockPreview && (
                    <div className="flex items-center gap-2 flex-wrap">
                        <button
                            type="button"
                            onClick={() => setTimeRange(30)}
                            className="px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-500 text-white transition-colors"
                        >
                            Expand to 30 Days
                        </button>
                    </div>
                )}
            </div>

            {/* Summary Cards */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                <div className={`bg-gray-900 border rounded-lg p-4 relative ${!forceMockPreview ? 'border-gray-700' : 'border-yellow-700/50'}`}>
                    {forceMockPreview && !isLoading && (
                        <span className="absolute top-2 right-2 text-[10px] font-bold px-1.5 py-0.5 rounded bg-yellow-900 text-yellow-200">Simulated Preview</span>
                    )}
                    <div className="flex justify-between items-center mb-1">
                        <div className="flex items-center gap-1">
                            <div className="text-xs text-gray-400 uppercase tracking-wide">Total Queries</div>
                            <MetricInfoTooltip
                                title={KPI_METRICS_INFO.total_queries.label}
                                whatItShows={KPI_METRICS_INFO.total_queries.whatItShows}
                                meaning={KPI_METRICS_INFO.total_queries.meaning}
                                formula={KPI_METRICS_INFO.total_queries.formula}
                                sourceTables={KPI_METRICS_INFO.total_queries.sourceTables}
                                fieldsUsed={KPI_METRICS_INFO.total_queries.fieldsUsed}
                                align="left"
                            />
                        </div>
                        {queries?.summaryQuery && <QueryTooltip query={queries.summaryQuery} />}
                    </div>
                    <div className="text-3xl font-light text-white" data-testid="kpi-total-queries">
                        {isLoading ? (
                            <span className="text-base text-blue-300 animate-pulse font-mono">Querying...</span>
                        ) : (
                            totalRequests.toLocaleString()
                        )}
                    </div>
                </div>

                <div className={`bg-gray-900 border rounded-lg p-4 relative ${!forceMockPreview ? 'border-gray-700' : 'border-yellow-700/50'}`}>
                    {forceMockPreview && !isLoading && (
                        <span className="absolute top-2 right-2 text-[10px] font-bold px-1.5 py-0.5 rounded bg-yellow-900 text-yellow-200">Simulated Preview</span>
                    )}
                    <div className="flex justify-between items-center mb-1">
                        <div className="flex items-center gap-1">
                            <div className="text-xs text-gray-400 uppercase tracking-wide">Unique Users</div>
                            <MetricInfoTooltip
                                title={KPI_METRICS_INFO.unique_users_live.label}
                                whatItShows={KPI_METRICS_INFO.unique_users_live.whatItShows}
                                meaning={KPI_METRICS_INFO.unique_users_live.meaning}
                                formula={KPI_METRICS_INFO.unique_users_live.formula}
                                sourceTables={KPI_METRICS_INFO.unique_users_live.sourceTables}
                                fieldsUsed={KPI_METRICS_INFO.unique_users_live.fieldsUsed}
                                align="left"
                            />
                        </div>
                        {queries?.userCountQuery && <QueryTooltip query={queries.userCountQuery} />}
                    </div>
                    <div className={`text-3xl font-light ${isUsersLive ? 'text-green-400' : 'text-white'}`} data-testid="kpi-unique-users">
                        {isLoading ? (
                            <span className="text-base text-blue-300 animate-pulse font-mono">Querying...</span>
                        ) : (
                            uniqueUsers
                        )}
                    </div>
                </div>

                <div className={`bg-gray-900 border rounded-lg p-4 relative ${!forceMockPreview ? 'border-gray-700' : 'border-yellow-700/50'}`}>
                    {forceMockPreview && !isLoading && (
                        <span className="absolute top-2 right-2 text-[10px] font-bold px-1.5 py-0.5 rounded bg-yellow-900 text-yellow-200">Simulated Preview</span>
                    )}
                    <div className="flex justify-between items-center mb-1">
                        <div className="flex items-center gap-1">
                            <div className="text-xs text-gray-400 uppercase tracking-wide">Avg Messages / Session</div>
                            <MetricInfoTooltip
                                title={KPI_METRICS_INFO.avg_messages_session.label}
                                whatItShows={KPI_METRICS_INFO.avg_messages_session.whatItShows}
                                meaning={KPI_METRICS_INFO.avg_messages_session.meaning}
                                formula={KPI_METRICS_INFO.avg_messages_session.formula}
                                sourceTables={KPI_METRICS_INFO.avg_messages_session.sourceTables}
                                fieldsUsed={KPI_METRICS_INFO.avg_messages_session.fieldsUsed}
                                align="right"
                            />
                        </div>
                        {queries?.summaryQuery && (
                            <QueryTooltip query={`Derived Metric: Total Queries / Total Distinct Sessions\n\n-- Summary metrics query:\n${queries.summaryQuery}`} />
                        )}
                    </div>
                    <div className="text-3xl font-light text-white" data-testid="kpi-avg-messages">
                        {isLoading ? (
                            <span className="text-base text-blue-300 animate-pulse font-mono">Querying...</span>
                        ) : (
                            avgMessagesPerSession
                        )}
                    </div>
                </div>

                <div className={`bg-gray-900 border rounded-lg p-4 relative ${!forceMockPreview ? 'border-gray-700' : 'border-yellow-700/50'}`}>
                    {forceMockPreview && !isLoading && (
                        <span className="absolute top-2 right-2 text-[10px] font-bold px-1.5 py-0.5 rounded bg-yellow-900 text-yellow-200">Simulated Preview</span>
                    )}
                    <div className="flex justify-between items-center mb-1">
                        <div className="flex items-center gap-1">
                            <div className="text-xs text-gray-400 uppercase tracking-wide">Used Agents</div>
                            <MetricInfoTooltip
                                title={KPI_METRICS_INFO.used_agents.label}
                                whatItShows={KPI_METRICS_INFO.used_agents.whatItShows}
                                meaning={KPI_METRICS_INFO.used_agents.meaning}
                                formula={KPI_METRICS_INFO.used_agents.formula}
                                sourceTables={KPI_METRICS_INFO.used_agents.sourceTables}
                                fieldsUsed={KPI_METRICS_INFO.used_agents.fieldsUsed}
                                align="right"
                            />
                        </div>
                        {queries?.agentQuery && <QueryTooltip query={queries.agentQuery} />}
                    </div>
                    <div className={`text-3xl font-light ${hasLiveResponse ? 'text-green-400' : 'text-white'}`} data-testid="kpi-used-agents">
                        {isLoading ? (
                            <span className="text-base text-blue-300 animate-pulse font-mono">Querying...</span>
                        ) : (
                            usedAgentsCount
                        )}
                    </div>
                    {!isLoading && hasLiveResponse && (customData?.p50LatencyMs || customData?.p95LatencyMs) ? (
                        <div className="text-[11px] text-amber-400 font-mono mt-1" data-testid="kpi-trace-latency">
                            Trace P50: {customData.p50LatencyMs ?? '—'}ms · P95: {customData.p95LatencyMs ?? '—'}ms
                        </div>
                    ) : !isLoading && !forceMockPreview && (engineMonitoring?.p50LatencyMs != null || engineMonitoring?.p95LatencyMs != null) ? (
                        <div className="text-[11px] text-cyan-400 font-mono mt-1" data-testid="kpi-monitoring-latency">
                            Engine P50: {engineMonitoring?.p50LatencyMs ?? '—'}ms · P95: {engineMonitoring?.p95LatencyMs ?? '—'}ms
                        </div>
                    ) : null}
                </div>
            </div>

            {/* Native Cloud Monitoring Engine Telemetry (Zero-Setup — available without BigQuery log sinks) */}
            {!forceMockPreview && (engineMonitoringLoading || engineMonitoringError || (engineMonitoring && (engineMonitoring.totalRequests > 0 || engineMonitoring.p50LatencyMs != null || engineMonitoring.p95LatencyMs != null))) && (
                <div
                    data-testid="cloud-monitoring-engine-panel"
                    className="bg-gray-900 border border-cyan-900/60 rounded-xl p-4 space-y-3"
                >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 flex-wrap">
                            <span className="w-2 h-2 rounded-full bg-cyan-400"></span>
                            <h3 className="text-xs font-semibold text-cyan-200 uppercase tracking-wider">
                                Cloud Monitoring · Native Engine Telemetry ({timeRange}d)
                            </h3>
                            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-cyan-950/70 text-cyan-300 border border-cyan-800/60">
                                discoveryengine.googleapis.com/engine/*
                            </span>
                        </div>
                        {engineMonitoringLoading && (
                            <span className="text-[11px] text-cyan-300 font-mono animate-pulse">
                                Fetching Cloud Monitoring...
                            </span>
                        )}
                    </div>

                    {engineMonitoringError && (
                        <div
                            data-testid="cloud-monitoring-error"
                            className="p-2.5 rounded-lg bg-amber-950/40 border border-amber-700/60 text-xs text-amber-200 font-mono break-all"
                        >
                            Cloud Monitoring unavailable (verify <code className="text-amber-100">roles/monitoring.viewer</code>): {engineMonitoringError}
                        </div>
                    )}

                    {engineMonitoring && !engineMonitoringError && (
                        <>
                            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                                <div className="bg-gray-950/70 border border-gray-800 rounded-lg p-3">
                                    <div className="text-[10px] uppercase tracking-wider text-gray-400">Engine Requests</div>
                                    <div className="text-xl font-light text-white mt-0.5 font-mono" data-testid="cm-total-requests">
                                        {engineMonitoring.totalRequests.toLocaleString()}
                                    </div>
                                    <div className="text-[10px] text-gray-500 mt-0.5">All Engine API calls</div>
                                </div>
                                <div className="bg-gray-950/70 border border-gray-800 rounded-lg p-3">
                                    <div className="text-[10px] uppercase tracking-wider text-gray-400">Error Rate</div>
                                    <div className={`text-xl font-light mt-0.5 font-mono ${engineMonitoring.errorRequests > 0 ? 'text-rose-400' : 'text-emerald-400'}`} data-testid="cm-error-rate">
                                        {engineMonitoring.totalRequests > 0
                                            ? `${((engineMonitoring.errorRequests / engineMonitoring.totalRequests) * 100).toFixed(2)}%`
                                            : '0.00%'}
                                    </div>
                                    <div className="text-[10px] text-gray-500 mt-0.5">
                                        {engineMonitoring.errorRequests.toLocaleString()} non-2xx
                                    </div>
                                </div>
                                <div className="bg-gray-950/70 border border-gray-800 rounded-lg p-3">
                                    <div className="text-[10px] uppercase tracking-wider text-gray-400">E2E Latency</div>
                                    <div className="text-lg font-light text-cyan-300 mt-0.5 font-mono" data-testid="cm-e2e-latency">
                                        {engineMonitoring.p50LatencyMs != null ? `${engineMonitoring.p50LatencyMs.toLocaleString()}ms` : '—'}
                                        {' / '}
                                        {engineMonitoring.p95LatencyMs != null ? `${engineMonitoring.p95LatencyMs.toLocaleString()}ms` : '—'}
                                    </div>
                                    <div className="text-[10px] text-gray-500 mt-0.5">P50 / P95 total</div>
                                </div>
                                <div className="bg-gray-950/70 border border-gray-800 rounded-lg p-3">
                                    <div className="text-[10px] uppercase tracking-wider text-gray-400">TTFT (First Token)</div>
                                    <div className="text-lg font-light text-amber-300 mt-0.5 font-mono" data-testid="cm-ttft-latency">
                                        {engineMonitoring.p50TtftMs != null ? `${engineMonitoring.p50TtftMs.toLocaleString()}ms` : '—'}
                                        {' / '}
                                        {engineMonitoring.p95TtftMs != null ? `${engineMonitoring.p95TtftMs.toLocaleString()}ms` : '—'}
                                    </div>
                                    <div className="text-[10px] text-gray-500 mt-0.5">P50 / P95</div>
                                </div>
                                <div className="bg-gray-950/70 border border-gray-800 rounded-lg p-3">
                                    <div className="text-[10px] uppercase tracking-wider text-gray-400">TTFA (First Answer)</div>
                                    <div className="text-lg font-light text-purple-300 mt-0.5 font-mono" data-testid="cm-ttfa-latency">
                                        {engineMonitoring.p50TtfaMs != null ? `${engineMonitoring.p50TtfaMs.toLocaleString()}ms` : '—'}
                                        {' / '}
                                        {engineMonitoring.p95TtfaMs != null ? `${engineMonitoring.p95TtfaMs.toLocaleString()}ms` : '—'}
                                    </div>
                                    <div className="text-[10px] text-gray-500 mt-0.5">P50 / P95</div>
                                </div>
                            </div>

                            {engineMonitoring.modelBreakdown.length > 0 && (
                                <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
                                    <span className="text-[10px] uppercase tracking-wider text-gray-400 font-semibold">Models:</span>
                                    {engineMonitoring.modelBreakdown.slice(0, 6).map((m) => (
                                        <span
                                            key={m.model}
                                            className="px-2 py-0.5 rounded bg-gray-950 border border-gray-800 text-gray-200 font-mono text-[11px]"
                                        >
                                            {m.model}: <strong className="text-cyan-300">{m.count.toLocaleString()}</strong>
                                        </span>
                                    ))}
                                </div>
                            )}
                        </>
                    )}
                </div>
            )}

            {/* Charts Grid */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                
                {/* Request Volume Chart */}
                <div className={`bg-gray-900 border rounded-lg p-4 relative ${!forceMockPreview ? 'border-gray-700' : 'border-yellow-700/50'}`}>
                    <div className="absolute top-2 right-2 flex items-center gap-2">
                        {forceMockPreview && !isLoading && (
                            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-yellow-900 text-yellow-200">Simulated Preview</span>
                        )}
                        {queries?.volumeQuery && <QueryTooltip query={queries.volumeQuery} />}
                    </div>
                    <div className="flex items-center gap-1.5 mb-4 px-2">
                        <h4 className="text-sm font-medium text-gray-300">Request Volume</h4>
                        <MetricInfoTooltip
                            title={CHARTS_METADATA.request_volume.title}
                            whatItShows={CHARTS_METADATA.request_volume.whatItShows}
                            meaning={CHARTS_METADATA.request_volume.metricMeaning}
                            sourceTables={CHARTS_METADATA.request_volume.sourceTables}
                            fieldsUsed={CHARTS_METADATA.request_volume.fieldsUsed}
                            align="left"
                        />
                    </div>
                    <div className="h-64 w-full flex justify-center items-center">
                        {isLoading ? (
                            <div className="flex flex-col items-center gap-2 text-blue-300">
                                <div className="animate-spin rounded-full h-6 w-6 border-t-2 border-b-2 border-blue-400"></div>
                                <span className="text-xs font-mono">Running Request Volume query...</span>
                            </div>
                        ) : volumeData.length === 0 ? (
                            <div className="flex flex-col items-center gap-2 text-center">
                                <span className="text-sm text-gray-400">No request logs in this {timeRange}-day time range.</span>
                                <div className="flex items-center gap-2 mt-1">
                                    {timeRange < 30 && (
                                        <button
                                            type="button"
                                            onClick={() => setTimeRange(30)}
                                            className="px-2.5 py-1 text-xs rounded bg-gray-800 hover:bg-gray-700 text-blue-400 border border-gray-700"
                                        >
                                            Try 30-Day Window
                                        </button>
                                    )}
                                </div>
                            </div>
                        ) : (
                            <ResponsiveContainer width="100%" height={256} minWidth={0}>
                                <AreaChart data={volumeData} margin={{ top: 5, right: 30, left: 20, bottom: 5 }}>
                                    <CartesianGrid strokeDasharray="3 3" stroke="#374151" vertical={false} />
                                    <XAxis dataKey="time" stroke="#9CA3AF" fontSize={12} />
                                    <YAxis stroke="#9CA3AF" fontSize={12} />
                                    <Tooltip 
                                        contentStyle={{ backgroundColor: '#1F2937', borderColor: '#4B5563', borderRadius: '0.375rem', color: '#F3F4F6' }}
                                    />
                                    <Area type="monotone" dataKey="requests" name="Requests" stroke="#3B82F6" fill="#3B82F6" fillOpacity={0.3} isAnimationActive={false} />
                                    <Legend />
                                </AreaChart>
                            </ResponsiveContainer>
                        )}
                    </div>
                </div>

                {/* Agent Activity Table */}
                <div className={`bg-gray-900 border rounded-lg p-4 relative ${!forceMockPreview ? 'border-gray-700' : 'border-yellow-700/50'}`}>
                    <div className="absolute top-2 right-2 flex items-center gap-2">
                        {forceMockPreview && !isLoading && (
                            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-yellow-900 text-yellow-200">Simulated Preview</span>
                        )}
                        {queries?.agentQuery && <QueryTooltip query={queries.agentQuery} />}
                    </div>
                    <div className="flex items-center gap-1.5 mb-4 px-2">
                        <h4 className="text-sm font-medium text-gray-300">Agent Activity Breakdown</h4>
                        <MetricInfoTooltip
                            title={CHARTS_METADATA.agent_activity_table.title}
                            whatItShows={CHARTS_METADATA.agent_activity_table.whatItShows}
                            meaning={CHARTS_METADATA.agent_activity_table.metricMeaning}
                            sourceTables={CHARTS_METADATA.agent_activity_table.sourceTables}
                            fieldsUsed={CHARTS_METADATA.agent_activity_table.fieldsUsed}
                            align="left"
                        />
                    </div>
                    <div className="h-64 w-full overflow-y-auto custom-scrollbar pr-2">
                        {isLoading ? (
                            <div className="h-full flex flex-col justify-center items-center gap-2 text-blue-300">
                                <div className="animate-spin rounded-full h-6 w-6 border-t-2 border-b-2 border-blue-400"></div>
                                <span className="text-xs font-mono">Running Agent Activity query...</span>
                            </div>
                        ) : agentData.length === 0 ? (
                            <div className="h-full flex justify-center items-center">
                                <span className="text-sm text-gray-500">No agent logs in this time range.</span>
                            </div>
                        ) : (
                            <table className="w-full text-left border-collapse">
                                <thead>
                                    <tr className="border-b border-gray-800 text-[10px] uppercase tracking-wider text-gray-500 font-semibold">
                                        <th className="pb-2 pl-2">Agent Name / ID</th>
                                        <th className="pb-2 text-right">Latency (P50 / P95)</th>
                                        <th className="pb-2 text-right pr-2">Queries</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-gray-800 text-sm text-gray-300">
                                    {agentData.map((agent: AgentDataItem, idx: number) => {
                                        const hasPercentiles = agent.p50 != null || agent.p95 != null;
                                        return (
                                            <tr key={idx} className="hover:bg-gray-800/40 transition-colors">
                                                <td className="py-2.5 pl-2 max-w-[200px] truncate" title={`${agent.name} (${agent.id || agent.name})`}>
                                                    <div className="font-medium text-white truncate">{agent.name}</div>
                                                    <div className="text-xs text-gray-500 truncate font-mono mt-0.5">{agent.id || agent.name}</div>
                                                </td>
                                                <td className="py-2.5 text-right font-mono text-xs text-amber-400">
                                                    {hasPercentiles
                                                        ? `${agent.p50 != null ? `${agent.p50.toLocaleString()}ms` : '—'} / ${agent.p95 != null ? `${agent.p95.toLocaleString()}ms` : '—'}`
                                                        : agent.avgLatency != null && agent.avgLatency > 0
                                                            ? `${agent.avgLatency.toLocaleString()}ms (avg)`
                                                            : '—'}
                                                </td>
                                                <td className="py-2.5 text-right pr-2 font-mono text-green-400 font-semibold">
                                                    {agent.count.toLocaleString()}
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        )}
                    </div>
                </div>

                {/* Agent Breakdown & Daily Latency Line Chart */}
                <div className={`bg-gray-900 border rounded-lg p-4 lg:col-span-2 relative ${!forceMockPreview ? 'border-gray-700' : 'border-yellow-700/50'}`}>
                    <div className="absolute top-2 right-2 flex items-center gap-2">
                        {hasLiveLatency && !forceMockPreview && (
                            <div className="inline-flex rounded-lg bg-gray-800 border border-gray-700 p-0.5 text-[11px]">
                                <button
                                    type="button"
                                    data-testid="agent-chart-mode-volume"
                                    onClick={() => setAgentChartMode('volume')}
                                    className={`px-2 py-0.5 rounded font-medium transition-colors ${
                                        agentChartMode === 'volume' ? 'bg-blue-600 text-white' : 'text-gray-400 hover:text-gray-200'
                                    }`}
                                >
                                    Message Volume
                                </button>
                                <button
                                    type="button"
                                    data-testid="agent-chart-mode-latency"
                                    onClick={() => setAgentChartMode('latency')}
                                    className={`px-2 py-0.5 rounded font-medium transition-colors ${
                                        agentChartMode === 'latency' ? 'bg-amber-600 text-white' : 'text-gray-400 hover:text-gray-200'
                                    }`}
                                >
                                    Trace Latency (ms)
                                </button>
                            </div>
                        )}
                        {forceMockPreview && !isLoading && (
                            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-yellow-900 text-yellow-200">Simulated Preview</span>
                        )}
                        {agentChartMode === 'latency' && hasLiveLatency && queries?.latencyQuery ? (
                            <QueryTooltip query={queries.latencyQuery} />
                        ) : (
                            queries?.agentQuery && <QueryTooltip query={queries.agentQuery} />
                        )}
                    </div>
                    <div className="flex items-center gap-2 mb-4 px-2 flex-wrap">
                        <h4 className="text-sm font-medium text-gray-300">
                            {forceMockPreview
                                ? `Agent Trace Latency Per Day (Sample — ${timeRange}d)`
                                : agentChartMode === 'latency' && hasLiveLatency
                                    ? `Agent Trace Latency Per Day (P50 / P95 ms — ${timeRange}d)`
                                    : 'Top Agents by Message Volume'}
                        </h4>
                        {(forceMockPreview || (agentChartMode === 'latency' && hasLiveLatency)) && hasNonNullSeriesPoint && (
                            <span
                                data-testid="latency-duration-badge"
                                className="text-[11px] font-mono px-2 py-0.5 rounded bg-gray-800 text-cyan-300 border border-gray-700"
                            >
                                {latencySeriesData.length}d Daily Series ({latencySeriesData[0]?.date ?? '—'} → {latencySeriesData[latencySeriesData.length - 1]?.date ?? '—'})
                            </span>
                        )}
                        {(() => {
                            const chartMeta =
                                (forceMockPreview || (agentChartMode === 'latency' && hasLiveLatency)) && CHARTS_METADATA.trace_latency_daily
                                    ? CHARTS_METADATA.trace_latency_daily
                                    : CHARTS_METADATA.top_agents_chart;
                            return (
                                <MetricInfoTooltip
                                    title={chartMeta.title}
                                    whatItShows={chartMeta.whatItShows}
                                    meaning={chartMeta.metricMeaning}
                                    sourceTables={chartMeta.sourceTables}
                                    fieldsUsed={chartMeta.fieldsUsed}
                                    align="left"
                                />
                            );
                        })()}
                    </div>
                    <div
                        className="h-64 w-full flex justify-center items-center"
                        data-testid={(forceMockPreview || (agentChartMode === 'latency' && hasLiveLatency)) && hasNonNullSeriesPoint ? 'latency-series-container' : undefined}
                        data-series-json={(forceMockPreview || (agentChartMode === 'latency' && hasLiveLatency)) && hasNonNullSeriesPoint ? JSON.stringify(latencySeriesData) : undefined}
                    >
                        {isLoading ? (
                            <div className="flex flex-col items-center gap-2 text-blue-300">
                                <div className="animate-spin rounded-full h-6 w-6 border-t-2 border-b-2 border-blue-400"></div>
                                <span className="text-xs font-mono">Aggregating per-agent telemetry...</span>
                            </div>
                        ) : !forceMockPreview && agentChartMode === 'latency' && hasLiveLatency && !hasNonNullSeriesPoint ? (
                            <span data-testid="no-daily-latency-series" className="text-sm text-gray-500">
                                No daily trace latency percentiles available for this window.
                            </span>
                        ) : !forceMockPreview &&
                            !(agentChartMode === 'latency' && hasLiveLatency && hasNonNullSeriesPoint) &&
                            (!topAgentChartData || topAgentChartData.length === 0) ? (
                            <span className="text-sm text-gray-500">No agent logs in this time range.</span>
                        ) : (
                            <ResponsiveContainer width="100%" height={256} minWidth={0}>
                                {!forceMockPreview ? (
                                    agentChartMode === 'latency' && hasLiveLatency && hasNonNullSeriesPoint ? (
                                        <LineChart data={latencySeriesData} margin={{ top: 10, right: 30, left: 20, bottom: 20 }}>
                                            <CartesianGrid strokeDasharray="3 3" stroke="#374151" vertical={false} />
                                            <XAxis dataKey="date" stroke="#9CA3AF" fontSize={12} />
                                            <YAxis stroke="#9CA3AF" fontSize={12} />
                                            <Tooltip 
                                                contentStyle={{ backgroundColor: '#1F2937', borderColor: '#4B5563', borderRadius: '0.375rem', color: '#F3F4F6' }}
                                                formatter={(value: unknown, name: string | number | undefined) => [
                                                    value != null && typeof value === 'number' ? `${value.toLocaleString()} ms` : 'No traces (interpolated)',
                                                    String(name ?? '')
                                                ]}
                                                labelFormatter={(label: unknown, payload: ReadonlyArray<{ payload?: LatencyTimeSeriesPoint }>) => {
                                                    const pt = payload?.[0]?.payload;
                                                    const countSuffix = pt?.count != null ? ` (${pt.count.toLocaleString()} ${pt.count === 1 ? 'trace' : 'traces'})` : '';
                                                    return `Date: ${String(label)}${countSuffix}`;
                                                }}
                                            />
                                            <Legend />
                                            <Line
                                                type="monotone"
                                                dataKey="p50"
                                                name="Median Latency (P50 ms)"
                                                stroke="#06B6D4"
                                                strokeWidth={2.5}
                                                dot={{ r: 3, fill: '#06B6D4' }}
                                                activeDot={{ r: 5 }}
                                                connectNulls
                                                isAnimationActive={false}
                                            />
                                            <Line
                                                type="monotone"
                                                dataKey="p95"
                                                name="Tail Latency (P95 ms)"
                                                stroke="#F59E0B"
                                                strokeWidth={2.5}
                                                dot={{ r: 3, fill: '#F59E0B' }}
                                                activeDot={{ r: 5 }}
                                                connectNulls
                                                isAnimationActive={false}
                                            />
                                        </LineChart>
                                    ) : (
                                        <BarChart data={topAgentChartData || []} margin={{ top: 5, right: 30, left: 20, bottom: 40 }}>
                                            <CartesianGrid strokeDasharray="3 3" stroke="#374151" vertical={false} />
                                            <XAxis dataKey="name" stroke="#9CA3AF" fontSize={12} tick={<CustomXAxisTick />} interval={0} height={60} />
                                            <YAxis stroke="#9CA3AF" fontSize={12} />
                                            <Tooltip 
                                                contentStyle={{ backgroundColor: '#1F2937', borderColor: '#4B5563', borderRadius: '0.375rem', color: '#F3F4F6' }}
                                            />
                                            <Legend />
                                            <Bar dataKey="count" name="Messages" fill="#10B981" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                                        </BarChart>
                                    )
                                ) : (
                                    <LineChart data={latencySeriesData} margin={{ top: 10, right: 30, left: 20, bottom: 20 }}>
                                        <CartesianGrid strokeDasharray="3 3" stroke="#374151" vertical={false} />
                                        <XAxis dataKey="date" stroke="#9CA3AF" fontSize={12} />
                                        <YAxis stroke="#9CA3AF" fontSize={12} />
                                        <Tooltip 
                                            contentStyle={{ backgroundColor: '#1F2937', borderColor: '#4B5563', borderRadius: '0.375rem', color: '#F3F4F6' }}
                                            formatter={(value: unknown, name: string | number | undefined) => [
                                                value != null && typeof value === 'number' ? `${value.toLocaleString()} ms` : 'No traces (interpolated)',
                                                String(name ?? '')
                                            ]}
                                            labelFormatter={(label: unknown, payload: ReadonlyArray<{ payload?: LatencyTimeSeriesPoint }>) => {
                                                const pt = payload?.[0]?.payload;
                                                const countSuffix = pt?.count != null ? ` (${pt.count.toLocaleString()} ${pt.count === 1 ? 'trace' : 'traces'})` : '';
                                                return `Date: ${String(label)}${countSuffix}`;
                                            }}
                                        />
                                        <Legend />
                                        <Line
                                            type="monotone"
                                            dataKey="p50"
                                            name="Median Latency (P50 ms)"
                                            stroke="#06B6D4"
                                            strokeWidth={2.5}
                                            dot={{ r: 3, fill: '#06B6D4' }}
                                            activeDot={{ r: 5 }}
                                            connectNulls
                                            isAnimationActive={false}
                                        />
                                        <Line
                                            type="monotone"
                                            dataKey="p95"
                                            name="Tail Latency (P95 ms)"
                                            stroke="#F59E0B"
                                            strokeWidth={2.5}
                                            dot={{ r: 3, fill: '#F59E0B' }}
                                            activeDot={{ r: 5 }}
                                            connectNulls
                                            isAnimationActive={false}
                                        />
                                    </LineChart>
                                )}
                            </ResponsiveContainer>
                        )}
                    </div>
                </div>

            </div>
        </div>
    );
};

export default ObservabilityDashboard;
