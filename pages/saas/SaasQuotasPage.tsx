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

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { gapiRequest } from '../../services/api/core';
import {
  listRegistryAgents,
  listRegistryMcpServers,
  listRegistrySkills,
} from '../../services/api/registry';
import { Config } from '../../types';
import { toErrorMessage } from '../../utils/errors';
import Spinner from '../../components/Spinner';

export interface SaasQuotasPageProps {
  projectId: string;
  projectNumber: string;
}

interface QuotaBucket {
  effectiveLimit?: string;
  defaultLimit?: string;
  dimensions?: Record<string, string>;
}

interface QuotaLimit {
  name?: string;
  unit?: string;
  quotaBuckets?: QuotaBucket[];
}

interface ConsumerQuotaMetric {
  name?: string;
  metric?: string;
  displayName?: string;
  consumerQuotaLimits?: QuotaLimit[];
}

interface MonitoringPoint {
  value?: {
    int64Value?: string;
    doubleValue?: number;
  };
}

interface MonitoringTimeSeries {
  metric?: {
    labels?: Record<string, string>;
  };
  resource?: {
    labels?: Record<string, string>;
  };
  points?: MonitoringPoint[];
}

interface LiveCapacityState {
  mcpServersCount: number | null;
  agentsCount: number | null;
  skillsCount: number | null;
  mcpServersLimit: number | null;
  agentsLimit: number | null;
  skillsLimit: number | null;
  modelArmorRateLimit: number | null;
  requests24h: Record<string, number>;
  peakQuotaUsage: Record<string, number>;
}

const GA_SAAS_SERVICES = [
  { id: 'agentregistry.googleapis.com', label: 'Agent Registry' },
  { id: 'modelarmor.googleapis.com', label: 'Model Armor' },
  { id: 'discoveryengine.googleapis.com', label: 'Discovery Engine (GE)' },
] as const;

const TRACKED_TRAFFIC_SERVICES = [
  { id: 'discoveryengine.googleapis.com', label: 'Discovery Engine' },
  { id: 'agentregistry.googleapis.com', label: 'Agent Registry' },
  { id: 'modelarmor.googleapis.com', label: 'Model Armor' },
  { id: 'aiplatform.googleapis.com', label: 'Vertex AI' },
  { id: 'agentidentity.googleapis.com', label: 'Agent Identity' },
] as const;

const LEGACY_DISCOVERY_ENGINE_NOISE_RE =
  /notebooklm|alpha_evolve|alphaevolve|complete_query|async_import|datastore|data_store|document|recommendation|serving_config|site_search|widget|audio_overview|artifact_|account_read|account_write|search_requests|answer_requests/i;

const parsePointNumber = (pt?: MonitoringPoint): number => {
  if (!pt?.value) return 0;
  if (typeof pt.value.int64Value === 'string') {
    const parsed = Number(pt.value.int64Value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (typeof pt.value.doubleValue === 'number' && Number.isFinite(pt.value.doubleValue)) {
    return Math.round(pt.value.doubleValue);
  }
  return 0;
};

const extractPrimaryLimitNum = (metric?: ConsumerQuotaMetric): number | null => {
  const raw = metric?.consumerQuotaLimits?.[0]?.quotaBuckets?.[0]?.effectiveLimit
    ?? metric?.consumerQuotaLimits?.[0]?.quotaBuckets?.[0]?.defaultLimit;
  if (!raw) return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return null;
  return n;
};

const formatLimitValue = (raw?: string): string => {
  if (!raw) return '—';
  const n = Number(raw);
  if (!Number.isFinite(n)) return raw;
  if (n < 0) return 'Unlimited';
  return n.toLocaleString();
};

export const SaasQuotasPage: React.FC<SaasQuotasPageProps> = ({
  projectId,
  projectNumber,
}) => {
  const effectiveProject = projectId || projectNumber;
  const [selectedService, setSelectedService] = useState<string>(GA_SAAS_SERVICES[0].id);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [showAllRawQuotas, setShowAllRawQuotas] = useState<boolean>(false);
  const [metricsByService, setMetricsByService] = useState<Record<string, ConsumerQuotaMetric[]>>({});
  const [capacity, setCapacity] = useState<LiveCapacityState>({
    mcpServersCount: null,
    agentsCount: null,
    skillsCount: null,
    mcpServersLimit: null,
    agentsLimit: null,
    skillsLimit: null,
    modelArmorRateLimit: null,
    requests24h: {},
    peakQuotaUsage: {},
  });
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const baseConfig: Config = useMemo(
    () => ({
      projectId: effectiveProject,
      appLocation: 'global',
      collectionId: 'default_collection',
      appId: 'global-gemini-enterprise',
      assistantId: 'default_assistant',
    }),
    [effectiveProject],
  );

  const loadAll = useCallback(async () => {
    if (!effectiveProject) return;
    setIsLoading(true);
    setError(null);

    const endIso = new Date().toISOString();
    const startIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

    const fetchServiceQuotas = async (svc: string): Promise<ConsumerQuotaMetric[]> => {
      const url = `https://serviceusage.googleapis.com/v1beta1/projects/${encodeURIComponent(
        effectiveProject,
      )}/services/${encodeURIComponent(svc)}/consumerQuotaMetrics?pageSize=200`;
      const res = await gapiRequest<{ metrics?: ConsumerQuotaMetric[] }>(url, 'GET', effectiveProject);
      return res?.metrics || [];
    };

    const fetchRequestCounts = async (): Promise<Record<string, number>> => {
      const params = new URLSearchParams({
        filter: 'metric.type="serviceruntime.googleapis.com/api/request_count"',
        'interval.startTime': startIso,
        'interval.endTime': endIso,
        'aggregation.alignmentPeriod': '86400s',
        'aggregation.perSeriesAligner': 'ALIGN_SUM',
        'aggregation.crossSeriesReducer': 'REDUCE_SUM',
        'aggregation.groupByFields': 'resource.label.service',
      });
      const url = `https://monitoring.googleapis.com/v3/projects/${encodeURIComponent(
        effectiveProject,
      )}/timeSeries?${params.toString()}`;
      const res = await gapiRequest<{ timeSeries?: MonitoringTimeSeries[] }>(url, 'GET', effectiveProject);
      const out: Record<string, number> = {};
      for (const ts of res?.timeSeries || []) {
        const svc = ts.resource?.labels?.service;
        if (!svc) continue;
        const total = (ts.points || []).reduce((acc, p) => acc + parsePointNumber(p), 0);
        out[svc] = (out[svc] || 0) + total;
      }
      return out;
    };

    const fetchPeakQuotaUsage = async (): Promise<Record<string, number>> => {
      const params = new URLSearchParams({
        filter: 'metric.type="serviceruntime.googleapis.com/quota/rate/net_usage"',
        'interval.startTime': startIso,
        'interval.endTime': endIso,
        'aggregation.alignmentPeriod': '86400s',
        'aggregation.perSeriesAligner': 'ALIGN_MAX',
      });
      const url = `https://monitoring.googleapis.com/v3/projects/${encodeURIComponent(
        effectiveProject,
      )}/timeSeries?${params.toString()}`;
      const res = await gapiRequest<{ timeSeries?: MonitoringTimeSeries[] }>(url, 'GET', effectiveProject);
      const out: Record<string, number> = {};
      for (const ts of res?.timeSeries || []) {
        const qm = ts.metric?.labels?.quota_metric;
        if (!qm) continue;
        const maxVal = (ts.points || []).reduce((m, p) => Math.max(m, parsePointNumber(p)), 0);
        out[qm] = Math.max(out[qm] || 0, maxVal);
      }
      return out;
    };

    try {
      const [
        regQuotasRes,
        maQuotasRes,
        deQuotasRes,
        reqCountsRes,
        peakUsageRes,
        mcpRes,
        agentsRes,
        skillsRes,
      ] = await Promise.allSettled([
        fetchServiceQuotas('agentregistry.googleapis.com'),
        fetchServiceQuotas('modelarmor.googleapis.com'),
        fetchServiceQuotas('discoveryengine.googleapis.com'),
        fetchRequestCounts(),
        fetchPeakQuotaUsage(),
        listRegistryMcpServers(baseConfig),
        listRegistryAgents(baseConfig),
        listRegistrySkills(baseConfig),
      ]);

      const regQuotas = regQuotasRes.status === 'fulfilled' ? regQuotasRes.value : [];
      const maQuotas = maQuotasRes.status === 'fulfilled' ? maQuotasRes.value : [];
      const deQuotas = deQuotasRes.status === 'fulfilled' ? deQuotasRes.value : [];

      setMetricsByService({
        'agentregistry.googleapis.com': regQuotas,
        'modelarmor.googleapis.com': maQuotas,
        'discoveryengine.googleapis.com': deQuotas,
      });

      const quotaFailures = [regQuotasRes, maQuotasRes, deQuotasRes].filter(
        (r): r is PromiseRejectedResult => r.status === 'rejected',
      );
      if (quotaFailures.length === 3) {
        setError(toErrorMessage(quotaFailures[0].reason, 'Failed to load Service Usage quotas.'));
      }

      const findMetric = (list: ConsumerQuotaMetric[], suffix: string) =>
        list.find((m) => (m.metric || '').endsWith(suffix));

      setCapacity({
        mcpServersCount: mcpRes.status === 'fulfilled' ? mcpRes.value.length : null,
        agentsCount: agentsRes.status === 'fulfilled' ? agentsRes.value.length : null,
        skillsCount: skillsRes.status === 'fulfilled' ? skillsRes.value.length : null,
        mcpServersLimit: extractPrimaryLimitNum(findMetric(regQuotas, '/global_mcp_servers')),
        agentsLimit: extractPrimaryLimitNum(findMetric(regQuotas, '/global_agents')),
        skillsLimit: extractPrimaryLimitNum(findMetric(regQuotas, '/global_skills')),
        modelArmorRateLimit: extractPrimaryLimitNum(maQuotas[0]),
        requests24h: reqCountsRes.status === 'fulfilled' ? reqCountsRes.value : {},
        peakQuotaUsage: peakUsageRes.status === 'fulfilled' ? peakUsageRes.value : {},
      });
    } catch (err: unknown) {
      setError(toErrorMessage(err, 'Failed to load quotas and live usage metrics.'));
    } finally {
      setIsLoading(false);
    }
  }, [effectiveProject, baseConfig]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const currentServiceMetrics = useMemo(
    () => metricsByService[selectedService] || [],
    [metricsByService, selectedService],
  );

  const { filteredMetrics, hiddenNoiseCount } = useMemo(() => {
    let hidden = 0;
    let list = currentServiceMetrics;

    if (selectedService === 'discoveryengine.googleapis.com' && !showAllRawQuotas) {
      const kept: ConsumerQuotaMetric[] = [];
      for (const m of list) {
        const hay = `${m.displayName || ''} ${m.metric || ''}`;
        if (LEGACY_DISCOVERY_ENGINE_NOISE_RE.test(hay)) {
          hidden += 1;
        } else {
          kept.push(m);
        }
      }
      list = kept;
    }

    const q = searchQuery.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (m) =>
          (m.displayName || '').toLowerCase().includes(q) ||
          (m.metric || '').toLowerCase().includes(q),
      );
    }
    return { filteredMetrics: list, hiddenNoiseCount: hidden };
  }, [currentServiceMetrics, selectedService, showAllRawQuotas, searchQuery]);

  const capacityCards = useMemo(() => {
    const modelArmorPeak =
      capacity.peakQuotaUsage['modelarmor.googleapis.com/ExternalProcessorQuotaTokens']
      ?? capacity.peakQuotaUsage['api-requests']
      ?? 0;

    return [
      {
        id: 'mcp-servers',
        label: 'MCP Servers & Connectors',
        used: capacity.mcpServersCount,
        limit: capacity.mcpServersLimit,
        unit: 'resources',
        hint: 'agentregistry.googleapis.com/global_mcp_servers',
      },
      {
        id: 'agents',
        label: 'Registered Agents',
        used: capacity.agentsCount,
        limit: capacity.agentsLimit,
        unit: 'resources',
        hint: 'agentregistry.googleapis.com/global_agents',
      },
      {
        id: 'skills',
        label: 'Published Skills',
        used: capacity.skillsCount,
        limit: capacity.skillsLimit,
        unit: 'skills',
        hint: 'agentregistry.googleapis.com/global_skills',
      },
      {
        id: 'model-armor',
        label: 'Model Armor Peak (24h)',
        used: modelArmorPeak,
        limit: capacity.modelArmorRateLimit,
        unit: 'req / min',
        hint: 'modelarmor.googleapis.com',
      },
    ];
  }, [capacity]);

  return (
    <div data-testid="saas-quotas-page" className="max-w-7xl mx-auto space-y-5">
      {/* Header */}
      <div className="rounded-2xl bg-gradient-to-r from-gray-900 via-gray-900 to-cyan-950/40 border border-gray-800 p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-cyan-500/20 text-cyan-300 border border-cyan-500/40">
              Live Usage &amp; Quotas
            </span>
            <span className="text-xs font-mono text-gray-400">{effectiveProject}</span>
          </div>
          <h1 className="text-xl font-bold text-white tracking-tight">Quota &amp; Usage</h1>
          <p className="text-xs text-gray-400">
            Live 24h API traffic (Cloud Monitoring v3), workspace capacity utilization, and curated Service Usage limits.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <a
            href={`https://console.cloud.google.com/iam-admin/quotas?project=${encodeURIComponent(effectiveProject)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="px-3.5 py-2 rounded-lg bg-gray-800 hover:bg-gray-700 border border-gray-700 text-xs font-semibold text-gray-200"
          >
            Cloud Console Quotas ↗
          </a>
          <button
            type="button"
            onClick={() => void loadAll()}
            disabled={isLoading}
            className="px-3.5 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-xs font-bold text-white disabled:opacity-50"
          >
            {isLoading ? 'Loading...' : 'Refresh'}
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-red-950/30 border border-red-800/60 text-xs text-red-300">{error}</div>
      )}

      {/* Live Workspace Capacity Bars */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {capacityCards.map((c) => {
          const pct =
            c.used !== null && c.limit && c.limit > 0
              ? Math.min(100, Math.round((c.used / c.limit) * 100))
              : 0;
          const barColor =
            pct >= 85 ? 'bg-red-500' : pct >= 60 ? 'bg-amber-500' : 'bg-emerald-500';
          return (
            <div
              key={c.id}
              className="rounded-xl bg-gray-900/80 border border-gray-800 p-4 flex flex-col justify-between gap-2"
            >
              <div className="text-[11px] font-bold uppercase tracking-wider text-gray-400">
                {c.label}
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-xl font-bold text-white">
                  {c.used !== null ? c.used.toLocaleString() : '—'}
                </span>
                <span className="text-xs font-mono text-gray-400">
                  / {c.limit !== null ? c.limit.toLocaleString() : '—'} {c.unit}
                </span>
              </div>
              <div className="w-full h-1.5 rounded-full bg-gray-800 overflow-hidden">
                <div className={`h-full ${barColor} transition-all`} style={{ width: `${pct}%` }} />
              </div>
              <div className="text-[10px] font-mono text-gray-500 truncate" title={c.hint}>
                {c.hint}
              </div>
            </div>
          );
        })}
      </div>

      {/* Live 24h API Request Volume (Cloud Monitoring v3) */}
      <div className="rounded-xl bg-gray-900/80 border border-gray-800 p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="text-xs font-bold uppercase tracking-wider text-gray-400">
            24h API Request Volume (Cloud Monitoring)
          </div>
          <span className="text-[11px] text-gray-500 font-mono">
            serviceruntime.googleapis.com/api/request_count
          </span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
          {TRACKED_TRAFFIC_SERVICES.map((svc) => {
            const count = capacity.requests24h[svc.id] ?? 0;
            return (
              <div
                key={svc.id}
                className="rounded-lg bg-gray-950/70 border border-gray-800 px-3 py-2.5"
              >
                <div className="text-[11px] font-semibold text-gray-300 truncate">{svc.label}</div>
                <div className="text-lg font-bold text-cyan-300 mt-0.5">
                  {count.toLocaleString()}
                </div>
                <div className="text-[10px] text-gray-500">requests / 24h</div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Service Tabs, Curated Filter & Search */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-gray-800 pb-3">
        <div className="inline-flex bg-gray-900 p-1 rounded-lg border border-gray-800">
          {GA_SAAS_SERVICES.map((svc) => (
            <button
              key={svc.id}
              type="button"
              onClick={() => setSelectedService(svc.id)}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold ${
                selectedService === svc.id
                  ? 'bg-emerald-600/25 text-emerald-200 border border-emerald-600/50'
                  : 'text-gray-400 hover:text-white border border-transparent'
              }`}
            >
              {svc.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {selectedService === 'discoveryengine.googleapis.com' && (
            <label className="inline-flex items-center gap-2 text-xs text-gray-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={showAllRawQuotas}
                onChange={(e) => setShowAllRawQuotas(e.target.checked)}
                className="rounded border-gray-700 bg-gray-900 text-emerald-500 focus:ring-emerald-500"
              />
              <span>
                Show legacy GE quotas
                {!showAllRawQuotas && hiddenNoiseCount > 0 ? ` (${hiddenNoiseCount} hidden)` : ''}
              </span>
            </label>
          )}
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter quota metrics..."
            aria-label="Filter quota metrics"
            className="w-full sm:w-64 bg-gray-900 border border-gray-700 rounded-lg px-3 py-1.5 text-xs text-white focus:outline-none focus:border-emerald-500"
          />
        </div>
      </div>

      {isLoading ? (
        <div className="flex justify-center p-14">
          <Spinner />
        </div>
      ) : filteredMetrics.length === 0 ? (
        <div className="rounded-xl bg-gray-900/50 border border-gray-800 p-10 text-center text-xs text-gray-500">
          No quota metrics found for {selectedService}.
        </div>
      ) : (
        <div className="rounded-xl bg-gray-900/80 border border-gray-800 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-gray-800 text-[10px] uppercase tracking-wider text-gray-400">
                  <th className="py-3 px-4">Quota Metric</th>
                  <th className="py-3 px-4">Unit</th>
                  <th className="py-3 px-4">24h Peak Usage</th>
                  <th className="py-3 px-4">Effective Limits</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-800/80 text-gray-200">
                {filteredMetrics.map((m) => {
                  const limits = m.consumerQuotaLimits || [];
                  const primaryLimit = limits[0];
                  const buckets = primaryLimit?.quotaBuckets || [];
                  const peak = m.metric ? capacity.peakQuotaUsage[m.metric] : undefined;
                  return (
                    <tr key={m.name || m.metric} className="hover:bg-gray-800/30">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-white">{m.displayName || m.metric}</div>
                        <div className="text-[11px] font-mono text-gray-500 mt-0.5">{m.metric}</div>
                      </td>
                      <td className="py-3 px-4 font-mono text-gray-300">{primaryLimit?.unit || '—'}</td>
                      <td className="py-3 px-4 font-mono">
                        {peak !== undefined ? (
                          <span className="px-2 py-0.5 rounded bg-emerald-950/60 border border-emerald-800/60 text-emerald-300 font-semibold">
                            {peak.toLocaleString()}
                          </span>
                        ) : (
                          <span className="text-gray-600">0 / idle</span>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex flex-wrap gap-1.5">
                          {buckets.slice(0, 4).map((b, idx) => {
                            const dimLabel = b.dimensions
                              ? Object.entries(b.dimensions)
                                  .map(([k, v]) => `${k}=${v}`)
                                  .join(', ')
                              : 'global';
                            return (
                              <span
                                key={`${m.metric}-b-${idx}`}
                                className="px-2 py-0.5 rounded bg-gray-950 border border-gray-800 font-mono text-[11px] text-cyan-200"
                              >
                                {dimLabel}: <strong>{formatLimitValue(b.effectiveLimit || b.defaultLimit)}</strong>
                              </span>
                            );
                          })}
                          {buckets.length > 4 && (
                            <span className="text-[11px] text-gray-500">+{buckets.length - 4} more</span>
                          )}
                          {buckets.length === 0 && <span className="text-gray-500">—</span>}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};

export default SaasQuotasPage;
