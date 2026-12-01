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

import React, { useState, useMemo, useCallback, useRef, useEffect } from 'react';
import {
  ArchitectureFinding,
  ArchitectureScanWarning,
  GraphEdge,
  GraphNode,
  Page,
  ReasoningEngine,
} from '../types';
import ArchitectureGraph from '../components/architecture/ArchitectureGraph';
import { ArchitectureLegend } from '../components/architecture/ArchitectureLegend';
import { ArchitectureMatrixTable } from '../components/architecture/ArchitectureMatrixTable';
import CurlInfoModal from '../components/CurlInfoModal';
import DetailsPanel from '../components/architecture/DetailsPanel';
import { PageShell } from '../components/layout/PageShell';
import { PageHeader } from '../components/layout/PageHeader';
import { SegmentedControl } from '../components/common/Tabs';
import { useArchitectureScanner } from '../hooks/useArchitectureScanner';
import {
  ArchitectureDensityMode,
  ArchitectureDomainKey,
  buildLayeredArchitectureGraph,
  computeArchitectureFindings,
  DOMAIN_META,
  exportArchitectureToCsv,
  exportArchitectureToJson,
  exportArchitectureToMermaid,
  exportArchitectureToSvg,
  extractLocationFromId,
  filterScaffoldingNodes,
  LayoutDirection,
} from '../components/architecture/architectureUtils';

const InfoIcon: React.FC = () => (
  <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
    <path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7-4a1 1 0 11-2 0 1 1 0 012 0zM9 9a1 1 0 000 2v3a1 1 0 001 1h1a1 1 0 100-2v-3a1 1 0 00-1-1H9z" clipRule="evenodd" />
  </svg>
);

const FullScreenIcon: React.FC<{ isFullScreen: boolean }> = ({ isFullScreen }) => (
  <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
    {isFullScreen ? (
      <path fillRule="evenodd" d="M5 4a1 1 0 00-2 0v4a1 1 0 002 0V5h3a1 1 0 000-2H5zm10 0a1 1 0 000 2h3v3a1 1 0 002 0V4a1 1 0 00-2 0h-3zm-5 12a1 1 0 000-2H7a1 1 0 00-2 0v-3a1 1 0 00-2 0v4a1 1 0 002 0h5zm5 0a1 1 0 000-2h-3v-3a1 1 0 00-2 0v4a1 1 0 002 0h3z" clipRule="evenodd" />
    ) : (
      <path fillRule="evenodd" d="M3 4a1 1 0 011-1h4a1 1 0 010 2H6.414l5.293 5.293a1 1 0 01-1.414 1.414L5 6.414V8a1 1 0 01-2 0V4zm9 1a1 1 0 010-2h4a1 1 0 011 1v4a1 1 0 01-2 0V6.414l-5.293 5.293a1 1 0 01-1.414-1.414L13.586 5H12zm-9 7a1 1 0 012 0v1.586l5.293-5.293a1 1 0 011.414 1.414L6.414 15H8a1 1 0 010 2H4a1 1 0 01-1-1v-4zm13-1a1 1 0 011 1v4a1 1 0 01-1 1h-4a1 1 0 010-2h1.586l-5.293-5.293a1 1 0 011.414-1.414L15 13.586V12a1 1 0 011-1z" clipRule="evenodd" />
    )}
  </svg>
);

const MetricCard: React.FC<{
  title: string;
  value: number;
  sublabel?: string;
  accentClass?: string;
}> = ({ title, value, sublabel, accentClass = 'text-white' }) => (
  <div className="bg-gray-900/70 px-3.5 py-2 rounded-lg border border-gray-800 flex items-baseline justify-between gap-2">
    <div className="min-w-0">
      <p className="text-[11px] font-medium text-gray-400 truncate">{title}</p>
      {sublabel && (
        <p className="text-[10px] text-gray-500 truncate mt-0.5">{sublabel}</p>
      )}
    </div>
    <p className={`text-xl font-bold tabular-nums shrink-0 ${accentClass}`}>
      {value}
    </p>
  </div>
);

interface ArchitecturePageProps {
  projectNumber: string;
  setProjectNumber: (projectNumber: string) => void;
  onNavigate: (page: Page, context?: unknown) => void;
  onDirectQuery: (engine: ReasoningEngine) => void;
  projectId?: string;
  nodes?: GraphNode[];
  edges?: GraphEdge[];
  logs?: string[];
  warnings?: ArchitectureScanWarning[];
  isLoading?: boolean;
  error?: string | null;
  onScan?: () => void;
  onCancelScan?: () => void;
  elapsedSeconds?: number;
}

function triggerDownload(content: string, filename: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

const ArchitecturePage: React.FC<ArchitecturePageProps> = ({
  projectNumber,
  setProjectNumber: _setProjectNumber,
  onNavigate,
  onDirectQuery,
  projectId,
  nodes: propNodes,
  edges: propEdges,
  logs: propLogs,
  warnings: propWarnings,
  isLoading: propIsLoading,
  error: propError,
  onScan: parentOnScan,
  onCancelScan: propOnCancelScan,
  elapsedSeconds: propElapsedSeconds,
}) => {
  const scanner = useArchitectureScanner(projectNumber);

  const rawNodes = propNodes ?? scanner.nodes;
  const rawEdges = propEdges ?? scanner.edges;
  const logs = propLogs ?? scanner.logs;
  const warnings = propWarnings ?? scanner.warnings;
  const lastScannedAt = scanner.lastScannedAt;
  const isLoading = propIsLoading ?? scanner.isLoading;
  const error = propError !== undefined ? propError : scanner.error;
  const onScan = parentOnScan ?? scanner.scan;
  const onCancelScan = propOnCancelScan ?? scanner.cancelScan;
  const elapsedSeconds = propElapsedSeconds ?? scanner.elapsedSeconds;

  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [isInfoModalOpen, setIsInfoModalOpen] = useState(false);
  const [isLogExpanded, setIsLogExpanded] = useState(false);
  const [isFullScreen, setIsFullScreen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [viewMode, setViewMode] = useState<'graph' | 'table'>('graph');
  const [layoutDirection, setLayoutDirection] = useState<LayoutDirection>('LR');
  const [densityMode, setDensityMode] = useState<ArchitectureDensityMode>('overview');
  const [expandedDomains, setExpandedDomains] = useState<Set<ArchitectureDomainKey>>(
    () => new Set(),
  );
  const [expandedClusterIds, setExpandedClusterIds] = useState<Set<string>>(() => new Set());
  const [expandedClusterLabels, setExpandedClusterLabels] = useState<Record<string, string>>({});
  const [drilledDomain, setDrilledDomain] = useState<ArchitectureDomainKey | null>(null);
  const [focusedEngineId, setFocusedEngineId] = useState<string | null>(null);
  const [showScaffolding, setShowScaffolding] = useState(false);
  const [regionFilter, setRegionFilter] = useState<string>('ALL');
  const [activeFindingId, setActiveFindingId] = useState<string | null>(null);
  const [isExportMenuOpen, setIsExportMenuOpen] = useState(false);
  const [isDisplayMenuOpen, setIsDisplayMenuOpen] = useState(false);
  const [exportFeedback, setExportFeedback] = useState<string | null>(null);
  const exportMenuRef = useRef<HTMLDivElement>(null);
  const displayMenuRef = useRef<HTMLDivElement>(null);

  const isLoadingRef = useRef(isLoading);
  useEffect(() => {
    if (isLoadingRef.current && !isLoading && !error) {
      setIsLogExpanded(false);
    }
    isLoadingRef.current = isLoading;
  }, [isLoading, error]);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setIsExportMenuOpen(false);
      }
      if (displayMenuRef.current && !displayMenuRef.current.contains(e.target as Node)) {
        setIsDisplayMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  useEffect(() => {
    if (!isFullScreen) return;
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setIsFullScreen(false);
      }
    };
    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, [isFullScreen]);

  const engineNodes = useMemo(
    () =>
      rawNodes
        .filter((n) => n.type === 'Engine')
        .sort((a, b) => a.label.localeCompare(b.label)),
    [rawNodes],
  );

  const findings = useMemo<ArchitectureFinding[]>(
    () => computeArchitectureFindings(rawNodes, rawEdges),
    [rawNodes, rawEdges],
  );

  const activeFinding = useMemo(
    () => (activeFindingId ? findings.find((f) => f.id === activeFindingId) ?? null : null),
    [activeFindingId, findings],
  );

  // When searching or inspecting a specific Governance Finding, temporarily render individual matching nodes
  const effectiveDensityMode: ArchitectureDensityMode =
    activeFinding || searchQuery.trim().length > 0 ? 'full' : densityMode;

  const {
    nodes,
    edges,
    availableDomains,
    isHighLevelLandscape,
  } = useMemo(
    () =>
      buildLayeredArchitectureGraph(rawNodes, rawEdges, {
        mode: effectiveDensityMode,
        expandedDomains,
        expandedClusterIds,
        drilledDomain,
        focusedEngineId,
        showScaffolding,
      }),
    [
      rawNodes,
      rawEdges,
      effectiveDensityMode,
      expandedDomains,
      expandedClusterIds,
      drilledDomain,
      focusedEngineId,
      showScaffolding,
    ],
  );

  const unclustered = useMemo(
    () => filterScaffoldingNodes(rawNodes, rawEdges, showScaffolding),
    [rawNodes, rawEdges, showScaffolding],
  );

  const availableRegions = useMemo(() => {
    const set = new Set<string>();
    unclustered.nodes.forEach((n) => {
      const loc = n.location || extractLocationFromId(n.id);
      if (loc) set.add(loc);
    });
    return Array.from(set).sort();
  }, [unclustered.nodes]);

  const handleScanClick = () => {
    setIsLogExpanded(true);
    setSelectedNodeId(null);
    setActiveFindingId(null);
    setDrilledDomain(null);
    setFocusedEngineId(null);
    setExpandedDomains(new Set());
    setExpandedClusterIds(new Set());
    setDensityMode('overview');
    setRegionFilter('ALL');
    onScan();
  };

  const handleResetToLandscape = useCallback(() => {
    setDrilledDomain(null);
    setFocusedEngineId(null);
    setExpandedDomains(new Set());
    setExpandedClusterIds(new Set());
    setExpandedClusterLabels({});
    setDensityMode('overview');
    setActiveFindingId(null);
    setSelectedNodeId(null);
    setHoveredNodeId(null);
  }, []);

  const handleToggleDomainExpand = useCallback(
    (domKey: ArchitectureDomainKey) => {
      setDensityMode('overview');
      setHoveredNodeId(null);
      const isCurrentlyDrilled = drilledDomain === domKey;
      const isCurrentlyExpanded = expandedDomains.has(domKey) || isCurrentlyDrilled;

      if (isCurrentlyDrilled) {
        setDrilledDomain(null);
      }

      setExpandedDomains((prev) => {
        const next = new Set(prev);
        if (isCurrentlyExpanded) {
          next.delete(domKey);
        } else {
          next.add(domKey);
        }
        return next;
      });

      if (isCurrentlyExpanded) {
        const prefix = `subcluster:${domKey}:`;
        setExpandedClusterIds((prev) => {
          const next = new Set<string>();
          prev.forEach((id) => {
            if (!id.startsWith(prefix)) next.add(id);
          });
          return next;
        });
      }

      setSelectedNodeId((prev) => (prev === `domain:${domKey}` ? null : prev));
    },
    [drilledDomain, expandedDomains],
  );

  const handleDrillDomain = useCallback((domKey: ArchitectureDomainKey) => {
    setDensityMode('overview');
    setFocusedEngineId(null);
    setDrilledDomain(domKey);
    setSelectedNodeId(null);
    setHoveredNodeId(null);
  }, []);

  const handleToggleCluster = useCallback(
    (clusterId: string) => {
      setHoveredNodeId(null);
      const existingNode = nodes.find((n) => n.id === clusterId);
      if (existingNode?.label) {
        const cleanLabel = existingNode.label.replace(/\s*\(\d+\)$/, '');
        setExpandedClusterLabels((prev) =>
          prev[clusterId] === cleanLabel ? prev : { ...prev, [clusterId]: cleanLabel },
        );
      }
      setExpandedClusterIds((prev) => {
        const next = new Set(prev);
        if (next.has(clusterId)) {
          next.delete(clusterId);
        } else {
          next.add(clusterId);
        }
        return next;
      });
      setSelectedNodeId((prev) => (prev === clusterId ? null : prev));
    },
    [nodes],
  );

  const handleFocusEngine = useCallback((engineId: string) => {
    setFocusedEngineId(engineId);
    setSelectedNodeId(null);
    setActiveFindingId(null);
    setHoveredNodeId(null);
  }, []);

  const handleExpandAllDomains = useCallback(() => {
    setDensityMode('overview');
    setExpandedDomains(new Set(availableDomains));
    setSelectedNodeId(null);
    setHoveredNodeId(null);
  }, [availableDomains]);

  const handleContractAllDomains = useCallback(() => {
    setDensityMode('overview');
    setDrilledDomain(null);
    setFocusedEngineId(null);
    setExpandedDomains(new Set());
    setExpandedClusterIds(new Set());
    setExpandedClusterLabels({});
    setSelectedNodeId(null);
    setHoveredNodeId(null);
  }, []);

  const handleNodeClick = useCallback((nodeId: string) => {
    setSelectedNodeId((prevId) => (prevId === nodeId ? null : nodeId));
  }, []);

  const handleJumpToNode = useCallback((nodeId: string) => {
    setSelectedNodeId(nodeId);
  }, []);

  const handleClearSelection = useCallback(() => {
    setSelectedNodeId(null);
  }, []);

  const { edgesByTarget, edgesBySource } = useMemo(() => {
    const byTarget = new Map<string, GraphEdge[]>();
    const bySource = new Map<string, GraphEdge[]>();
    edges.forEach((edge) => {
      if (!byTarget.has(edge.target)) byTarget.set(edge.target, []);
      byTarget.get(edge.target)!.push(edge);
      if (!bySource.has(edge.source)) bySource.set(edge.source, []);
      bySource.get(edge.source)!.push(edge);
    });
    return { edgesByTarget: byTarget, edgesBySource: bySource };
  }, [edges]);

  const renderedNodeIds = useMemo(
    () => new Set(nodes.map((n) => n.id)),
    [nodes],
  );

  // Clear stale hover state if the hovered node was unmounted (e.g. after Expand / Drill In / Jump to App)
  useEffect(() => {
    if (hoveredNodeId && !renderedNodeIds.has(hoveredNodeId)) {
      setHoveredNodeId(null);
    }
  }, [hoveredNodeId, renderedNodeIds]);

  const highlightedGraphElements = useMemo(() => {
    const activeHovered =
      hoveredNodeId && renderedNodeIds.has(hoveredNodeId) ? hoveredNodeId : null;
    const activeSelected =
      selectedNodeId && renderedNodeIds.has(selectedNodeId) ? selectedNodeId : null;
    const targetId = activeHovered || activeSelected;
    if (!targetId) return { nodeIds: null, edgeIds: null };

    const nodeIds = new Set<string>([targetId]);
    const edgeIds = new Set<string>();

    // In high-level landscape, highlight 1-hop connected domains cleanly; otherwise full BFS
    if (isHighLevelLandscape) {
      (edgesByTarget.get(targetId) || []).forEach((e) => {
        edgeIds.add(e.id);
        nodeIds.add(e.source);
      });
      (edgesBySource.get(targetId) || []).forEach((e) => {
        edgeIds.add(e.id);
        nodeIds.add(e.target);
      });
      return { nodeIds, edgeIds };
    }

    let queue = [targetId];
    let visited = new Set([targetId]);
    while (queue.length > 0) {
      const curr = queue.shift()!;
      (edgesByTarget.get(curr) || []).forEach((e) => {
        edgeIds.add(e.id);
        if (!visited.has(e.source)) {
          visited.add(e.source);
          nodeIds.add(e.source);
          queue.push(e.source);
        }
      });
    }

    queue = [targetId];
    visited = new Set([targetId]);
    while (queue.length > 0) {
      const curr = queue.shift()!;
      (edgesBySource.get(curr) || []).forEach((e) => {
        edgeIds.add(e.id);
        if (!visited.has(e.target)) {
          visited.add(e.target);
          nodeIds.add(e.target);
          queue.push(e.target);
        }
      });
    }

    return { nodeIds, edgeIds };
  }, [hoveredNodeId, selectedNodeId, renderedNodeIds, isHighLevelLandscape, edgesBySource, edgesByTarget]);

  const visibleNodeIds = useMemo(() => {
    if (activeFinding) {
      const visible = new Set<string>(activeFinding.nodeIds);
      activeFinding.nodeIds.forEach((id) => {
        (edgesByTarget.get(id) || []).forEach((e) => visible.add(e.source));
        (edgesBySource.get(id) || []).forEach((e) => visible.add(e.target));
      });
      return visible;
    }

    if (searchQuery.trim()) {
      const lowerQuery = searchQuery.toLowerCase().trim();
      const matchingIds = nodes
        .filter(
          (n) =>
            (n.label || '').toLowerCase().includes(lowerQuery) ||
            (n.id || '').toLowerCase().includes(lowerQuery) ||
            (n.type || '').toLowerCase().includes(lowerQuery) ||
            (n.subtype || '').toLowerCase().includes(lowerQuery) ||
            (n.location || '').toLowerCase().includes(lowerQuery),
        )
        .map((n) => n.id);

      const visible = new Set<string>(matchingIds);
      matchingIds.forEach((id) => {
        (edgesByTarget.get(id) || []).forEach((e) => visible.add(e.source));
        (edgesBySource.get(id) || []).forEach((e) => visible.add(e.target));
      });
      return visible;
    }

    if (regionFilter !== 'ALL' && !isHighLevelLandscape) {
      const regionMatchIds = nodes
        .filter((n) => (n.location || extractLocationFromId(n.id)) === regionFilter)
        .map((n) => n.id);
      const visible = new Set<string>(regionMatchIds);
      regionMatchIds.forEach((id) => {
        (edgesBySource.get(id) || []).forEach((e) => visible.add(e.target));
        (edgesByTarget.get(id) || []).forEach((e) => visible.add(e.source));
      });
      return visible;
    }

    return null;
  }, [
    activeFinding,
    searchQuery,
    regionFilter,
    isHighLevelLandscape,
    nodes,
    edgesBySource,
    edgesByTarget,
  ]);

  const selectedNode = useMemo(
    () =>
      selectedNodeId
        ? nodes.find((n) => n.id === selectedNodeId) ??
          rawNodes.find((n) => n.id === selectedNodeId)
        : null,
    [selectedNodeId, nodes, rawNodes],
  );

  const focusedEngine = useMemo(
    () => (focusedEngineId ? engineNodes.find((e) => e.id === focusedEngineId) ?? null : null),
    [focusedEngineId, engineNodes],
  );

  const metrics = useMemo(() => {
    const engines = rawNodes.filter((n) => n.type === 'Engine').length;
    const agents = rawNodes.filter((n) => n.type === 'Agent').length;
    const skills = rawNodes.filter((n) => n.type === 'Skill').length;
    const reasoningEngines = rawNodes.filter((n) => n.type === 'ReasoningEngine').length;
    const cloudRun = rawNodes.filter((n) => n.type === 'CloudRunService').length;
    const dataStores = rawNodes.filter((n) => n.type === 'DataStore').length;
    const connectors = rawNodes.filter((n) => n.type === 'DataConnector').length;
    const registryMcp = rawNodes.filter(
      (n) => n.type === 'RegistryMcpServer' || n.type === 'RegistryEndpoint',
    ).length;
    const networking = rawNodes.filter(
      (n) =>
        n.type === 'VpcScPerimeter' ||
        n.type === 'VpcNetwork' ||
        n.type === 'NetworkAttachment' ||
        n.type === 'PscEndpoint' ||
        n.type === 'AgentGateway' ||
        n.type === 'AuthzPolicy' ||
        n.type === 'CloudArmorPolicy' ||
        n.type === 'DnsZone',
    ).length;
    const guardrails = rawNodes.filter(
      (n) =>
        n.type === 'ModelArmorTemplate' ||
        n.type === 'CmekKey' ||
        n.type === 'IdentityProvider',
    ).length;
    const auths = rawNodes.filter((n) => n.type === 'Authorization').length;
    const telemetry = rawNodes.filter((n) => n.type === 'TelemetrySink').length;
    return {
      engines,
      agents,
      skills,
      runtimes: reasoningEngines + cloudRun,
      reasoningEngines,
      cloudRun,
      dataTotal: dataStores + connectors + registryMcp,
      dataStores,
      connectors,
      networking,
      securityTotal: guardrails + auths + telemetry + networking,
      guardrails,
      auths,
    };
  }, [rawNodes]);

  const showTempFeedback = (msg: string) => {
    setExportFeedback(msg);
    setTimeout(() => setExportFeedback(null), 2500);
  };

  const handleCopyMermaid = async () => {
    const mermaid = exportArchitectureToMermaid(nodes, edges);
    setIsExportMenuOpen(false);
    try {
      await navigator.clipboard.writeText(mermaid);
      showTempFeedback('Mermaid copied');
    } catch {
      triggerDownload(
        mermaid,
        `architecture-${projectNumber || 'project'}.mmd`,
        'text/plain;charset=utf-8',
      );
      showTempFeedback('Mermaid downloaded');
    }
  };

  const handleDownloadSvg = () => {
    const svg = exportArchitectureToSvg(nodes, edges, layoutDirection);
    triggerDownload(
      svg,
      `architecture-${projectNumber || 'project'}.svg`,
      'image/svg+xml;charset=utf-8',
    );
    setIsExportMenuOpen(false);
    showTempFeedback('SVG downloaded');
  };

  const handleDownloadCsv = () => {
    const csv = exportArchitectureToCsv(unclustered.nodes, unclustered.edges);
    triggerDownload(
      csv,
      `architecture-inventory-${projectNumber || 'project'}.csv`,
      'text/csv;charset=utf-8',
    );
    setIsExportMenuOpen(false);
    showTempFeedback('CSV downloaded');
  };

  const handleDownloadJson = () => {
    const json = exportArchitectureToJson(
      rawNodes,
      rawEdges,
      findings,
      warnings,
      projectNumber,
    );
    triggerDownload(
      json,
      `architecture-audit-${projectNumber || 'project'}.json`,
      'application/json;charset=utf-8',
    );
    setIsExportMenuOpen(false);
    showTempFeedback('JSON downloaded');
  };

  const tableNodes = useMemo(() => {
    const base = unclustered.nodes.length > 0 ? unclustered.nodes : rawNodes;
    if (!activeFinding && regionFilter === 'ALL') return base;
    return base.filter((n) => {
      if (activeFinding && !activeFinding.nodeIds.includes(n.id)) return false;
      if (regionFilter !== 'ALL' && (n.location || extractLocationFromId(n.id)) !== regionFilter) {
        return false;
      }
      return true;
    });
  }, [unclustered.nodes, rawNodes, activeFinding, regionFilter]);

  const anyExpanded =
    expandedDomains.size > 0 ||
    expandedClusterIds.size > 0 ||
    drilledDomain !== null ||
    focusedEngineId !== null ||
    densityMode === 'full';

  return (
    <PageShell variant="locked">
      {isInfoModalOpen && (
        <CurlInfoModal infoKey="ArchitectureScan" onClose={() => setIsInfoModalOpen(false)} />
      )}

      <PageHeader
        title="Architecture & Governance Map"
        subtitle="High-level system architecture with selective expand/contract, domain & app drill-in, blast-radius inspection, and security posture."
        consolePage={Page.ARCHITECTURE}
        projectId={projectId}
        projectNumber={projectNumber}
        secondaryActions={
          <>
            {lastScannedAt && !isLoading && (
              <span className="hidden xl:inline-flex items-center text-[11px] text-gray-400 px-2">
                Scanned {new Date(lastScannedAt).toLocaleTimeString()}
              </span>
            )}
            {rawNodes.length > 0 && !isLoading && (
              <div className="relative" ref={exportMenuRef}>
                <button
                  type="button"
                  data-testid="architecture-export-btn"
                  onClick={() => setIsExportMenuOpen((p) => !p)}
                  className="inline-flex items-center gap-1.5 px-3 h-9 rounded-lg bg-gray-800 hover:bg-gray-700 border border-gray-700 text-xs sm:text-sm font-medium text-gray-200 hover:text-white transition-colors whitespace-nowrap"
                >
                  <span>{exportFeedback || 'Export'}</span>
                  <svg xmlns="http://www.w3.org/2000/svg" className="h-3.5 w-3.5 text-gray-400" viewBox="0 0 20 20" fill="currentColor">
                    <path fillRule="evenodd" d="M5.293 7.293a1 1 0 011.414 0L10 10.586l3.293-3.293a1 1 0 111.414 1.414l-4 4a1 1 0 01-1.414 0l-4-4a1 1 0 010-1.414z" clipRule="evenodd" />
                  </svg>
                </button>
                {isExportMenuOpen && (
                  <div className="absolute right-0 mt-1.5 w-52 bg-gray-900 border border-gray-700 rounded-lg shadow-2xl py-1 z-30 text-xs">
                    <button
                      type="button"
                      data-testid="export-mermaid-btn"
                      onClick={() => void handleCopyMermaid()}
                      className="w-full text-left px-3 py-2 text-gray-200 hover:bg-gray-800 flex items-center justify-between"
                    >
                      <span>Copy Mermaid Diagram</span>
                      <span className="text-[10px] font-mono text-gray-500">.mmd</span>
                    </button>
                    <button
                      type="button"
                      data-testid="export-svg-btn"
                      onClick={handleDownloadSvg}
                      className="w-full text-left px-3 py-2 text-gray-200 hover:bg-gray-800 flex items-center justify-between"
                    >
                      <span>Download Vector Diagram</span>
                      <span className="text-[10px] font-mono text-gray-500">.svg</span>
                    </button>
                    <button
                      type="button"
                      data-testid="export-csv-btn"
                      onClick={handleDownloadCsv}
                      className="w-full text-left px-3 py-2 text-gray-200 hover:bg-gray-800 flex items-center justify-between"
                    >
                      <span>Download Dependency Matrix</span>
                      <span className="text-[10px] font-mono text-gray-500">.csv</span>
                    </button>
                    <button
                      type="button"
                      data-testid="export-json-btn"
                      onClick={handleDownloadJson}
                      className="w-full text-left px-3 py-2 text-gray-200 hover:bg-gray-800 flex items-center justify-between"
                    >
                      <span>Download Audit Snapshot</span>
                      <span className="text-[10px] font-mono text-gray-500">.json</span>
                    </button>
                  </div>
                )}
              </div>
            )}
            {isLoading && onCancelScan && (
              <button
                type="button"
                onClick={onCancelScan}
                className="inline-flex items-center justify-center px-3.5 h-9 rounded-lg bg-red-600/90 hover:bg-red-600 text-white text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap"
                title="Cancel ongoing architecture scan"
              >
                Cancel Scan
              </button>
            )}
            <button
              type="button"
              onClick={() => setIsInfoModalOpen(true)}
              aria-label="Show API commands for scanning"
              className="inline-flex items-center justify-center px-2.5 h-9 rounded-lg bg-gray-800 hover:bg-gray-700 border border-gray-700 text-gray-300 hover:text-white transition-colors shrink-0"
              title="Show API commands for scanning"
            >
              <InfoIcon />
            </button>
          </>
        }
        primaryAction={{
          label: isLoading
            ? `Scanning...${elapsedSeconds !== undefined ? ` (${elapsedSeconds}s)` : ''}`
            : rawNodes.length > 0
            ? 'Rescan Project'
            : 'Scan Project',
          onClick: handleScanClick,
          disabled: isLoading || !projectNumber,
          icon: isLoading ? (
            <div className="animate-spin rounded-full h-3.5 w-3.5 border-t-2 border-b-2 border-white shrink-0" />
          ) : undefined,
        }}
      />

      {/* Partial-Failure API Permission Warning Banner */}
      {warnings.length > 0 && !isLoading && (
        <div
          role="alert"
          data-testid="architecture-scan-warnings"
          className="bg-amber-950/40 border border-amber-800/70 rounded-xl px-4 py-2 text-xs text-amber-200 flex items-start justify-between gap-3 shrink-0"
        >
          <div className="space-y-0.5 min-w-0">
            <p className="font-semibold text-amber-300">
              Partial Scan Results ({warnings.length} API permission or backend warning{warnings.length === 1 ? '' : 's'})
            </p>
            <p className="text-amber-200/90 truncate">
              {warnings
                .slice(0, 3)
                .map((w) => `${w.scope}: ${w.message}`)
                .join(' · ')}
              {warnings.length > 3 ? ` (+${warnings.length - 3} more in Scan Log)` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setIsLogExpanded(true)}
            className="text-amber-300 hover:text-white underline font-medium shrink-0"
          >
            View Log
          </button>
        </div>
      )}

      {/* Metrics, Governance Findings & Selective Expand / Contract Domain Strip */}
      {rawNodes.length > 0 && !isLoading && (
        <div className="bg-gray-900/80 border border-gray-800 p-3 rounded-xl shadow-md shrink-0 space-y-2.5">
          <div className="grid grid-cols-2 md:grid-cols-5 gap-2.5">
            <MetricCard
              title="Engines / Apps"
              value={metrics.engines}
              accentClass="text-violet-300"
            />
            <MetricCard
              title="Agents & Skills"
              value={metrics.agents + metrics.skills}
              sublabel={`${metrics.agents} agents · ${metrics.skills} skills`}
              accentClass="text-pink-300"
            />
            <MetricCard
              title="Runtimes"
              value={metrics.runtimes}
              sublabel={`${metrics.reasoningEngines} Vertex · ${metrics.cloudRun} Cloud Run`}
              accentClass="text-teal-300"
            />
            <MetricCard
              title="Knowledge"
              value={metrics.dataTotal}
              sublabel={`${metrics.dataStores} stores · ${metrics.connectors} connectors`}
              accentClass="text-cyan-300"
            />
            <MetricCard
              title="Security & Network"
              value={metrics.securityTotal}
              sublabel={`${metrics.networking} Net/PSC/GW · ${metrics.guardrails} Sec · ${metrics.auths} OAuth`}
              accentClass="text-amber-300"
            />
          </div>

          {/* Clickable Governance Findings */}
          <div
            data-testid="architecture-findings-bar"
            className="flex flex-wrap items-center gap-2 pt-2 border-t border-gray-800/80"
          >
            <span className="text-[11px] font-semibold uppercase tracking-wider text-gray-400">
              Governance Findings:
            </span>
            {findings.length === 0 ? (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-emerald-950/60 text-emerald-300 border border-emerald-800/60">
                All scanned resources protected &amp; linked
              </span>
            ) : (
              findings.map((finding) => {
                const isActive = activeFindingId === finding.id;
                const badgeClass =
                  finding.severity === 'critical'
                    ? isActive
                      ? 'bg-red-600 text-white border-red-400'
                      : 'bg-red-950/60 text-red-300 border-red-800/70 hover:bg-red-900/60'
                    : finding.severity === 'warning'
                    ? isActive
                      ? 'bg-amber-600 text-white border-amber-400'
                      : 'bg-amber-950/60 text-amber-300 border-amber-800/70 hover:bg-amber-900/60'
                    : isActive
                    ? 'bg-blue-600 text-white border-blue-400'
                    : 'bg-gray-800 text-gray-300 border-gray-700 hover:bg-gray-700';

                return (
                  <button
                    key={finding.id}
                    type="button"
                    data-testid={`finding-pill-${finding.category}`}
                    title={finding.detail}
                    onClick={() => {
                      setSelectedNodeId(null);
                      setActiveFindingId((prev) =>
                        prev === finding.id ? null : finding.id,
                      );
                    }}
                    className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border transition-colors ${badgeClass}`}
                  >
                    {finding.title}
                  </button>
                );
              })
            )}
            {activeFinding && (
              <button
                type="button"
                onClick={() => setActiveFindingId(null)}
                className="text-[11px] text-blue-400 hover:text-blue-300 underline ml-auto"
              >
                Clear Finding Filter
              </button>
            )}
          </div>

          {/* Selective High-Level Domain Expand / Contract Controls */}
          {viewMode === 'graph' && availableDomains.length > 0 && !focusedEngineId && (
            <div
              data-testid="architecture-domain-bar"
              className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-gray-800/80"
            >
              <span className="text-[11px] font-semibold uppercase tracking-wider text-gray-400 mr-1">
                Expand / Contract:
              </span>
              {availableDomains.map((domKey) => {
                const isExpanded =
                  expandedDomains.has(domKey) || drilledDomain === domKey;
                return (
                  <button
                    key={domKey}
                    type="button"
                    data-testid={`toggle-domain-${domKey}`}
                    onClick={() => handleToggleDomainExpand(domKey)}
                    className={`px-2.5 py-0.5 rounded-md text-[11px] font-medium border transition-colors ${
                      isExpanded
                        ? 'bg-blue-600/80 text-white border-blue-400'
                        : 'bg-gray-800/90 text-gray-300 border-gray-700 hover:bg-gray-700 hover:text-white'
                    }`}
                  >
                    {isExpanded ? `− ${DOMAIN_META[domKey].title}` : `+ ${DOMAIN_META[domKey].title}`}
                  </button>
                );
              })}

              <div className="flex items-center gap-2 ml-auto">
                <button
                  type="button"
                  data-testid="expand-all-domains-btn"
                  onClick={handleExpandAllDomains}
                  className="text-[11px] text-blue-400 hover:text-blue-200 font-medium underline"
                >
                  Expand All
                </button>
                {anyExpanded && (
                  <button
                    type="button"
                    data-testid="contract-all-domains-btn"
                    onClick={handleContractAllDomains}
                    className="text-[11px] text-amber-300 hover:text-amber-200 font-medium underline"
                  >
                    Contract All
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Collapsible Scan Log */}
      {(logs.length > 0 || error) && (
        <div className="bg-gray-900/85 border border-gray-800 px-4 py-2 rounded-xl shadow-md shrink-0">
          <button
            type="button"
            onClick={() => setIsLogExpanded((p) => !p)}
            className="flex justify-between items-center w-full text-left"
          >
            <span className="text-xs font-semibold text-gray-300">
              Scan Log ({logs.length} events)
            </span>
            <svg
              xmlns="http://www.w3.org/2000/svg"
              className={`h-4 w-4 text-gray-400 transition-transform ${
                isLogExpanded ? 'rotate-180' : ''
              }`}
              viewBox="0 0 20 20"
              fill="currentColor"
            >
              <path
                fillRule="evenodd"
                d="M5.293 7.293a1 1 0 011.414 0L10 10.586l3.293-3.293a1 1 0 111.414 1.414l-4 4a1 1 0 01-1.414 0l-4-4a1 1 0 010-1.414z"
                clipRule="evenodd"
              />
            </svg>
          </button>
          {isLogExpanded && (
            <div className="mt-2">
              {error && (
                <div className="text-xs text-red-300 p-2 mb-2 bg-red-950/50 border border-red-800/60 rounded-md">
                  {error}
                </div>
              )}
              <pre className="bg-gray-950 text-[11px] text-gray-300 p-3 rounded-md h-32 overflow-y-auto font-mono border border-gray-800">
                {logs.join('\n')}
              </pre>
            </div>
          )}
        </div>
      )}

      {/* Graph / Table Container */}
      <div
        className={
          isFullScreen
            ? 'fixed inset-0 z-50 bg-gray-950 flex'
            : 'flex-1 bg-gray-900/85 border border-gray-800 rounded-xl shadow-md overflow-hidden min-h-[500px] flex relative'
        }
      >
        {/* Top-Left Breadcrumb, App Scope & Per-Section Collapse Chips */}
        {rawNodes.length > 0 && !isLoading && viewMode === 'graph' && (
          <div className="absolute top-3 left-3 z-10 flex flex-col items-start gap-1.5 max-w-[calc(100%-26rem)]">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1.5 bg-gray-900/95 border border-gray-700 rounded-lg px-2.5 py-1.5 shadow-lg text-xs">
                <button
                  type="button"
                  onClick={handleResetToLandscape}
                  className={`font-semibold transition-colors ${
                    drilledDomain || focusedEngine || densityMode === 'full'
                      ? 'text-blue-400 hover:text-white'
                      : 'text-white'
                  }`}
                >
                  High-Level Architecture
                </button>
                {drilledDomain && !focusedEngine && (
                  <>
                    <span className="text-gray-500">/</span>
                    <span className="text-gray-100 font-semibold">
                      {DOMAIN_META[drilledDomain].title}
                    </span>
                  </>
                )}
                {focusedEngine && (
                  <>
                    <span className="text-gray-500">/</span>
                    <span className="text-violet-300 font-semibold truncate max-w-[180px]">
                      {focusedEngine.label}
                    </span>
                  </>
                )}
              </div>

              {engineNodes.length > 0 && (
                <select
                  aria-label="Scope architecture to a specific App"
                  data-testid="architecture-app-scope-select"
                  value={focusedEngineId || ''}
                  onChange={(e) => {
                    setFocusedEngineId(e.target.value || null);
                    setDrilledDomain(null);
                    setSelectedNodeId(null);
                    setHoveredNodeId(null);
                  }}
                  className="h-8 bg-gray-900/95 border border-gray-700 rounded-lg px-2.5 text-xs font-medium text-gray-200 focus:outline-none focus:ring-2 focus:ring-blue-500 shadow-lg max-w-[200px]"
                >
                  <option value="">Jump to App ({engineNodes.length})...</option>
                  {engineNodes.map((eng) => (
                    <option key={eng.id} value={eng.id}>
                      {eng.label}
                    </option>
                  ))}
                </select>
              )}
            </div>

            {/* Individual Collapse Chips for Expanded Domains & Sub-Clusters (works in normal & fullscreen) */}
            {(expandedDomains.size > 0 ||
              drilledDomain !== null ||
              expandedClusterIds.size > 0) && (
              <div
                data-testid="architecture-expanded-sections-bar"
                className="flex flex-wrap items-center gap-1.5 bg-gray-900/92 backdrop-blur-sm border border-gray-700/90 rounded-lg px-2.5 py-1.5 shadow-lg text-[11px]"
              >
                <span className="text-[10px] font-bold uppercase tracking-wider text-gray-400 mr-0.5">
                  Expanded:
                </span>
                {Array.from(
                  new Set<ArchitectureDomainKey>([
                    ...Array.from(expandedDomains),
                    ...(drilledDomain ? [drilledDomain] : []),
                  ]),
                ).map((domKey) => (
                  <button
                    key={`exp-dom-${domKey}`}
                    type="button"
                    data-testid={`collapse-section-domain-${domKey}`}
                    title={`Collapse only ${DOMAIN_META[domKey].title}`}
                    onClick={() => handleToggleDomainExpand(domKey)}
                    className="inline-flex items-center gap-1.5 pl-2 pr-1.5 py-0.5 rounded bg-blue-600/25 hover:bg-blue-600/45 text-blue-200 hover:text-white border border-blue-500/50 font-medium transition-colors"
                  >
                    <span>{DOMAIN_META[domKey].title}</span>
                    <span
                      aria-hidden="true"
                      className="inline-flex items-center justify-center w-3.5 h-3.5 rounded hover:bg-blue-500/50 text-xs leading-none"
                    >
                      &times;
                    </span>
                  </button>
                ))}
                {Array.from(expandedClusterIds).map((clusterId) => {
                  const fallbackLabel = clusterId
                    .replace(/^subcluster:[^:]+:/, '')
                    .replace(/^cluster:/, '')
                    .replace(/:/g, ' · ');
                  const label = expandedClusterLabels[clusterId] || fallbackLabel;
                  return (
                    <button
                      key={`exp-cluster-${clusterId}`}
                      type="button"
                      data-testid={`collapse-section-cluster-${clusterId}`}
                      title={`Collapse only ${label}`}
                      onClick={() => handleToggleCluster(clusterId)}
                      className="inline-flex items-center gap-1.5 pl-2 pr-1.5 py-0.5 rounded bg-sky-600/25 hover:bg-sky-600/45 text-sky-200 hover:text-white border border-sky-500/50 font-medium transition-colors"
                    >
                      <span className="truncate max-w-[170px]">{label}</span>
                      <span
                        aria-hidden="true"
                        className="inline-flex items-center justify-center w-3.5 h-3.5 rounded hover:bg-sky-500/50 text-xs leading-none"
                      >
                        &times;
                      </span>
                    </button>
                  );
                })}
                {expandedDomains.size + (drilledDomain && !expandedDomains.has(drilledDomain) ? 1 : 0) + expandedClusterIds.size > 1 && (
                  <button
                    type="button"
                    data-testid="collapse-all-sections-chip"
                    onClick={handleContractAllDomains}
                    className="ml-1 text-[10px] font-semibold text-amber-300 hover:text-amber-200 underline"
                  >
                    Collapse All
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {/* Top-Right Compact Canvas Toolbar */}
        <div className="absolute top-3 right-3 z-10 flex flex-wrap items-center justify-end gap-2 max-w-[calc(100%-1.5rem)]">
          {rawNodes.length > 0 && !isLoading && (
            <>
              <SegmentedControl
                size="xs"
                ariaLabel="Architecture View Mode"
                value={viewMode}
                onChange={setViewMode}
                items={[
                  { id: 'graph', label: 'Graph', title: 'Interactive Graph View' },
                  {
                    id: 'table',
                    label: 'Table (WCAG)',
                    title: 'Accessible Table Matrix View (WCAG 2.1.1)',
                  },
                ]}
              />

              {viewMode === 'graph' && (
                <div className="relative" ref={displayMenuRef}>
                  <button
                    type="button"
                    data-testid="architecture-display-btn"
                    onClick={() => setIsDisplayMenuOpen((p) => !p)}
                    className="h-8 px-2.5 rounded-lg bg-gray-900/90 hover:bg-gray-800 border border-gray-700 text-xs font-medium text-gray-200 shadow-lg inline-flex items-center gap-1.5"
                  >
                    <span>Display</span>
                    <svg xmlns="http://www.w3.org/2000/svg" className="h-3.5 w-3.5 text-gray-400" viewBox="0 0 20 20" fill="currentColor">
                      <path fillRule="evenodd" d="M5.293 7.293a1 1 0 011.414 0L10 10.586l3.293-3.293a1 1 0 111.414 1.414l-4 4a1 1 0 01-1.414 0l-4-4a1 1 0 010-1.414z" clipRule="evenodd" />
                    </svg>
                  </button>
                  {isDisplayMenuOpen && (
                    <div className="absolute right-0 mt-1.5 w-60 bg-gray-900 border border-gray-700 rounded-xl shadow-2xl p-3 z-30 space-y-3 text-xs">
                      <div className="space-y-1">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-gray-400">
                          Detail Level
                        </span>
                        <div className="grid grid-cols-2 gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setDensityMode('overview');
                              setIsDisplayMenuOpen(false);
                            }}
                            className={`py-1 px-2 rounded border font-medium ${
                              densityMode === 'overview'
                                ? 'bg-blue-600 text-white border-blue-500'
                                : 'bg-gray-800 text-gray-300 border-gray-700'
                            }`}
                          >
                            High-Level
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setDensityMode('full');
                              setIsDisplayMenuOpen(false);
                            }}
                            className={`py-1 px-2 rounded border font-medium ${
                              densityMode === 'full'
                                ? 'bg-blue-600 text-white border-blue-500'
                                : 'bg-gray-800 text-gray-300 border-gray-700'
                            }`}
                          >
                            Raw All ({unclustered.nodes.length})
                          </button>
                        </div>
                      </div>

                      <div className="space-y-1">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-gray-400">
                          Flow Direction
                        </span>
                        <div className="grid grid-cols-2 gap-1.5">
                          <button
                            type="button"
                            onClick={() => setLayoutDirection('LR')}
                            className={`py-1 px-2 rounded border font-medium ${
                              layoutDirection === 'LR'
                                ? 'bg-blue-600 text-white border-blue-500'
                                : 'bg-gray-800 text-gray-300 border-gray-700'
                            }`}
                          >
                            Left → Right
                          </button>
                          <button
                            type="button"
                            onClick={() => setLayoutDirection('TB')}
                            className={`py-1 px-2 rounded border font-medium ${
                              layoutDirection === 'TB'
                                ? 'bg-blue-600 text-white border-blue-500'
                                : 'bg-gray-800 text-gray-300 border-gray-700'
                            }`}
                          >
                            Top ↓ Down
                          </button>
                        </div>
                      </div>

                      {availableRegions.length > 1 && (
                        <div className="space-y-1">
                          <label
                            htmlFor="arch-region-filter"
                            className="text-[10px] font-bold uppercase tracking-wider text-gray-400 block"
                          >
                            Region Filter
                          </label>
                          <select
                            id="arch-region-filter"
                            value={regionFilter}
                            onChange={(e) => setRegionFilter(e.target.value)}
                            className="w-full bg-gray-800 border border-gray-700 rounded px-2 py-1 text-xs text-gray-200"
                          >
                            <option value="ALL">All Regions ({availableRegions.length})</option>
                            {availableRegions.map((reg) => (
                              <option key={reg} value={reg}>
                                {reg}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}

                      <label className="flex items-center gap-2 cursor-pointer pt-1 border-t border-gray-800">
                        <input
                          type="checkbox"
                          checked={showScaffolding}
                          onChange={(e) => setShowScaffolding(e.target.checked)}
                          className="h-3.5 w-3.5 rounded bg-gray-800 border-gray-600 text-blue-600"
                        />
                        <span className="text-gray-300">Show GCP Hierarchy Nodes</span>
                      </label>
                    </div>
                  )}
                </div>
              )}
            </>
          )}

          {/* Smart Lineage Search */}
          <div className="relative">
            <input
              type="text"
              placeholder="Search resources..."
              aria-label="Filter architecture resources"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="h-8 bg-gray-900/90 backdrop-blur-sm border border-gray-700 rounded-lg px-3 pr-7 text-xs text-white placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500 w-40 sm:w-48 shadow-lg"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="Clear resource filter"
                onClick={() => setSearchQuery('')}
                className="absolute right-2 top-1.5 text-gray-400 hover:text-white"
              >
                &times;
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => setIsFullScreen(!isFullScreen)}
            aria-label={isFullScreen ? 'Exit Full Screen' : 'Full Screen'}
            className="h-8 w-8 inline-flex items-center justify-center bg-gray-900/90 backdrop-blur-sm rounded-lg text-gray-300 hover:text-white hover:bg-gray-800 border border-gray-700 shadow-lg transition-colors"
            title={isFullScreen ? 'Exit Full Screen (Esc)' : 'Full Screen'}
          >
            <FullScreenIcon isFullScreen={isFullScreen} />
          </button>
        </div>

        {/* Collapsible Component & Edge Key */}
        {nodes.length > 0 && !isLoading && viewMode === 'graph' && (
          <ArchitectureLegend nodes={rawNodes} />
        )}

        <div className="flex-1 relative w-full h-full">
          {isLoading && rawNodes.length === 0 ? (
            <div className="flex items-center justify-center h-full">
              <div className="text-center space-y-2">
                <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-blue-500 mx-auto" />
                <p className="text-sm text-gray-300 font-medium">
                  Scanning project architecture in parallel...
                </p>
                <p className="text-xs text-gray-500">
                  Discovering IdP, Licenses, Domains, Engines, Agents, Skills, Connectors, Model Armor, CMEK, Sinks &amp; Runtimes
                </p>
              </div>
            </div>
          ) : !isLoading && rawNodes.length === 0 && logs.length === 0 ? (
            <div className="flex items-center justify-center h-full">
              <div className="text-center text-gray-400 max-w-md px-4 space-y-2">
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  className="mx-auto h-12 w-12 text-gray-600"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  strokeWidth={1.2}
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M9 17v-2m3 2v-4m3 4v-6m2 10H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"
                  />
                </svg>
                <h3 className="text-sm font-semibold text-gray-200">
                  High-Level Gemini Enterprise Architecture
                </h3>
                <p className="text-xs text-gray-400 leading-relaxed">
                  Click <strong>Scan Project</strong> to map your project into clean high-level domain boxes (Ingress, Apps, Agents &amp; Skills, Runtimes, Knowledge, Security &amp; Governance) — then expand, contract, or drill into any layer on demand.
                </p>
              </div>
            </div>
          ) : viewMode === 'table' ? (
            <ArchitectureMatrixTable
              nodes={tableNodes}
              edges={unclustered.edges}
              selectedNodeId={selectedNodeId}
              onSelectNode={handleNodeClick}
              searchQuery={searchQuery}
            />
          ) : (
            <ArchitectureGraph
              nodes={nodes}
              edges={edges}
              onNodeClick={handleNodeClick}
              onExpandDomain={handleToggleDomainExpand}
              onDrillDomain={handleDrillDomain}
              onToggleCluster={handleToggleCluster}
              onFocusEngine={handleFocusEngine}
              selectedNodeId={selectedNodeId}
              highlightedNodeIds={highlightedGraphElements.nodeIds}
              highlightedEdgeIds={highlightedGraphElements.edgeIds}
              onNodeHover={setHoveredNodeId}
              visibleNodeIds={visibleNodeIds}
              isFullScreen={isFullScreen}
              direction={layoutDirection}
            />
          )}
        </div>

        {/* Interactive Domain, Cluster, Blast-Radius & Lineage Inspector */}
        <DetailsPanel
          node={selectedNode}
          edges={
            selectedNode?.type === 'DomainBox' || selectedNode?.type === 'Cluster'
              ? edges
              : rawEdges
          }
          nodes={
            selectedNode?.type === 'DomainBox' || selectedNode?.type === 'Cluster'
              ? nodes
              : rawNodes
          }
          projectNumber={projectNumber}
          onClose={handleClearSelection}
          onSelectNode={handleJumpToNode}
          onExpandDomain={handleToggleDomainExpand}
          onDrillDomain={handleDrillDomain}
          onToggleCluster={handleToggleCluster}
          onFocusEngine={handleFocusEngine}
          onNavigate={onNavigate}
          onDirectQuery={onDirectQuery}
        />
      </div>
    </PageShell>
  );
};

export default ArchitecturePage;
