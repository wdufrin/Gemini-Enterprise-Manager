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

export const SaasRegistryToolsPage: React.FC<SaasRegistryToolsPageProps> = ({
  projectId,
  projectNumber,
}) => {
  const effectiveProject = projectId || projectNumber;
  const [activeTab, setActiveTab] = useState<RegistrySubTab>('mcp');
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedItem, setExpandedItem] = useState<string | null>(null);

  const [isLoading, setIsLoading] = useState(true);
  const [mcpServers, setMcpServers] = useState<RegistryMcpServer[]>([]);
  const [agents, setAgents] = useState<RegistryAgent[]>([]);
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
      const [mcpRes, agentsRes, endpointsRes] = await Promise.allSettled([
        api.listRegistryMcpServers(baseConfig),
        api.listRegistryAgents(baseConfig),
        api.listRegistryEndpoints(baseConfig),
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

      setWarnings(nextWarnings);
    } finally {
      setIsLoading(false);
    }
  }, [effectiveProject, baseConfig]);

  useEffect(() => {
    void loadRegistry();
  }, [loadRegistry]);

  const query = searchQuery.trim().toLowerCase();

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
        return (
          (a.displayName || '').toLowerCase().includes(query) ||
          (a.agentId || '').toLowerCase().includes(query) ||
          (a.description || '').toLowerCase().includes(query)
        );
      }),
    [agents, query],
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

  return (
    <div data-testid="saas-registry-tools-page" className="max-w-7xl mx-auto space-y-6">
      {/* Header */}
      <div className="rounded-2xl bg-gray-900/80 border border-gray-800 p-6 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-blue-500/20 text-blue-300 border border-blue-500/40">
              Agent Registry v1
            </span>
            <span className="text-xs font-mono text-gray-400">{effectiveProject} · global</span>
          </div>
          <h1 className="text-xl font-bold text-white tracking-tight">Registry &amp; Connected Tools</h1>
          <p className="text-xs text-gray-400 max-w-2xl">
            Live MCP servers, connected Workspace/3P connectors, A2A agents, and endpoints registered in{' '}
            <code className="text-gray-300">agentregistry.googleapis.com/v1</code> for this Gemini Agent SaaS workspace.
            *(Per-user VMaaS sandboxes are ephemeral and not exposed via public APIs.)*
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadRegistry()}
          disabled={isLoading}
          className="px-3.5 py-2 rounded-lg bg-gray-800 hover:bg-gray-700 border border-gray-700 text-xs font-semibold text-gray-200 transition-colors disabled:opacity-50 shrink-0"
        >
          {isLoading ? 'Refreshing...' : 'Refresh Registry'}
        </button>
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
            onClick={() => setActiveTab('mcp')}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
              activeTab === 'mcp' ? 'bg-emerald-600/25 text-emerald-200 border border-emerald-600/50' : 'text-gray-400 hover:text-white'
            }`}
          >
            MCP Servers &amp; Connectors ({mcpServers.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('agents')}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
              activeTab === 'agents' ? 'bg-emerald-600/25 text-emerald-200 border border-emerald-600/50' : 'text-gray-400 hover:text-white'
            }`}
          >
            Registry Agents ({agents.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('endpoints')}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
              activeTab === 'endpoints' ? 'bg-emerald-600/25 text-emerald-200 border border-emerald-600/50' : 'text-gray-400 hover:text-white'
            }`}
          >
            Endpoints ({endpoints.length})
          </button>
        </div>

        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Filter by name, ID, or description..."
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
          <div className="space-y-3">
            {filteredMcp.map((server) => {
              const parsed = parseDescriptionField(server.description);
              const isExpanded = expandedItem === server.name;
              const toolCount = Array.isArray(server.tools) ? server.tools.length : 0;
              return (
                <div
                  key={server.name}
                  className="rounded-xl bg-gray-900/80 border border-gray-800 p-4 space-y-2.5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-white">
                          {server.displayName || server.name.split('/').pop()}
                        </span>
                        {parsed.connectorType && (
                          <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-indigo-900/60 text-indigo-200 border border-indigo-700/60">
                            {parsed.connectorType}
                          </span>
                        )}
                        {parsed.version && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-gray-800 text-gray-300 border border-gray-700">
                            v{parsed.version}
                          </span>
                        )}
                        {toolCount > 0 && (
                          <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-900/50 text-emerald-200 border border-emerald-700/60">
                            {toolCount} tool{toolCount === 1 ? '' : 's'}
                          </span>
                        )}
                      </div>
                      {parsed.text && <p className="text-xs text-gray-300">{parsed.text}</p>}
                      <div className="text-[11px] font-mono text-gray-500 break-all">{server.name}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setExpandedItem(isExpanded ? null : server.name)}
                      className="px-2.5 py-1 rounded bg-gray-800 hover:bg-gray-700 border border-gray-700 text-[11px] font-semibold text-gray-300 shrink-0"
                    >
                      {isExpanded ? 'Hide JSON' : 'Inspect JSON'}
                    </button>
                  </div>

                  {Array.isArray(server.interfaces) && server.interfaces.length > 0 && (
                    <div className="flex flex-wrap gap-2 pt-1">
                      {server.interfaces.map((iface, idx) => (
                        <span
                          key={`${server.name}-iface-${idx}`}
                          className="text-[11px] font-mono px-2 py-0.5 rounded bg-gray-950 border border-gray-800 text-blue-300 break-all"
                        >
                          {iface.protocolBinding ? `${iface.protocolBinding}: ` : ''}
                          {iface.url}
                        </span>
                      ))}
                    </div>
                  )}

                  {isExpanded && (
                    <pre className="mt-2 p-3 rounded-lg bg-gray-950 border border-gray-800 text-[11px] font-mono text-gray-300 overflow-x-auto max-h-72">
                      {JSON.stringify(server, null, 2)}
                    </pre>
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
          <div className="space-y-3">
            {filteredAgents.map((agent) => {
              const isExpanded = expandedItem === agent.name;
              return (
                <div
                  key={agent.name}
                  className="rounded-xl bg-gray-900/80 border border-gray-800 p-4 space-y-2.5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-white">
                          {agent.displayName || agent.name.split('/').pop()}
                        </span>
                        {agent.version && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-gray-800 text-gray-300 border border-gray-700">
                            v{agent.version}
                          </span>
                        )}
                      </div>
                      {agent.description && <p className="text-xs text-gray-300">{agent.description}</p>}
                      {agent.agentId && (
                        <div className="text-[11px] font-mono text-emerald-300/90 break-all">{agent.agentId}</div>
                      )}
                      <div className="text-[11px] font-mono text-gray-500 break-all">{agent.name}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setExpandedItem(isExpanded ? null : agent.name)}
                      className="px-2.5 py-1 rounded bg-gray-800 hover:bg-gray-700 border border-gray-700 text-[11px] font-semibold text-gray-300 shrink-0"
                    >
                      {isExpanded ? 'Hide JSON' : 'Inspect JSON'}
                    </button>
                  </div>

                  {isExpanded && (
                    <pre className="mt-2 p-3 rounded-lg bg-gray-950 border border-gray-800 text-[11px] font-mono text-gray-300 overflow-x-auto max-h-72">
                      {JSON.stringify(agent, null, 2)}
                    </pre>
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
        <div className="space-y-3">
          {filteredEndpoints.map((ep) => {
            const isExpanded = expandedItem === ep.name;
            return (
              <div key={ep.name} className="rounded-xl bg-gray-900/80 border border-gray-800 p-4 space-y-2">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="text-sm font-bold text-white">
                      {ep.displayName || ep.name.split('/').pop()}
                    </div>
                    {ep.description && <p className="text-xs text-gray-300">{ep.description}</p>}
                    <div className="text-[11px] font-mono text-gray-500 break-all">{ep.name}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setExpandedItem(isExpanded ? null : ep.name)}
                    className="px-2.5 py-1 rounded bg-gray-800 hover:bg-gray-700 border border-gray-700 text-[11px] font-semibold text-gray-300 shrink-0"
                  >
                    {isExpanded ? 'Hide JSON' : 'Inspect JSON'}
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
