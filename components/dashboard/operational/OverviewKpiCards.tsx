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
import { KPI_METRICS_INFO } from './analyticsMetadata';
import { MetricInfoTooltip } from './MetricInfoTooltip';

interface OverviewKpiCardsProps {
    isUserActivityLive: boolean;
    isUserActivityBroken?: boolean;
    totalInteractions: number;
    isGenAiTelemetryLive: boolean;
    isGenAiTelemetryBroken?: boolean;
    totalTelemetry: number;
    tokensTrackedStr: string;
    isConnectorUsageLive: boolean;
    isConnectorUsageBroken?: boolean;
    activeConnectorsCount: number;
    showSamplePreview?: boolean;
}

const KpiStatusBadge: React.FC<{
    isLive: boolean;
    isBroken: boolean;
    showSamplePreview: boolean;
}> = ({ isLive, isBroken, showSamplePreview }) => {
    if (isLive) {
        return (
            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/30">
                LIVE
            </span>
        );
    }
    if (isBroken && !showSamplePreview) {
        return (
            <span
                className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-400 border border-rose-500/40"
                title="BigQuery query failed for this metric."
            >
                ERROR
            </span>
        );
    }
    if (showSamplePreview) {
        return (
            <span
                className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-400 border border-amber-500/40"
                title="Opt-in simulated sample preview data."
            >
                MOCK
            </span>
        );
    }
    return (
        <span
            className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-gray-800 text-gray-400 border border-gray-700"
            title="BigQuery view or sink table not provisioned in this dataset."
        >
            NOT DEPLOYED
        </span>
    );
};

export const OverviewKpiCards: React.FC<OverviewKpiCardsProps> = ({
    isUserActivityLive,
    isUserActivityBroken = false,
    totalInteractions,
    isGenAiTelemetryLive,
    isGenAiTelemetryBroken = false,
    totalTelemetry,
    tokensTrackedStr,
    isConnectorUsageLive,
    isConnectorUsageBroken = false,
    activeConnectorsCount,
    showSamplePreview = false
}) => {
    const userActivityErr = isUserActivityBroken && !showSamplePreview;
    const telemetryErr = isGenAiTelemetryBroken && !showSamplePreview;
    const connectorErr = isConnectorUsageBroken && !showSamplePreview;

    return (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {/* 1. Total Interactions */}
            <div className={`bg-gray-900 border rounded-lg p-4 ${userActivityErr ? 'border-rose-800/70' : 'border-gray-700'}`}>
                <div className="flex items-center justify-between mb-1">
                    <div className="flex items-center gap-1">
                        <span className="text-xs text-gray-400 uppercase tracking-wide">Total Interactions</span>
                        <MetricInfoTooltip
                            title={KPI_METRICS_INFO.total_interactions.label}
                            whatItShows={KPI_METRICS_INFO.total_interactions.whatItShows}
                            meaning={KPI_METRICS_INFO.total_interactions.meaning}
                            formula={KPI_METRICS_INFO.total_interactions.formula}
                            sourceTables={KPI_METRICS_INFO.total_interactions.sourceTables}
                            fieldsUsed={KPI_METRICS_INFO.total_interactions.fieldsUsed}
                            align="left"
                        />
                    </div>
                    <KpiStatusBadge
                        isLive={isUserActivityLive}
                        isBroken={isUserActivityBroken}
                        showSamplePreview={showSamplePreview}
                    />
                </div>
                <div className={`text-2xl lg:text-3xl font-light ${userActivityErr ? 'text-rose-400' : 'text-white'}`}>
                    {userActivityErr
                        ? 'Error'
                        : isUserActivityLive || showSamplePreview
                            ? totalInteractions.toLocaleString()
                            : '—'}
                </div>
                <div
                    className={`text-[11px] mt-1 ${
                        isUserActivityLive
                            ? 'text-emerald-400'
                            : userActivityErr
                                ? 'text-rose-400/90'
                                : showSamplePreview
                                    ? 'text-amber-400/80'
                                    : 'text-gray-500'
                    }`}
                >
                    {isUserActivityLive
                        ? '30-Day Attributed Activity'
                        : userActivityErr
                            ? 'BigQuery query failed'
                            : showSamplePreview
                                ? 'Simulated Agent Attributed'
                                : 'Deploy view or enable preview'}
                </div>
            </div>

            {/* 2. Telemetry Events */}
            <div className={`bg-gray-900 border rounded-lg p-4 ${telemetryErr ? 'border-rose-800/70' : 'border-gray-700'}`}>
                <div className="flex items-center justify-between mb-1">
                    <div className="flex items-center gap-1">
                        <span className="text-xs text-gray-400 uppercase tracking-wide">Telemetry Events</span>
                        <MetricInfoTooltip
                            title={KPI_METRICS_INFO.telemetry_events.label}
                            whatItShows={KPI_METRICS_INFO.telemetry_events.whatItShows}
                            meaning={KPI_METRICS_INFO.telemetry_events.meaning}
                            formula={KPI_METRICS_INFO.telemetry_events.formula}
                            sourceTables={KPI_METRICS_INFO.telemetry_events.sourceTables}
                            fieldsUsed={KPI_METRICS_INFO.telemetry_events.fieldsUsed}
                            align="left"
                        />
                    </div>
                    <KpiStatusBadge
                        isLive={isGenAiTelemetryLive}
                        isBroken={isGenAiTelemetryBroken}
                        showSamplePreview={showSamplePreview}
                    />
                </div>
                <div className={`text-2xl lg:text-3xl font-light ${telemetryErr ? 'text-rose-400' : 'text-white'}`}>
                    {telemetryErr
                        ? 'Error'
                        : isGenAiTelemetryLive || showSamplePreview
                            ? totalTelemetry.toLocaleString()
                            : '—'}
                </div>
                <div
                    className={`text-[11px] mt-1 ${
                        isGenAiTelemetryLive
                            ? 'text-blue-400'
                            : telemetryErr
                                ? 'text-rose-400/90'
                                : showSamplePreview
                                    ? 'text-amber-400/80'
                                    : 'text-gray-500'
                    }`}
                >
                    {isGenAiTelemetryLive
                        ? 'Model Inferences & Tools'
                        : telemetryErr
                            ? 'BigQuery query failed'
                            : showSamplePreview
                                ? 'Simulated Inferences'
                                : 'Deploy view or enable preview'}
                </div>
            </div>

            {/* 3. Tokens Tracked */}
            <div className={`bg-gray-900 border rounded-lg p-4 ${telemetryErr ? 'border-rose-800/70' : 'border-gray-700'}`}>
                <div className="flex items-center justify-between mb-1">
                    <div className="flex items-center gap-1">
                        <span className="text-xs text-gray-400 uppercase tracking-wide">Tokens Tracked</span>
                        <MetricInfoTooltip
                            title={KPI_METRICS_INFO.tokens_tracked.label}
                            whatItShows={KPI_METRICS_INFO.tokens_tracked.whatItShows}
                            meaning={KPI_METRICS_INFO.tokens_tracked.meaning}
                            formula={KPI_METRICS_INFO.tokens_tracked.formula}
                            sourceTables={KPI_METRICS_INFO.tokens_tracked.sourceTables}
                            fieldsUsed={KPI_METRICS_INFO.tokens_tracked.fieldsUsed}
                            align="right"
                        />
                    </div>
                    <KpiStatusBadge
                        isLive={isGenAiTelemetryLive}
                        isBroken={isGenAiTelemetryBroken}
                        showSamplePreview={showSamplePreview}
                    />
                </div>
                <div className={`text-2xl lg:text-3xl font-light ${telemetryErr ? 'text-rose-400' : 'text-white'}`}>
                    {tokensTrackedStr}
                </div>
                <div
                    className={`text-[11px] mt-1 ${
                        isGenAiTelemetryLive
                            ? 'text-emerald-400'
                            : telemetryErr
                                ? 'text-rose-400/90'
                                : showSamplePreview
                                    ? 'text-amber-400/80'
                                    : 'text-gray-500'
                    }`}
                >
                    {isGenAiTelemetryLive
                        ? 'Input & Output Tokens'
                        : telemetryErr
                            ? 'BigQuery query failed'
                            : showSamplePreview
                                ? 'Simulated Token Usage'
                                : 'Deploy view or enable preview'}
                </div>
            </div>

            {/* 4. Active Connectors */}
            <div className={`bg-gray-900 border rounded-lg p-4 ${connectorErr ? 'border-rose-800/70' : 'border-gray-700'}`}>
                <div className="flex items-center justify-between mb-1">
                    <div className="flex items-center gap-1">
                        <span className="text-xs text-gray-400 uppercase tracking-wide">Active Connectors</span>
                        <MetricInfoTooltip
                            title={KPI_METRICS_INFO.active_connectors.label}
                            whatItShows={KPI_METRICS_INFO.active_connectors.whatItShows}
                            meaning={KPI_METRICS_INFO.active_connectors.meaning}
                            formula={KPI_METRICS_INFO.active_connectors.formula}
                            sourceTables={KPI_METRICS_INFO.active_connectors.sourceTables}
                            fieldsUsed={KPI_METRICS_INFO.active_connectors.fieldsUsed}
                            align="right"
                        />
                    </div>
                    <KpiStatusBadge
                        isLive={isConnectorUsageLive}
                        isBroken={isConnectorUsageBroken}
                        showSamplePreview={showSamplePreview}
                    />
                </div>
                <div className={`text-2xl lg:text-3xl font-light ${connectorErr ? 'text-rose-400' : 'text-white'}`}>
                    {connectorErr
                        ? 'Error'
                        : isConnectorUsageLive || showSamplePreview
                            ? activeConnectorsCount.toLocaleString()
                            : '—'}
                </div>
                <div
                    className={`text-[11px] mt-1 ${
                        isConnectorUsageLive
                            ? 'text-emerald-400'
                            : connectorErr
                                ? 'text-rose-400/90'
                                : showSamplePreview
                                    ? 'text-amber-400/80'
                                    : 'text-gray-500'
                    }`}
                >
                    {isConnectorUsageLive
                        ? 'Active in Selected Dataset'
                        : connectorErr
                            ? 'BigQuery query failed'
                            : showSamplePreview
                                ? 'Simulated 30-Day Window'
                                : 'Deploy view or enable preview'}
                </div>
            </div>
        </div>
    );
};

export default OverviewKpiCards;
