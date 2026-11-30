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

import React, { useMemo, useState } from 'react';
import { GraphEdgeRelation, GraphNode, NodeType } from '../../types';
import { EDGE_RELATION_STYLES } from './architectureUtils';

interface LegendEntry {
  type: NodeType;
  label: string;
  swatchClass: string;
  hint: string;
}

interface LegendGroup {
  title: string;
  entries: LegendEntry[];
}

const LEGEND_GROUPS: LegendGroup[] = [
  {
    title: 'Apps, Agents & Registry',
    entries: [
      { type: 'Engine', label: 'Engine / App', swatchClass: 'bg-violet-500', hint: 'Gemini Enterprise app' },
      { type: 'Assistant', label: 'Assistant', swatchClass: 'bg-orange-500', hint: 'App assistant' },
      { type: 'Agent', label: 'Agent', swatchClass: 'bg-pink-500', hint: 'ADK, A2A, No-Code' },
      { type: 'Skill', label: 'Skill', swatchClass: 'bg-fuchsia-500', hint: 'SKILL.md / 1P skill' },
      { type: 'RegistrySkill', label: 'Registry Skill', swatchClass: 'bg-purple-400', hint: 'Agent Registry skill' },
      { type: 'RegistryAgent', label: 'Registry Agent', swatchClass: 'bg-pink-400', hint: 'Agent Registry agent' },
      { type: 'RegistryMcpServer', label: 'Registry MCP', swatchClass: 'bg-cyan-400', hint: 'Governed MCP server' },
      { type: 'RegistryEndpoint', label: 'Registry Endpoint', swatchClass: 'bg-indigo-400', hint: 'Catalog endpoint' },
    ],
  },
  {
    title: 'Runtimes & Knowledge',
    entries: [
      { type: 'ReasoningEngine', label: 'Vertex Agent Engine', swatchClass: 'bg-red-500', hint: 'Managed ADK runtime' },
      { type: 'CloudRunService', label: 'Cloud Run', swatchClass: 'bg-teal-500', hint: 'A2A / custom runtime' },
      { type: 'DataConnector', label: '3P Connector', swatchClass: 'bg-sky-500', hint: 'Jira, Outlook, BYOMCP' },
      { type: 'DataStore', label: 'Data Store', swatchClass: 'bg-cyan-500', hint: 'Search & grounding' },
    ],
  },
  {
    title: 'Networking & Perimeter',
    entries: [
      { type: 'VpcScPerimeter', label: 'VPC-SC Perimeter', swatchClass: 'bg-emerald-400', hint: 'Service perimeter' },
      { type: 'VpcNetwork', label: 'VPC Network', swatchClass: 'bg-blue-400', hint: 'Project / Shared VPC' },
      { type: 'NetworkAttachment', label: 'PSC-I Attachment', swatchClass: 'bg-cyan-400', hint: 'Private egress to VPC' },
      { type: 'PscEndpoint', label: 'PSC / LB Endpoint', swatchClass: 'bg-sky-500', hint: 'Forwarding rule' },
      { type: 'AgentGateway', label: 'Agent Gateway', swatchClass: 'bg-blue-500', hint: 'SWP egress control' },
      { type: 'AuthzPolicy', label: 'AuthzPolicy', swatchClass: 'bg-purple-400', hint: 'L7 traffic policy' },
      { type: 'CloudArmorPolicy', label: 'Cloud Armor WAF', swatchClass: 'bg-amber-400', hint: 'Edge DDoS / WAF' },
      { type: 'DnsZone', label: 'Cloud DNS Zone', swatchClass: 'bg-sky-400', hint: 'Public / Private DNS' },
    ],
  },
  {
    title: 'Security, Access & Ops',
    entries: [
      { type: 'IdentityProvider', label: 'Identity Provider', swatchClass: 'bg-yellow-500', hint: 'Workspace / Workforce' },
      { type: 'LicensePool', label: 'License Pool', swatchClass: 'bg-cyan-400', hint: 'Seat entitlements' },
      { type: 'VanityDomain', label: 'Vanity Domain', swatchClass: 'bg-indigo-400', hint: 'Managed SSL domain' },
      { type: 'ModelArmorTemplate', label: 'Model Armor', swatchClass: 'bg-purple-500', hint: 'Safety guardrails' },
      { type: 'Authorization', label: 'OAuth Auth', swatchClass: 'bg-amber-500', hint: 'Tool OAuth 2.0' },
      { type: 'CmekKey', label: 'CMEK Key', swatchClass: 'bg-emerald-500', hint: 'Cloud KMS encryption' },
      { type: 'TelemetrySink', label: 'Telemetry Sink', swatchClass: 'bg-indigo-500', hint: 'Cloud Logging / BQ' },
      { type: 'ExternalTarget', label: 'External / Unresolved', swatchClass: 'bg-rose-500', hint: 'Cross-project / missing' },
    ],
  },
];

const EDGE_RELATIONS_ORDER: GraphEdgeRelation[] = [
  'contains',
  'invokes',
  'grounded_by',
  'authenticates',
  'guarded_by',
  'uses_skill',
  'entitled_by',
  'logs_to',
  'cross_region',
  'broken',
];

interface ArchitectureLegendProps {
  nodes: GraphNode[];
}

export const ArchitectureLegend: React.FC<ArchitectureLegendProps> = ({ nodes }) => {
  const [isOpen, setIsOpen] = useState(false);
  const [showAllTypes, setShowAllTypes] = useState(false);

  const countsByType = useMemo(() => {
    const map = new Map<NodeType, number>();
    for (const n of nodes) {
      map.set(n.type, (map.get(n.type) || 0) + 1);
    }
    return map;
  }, [nodes]);

  const visibleGroups = useMemo(() => {
    if (showAllTypes) return LEGEND_GROUPS;
    const filtered = LEGEND_GROUPS.map((g) => ({
      ...g,
      entries: g.entries.filter((e) => (countsByType.get(e.type) || 0) > 0),
    })).filter((g) => g.entries.length > 0);
    return filtered.length > 0 ? filtered : LEGEND_GROUPS;
  }, [countsByType, showAllTypes]);

  return (
    <div className="absolute bottom-3 left-44 z-20 flex flex-col items-start">
      {isOpen && (
        <div
          data-testid="architecture-legend-panel"
          className="mb-2 w-[340px] max-h-[380px] overflow-y-auto bg-gray-900/95 backdrop-blur-sm border border-gray-700 rounded-xl shadow-2xl p-3 space-y-3 text-xs"
        >
          <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-gray-800">
            <div>
              <h4 className="text-xs font-bold text-white">Component &amp; Edge Key</h4>
              <p className="text-[10px] text-gray-400">
                Color coding for architecture nodes &amp; relationships
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                data-testid="architecture-legend-show-all-btn"
                onClick={() => setShowAllTypes((prev) => !prev)}
                className="px-2 py-0.5 rounded bg-gray-800 hover:bg-gray-700 border border-gray-700 text-[10px] font-medium text-gray-300 hover:text-white transition-colors"
              >
                {showAllTypes ? 'In Project' : 'All Types'}
              </button>
              <button
                type="button"
                aria-label="Collapse Component Key"
                onClick={() => setIsOpen(false)}
                className="p-1 rounded hover:bg-gray-800 text-gray-400 hover:text-white transition-colors"
              >
                <svg xmlns="http://www.w3.org/2000/svg" className="h-3.5 w-3.5" viewBox="0 0 20 20" fill="currentColor">
                  <path fillRule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clipRule="evenodd" />
                </svg>
              </button>
            </div>
          </div>

          <div className="space-y-2.5">
            {visibleGroups.map((group) => (
              <div key={group.title} className="space-y-1">
                <div className="text-[10px] font-bold uppercase tracking-wider text-gray-400">
                  {group.title}
                </div>
                <div className="grid grid-cols-2 gap-1">
                  {group.entries.map((entry) => {
                    const count = countsByType.get(entry.type) || 0;
                    return (
                      <div
                        key={entry.type}
                        title={entry.hint}
                        className={`flex items-center justify-between gap-1.5 px-2 py-1 rounded bg-gray-800/70 border border-gray-800 ${
                          count === 0 ? 'opacity-60' : ''
                        }`}
                      >
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className={`w-2.5 h-2.5 rounded-sm shrink-0 ${entry.swatchClass}`} />
                          <span className="text-[11px] text-gray-200 truncate">{entry.label}</span>
                        </div>
                        {count > 0 && (
                          <span className="text-[10px] font-mono text-gray-400 shrink-0 tabular-nums">
                            {count}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>

          <div className="pt-2 border-t border-gray-800 space-y-1.5">
            <div className="text-[10px] font-bold uppercase tracking-wider text-gray-400">
              Relationship Lines
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {EDGE_RELATIONS_ORDER.map((rel) => {
                const style = EDGE_RELATION_STYLES[rel];
                return (
                  <div key={rel} className="flex items-center gap-1.5 text-[11px] text-gray-300">
                    <svg className="w-5 h-2.5 shrink-0" viewBox="0 0 20 10" aria-hidden="true">
                      <line
                        x1="0"
                        y1="5"
                        x2="18"
                        y2="5"
                        stroke={style.stroke}
                        strokeWidth="2"
                        strokeDasharray={style.dashed ? '4 2' : undefined}
                      />
                    </svg>
                    <span className="truncate capitalize">{style.label}</span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      <button
        type="button"
        data-testid="architecture-legend-toggle"
        aria-expanded={isOpen}
        onClick={() => setIsOpen((prev) => !prev)}
        className={`h-7 px-2.5 rounded-md border text-[11px] font-semibold shadow-lg inline-flex items-center gap-1.5 transition-colors ${
          isOpen
            ? 'bg-blue-600/90 text-white border-blue-400'
            : 'bg-gray-900/90 hover:bg-gray-800 text-gray-200 border-gray-700'
        }`}
      >
        <svg xmlns="http://www.w3.org/2000/svg" className="h-3.5 w-3.5" viewBox="0 0 20 20" fill="currentColor">
          <path d="M5 3a2 2 0 00-2 2v2a2 2 0 002 2h2a2 2 0 002-2V5a2 2 0 00-2-2H5zM5 11a2 2 0 00-2 2v2a2 2 0 002 2h2a2 2 0 002-2v-2a2 2 0 00-2-2H5zM11 5a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2V5zM11 13a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2v-2z" />
        </svg>
        <span>Key</span>
        <svg
          xmlns="http://www.w3.org/2000/svg"
          className={`h-3 w-3 transition-transform ${isOpen ? 'rotate-180' : ''}`}
          viewBox="0 0 20 20"
          fill="currentColor"
        >
          <path fillRule="evenodd" d="M14.707 12.707a1 1 0 01-1.414 0L10 9.414l-3.293 3.293a1 1 0 01-1.414-1.414l4-4a1 1 0 011.414 0l4 4a1 1 0 010 1.414z" clipRule="evenodd" />
        </svg>
      </button>
    </div>
  );
};
