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
import * as api from '../../services/apiService';
import { Config, RegistryAgent, RegistryEndpoint, RegistryMcpServer } from '../../types';
import { toErrorMessage } from '../../utils/errors';
import Spinner from '../../components/Spinner';

export interface SaasRegistryToolsPageProps {
  projectId: string;
  projectNumber: string;
}

type RegistrySubTab = 'mcp' | 'agents' | 'endpoints';

interface ParsedDescription {
  text: string;
  connectorType?: string;
  version?: string;
}

const parseDescriptionField = (raw?: string): ParsedDescription => {
  if (!raw) return { text: '' };
  const trimmed = raw.trim();
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed) as {
        description?: string;
        type?: string;
        version?: string;
      };
      return {
        text: typeof parsed.description === 'string' ? parsed.description : trimmed,
        connectorType: typeof parsed.type === 'string' ? parsed.type : undefined,
        version: typeof parsed.version === 'string' ? parsed.version : undefined,
      };
    } catch {
      return { text: trimmed };
    }
  }
  return { text: trimmed };
};

/**
 * Strips noisy internal connector instance suffixes like " - google_calendar_pfe_1ae57189f321"
 * while keeping the clean human-readable connector title.
 */
const formatCleanTitle = (displayName?: string, fallbackName?: string): string => {
  const raw = (displayName || fallbackName?.split('/').pop() || 'Unnamed Resource').trim();
  const stripped = raw.replace(/\s+-\s+[a-z0-9_]+_pfe_[a-f0-9]+$/i, '').trim();
  return stripped || raw;
};

const getMonogram = (title: string): string => {
  const words = title.split(/[\s._-]+/).filter(Boolean);
  if (words.length >= 2) {
    return `${words[0][0]}${words[1][0]}`.toUpperCase();
  }
  return title.slice(0, 2).toUpperCase();
};

const getHostLabel = (url?: string): string => {
  if (!url) return '';
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
};

const extractPersonalAgentKey = (agent: RegistryAgent): string | null => {
  const idMatch = (agent.agentId || '').match(/:agents:(agent-[^:]+)$/);
  if (idMatch?.[1]) return idMatch[1];
  const attrs = agent.attributes as Record<string, Record<string, unknown>> | undefined;
  const runtimeUri = String(attrs?.['agentregistry.googleapis.com/system/RuntimeReference']?.uri || '');
  const uriMatch = runtimeUri.match(/\/agents\/(agent-[^/]+)$/);
  return uriMatch?.[1] || null;
};

const classifyRegistryAgent = (
  agent: RegistryAgent,
): { label: string; badgeClass: string; kind: 'user' | 'platform' | 'scaffold' } => {
  const attrs = agent.attributes as Record<string, Record<string, unknown>> | undefined;
  const framework = String(attrs?.['agentregistry.googleapis.com/system/Framework']?.framework || '');
  if (framework === 'google-managed-agents' || extractPersonalAgentKey(agent)) {
    return {
      label: 'User Gemini Agent',
      badgeClass: 'bg-emerald-950/70 text-emerald-300 border-emerald-700/60',
      kind: 'user',
    };
  }
  const runtimeUri = String(attrs?.['agentregistry.googleapis.com/system/RuntimeReference']?.uri || '');
  if (
    runtimeUri.includes('discoveryengine.googleapis.com') &&
    (runtimeUri.endsWith('/deep_research') || runtimeUri.endsWith('/core_assistant'))
  ) {
    return {
      label: 'Provisioned Scaffold',
      badgeClass: 'bg-gray-800 text-gray-400 border-gray-700',
      kind: 'scaffold',
    };
  }
  return {
    label: '1P / Registry Agent',
    badgeClass: 'bg-blue-950/70 text-blue-300 border-blue-800/60',
    kind: 'platform',
  };
};

export const SaasRegistryToolsPage: React.FC<SaasRegistryToolsPageProps> = ({
  projectId,
  projectNumber,
}) => {
  const effectiveProject = projectId || projectNumber;
  const [activeTab, setActiveTab] = useState<RegistrySubTab>('mcp');
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedItem, setExpandedItem] = useState<string | null>(null);
  const [expandedMode, setExpandedMode] = useState<'tools' | 'json'>('tools');

  const [isLoading, setIsLoading] = useState(true);
  const [mcpServers, setMcpServers] = useState<RegistryMcpServer[]>([]);
  const [agents, setAgents] = useState<RegistryAgent[]>([]);
  const [agentOwners, setAgentOwners] = useState<Record<string, string>>({});
  const [endpoints, setEndpoints] = useState<RegistryEndpoint[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);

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

  const loadRegistry = useCallback(async () => {
    if (!effectiveProject) return;
    setIsLoading(true);
    setWarnings([]);

    try {
      const [mcpRes, agentsRes, endpointsRes, ownersRes] = await Promise.allSettled([
        api.listRegistryMcpServers(baseConfig),
        api.listRegistryAgents(baseConfig),
        api.listRegistryEndpoints(baseConfig),
        api.fetchGeminiAgentOwners(effectiveProject),
      ]);

      const nextWarnings: string[] = [];

      if (mcpRes.status === 'fulfilled') {
        setMcpServers(Array.isArray(mcpRes.value) ? mcpRes.value : []);
      } else {
        setMcpServers([]);
        nextWarnings.push(`MCP Servers: ${toErrorMessage(mcpRes.reason, 'Failed to list MCP servers.')}`);
      }

      if (agentsRes.status === 'fulfilled') {
        setAgents(Array.isArray(agentsRes.value) ? agentsRes.value : []);
      } else {
        setAgents([]);
        nextWarnings.push(`Registry Agents: ${toErrorMessage(agentsRes.reason, 'Failed to list agents.')}`);
      }

      if (endpointsRes.status === 'fulfilled') {
        setEndpoints(Array.isArray(endpointsRes.value) ? endpointsRes.value : []);
      } else {
        setEndpoints([]);
        nextWarnings.push(`Endpoints: ${toErrorMessage(endpointsRes.reason, 'Failed to list endpoints.')}`);
      }

      if (ownersRes.status === 'fulfilled' && ownersRes.value) {
        setAgentOwners(ownersRes.value);
      } else {
        setAgentOwners({});
      }

      setWarnings(nextWarnings);
    } finally {
      setIsLoading(false);
    }
  }, [effectiveProject, baseConfig]);

  useEffect(() => {
    void loadRegistry();
  }, [loadRegistry]);

  const query = searchQuery.trim().toLowerCase();

  const totalToolsCount = useMemo(
    () => mcpServers.reduce((acc, s) => acc + (Array.isArray(s.tools) ? s.tools.length : 0), 0),
    [mcpServers],
  );

  const filteredMcp = useMemo(
    () =>
      mcpServers.filter((m) => {
        if (!query) return true;
        return (
          (m.displayName || '').toLowerCase().includes(query) ||
          (m.name || '').toLowerCase().includes(query) ||
          (m.description || '').toLowerCase().includes(query)
        );
      }),
    [mcpServers, query],
  );

  const filteredAgents = useMemo(
    () =>
      agents.filter((a) => {
        if (!query) return true;
        const personalKey = extractPersonalAgentKey(a);
        const ownerEmail = personalKey ? agentOwners[personalKey] || '' : '';
        return (
          (a.displayName || '').toLowerCase().includes(query) ||
          (a.agentId || '').toLowerCase().includes(query) ||
          (a.description || '').toLowerCase().includes(query) ||
          ownerEmail.toLowerCase().includes(query)
        );
      }),
    [agents, agentOwners, query],
  );

  const filteredEndpoints = useMemo(
    () =>
      endpoints.filter((e) => {
        if (!query) return true;
        return (
          (e.displayName || '').toLowerCase().includes(query) ||
          (e.name || '').toLowerCase().includes(query) ||
          (e.description || '').toLowerCase().includes(query)
        );
      }),
    [endpoints, query],
  );

  const toggleExpand = (resourceName: string, mode: 'tools' | 'json') => {
    if (expandedItem === resourceName && expandedMode === mode) {
      setExpandedItem(null);
      return;
    }
    setExpandedItem(resourceName);
    setExpandedMode(mode);
  };

  return (
    <div data-testid="saas-registry-tools-page" className="max-w-7xl mx-auto space-y-5">
      {/* Header */}
      <div className="rounded-2xl bg-gradient-to-r from-gray-900 via-gray-900 to-blue-950/40 border border-gray-800 p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-blue-500/20 text-blue-300 border border-blue-500/40">
              Agent Registry v1
            </span>
            <span className="text-xs font-mono text-gray-400">{effectiveProject} · global</span>
          </div>
          <h1 className="text-xl font-bold text-white tracking-tight">Registry &amp; Connected Tools</h1>
          <p className="text-xs text-gray-400 max-w-2xl">
            Live MCP servers, connected Workspace &amp; third-party connectors, A2A agents, and endpoints available to
            this Gemini Agent SaaS workspace.
          </p>
        </div>

        {/* Compact KPI Strip + Refresh */}
        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <div className="flex items-center divide-x divide-gray-800 rounded-xl bg-gray-950/70 border border-gray-800 px-3 py-2 text-center">
            <div className="px-3">
              <div className="text-base font-bold text-white leading-none">{mcpServers.length}</div>
              <div className="text-[10px] text-gray-400 mt-1">Connectors</div>
            </div>
            <div className="px-3">
              <div className="text-base font-bold text-emerald-300 leading-none">{totalToolsCount}</div>
              <div className="text-[10px] text-gray-400 mt-1">MCP Tools</div>
            </div>
            <div className="px-3">
              <div className="text-base font-bold text-blue-300 leading-none">{agents.length}</div>
              <div className="text-[10px] text-gray-400 mt-1">Agents</div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void loadRegistry()}
            disabled={isLoading}
            className="px-3.5 py-2 rounded-lg bg-gray-800 hover:bg-gray-700 border border-gray-700 text-xs font-semibold text-gray-200 transition-colors disabled:opacity-50"
          >
            {isLoading ? 'Refreshing...' : 'Refresh'}
          </button>
        </div>
      </div>

      {warnings.length > 0 && (
        <div className="p-3.5 rounded-xl bg-amber-950/30 border border-amber-800/60 text-xs text-amber-200 space-y-1">
          <div className="font-bold text-amber-300">Partial Registry Load Warnings</div>
          {warnings.map((w) => (
            <div key={w}>{w}</div>
          ))}
        </div>
      )}

      {/* Sub-tabs & Search */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-gray-800 pb-3">
        <div className="inline-flex bg-gray-900 p-1 rounded-lg border border-gray-800">
          <button
            type="button"
            onClick={() => {
              setActiveTab('mcp');
              setExpandedItem(null);
            }}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
              activeTab === 'mcp'
                ? 'bg-emerald-600/25 text-emerald-200 border border-emerald-600/50'
                : 'text-gray-400 hover:text-white border border-transparent'
            }`}
          >
            MCP Servers &amp; Connectors ({mcpServers.length})
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('agents');
              setExpandedItem(null);
            }}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
              activeTab === 'agents'
                ? 'bg-emerald-600/25 text-emerald-200 border border-emerald-600/50'
                : 'text-gray-400 hover:text-white border border-transparent'
            }`}
          >
            Registry Agents ({agents.length})
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('endpoints');
              setExpandedItem(null);
            }}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
              activeTab === 'endpoints'
                ? 'bg-emerald-600/25 text-emerald-200 border border-emerald-600/50'
                : 'text-gray-400 hover:text-white border border-transparent'
            }`}
          >
            Endpoints ({endpoints.length})
          </button>
        </div>

        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Search connectors, tools, or agents..."
          aria-label="Filter registry resources"
          className="w-full sm:w-72 px-3 py-1.5 bg-gray-900 border border-gray-700 rounded-lg text-xs text-white placeholder-gray-500 focus:outline-none focus:border-emerald-500"
        />
      </div>

      {isLoading ? (
        <div className="flex flex-col items-center justify-center p-16 text-gray-400 gap-3">
          <Spinner className="h-8 w-8" />
          <span className="text-xs">Querying Agent Registry...</span>
        </div>
      ) : activeTab === 'mcp' ? (
        filteredMcp.length === 0 ? (
          <div className="rounded-xl bg-gray-900/50 border border-gray-800 p-10 text-center text-xs text-gray-500">
            No MCP servers or connectors found{query ? ` matching "${searchQuery}"` : ''}.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {filteredMcp.map((server) => {
              const parsed = parseDescriptionField(server.description);
              const title = formatCleanTitle(server.displayName, server.name);
              const tools = Array.isArray(server.tools) ? server.tools : [];
              const interfaces = Array.isArray(server.interfaces) ? server.interfaces : [];
              const isExpanded = expandedItem === server.name;

              return (
                <div
                  key={server.name}
                  className={`rounded-xl bg-gray-900/80 border transition-colors flex flex-col justify-between ${
                    isExpanded
                      ? 'md:col-span-2 xl:col-span-3 border-emerald-700/70'
                      : 'border-gray-800 hover:border-gray-700'
                  }`}
                >
                  <div className="p-4 space-y-3">
                    <div className="flex items-start gap-3">
                      <div className="w-9 h-9 rounded-lg bg-blue-950/80 border border-blue-800/60 text-blue-300 font-bold text-xs flex items-center justify-center shrink-0">
                        {getMonogram(title)}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="text-sm font-bold text-white truncate" title={server.displayName || title}>
                            {title}
                          </h3>
                          {parsed.version && (
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-gray-800 text-gray-300 border border-gray-700 shrink-0">
                              v{parsed.version}
                            </span>
                          )}
                        </div>
                        {parsed.connectorType && (
                          <div className="text-[11px] font-mono text-indigo-300/90 truncate mt-0.5">
                            {parsed.connectorType}
                          </div>
                        )}
                      </div>
                    </div>

                    {parsed.text && (
                      <p className="text-xs text-gray-400 line-clamp-2 leading-relaxed">{parsed.text}</p>
                    )}
                  </div>

                  {/* Card Footer */}
                  <div className="px-4 py-2.5 bg-gray-950/50 border-t border-gray-800/80 rounded-b-xl flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <button
                        type="button"
                        onClick={() => toggleExpand(server.name, 'tools')}
                        className={`px-2 py-0.5 rounded text-[11px] font-semibold border transition-colors ${
                          isExpanded && expandedMode === 'tools'
                            ? 'bg-emerald-600/30 text-emerald-200 border-emerald-500/60'
                            : 'bg-emerald-950/60 text-emerald-300 border-emerald-800/60 hover:bg-emerald-900/60'
                        }`}
                      >
                        {tools.length} tool{tools.length === 1 ? '' : 's'}
                      </button>
                      {interfaces[0]?.url && (
                        <span
                          className="text-[10px] font-mono text-gray-500 truncate hidden sm:inline"
                          title={interfaces[0].url}
                        >
                          {getHostLabel(interfaces[0].url)}
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => toggleExpand(server.name, 'json')}
                      className="text-[11px] font-semibold text-gray-400 hover:text-white shrink-0"
                    >
                      {isExpanded && expandedMode === 'json' ? 'Close JSON' : 'JSON'}
                    </button>
                  </div>

                  {/* Expanded Drawer */}
                  {isExpanded && (
                    <div className="p-4 border-t border-gray-800 bg-gray-950/70 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-gray-400">
                        <span className="break-all">{server.name}</span>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => setExpandedMode('tools')}
                            className={`px-2 py-0.5 rounded ${
                              expandedMode === 'tools' ? 'bg-gray-800 text-white' : 'text-gray-400 hover:text-white'
                            }`}
                          >
                            Tools &amp; Endpoints
                          </button>
                          <button
                            type="button"
                            onClick={() => setExpandedMode('json')}
                            className={`px-2 py-0.5 rounded ${
                              expandedMode === 'json' ? 'bg-gray-800 text-white' : 'text-gray-400 hover:text-white'
                            }`}
                          >
                            Raw JSON
                          </button>
                        </div>
                      </div>

                      {expandedMode === 'tools' ? (
                        <div className="space-y-3">
                          {interfaces.length > 0 && (
                            <div className="space-y-1">
                              <div className="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                                Interfaces
                              </div>
                              <div className="flex flex-wrap gap-1.5">
                                {interfaces.map((iface, idx) => (
                                  <span
                                    key={`${server.name}-iface-${idx}`}
                                    className="text-[11px] font-mono px-2 py-0.5 rounded bg-gray-900 border border-gray-800 text-blue-300 break-all"
                                  >
                                    {iface.protocolBinding ? `${iface.protocolBinding}: ` : ''}
                                    {iface.url}
                                  </span>
                                ))}
                              </div>
                            </div>
                          )}

                          {tools.length > 0 ? (
                            <div className="space-y-1.5">
                              <div className="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                                Exposed MCP Tools ({tools.length})
                              </div>
                              <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-64 overflow-y-auto pr-1">
                                {tools.map((tool, idx) => (
                                  <div
                                    key={`${server.name}-tool-${tool.name || idx}`}
                                    className="p-2.5 rounded-lg bg-gray-900/90 border border-gray-800"
                                  >
                                    <div className="text-xs font-mono font-semibold text-emerald-300 truncate">
                                      {tool.name || `tool_${idx}`}
                                    </div>
                                    {tool.description && (
                                      <div className="text-[11px] text-gray-400 mt-0.5 line-clamp-2">
                                        {tool.description}
                                      </div>
                                    )}
                                  </div>
                                ))}
                              </div>
                            </div>
                          ) : (
                            <div className="text-xs text-gray-500 italic">No individual tool metadata published.</div>
                          )}
                        </div>
                      ) : (
                        <pre className="p-3 rounded-lg bg-gray-900 border border-gray-800 text-[11px] font-mono text-gray-300 overflow-x-auto max-h-72">
                          {JSON.stringify(server, null, 2)}
                        </pre>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )
      ) : activeTab === 'agents' ? (
        filteredAgents.length === 0 ? (
          <div className="rounded-xl bg-gray-900/50 border border-gray-800 p-10 text-center text-xs text-gray-500">
            No Registry agents found{query ? ` matching "${searchQuery}"` : ''}.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {filteredAgents.map((agent) => {
              const title = formatCleanTitle(agent.displayName, agent.name);
              const isExpanded = expandedItem === agent.name;
              const category = classifyRegistryAgent(agent);
              const personalKey = extractPersonalAgentKey(agent);
              const ownerEmail = personalKey ? agentOwners[personalKey] : undefined;
              const createdLabel = agent.createTime
                ? new Date(agent.createTime).toLocaleDateString(undefined, {
                    year: 'numeric',
                    month: 'short',
                    day: 'numeric',
                  })
                : '';

              return (
                <div
                  key={agent.name}
                  className={`rounded-xl bg-gray-900/80 border transition-colors flex flex-col justify-between ${
                    isExpanded ? 'md:col-span-2 border-emerald-700/70' : 'border-gray-800 hover:border-gray-700'
                  }`}
                >
                  <div className="p-4 space-y-2.5">
                    <div className="flex items-start gap-3">
                      <div
                        className={`w-9 h-9 rounded-lg border font-bold text-xs flex items-center justify-center shrink-0 ${
                          category.kind === 'user'
                            ? 'bg-emerald-950/80 border-emerald-800/60 text-emerald-300'
                            : category.kind === 'scaffold'
                              ? 'bg-gray-800/80 border-gray-700 text-gray-400'
                              : 'bg-blue-950/80 border-blue-800/60 text-blue-300'
                        }`}
                      >
                        {getMonogram(ownerEmail ? ownerEmail.split('@')[0] : title)}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h3 className="text-sm font-bold text-white truncate">
                            {ownerEmail ? `${title} (${ownerEmail.split('@')[0]})` : title}
                          </h3>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-bold border ${category.badgeClass}`}
                            >
                              {category.label}
                            </span>
                            {agent.version && (
                              <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-gray-800 text-gray-300 border border-gray-700">
                                v{agent.version}
                              </span>
                            )}
                          </div>
                        </div>
                        {ownerEmail && (
                          <div className="text-xs font-mono text-emerald-300 mt-1 truncate" title={ownerEmail}>
                            Owner: {ownerEmail}
                          </div>
                        )}
                        {!ownerEmail && personalKey && (
                          <div className="text-[11px] font-mono text-gray-400 mt-1 truncate">{personalKey}</div>
                        )}
                      </div>
                    </div>
                    {agent.description ? (
                      <p className="text-xs text-gray-400 line-clamp-3 leading-relaxed">{agent.description}</p>
                    ) : category.kind === 'user' ? (
                      <p className="text-xs text-gray-500">
                        Managed personal Gemini Agent runtime{createdLabel ? ` · onboarded ${createdLabel}` : ''}.
                      </p>
                    ) : null}
                  </div>

                  <div className="px-4 py-2.5 bg-gray-950/50 border-t border-gray-800/80 rounded-b-xl flex items-center justify-between gap-2">
                    <span className="text-[10px] font-mono text-gray-500 truncate">
                      {personalKey || agent.name.split('/').pop()}
                    </span>
                    <button
                      type="button"
                      onClick={() => toggleExpand(agent.name, 'json')}
                      className="text-[11px] font-semibold text-gray-400 hover:text-white shrink-0"
                    >
                      {isExpanded ? 'Hide JSON' : 'Inspect JSON'}
                    </button>
                  </div>

                  {isExpanded && (
                    <div className="p-4 border-t border-gray-800 bg-gray-950/70">
                      <pre className="p-3 rounded-lg bg-gray-900 border border-gray-800 text-[11px] font-mono text-gray-300 overflow-x-auto max-h-72">
                        {JSON.stringify(agent, null, 2)}
                      </pre>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )
      ) : filteredEndpoints.length === 0 ? (
        <div className="rounded-xl bg-gray-900/50 border border-gray-800 p-10 text-center text-xs text-gray-500">
          No Agent Registry endpoints configured{query ? ` matching "${searchQuery}"` : ''}.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredEndpoints.map((ep) => {
            const title = formatCleanTitle(ep.displayName, ep.name);
            const isExpanded = expandedItem === ep.name;
            return (
              <div
                key={ep.name}
                className="rounded-xl bg-gray-900/80 border border-gray-800 p-4 space-y-2"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="text-sm font-bold text-white truncate">{title}</div>
                    {ep.description && <p className="text-xs text-gray-400">{ep.description}</p>}
                  </div>
                  <button
                    type="button"
                    onClick={() => toggleExpand(ep.name, 'json')}
                    className="text-[11px] font-semibold text-gray-400 hover:text-white shrink-0"
                  >
                    {isExpanded ? 'Hide JSON' : 'JSON'}
                  </button>
                </div>
                {isExpanded && (
                  <pre className="mt-2 p-3 rounded-lg bg-gray-950 border border-gray-800 text-[11px] font-mono text-gray-300 overflow-x-auto max-h-72">
                    {JSON.stringify(ep, null, 2)}
                  </pre>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default SaasRegistryToolsPage;
