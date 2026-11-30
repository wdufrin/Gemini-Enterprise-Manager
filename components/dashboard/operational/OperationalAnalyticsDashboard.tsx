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

import React from 'react';
import { IndividualViewDetail } from './IndividualViewDetail';
import { DetailDrawer } from './DetailDrawer';
import { OverviewKpiCards } from './OverviewKpiCards';
import { OverviewChartsGrid } from './OverviewChartsGrid';
import { VIEW_CATEGORIES, OPERATIONAL_VIEWS, FALLBACK_SNAPSHOT } from './analyticsData';
import { getViewSourceTables } from './analyticsMetadata';
import { useOperationalDashboardState } from '../../../hooks/useOperationalDashboardState';

interface Props {
    projectId: string;
    projectNumber: string;
    datasetId?: string;
    tables: any[];
    onRefreshTables?: () => Promise<void>;
}

export const OperationalAnalyticsDashboard: React.FC<Props> = ({
    projectId,
    projectNumber,
    datasetId,
    tables = [],
    onRefreshTables
}) => {
    const {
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
        hasUnprovisionedSources,
        unprovisionedOverviewFeeds,
        showSamplePreview,
        installedViews,
        installedViewsMap,
        tableNames,
        isUserActivityLive,
        isGenAiTelemetryLive,
        isConnectorUsageLive,
        isUserActivityBroken,
        isGenAiTelemetryBroken,
        isConnectorUsageBroken,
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
        setSelectedCategory,
        setSelectedDrawerRow,
        setActionMessage
    } = useOperationalDashboardState({
        projectId,
        projectNumber,
        datasetId,
        tables,
        onRefreshTables
    });

    const categories = [
        { id: 'all', label: 'All Analytics Views' },
        { id: 'user_activity', label: 'User Activity', viewId: 'v_consolidated_user_activity' },
        { id: 'telemetry', label: 'GenAI Telemetry & Tokens', viewId: 'v_gemini_genai_telemetry' },
        { id: 'connectors', label: 'Connector Usage', viewId: 'v_user_connector_usage_30d' },
        { id: 'choices', label: 'AI Model Choices', viewId: 'v_consolidated_ai_choices' },
        { id: 'feedback', label: 'Agent Feedback', viewId: 'v_agent_feedback' }
    ];

    const showView = (id: string) => selectedCategory === 'all' || selectedCategory === id;

    return (
        <div className="space-y-6">
            {/* Header Banner & Status */}
            <div className="bg-gray-800 p-5 rounded-xl border border-gray-700 shadow-sm">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                    <div>
                        <div className="flex items-center gap-2.5 flex-wrap">
                            <h2 className="text-xl font-bold text-white tracking-tight">
                                Extended Operational Analytics
                            </h2>
                            <span className="px-2 py-0.5 rounded text-[11px] font-semibold bg-blue-900/50 text-blue-300 border border-blue-700">
                                Recharts Native
                            </span>
                            {dataSourceMode === 'tables' ? (
                                <span className="px-2 py-0.5 rounded text-[11px] font-semibold bg-cyan-950/60 text-cyan-300 border border-cyan-800/60 font-mono">
                                    11 Direct Table Feeds
                                </span>
                            ) : (
                                <span className="px-2 py-0.5 rounded text-[11px] font-semibold bg-emerald-950/60 text-emerald-400 border border-emerald-800/60 font-mono">
                                    11 Dedicated Views
                                </span>
                            )}
                            {liveDataLoading && (
                                <span
                                    data-testid="operational-query-running-badge"
                                    className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-blue-950/90 text-blue-300 border border-blue-700/80 animate-pulse"
                                >
                                    <span className="w-2 h-2 rounded-full bg-blue-400 animate-ping" />
                                    Running Queries ({queryProgress.completed}/{queryProgress.total})
                                </span>
                            )}
                        </div>
                        <div className="text-xs text-gray-400 mt-1.5 flex items-center flex-wrap gap-x-2 gap-y-1">
                            {datasetId ? (
                                dataSourceMode === 'tables' ? (
                                    <>
                                        <span>
                                            Target BigQuery Dataset:{' '}
                                            <code className="text-green-400 font-mono font-semibold">{datasetId}</code> (
                                            <strong className={availableMainTables.size > 0 ? 'text-cyan-300' : 'text-amber-400'}>
                                                {availableMainTables.size} of 11 Analytics Feeds backed by Main Sink Tables
                                            </strong>
                                            )
                                        </span>
                                        <span className="text-cyan-300/90 flex items-center gap-1 font-medium">
                                            <span>•</span>
                                            <span>
                                                Querying base Cloud Logging sink tables directly — no <code className="font-mono">CREATE VIEW</code> permission required.
                                            </span>
                                        </span>
                                    </>
                                ) : (
                                    <>
                                        <span>
                                            Target BigQuery Dataset:{' '}
                                            <code className="text-green-400 font-mono font-semibold">{datasetId}</code> (
                                            <strong className={installedViews.size > 0 ? 'text-emerald-400' : 'text-amber-400'}>
                                                {installedViews.size} of 11 Views deployed
                                            </strong>
                                            )
                                        </span>
                                        {installedViews.size < 11 && (
                                            <span className="text-amber-300/90 flex items-center gap-1 font-medium">
                                                <span>•</span>
                                                <span>
                                                    Unprovisioned views stay empty until created in this dataset (toggle to <strong className="text-cyan-300">Main Tables</strong> to query without views, or opt in to Sample Preview).
                                                </span>
                                            </span>
                                        )}
                                    </>
                                )
                            ) : (
                                'No BigQuery dataset identified from log sinks. Connect a sink dataset or enable Sample Preview.'
                            )}
                        </div>
                    </div>

                    {/* View Switcher & Schema Validation Controls */}
                    <div className="flex items-center gap-2.5 flex-wrap self-start md:self-center">
                        {/* Query Source Mode Toggle Switch: Views (v_*) vs Main Tables */}
                        <div
                            aria-label="BigQuery Query Source Mode"
                            className="inline-flex items-center gap-2 bg-gray-900 px-3 py-1.5 rounded-lg border border-gray-700 select-none"
                        >
                            <button
                                type="button"
                                data-testid="datasource-mode-views"
                                onClick={() => handleDataSourceModeChange('views')}
                                className={`text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                                    dataSourceMode === 'views'
                                        ? 'text-emerald-400'
                                        : 'text-gray-400 hover:text-gray-200'
                                }`}
                                title="Query pre-built v_* views in BigQuery"
                            >
                                <span>Views (v_*)</span>
                                <span className="text-[10px] font-mono px-1 rounded bg-gray-800 border border-gray-700 text-gray-300">
                                    {installedViews.size}/11
                                </span>
                            </button>

                            <button
                                type="button"
                                role="switch"
                                aria-checked={dataSourceMode === 'tables'}
                                aria-label="Toggle between Views and Main Tables"
                                data-testid="datasource-mode-toggle"
                                onClick={() =>
                                    handleDataSourceModeChange(
                                        dataSourceMode === 'views' ? 'tables' : 'views'
                                    )
                                }
                                className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus:ring-2 focus:ring-cyan-500/60 ${
                                    dataSourceMode === 'tables' ? 'bg-cyan-600' : 'bg-emerald-600'
                                }`}
                                title={
                                    dataSourceMode === 'tables'
                                        ? 'Currently querying Main Tables directly (click to switch to Views)'
                                        : 'Currently querying Views (click to switch to Main Tables)'
                                }
                            >
                                <span
                                    className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                                        dataSourceMode === 'tables' ? 'translate-x-4' : 'translate-x-0'
                                    }`}
                                />
                            </button>

                            <button
                                type="button"
                                data-testid="datasource-mode-tables"
                                onClick={() => handleDataSourceModeChange('tables')}
                                className={`text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                                    dataSourceMode === 'tables'
                                        ? 'text-cyan-300'
                                        : 'text-gray-400 hover:text-gray-200'
                                }`}
                                title="Query main Cloud Logging sink tables directly without creating views"
                            >
                                <span>Main Tables</span>
                                <span className="text-[10px] font-mono px-1 rounded bg-gray-800 border border-gray-700 text-gray-300">
                                    {availableMainTables.size}/11
                                </span>
                            </button>
                        </div>

                        {datasetId && dataSourceMode !== 'tables' && (
                            <button
                                type="button"
                                disabled={isValidatingSchema}
                                onClick={validateSchemasAndViews}
                                className="px-3 py-2 text-xs font-semibold rounded-lg flex items-center gap-1.5 bg-gray-900 hover:bg-gray-750 text-purple-300 hover:text-purple-200 border border-purple-800/70 transition-colors disabled:opacity-50"
                                title="Validate underlying BigQuery log table schemas and view health"
                            >
                                {isValidatingSchema ? (
                                    <>
                                        <div className="animate-spin rounded-full h-3.5 w-3.5 border-t-2 border-b-2 border-purple-400" />
                                        <span>Validating Schemas...</span>
                                    </>
                                ) : (
                                    <>
                                        <svg className="w-3.5 h-3.5 text-purple-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                                        </svg>
                                        <span>Validate Schemas & Views</span>
                                    </>
                                )}
                            </button>
                        )}

                        {/* Global Overview Tab */}
                        <button
                            type="button"
                            onClick={() => handleViewChange('overview')}
                            className={`px-3.5 py-2 text-xs font-semibold rounded-lg flex items-center gap-2 transition-all ${
                                activeViewId === 'overview'
                                    ? 'bg-blue-600 text-white shadow-sm ring-1 ring-blue-400/50'
                                    : 'bg-gray-900 text-gray-300 hover:bg-gray-750 hover:text-white border border-gray-700'
                            }`}
                        >
                            <svg className="w-4 h-4 text-blue-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2V6zM14 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2V6zM4 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2v-2zM14 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2v-2z" />
                            </svg>
                            <span>Global Overview</span>
                            <span className="w-1.5 h-1.5 rounded-full bg-blue-400"></span>
                        </button>

                        {/* Detailed Views Dropdown Selector */}
                        <div className="relative">
                            <select
                                aria-label="Select Operational View"
                                value={activeViewId === 'overview' ? '' : activeViewId}
                                onChange={(e) => {
                                    if (e.target.value) handleViewChange(e.target.value);
                                }}
                                className={`bg-gray-900 border text-xs rounded-lg pl-3 pr-8 py-2 font-medium cursor-pointer transition-colors focus:ring-2 focus:ring-blue-500 focus:outline-none appearance-none ${
                                    activeViewId !== 'overview'
                                        ? 'border-blue-500 text-white bg-blue-950/40 ring-1 ring-blue-500/50 font-semibold'
                                        : 'border-gray-700 text-gray-300 hover:border-gray-600 hover:text-white'
                                }`}
                            >
                                <option value="" disabled>
                                    📊 Jump to Detailed View (11 Views)...
                                </option>
                                {VIEW_CATEGORIES.filter(cat => cat.title !== 'Dashboard').map((category) => (
                                    <optgroup key={category.title} label={`── ${category.title} ──`} className="bg-gray-800 text-gray-400 font-semibold">
                                        {category.items.map((item) => {
                                            const isLiveItem = isViewLive(item.id);
                                            const isBrokenItem = brokenViews.has(item.id);
                                            const isStubItem = dataSourceMode !== 'tables' && stubViews.has(item.id);
                                            const statusLabel = isBrokenItem
                                                ? 'Error'
                                                : isStubItem
                                                    ? 'Stub'
                                                    : dataSourceMode === 'tables'
                                                        ? (isLiveItem ? 'Live Table' : showSamplePreview ? 'Mock' : 'No Sink Table')
                                                        : (isLiveItem ? 'Live' : showSamplePreview ? 'Mock' : 'Not Deployed');
                                            const icon = isBrokenItem ? '🔴 ' : isStubItem ? '🟠 ' : isLiveItem ? '🟢 ' : showSamplePreview ? '🟡 ' : '⚪ ';
                                            return (
                                                <option
                                                    key={item.id}
                                                    value={item.id}
                                                    className="bg-gray-900 text-gray-100 py-1"
                                                >
                                                    {icon}{item.title} [{statusLabel}]
                                                </option>
                                            );
                                        })}
                                    </optgroup>
                                ))}
                            </select>
                            <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center px-2.5 text-gray-400">
                                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                                </svg>
                            </div>
                        </div>

                        {activeViewId !== 'overview' && (
                            <button
                                type="button"
                                onClick={() => handleViewChange('overview')}
                                className="px-3 py-2 bg-gray-700 hover:bg-gray-650 text-gray-200 text-xs font-semibold rounded-lg flex items-center gap-1.5 transition-colors"
                                title="Return to Global Overview"
                            >
                                <span>← Overview</span>
                            </button>
                        )}
                    </div>
                </div>

                {/* Active Query Execution Banner */}
                {liveDataLoading && (
                    <div
                        data-testid="operational-query-progress-banner"
                        className="mt-4 p-3.5 rounded-lg border border-blue-800/80 bg-blue-950/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                        <div className="flex items-center gap-3">
                            <div className="animate-spin rounded-full h-4 w-4 border-t-2 border-b-2 border-blue-400 shrink-0" />
                            <div>
                                <div className="text-xs font-semibold text-blue-200">
                                    Executing BigQuery Analytics Queries ({queryProgress.completed} of {queryProgress.total} complete)
                                </div>
                                <div className="text-[11px] text-blue-300/80 mt-0.5">
                                    Currently querying: <span className="font-mono text-white">{queryProgress.currentLabel || 'Operational Views'}</span> — please wait while BigQuery aggregates your dataset...
                                </div>
                            </div>
                        </div>
                        <div className="w-full sm:w-44 bg-gray-900 rounded-full h-2 overflow-hidden border border-blue-900/60 shrink-0">
                            <div
                                className="bg-blue-500 h-full transition-all duration-300"
                                style={{
                                    width: `${
                                        queryProgress.total > 0
                                            ? Math.max(15, Math.round((queryProgress.completed / queryProgress.total) * 100))
                                            : 30
                                    }%`
                                }}
                            />
                        </div>
                    </div>
                )}

                {/* Schema & View Health Validation Report (Views mode only) */}
                {dataSourceMode !== 'tables' && schemaValidationReport && (
                    <div
                        data-testid="schema-validation-report"
                        className={`mt-4 p-4 rounded-lg border text-xs space-y-3 ${
                            schemaValidationReport.issues.length === 0
                                ? 'bg-emerald-950/30 border-emerald-800/80 text-emerald-200'
                                : 'bg-amber-950/30 border-amber-800/80 text-amber-200'
                        }`}
                    >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2 flex-wrap">
                                <span className="font-bold text-white text-sm">
                                    Schema & View Health Diagnostic Report
                                </span>
                                <span
                                    className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                                        schemaValidationReport.issues.length === 0
                                            ? 'bg-emerald-900/80 text-emerald-300 border border-emerald-700'
                                            : 'bg-amber-900/80 text-amber-300 border border-amber-700'
                                    }`}
                                >
                                    {schemaValidationReport.issues.length === 0
                                        ? 'All Schemas & Views Healthy'
                                        : `${schemaValidationReport.issues.length} Issue(s) Detected`}
                                </span>
                                <span className="text-[11px] text-gray-400 font-mono">
                                    Checked {schemaValidationReport.tablesChecked} base table(s) & {schemaValidationReport.viewsChecked} deployed view(s) at {schemaValidationReport.checkedAt}
                                </span>
                            </div>
                            <button
                                type="button"
                                onClick={() => setSchemaValidationReport(null)}
                                className="text-gray-400 hover:text-white font-bold px-1.5"
                                title="Dismiss schema validation report"
                            >
                                ×
                            </button>
                        </div>

                        {schemaValidationReport.issues.length === 0 ? (
                            <p className="text-xs text-emerald-300/90">
                                All inspected Cloud Logging sink tables contain expected columns (<code className="font-mono">timestamp</code>, <code className="font-mono">jsonPayload</code>, <code className="font-mono">trace</code>, <code className="font-mono">insertId</code>) and all deployed views passed zero-row schema verification.
                            </p>
                        ) : (
                            <div className="space-y-2">
                                {schemaValidationReport.issues.map((issue, idx) => (
                                    <div
                                        key={`${issue.target}-${idx}`}
                                        className="p-2.5 rounded bg-gray-900/90 border border-gray-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                                    >
                                        <div className="space-y-0.5">
                                            <div className="flex items-center gap-2">
                                                <span
                                                    className={`text-[10px] font-bold px-1.5 py-0.2 rounded uppercase ${
                                                        issue.severity === 'error'
                                                            ? 'bg-rose-950 text-rose-300 border border-rose-800'
                                                            : 'bg-amber-950 text-amber-300 border border-amber-800'
                                                    }`}
                                                >
                                                    {issue.severity}
                                                </span>
                                                <code className="text-xs font-mono text-white font-semibold">
                                                    {issue.target}
                                                </code>
                                            </div>
                                            <p className="text-[11px] text-gray-300 leading-relaxed">
                                                {issue.message}
                                            </p>
                                        </div>
                                        {issue.remediationViewId && (
                                            <button
                                                type="button"
                                                disabled={operatingViewId !== null}
                                                onClick={() => handleCreateView(issue.remediationViewId!)}
                                                className="px-2.5 py-1.5 bg-amber-600 hover:bg-amber-500 text-white text-[11px] font-semibold rounded shadow shrink-0 disabled:opacity-50"
                                            >
                                                {operatingViewId === issue.remediationViewId
                                                    ? 'Repairing...'
                                                    : 'Repair / Upgrade View'}
                                            </button>
                                        )}
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                )}

                {activeViewId === 'overview' && (
                    <div className="mt-4 pt-3.5 border-t border-gray-700/60 flex items-center justify-between gap-3 flex-wrap">
                        <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-[11px] font-semibold text-gray-400 uppercase tracking-wider mr-1.5 flex items-center gap-1">
                                <svg className="w-3.5 h-3.5 text-blue-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 4a1 1 0 011-1h16a1 1 0 011 1v2.586a1 1 0 01-.293.707l-6.414 6.414a1 1 0 00-.293.707V17l-4 4v-6.586a1 1 0 00-.293-.707L3.293 7.293A1 1 0 013 6.586V4z" />
                                </svg>
                                Filter Charts:
                            </span>
                            {categories.map((cat) => (
                                <button
                                    key={cat.id}
                                    type="button"
                                    onClick={() => setSelectedCategory(cat.id)}
                                    className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors ${
                                        selectedCategory === cat.id
                                            ? 'bg-blue-600 text-white shadow-sm font-semibold'
                                            : 'bg-gray-900 text-gray-400 hover:bg-gray-700 hover:text-white border border-gray-700'
                                    }`}
                                >
                                    {cat.label}
                                </button>
                            ))}
                        </div>

                        <div className="text-[11px] text-gray-400 font-mono hidden sm:flex items-center gap-3">
                            {dataSourceMode === 'tables' ? (
                                <span className="flex items-center gap-1.5">
                                    <span className="w-2 h-2 rounded-full bg-cyan-400 inline-block"></span>
                                    Live Main Table
                                </span>
                            ) : (
                                <span className="flex items-center gap-1.5">
                                    <span className="w-2 h-2 rounded-full bg-emerald-400 inline-block"></span>
                                    Live View
                                </span>
                            )}
                            <span className="flex items-center gap-1.5">
                                <span className="w-2 h-2 rounded-full bg-gray-500 inline-block"></span>
                                Not Deployed
                            </span>
                            <span className="flex items-center gap-1.5">
                                <span className="w-2 h-2 rounded-full bg-amber-400 inline-block"></span>
                                Opt-In Sample
                            </span>
                        </div>
                    </div>
                )}

                {actionMessage && (
                    <div
                        className={`mt-4 p-3 rounded-lg text-xs flex items-center justify-between ${
                            actionMessage.type === 'success'
                                ? 'bg-emerald-950/80 border border-emerald-800 text-emerald-300'
                                : 'bg-rose-950/80 border border-rose-800 text-rose-300'
                        }`}
                    >
                        <span>{actionMessage.text}</span>
                        <button
                            type="button"
                            onClick={() => setActionMessage(null)}
                            className="text-gray-400 hover:text-white font-bold ml-3"
                        >
                            ×
                        </button>
                    </div>
                )}

                {isUsingFallbackData && fallbackDataNotice && (
                    <div
                        role="region"
                        aria-label="Simulated Sample Preview Mode"
                        data-testid="operational-simulated-banner"
                        className="mt-4 p-3.5 rounded-lg bg-amber-950/50 border border-amber-700/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                        <div className="flex items-start gap-2.5">
                            <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider bg-amber-800 text-amber-100 shrink-0 mt-0.5">
                                SIMULATED SAMPLE PREVIEW (OPT-IN)
                            </span>
                            <p className="text-xs text-amber-200/90 leading-relaxed">
                                {fallbackDataNotice}
                            </p>
                        </div>
                        <button
                            type="button"
                            data-testid="exit-sample-preview-btn"
                            onClick={() => setShowSamplePreview(false)}
                            className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-amber-800 hover:bg-amber-700 text-white border border-amber-600 shrink-0 transition-colors"
                        >
                            Hide Sample Preview
                        </button>
                    </div>
                )}

                {hasUnprovisionedSources && brokenViews.size === 0 && !showSamplePreview && (
                    <div
                        data-testid="operational-unprovisioned-banner"
                        className="mt-4 p-3.5 rounded-lg bg-gray-900/90 border border-gray-700 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                        <div className="space-y-0.5">
                            <p className="text-xs font-semibold text-white">
                                {!datasetId
                                    ? 'No BigQuery Log Sink Dataset Configured'
                                    : `${unprovisionedOverviewFeeds.length > 0 ? `${unprovisionedOverviewFeeds.length} Operational Feed${unprovisionedOverviewFeeds.length > 1 ? 's' : ''}` : 'Selected View'} Not Yet Provisioned`}
                            </p>
                            <p className="text-[11px] text-gray-400 leading-relaxed">
                                Simulated fallback data is disabled by default so unprovisioned feeds are never mistaken for live telemetry. Deploy views{dataSourceMode !== 'tables' ? ', switch to Main Tables,' : ''} or opt in to preview sample layout data.
                            </p>
                        </div>
                        <button
                            type="button"
                            data-testid="toggle-sample-preview-btn"
                            onClick={() => setShowSamplePreview(true)}
                            className="px-3 py-1.5 bg-gray-800 hover:bg-gray-700 text-amber-300 text-xs font-semibold rounded-lg border border-amber-700/70 shrink-0 transition-colors"
                        >
                            Preview Sample Data
                        </button>
                    </div>
                )}

                {brokenViews.size > 0 && (
                    <div
                        role="alert"
                        data-testid="operational-query-error-banner"
                        className="mt-4 p-3.5 bg-rose-950/50 border border-rose-800/80 rounded-lg space-y-2.5 text-rose-100"
                    >
                        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                            <div className="flex items-start gap-3">
                                <svg className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                                </svg>
                                <div>
                                    <p className="text-xs font-semibold text-white">
                                        {dataSourceMode === 'tables'
                                            ? `${brokenViews.size} BigQuery Main Table ${brokenViews.size > 1 ? 'queries' : 'query'} failed`
                                            : `${brokenViews.size} BigQuery view${brokenViews.size > 1 ? 's' : ''} returned errors`}
                                    </p>
                                    <p className="text-[11px] text-rose-200/90 mt-0.5">
                                        {showSamplePreview
                                            ? 'Opt-in Sample Preview is active for failed feeds. Live BigQuery metrics are unavailable until errors are resolved.'
                                            : 'Live BigQuery metrics could not be loaded. Simulated fallback data is suppressed so errors are never masked.'}
                                    </p>
                                </div>
                            </div>
                            <div className="flex flex-wrap items-center gap-2 shrink-0">
                                <button
                                    type="button"
                                    onClick={() => void retryFailedQueries()}
                                    disabled={liveDataLoading || operatingViewId !== null}
                                    className="px-3 py-1.5 bg-gray-800 hover:bg-gray-700 text-white text-xs font-semibold rounded border border-gray-600 transition-colors disabled:opacity-50"
                                >
                                    Retry Queries
                                </button>
                                <button
                                    type="button"
                                    data-testid="toggle-sample-preview-btn"
                                    onClick={() => setShowSamplePreview((prev) => !prev)}
                                    className="px-3 py-1.5 bg-gray-900 hover:bg-gray-800 text-amber-300 text-xs font-semibold rounded border border-amber-700/70 transition-colors"
                                >
                                    {showSamplePreview ? 'Hide Sample Preview' : 'Preview Sample Data'}
                                </button>
                                {dataSourceMode !== 'tables' && (
                                    <button
                                        type="button"
                                        disabled={operatingViewId !== null}
                                        onClick={handleRepairAllBrokenViews}
                                        className="px-3 py-1.5 bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold rounded shadow transition-colors disabled:opacity-50"
                                    >
                                        {operatingViewId === 'all' ? 'Repairing Views...' : 'Repair All Views'}
                                    </button>
                                )}
                            </div>
                        </div>
                        <ul className="space-y-1 text-[11px] font-mono bg-black/30 rounded p-2.5 border border-rose-900/60">
                            {Array.from(brokenViews.entries()).map(([vId, msg]) => (
                                <li key={vId} className="text-rose-200 break-all">
                                    <strong className="text-white">{vId}:</strong> {msg}
                                </li>
                            ))}
                        </ul>
                    </div>
                )}
            </div>

            {/* Main Content Area */}
            <div className="w-full">
                {activeViewId === 'overview' ? (
                    <div className="space-y-6">
                        <OverviewKpiCards
                            isUserActivityLive={isUserActivityLive}
                            isUserActivityBroken={isUserActivityBroken}
                            totalInteractions={totalInteractions}
                            isGenAiTelemetryLive={isGenAiTelemetryLive}
                            isGenAiTelemetryBroken={isGenAiTelemetryBroken}
                            totalTelemetry={totalTelemetry}
                            tokensTrackedStr={tokensTrackedStr}
                            isConnectorUsageLive={isConnectorUsageLive}
                            isConnectorUsageBroken={isConnectorUsageBroken}
                            activeConnectorsCount={activeConnectorsCount}
                            showSamplePreview={showSamplePreview}
                        />

                        <OverviewChartsGrid
                            showView={showView}
                            installedViews={installedViews}
                            installedViewsMap={installedViewsMap}
                            operatingViewId={operatingViewId}
                            brokenViews={brokenViews}
                            stubViews={stubViews}
                            showSamplePreview={showSamplePreview}
                            overviewTotalToolCalls={liveData.telemetrySummary?.totalToolCalls}
                            activeConnectorsCount={activeConnectorsCount}
                            handleCreateView={handleCreateView}
                            handleDropView={handleDropView}
                            handleViewChange={handleViewChange}
                            projectId={projectId}
                            datasetId={datasetId}
                            tableNames={tableNames}
                            dataSourceMode={dataSourceMode}
                            availableMainTables={availableMainTables}
                            onSwitchToMainTables={() => handleDataSourceModeChange('tables')}
                            dailyActivityData={dailyActivityData}
                            agentPopularityData={agentPopularityData}
                            genaiTokensData={genaiTokensData}
                            toolInvocationsData={toolInvocationsData}
                            connectorUsageData={connectorUsageData}
                            topConnectorUsersData={topConnectorUsersData}
                            aiChoicesData={aiChoicesData}
                            agentFeedbackData={agentFeedbackData}
                        />

                        {/* Explore All 11 Views Directory */}
                        <div className="bg-gray-900 border border-gray-700 rounded-xl p-5 shadow-sm space-y-4">
                            <div className="flex items-center justify-between">
                                <div>
                                    <h3 className="text-base font-bold text-white tracking-tight">
                                        Operational Views Directory
                                    </h3>
                                    <p className="text-xs text-gray-400 mt-0.5">
                                        Click any card to launch the interactive DataTable and deep-dive drawer
                                    </p>
                                </div>
                                <span className="text-xs font-mono px-2 py-1 rounded bg-gray-800 text-gray-300 border border-gray-700">
                                    11 Views Available
                                </span>
                            </div>

                            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
                                {Object.values(OPERATIONAL_VIEWS).map((vDef) => {
                                    const isLiveSource = isViewLive(vDef.id);
                                    const isBrokenSource = brokenViews.has(vDef.id);
                                    const isStubSource = dataSourceMode !== 'tables' && stubViews.has(vDef.id);
                                    const isDirectTable =
                                        dataSourceMode === 'tables' && availableMainTables.has(vDef.id) && !isBrokenSource;
                                    const sourceTables = getViewSourceTables(vDef.id);
                                    return (
                                        <div
                                            key={vDef.id}
                                            onClick={() => handleViewChange(vDef.id)}
                                            className="p-3.5 bg-gray-950/70 border border-gray-800 hover:border-blue-600/70 hover:bg-gray-900/90 rounded-lg cursor-pointer transition-all group flex flex-col justify-between"
                                        >
                                            <div>
                                                <div className="flex items-center justify-between mb-1.5">
                                                    <span className="text-[10px] uppercase font-semibold text-blue-400 font-mono tracking-wider">
                                                        {vDef.category}
                                                    </span>
                                                    {isBrokenSource ? (
                                                        <span className="text-[9px] px-1.5 py-0.2 rounded font-bold bg-rose-500/15 text-rose-400 border border-rose-500/40 uppercase">
                                                            ERROR
                                                        </span>
                                                    ) : isStubSource ? (
                                                        <span className="text-[9px] px-1.5 py-0.2 rounded font-bold bg-amber-500/15 text-amber-300 border border-amber-500/40 uppercase">
                                                            EMPTY STUB
                                                        </span>
                                                    ) : isDirectTable ? (
                                                        <span className="text-[9px] px-1.5 py-0.2 rounded font-semibold bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 uppercase">
                                                            LIVE TABLE
                                                        </span>
                                                    ) : isLiveSource ? (
                                                        <span className="text-[9px] px-1.5 py-0.2 rounded font-semibold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 uppercase">
                                                            LIVE
                                                        </span>
                                                    ) : showSamplePreview ? (
                                                        <span className="text-[9px] px-1.5 py-0.2 rounded font-bold bg-amber-500/15 text-amber-400 border border-amber-500/40 uppercase">
                                                            MOCK
                                                        </span>
                                                    ) : (
                                                        <span className="text-[9px] px-1.5 py-0.2 rounded font-semibold bg-gray-800 text-gray-400 border border-gray-700 uppercase">
                                                            NOT DEPLOYED
                                                        </span>
                                                    )}
                                                </div>
                                                <h4 className="text-sm font-semibold text-white group-hover:text-blue-400 transition-colors">
                                                    {vDef.title}
                                                </h4>
                                                <p className="text-xs text-gray-400 mt-1 line-clamp-2 leading-relaxed">
                                                    {vDef.description}
                                                </p>

                                                {/* Underlying Tables */}
                                                <div className="mt-2.5 pt-2 border-t border-gray-900">
                                                    <span className="text-[9px] font-semibold text-gray-500 uppercase tracking-wider block mb-1">
                                                        Source Tables:
                                                    </span>
                                                    <div className="flex flex-wrap gap-1">
                                                        {sourceTables.slice(0, 2).map((t) => (
                                                            <code
                                                                key={t}
                                                                className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-gray-900 border border-gray-800 text-amber-300 truncate max-w-[200px]"
                                                                title={t}
                                                            >
                                                                {t}
                                                            </code>
                                                        ))}
                                                        {sourceTables.length > 2 && (
                                                            <span className="text-[9px] text-gray-500 font-mono self-center">
                                                                +{sourceTables.length - 2} more
                                                            </span>
                                                        )}
                                                    </div>
                                                </div>
                                            </div>
                                            <div className="mt-3 pt-2.5 border-t border-gray-800/80 flex items-center justify-between text-[11px] text-gray-500 group-hover:text-blue-400 transition-colors">
                                                <span className="font-mono">{vDef.columns.length} columns</span>
                                                <span className="font-medium flex items-center gap-1">
                                                    Inspect Table →
                                                </span>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                    </div>
                ) : (
                    <IndividualViewDetail
                        viewId={activeViewId}
                        data={
                            isViewLive(activeViewId)
                                ? viewRows[activeViewId] || []
                                : showSamplePreview
                                    ? FALLBACK_SNAPSHOT.rows[activeViewId] || []
                                    : []
                        }
                        projectId={projectId}
                        datasetId={datasetId}
                        installedViews={installedViews}
                        installedViewsMap={installedViewsMap}
                        operatingViewId={operatingViewId}
                        brokenViews={brokenViews}
                        stubViews={stubViews}
                        showSamplePreview={showSamplePreview}
                        tableNames={tableNames}
                        dataSourceMode={dataSourceMode}
                        availableMainTables={availableMainTables}
                        onSwitchToMainTables={() => handleDataSourceModeChange('tables')}
                        onCreateView={handleCreateView}
                        onDropView={handleDropView}
                        onBackToOverview={() => handleViewChange('overview')}
                        onRowClick={(row) => setSelectedDrawerRow(row)}
                        isLoading={rowsLoading[activeViewId]}
                        overviewLiveData={liveData}
                    />
                )}
            </div>

            {/* Slide-over Detail Drawer */}
            <DetailDrawer
                isOpen={!!selectedDrawerRow}
                onClose={() => setSelectedDrawerRow(null)}
                data={selectedDrawerRow}
                title={
                    activeViewId !== 'overview' && OPERATIONAL_VIEWS[activeViewId]
                        ? `${OPERATIONAL_VIEWS[activeViewId].title} Details`
                        : 'Log Record Details'
                }
            />
        </div>
    );
};

export default OperationalAnalyticsDashboard;
