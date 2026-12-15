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
import { toErrorMessage } from '../../utils/errors';
import Spinner from '../../components/Spinner';

export interface SaasObservabilityPageProps {
  projectId: string;
  projectNumber: string;
}

type ObsTab = 'armor' | 'admin_audit' | 'onboarding';

interface CloudLogEntry {
  insertId?: string;
  timestamp?: string;
  severity?: string;
  resource?: {
    type?: string;
    labels?: Record<string, string>;
  };
  labels?: Record<string, string>;
  jsonPayload?: {
    operationType?: string;
    sanitizationInput?: { text?: string };
    sanitizationResult?: {
      filterMatchState?: string;
      sanitizationVerdict?: string;
      sanitizationVerdictReason?: string;
    };
  };
  protoPayload?: {
    serviceName?: string;
    methodName?: string;
    resourceName?: string;
    authenticationInfo?: { principalEmail?: string };
    status?: { code?: number; message?: string };
  };
}

export const SaasObservabilityPage: React.FC<SaasObservabilityPageProps> = ({
  projectId,
  projectNumber,
}) => {
  const effectiveProject = projectId || projectNumber;
  const [activeTab, setActiveTab] = useState<ObsTab>('armor');
  const [days, setDays] = useState<number>(7);
  const [blockedOnly, setBlockedOnly] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [entries, setEntries] = useState<CloudLogEntry[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const loadLogs = useCallback(async () => {
    if (!effectiveProject) return;
    setIsLoading(true);
    setError(null);

    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - days);
    const timeFilter = `timestamp >= "${cutoff.toISOString()}"`;

    let filter = timeFilter;
    if (activeTab === 'armor') {
      filter = `resource.type="modelarmor.googleapis.com/SanitizeOperation" AND ${timeFilter}`;
      if (blockedOnly) {
        filter +=
          ' AND (jsonPayload.sanitizationResult.sanitizationVerdict="MODEL_ARMOR_SANITIZATION_VERDICT_BLOCK" OR jsonPayload.sanitizationResult.sanitizationVerdict="BLOCKED")';
      }
    } else if (activeTab === 'admin_audit') {
      filter = `protoPayload.serviceName=("discoveryengine.googleapis.com" OR "modelarmor.googleapis.com" OR "agentregistry.googleapis.com") AND ${timeFilter}`;
    } else {
      filter = `protoPayload.methodName="google.cloud.discoveryengine.v1alpha.AgentManagementService.TriggerAgentOnboarding" AND ${timeFilter}`;
    }

    try {
      const res = await gapiRequest<{ entries?: CloudLogEntry[] }>(
        'https://logging.googleapis.com/v2/entries:list',
        'POST',
        effectiveProject,
        undefined,
        {
          resourceNames: [`projects/${effectiveProject}`],
          filter,
          orderBy: 'timestamp desc',
          pageSize: 100,
        },
      );
      setEntries(res?.entries || []);
    } catch (err: unknown) {
      setEntries([]);
      setError(toErrorMessage(err, 'Failed to query Cloud Logging entries.'));
    } finally {
      setIsLoading(false);
    }
  }, [effectiveProject, activeTab, days, blockedOnly]);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter((e) => JSON.stringify(e).toLowerCase().includes(q));
  }, [entries, searchQuery]);

  const armorStats = useMemo(() => {
    if (activeTab !== 'armor') return null;
    let blocked = 0;
    let allowed = 0;
    for (const e of entries) {
      const v = e.jsonPayload?.sanitizationResult?.sanitizationVerdict || '';
      if (v.includes('BLOCK')) blocked++;
      else allowed++;
    }
    return { total: entries.length, blocked, allowed };
  }, [activeTab, entries]);

  return (
    <div data-testid="saas-observability-page" className="max-w-7xl mx-auto space-y-5">
      {/* Header */}
      <div className="rounded-2xl bg-gradient-to-r from-gray-900 via-gray-900 to-indigo-950/40 border border-gray-800 p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-indigo-500/20 text-indigo-300 border border-indigo-500/40">
              Cloud Logging v2
            </span>
            <span className="text-xs font-mono text-gray-400">{effectiveProject}</span>
          </div>
          <h1 className="text-xl font-bold text-white tracking-tight">Live Activity &amp; Audit Logs</h1>
          <p className="text-xs text-gray-400">
            Zero-setup observability directly from public Cloud Logging: Model Armor verdicts, admin config changes, and
            user agent onboarding events.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <select
            aria-label="Log timeframe"
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
            className="bg-gray-900 border border-gray-700 rounded-lg px-3 py-2 text-xs text-white"
          >
            <option value={1}>Last 24 hours</option>
            <option value={7}>Last 7 days</option>
            <option value={30}>Last 30 days</option>
          </select>
          <button
            type="button"
            onClick={() => void loadLogs()}
            disabled={isLoading}
            className="px-3.5 py-2 rounded-lg bg-gray-800 hover:bg-gray-700 border border-gray-700 text-xs font-semibold text-gray-200 disabled:opacity-50"
          >
            {isLoading ? 'Loading...' : 'Refresh'}
          </button>
        </div>
      </div>

      {/* Sub-tabs & Filters */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-gray-800 pb-3">
        <div className="inline-flex bg-gray-900 p-1 rounded-lg border border-gray-800">
          <button
            type="button"
            onClick={() => setActiveTab('armor')}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold ${
              activeTab === 'armor'
                ? 'bg-emerald-600/25 text-emerald-200 border border-emerald-600/50'
                : 'text-gray-400 hover:text-white border border-transparent'
            }`}
          >
            Model Armor Verdicts
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('admin_audit')}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold ${
              activeTab === 'admin_audit'
                ? 'bg-emerald-600/25 text-emerald-200 border border-emerald-600/50'
                : 'text-gray-400 hover:text-white border border-transparent'
            }`}
          >
            Admin Config Audit
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('onboarding')}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold ${
              activeTab === 'onboarding'
                ? 'bg-emerald-600/25 text-emerald-200 border border-emerald-600/50'
                : 'text-gray-400 hover:text-white border border-transparent'
            }`}
          >
            User Agent Onboarding
          </button>
        </div>

        <div className="flex items-center gap-3">
          {activeTab === 'armor' && (
            <label className="flex items-center gap-1.5 text-xs text-gray-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={blockedOnly}
                onChange={(e) => setBlockedOnly(e.target.checked)}
                className="rounded bg-gray-900 border-gray-600 text-red-500 focus:ring-red-500"
              />
              Blocked only
            </label>
          )}
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter logs..."
            aria-label="Filter observability logs"
            className="w-56 bg-gray-900 border border-gray-700 rounded-lg px-3 py-1.5 text-xs text-white focus:outline-none focus:border-emerald-500"
          />
        </div>
      </div>

      {armorStats && (
        <div className="grid grid-cols-3 gap-3">
          <div className="p-3.5 rounded-xl bg-gray-900/80 border border-gray-800">
            <div className="text-[10px] uppercase tracking-wider text-gray-400 font-semibold">Evaluations</div>
            <div className="text-xl font-bold text-white mt-1">{armorStats.total}</div>
          </div>
          <div className="p-3.5 rounded-xl bg-red-950/25 border border-red-900/60">
            <div className="text-[10px] uppercase tracking-wider text-red-300 font-semibold">Blocked</div>
            <div className="text-xl font-bold text-red-200 mt-1">{armorStats.blocked}</div>
          </div>
          <div className="p-3.5 rounded-xl bg-emerald-950/25 border border-emerald-900/60">
            <div className="text-[10px] uppercase tracking-wider text-emerald-300 font-semibold">Allowed</div>
            <div className="text-xl font-bold text-emerald-200 mt-1">{armorStats.allowed}</div>
          </div>
        </div>
      )}

      {error && (
        <div className="p-3.5 rounded-xl bg-red-950/30 border border-red-800/60 text-xs text-red-300">{error}</div>
      )}

      {isLoading ? (
        <div className="flex justify-center p-14">
          <Spinner />
        </div>
      ) : filteredEntries.length === 0 ? (
        <div className="rounded-xl bg-gray-900/50 border border-gray-800 p-10 text-center text-xs text-gray-500">
          No log entries found for this filter and timeframe.
        </div>
      ) : (
        <div className="space-y-2.5">
          {filteredEntries.map((entry, idx) => {
            const ts = entry.timestamp ? new Date(entry.timestamp).toLocaleString() : '—';
            if (activeTab === 'armor') {
              const verdict = entry.jsonPayload?.sanitizationResult?.sanitizationVerdict || 'UNKNOWN';
              const isBlock = verdict.includes('BLOCK');
              const tplId = entry.resource?.labels?.template_id || 'unknown';
              const clientName = entry.labels?.['modelarmor.googleapis.com/client_name'] || 'API';
              const inputText = entry.jsonPayload?.sanitizationInput?.text || '';
              const reason = entry.jsonPayload?.sanitizationResult?.sanitizationVerdictReason || '';

              return (
                <div
                  key={entry.insertId || idx}
                  className="p-3.5 rounded-xl bg-gray-900/80 border border-gray-800 space-y-1.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                          isBlock
                            ? 'bg-red-950/70 text-red-200 border-red-700/70'
                            : 'bg-emerald-950/60 text-emerald-200 border-emerald-800/60'
                        }`}
                      >
                        {isBlock ? 'BLOCKED' : 'ALLOWED'}
                      </span>
                      <span className="text-xs font-mono text-gray-200">{tplId}</span>
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-gray-800 text-gray-300 border border-gray-700">
                        {clientName}
                      </span>
                      <span className="text-[10px] font-mono text-gray-400">
                        {entry.jsonPayload?.operationType || ''}
                      </span>
                    </div>
                    <span className="text-[11px] text-gray-500">{ts}</span>
                  </div>
                  {inputText && (
                    <div className="text-xs text-gray-200 bg-gray-950/60 border border-gray-800/80 rounded px-2.5 py-1.5 font-mono truncate">
                      {inputText}
                    </div>
                  )}
                  {reason && <div className="text-[11px] text-gray-400">{reason}</div>}
                </div>
              );
            }

            const method = (entry.protoPayload?.methodName || 'unknown').split('.').slice(-2).join('.');
            const principal = entry.protoPayload?.authenticationInfo?.principalEmail || 'system';
            const resource = entry.protoPayload?.resourceName || '';
            const statusCode = entry.protoPayload?.status?.code;
            const hasError = Boolean(statusCode && statusCode !== 0);

            return (
              <div
                key={entry.insertId || idx}
                className="p-3.5 rounded-xl bg-gray-900/80 border border-gray-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${
                        hasError
                          ? 'bg-red-950/70 text-red-200 border-red-800'
                          : 'bg-blue-950/60 text-blue-200 border-blue-800/60'
                      }`}
                    >
                      {hasError ? `ERR ${statusCode}` : 'OK'}
                    </span>
                    <span className="text-xs font-mono font-semibold text-white">{method}</span>
                    <span className="text-xs font-mono text-emerald-300">{principal}</span>
                  </div>
                  <div className="text-[11px] font-mono text-gray-400 truncate" title={resource}>
                    {resource}
                  </div>
                </div>
                <span className="text-[11px] text-gray-500 shrink-0">{ts}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default SaasObservabilityPage;
