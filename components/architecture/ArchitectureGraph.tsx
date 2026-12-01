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

import React, { useMemo, useCallback, useEffect } from 'react';
import ReactFlow, {
  Background,
  Controls,
  MiniMap,
  Node as FlowNode,
  Edge as FlowEdge,
  MarkerType,
  useNodesState,
  useEdgesState,
  ConnectionLineType,
  BackgroundVariant,
  ReactFlowProvider,
  useReactFlow,
  useStore,
} from 'reactflow';
import CustomNode, { ArchitectureNodeData } from './Node';
import { GraphNode, GraphEdge, NodeType } from '../../types';
import {
  ArchitectureDomainKey,
  ClusterNodeData,
  computeHierarchicalLayout,
  DomainBoxData,
  EDGE_RELATION_STYLES,
  LayoutDirection,
} from './architectureUtils';

interface ArchitectureGraphProps {
  nodes: GraphNode[];
  edges: GraphEdge[];
  onNodeClick: (nodeId: string) => void;
  onExpandDomain?: (domainKey: ArchitectureDomainKey) => void;
  onDrillDomain?: (domainKey: ArchitectureDomainKey) => void;
  onToggleCluster?: (clusterId: string) => void;
  onFocusEngine?: (engineId: string) => void;
  selectedNodeId: string | null;
  highlightedNodeIds: Set<string> | null;
  highlightedEdgeIds: Set<string> | null;
  onNodeHover: (nodeId: string | null) => void;
  visibleNodeIds?: Set<string> | null;
  isFullScreen?: boolean;
  direction?: LayoutDirection;
}

const nodeTypes = {
  custom: CustomNode,
};

const MINIMAP_COLORS: Record<NodeType, string> = {
  Project: '#3b82f6',
  Location: '#10b981',
  Collection: '#6b7280',
  DomainBox: '#6366f1',
  Cluster: '#38bdf8',
  IdentityProvider: '#eab308',
  LicensePool: '#22d3ee',
  VanityDomain: '#818cf8',
  DnsZone: '#38bdf8',
  VpcScPerimeter: '#34d399',
  VpcNetwork: '#60a5fa',
  NetworkAttachment: '#22d3ee',
  PscEndpoint: '#0ea5e9',
  CloudArmorPolicy: '#fbbf24',
  AuthzPolicy: '#c084fc',
  Engine: '#8b5cf6',
  Assistant: '#f97316',
  Agent: '#ec4899',
  Skill: '#d946ef',
  RegistrySkill: '#c084fc',
  RegistryMcpServer: '#22d3ee',
  RegistryAgent: '#f472b6',
  RegistryEndpoint: '#818cf8',
  ReasoningEngine: '#ef4444',
  DataStore: '#06b6d4',
  DataConnector: '#0ea5e9',
  Authorization: '#f59e0b',
  CloudRunService: '#14b8a6',
  ModelArmorTemplate: '#a855f7',
  CmekKey: '#10b981',
  AgentGateway: '#3b82f6',
  TelemetrySink: '#6366f1',
  ExternalTarget: '#f43f5e',
};

const ZoomLodBadge: React.FC = () => {
  const zoom = useStore((s) => s.transform[2]);
  const pct = Math.round(zoom * 100);
  const label =
    zoom < 0.48
      ? 'Macro Zoom'
      : zoom < 0.85
      ? 'Standard Zoom'
      : 'Detail Zoom';
  return (
    <div
      data-testid="architecture-zoom-lod"
      className="absolute bottom-3 left-14 z-10 pointer-events-none bg-gray-900/90 border border-gray-700 rounded-md px-2.5 py-1 text-[10px] font-mono text-gray-300 shadow"
    >
      {label} ({pct}%)
    </div>
  );
};

const ArchitectureGraphContent: React.FC<ArchitectureGraphProps> = ({
  nodes,
  edges,
  onNodeClick,
  onExpandDomain,
  onDrillDomain,
  onToggleCluster,
  onFocusEngine,
  selectedNodeId,
  highlightedNodeIds,
  highlightedEdgeIds,
  onNodeHover,
  visibleNodeIds,
  isFullScreen,
  direction = 'LR',
}) => {
  const { fitView } = useReactFlow();

  const { structuralNodes, structuralEdges, structureKey } = useMemo(() => {
    let displayNodes = nodes;
    let displayEdges = edges;

    if (visibleNodeIds) {
      displayNodes = nodes.filter((n) => visibleNodeIds.has(n.id));
      displayEdges = edges.filter(
        (e) => visibleNodeIds.has(e.source) && visibleNodeIds.has(e.target),
      );
    }

    if (displayNodes.length === 0) {
      return { structuralNodes: [], structuralEdges: [], structureKey: '' };
    }

    const inCounts = new Map<string, number>();
    const outCounts = new Map<string, number>();
    displayEdges.forEach((e) => {
      outCounts.set(e.source, (outCounts.get(e.source) || 0) + 1);
      inCounts.set(e.target, (inCounts.get(e.target) || 0) + 1);
    });

    const positioned = computeHierarchicalLayout(
      displayNodes,
      displayEdges,
      direction,
    );

    const calcNodes: FlowNode<ArchitectureNodeData>[] = positioned.map((p) => ({
      id: p.node.id,
      type: 'custom',
      position: { x: p.x, y: p.y },
      data: {
        label: p.node.label,
        type: p.node.type,
        fullId: p.node.id,
        location: p.node.location,
        subtype: p.node.subtype,
        badges: p.node.badges,
        status: p.node.status,
        isDimmed: false,
        direction,
        inCount: inCounts.get(p.node.id) || 0,
        outCount: outCounts.get(p.node.id) || 0,
        domainData:
          p.node.type === 'DomainBox'
            ? (p.node.data as DomainBoxData)
            : undefined,
        clusterData:
          p.node.type === 'Cluster'
            ? (p.node.data as ClusterNodeData)
            : undefined,
        onExpandDomain,
        onDrillDomain,
        onToggleCluster,
        onFocusEngine,
      },
      selected: false,
    }));

    const key = `${direction}|${calcNodes
      .map((n) => n.id)
      .sort()
      .join(',')}`;

    return {
      structuralNodes: calcNodes,
      structuralEdges: displayEdges,
      structureKey: key,
    };
  }, [
    nodes,
    edges,
    visibleNodeIds,
    direction,
    onExpandDomain,
    onDrillDomain,
    onToggleCluster,
    onFocusEngine,
  ]);

  const [rfNodes, setNodes, onNodesChange] =
    useNodesState<ArchitectureNodeData>(structuralNodes);
  const [rfEdges, setEdges, onEdgesChange] = useEdgesState([]);

  useEffect(() => {
    const hasVisibleHighlight = Boolean(
      highlightedNodeIds &&
        highlightedNodeIds.size > 0 &&
        structuralNodes.some((n) => highlightedNodeIds.has(n.id)),
    );
    setNodes(
      structuralNodes.map((n) => ({
        ...n,
        selected: n.id === selectedNodeId,
        data: {
          ...n.data,
          isDimmed: hasVisibleHighlight ? !highlightedNodeIds!.has(n.id) : false,
        },
      })),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [structuralNodes, setNodes]);

  useEffect(() => {
    setNodes((prev) => {
      const hasVisibleHighlight = Boolean(
        highlightedNodeIds &&
          highlightedNodeIds.size > 0 &&
          prev.some((n) => highlightedNodeIds.has(n.id)),
      );
      return prev.map((n) => {
        const nextDimmed = hasVisibleHighlight
          ? !highlightedNodeIds!.has(n.id)
          : false;
        const nextSelected = n.id === selectedNodeId;
        if (n.data.isDimmed === nextDimmed && n.selected === nextSelected) {
          return n;
        }
        return {
          ...n,
          selected: nextSelected,
          data: {
            ...n.data,
            isDimmed: nextDimmed,
          },
        };
      });
    });
  }, [highlightedNodeIds, selectedNodeId, setNodes]);

  useEffect(() => {
    const calcEdges: FlowEdge[] = structuralEdges.map((edge) => {
      const relation = edge.relation || 'contains';
      const relStyle = EDGE_RELATION_STYLES[relation] || EDGE_RELATION_STYLES.contains;
      const isHighlighted = Boolean(
        highlightedEdgeIds && highlightedEdgeIds.has(edge.id),
      );
      const isDimmed = Boolean(highlightedEdgeIds && !isHighlighted);
      const stroke = isHighlighted ? '#60a5fa' : relStyle.stroke;
      const isDomainLink =
        edge.source.startsWith('domain:') || edge.target.startsWith('domain:');
      const showLabel =
        isDomainLink ||
        isHighlighted ||
        relation === 'broken' ||
        relation === 'cross_region' ||
        relation === 'guarded_by';

      return {
        id: edge.id,
        source: edge.source,
        target: edge.target,
        type: 'smoothstep',
        animated: isHighlighted || relation === 'broken' || relation === 'cross_region',
        label: showLabel ? edge.label || relStyle.label : undefined,
        labelStyle: {
          fill: isHighlighted ? '#e2e8f0' : '#cbd5e1',
          fontSize: 10,
          fontWeight: 600,
        },
        labelBgStyle: {
          fill: '#0f172a',
          fillOpacity: 0.9,
        },
        labelBgPadding: [4, 2] as [number, number],
        labelBgBorderRadius: 4,
        style: {
          stroke,
          strokeWidth: isHighlighted ? 2.8 : 1.8,
          strokeDasharray: relStyle.dashed ? '6 4' : undefined,
          opacity: isDimmed ? 0.15 : 0.92,
        },
        markerEnd: {
          type: MarkerType.ArrowClosed,
          color: stroke,
        },
      };
    });
    setEdges(calcEdges);
  }, [structuralEdges, highlightedEdgeIds, setEdges]);

  useEffect(() => {
    if (!structureKey) return;
    const t = setTimeout(() => {
      window.requestAnimationFrame(() => {
        fitView({ padding: 0.18, duration: 420, maxZoom: 1.0 });
      });
    }, 120);
    return () => clearTimeout(t);
  }, [fitView, structureKey, isFullScreen]);

  const handleNodeClick = useCallback(
    (_: React.MouseEvent, node: FlowNode) => {
      onNodeClick(node.id);
    },
    [onNodeClick],
  );

  const handleNodeDoubleClick = useCallback(
    (_: React.MouseEvent, node: FlowNode<ArchitectureNodeData>) => {
      if (node.data.type === 'DomainBox' && node.data.domainData && onDrillDomain) {
        onDrillDomain(node.data.domainData.domainKey);
      } else if (node.data.type === 'Cluster' && node.data.clusterData && onToggleCluster) {
        onToggleCluster(node.data.clusterData.clusterId);
      } else if (node.data.type === 'Engine' && onFocusEngine) {
        onFocusEngine(node.id);
      }
    },
    [onDrillDomain, onToggleCluster, onFocusEngine],
  );

  return (
    <div className="w-full h-full bg-gray-950/90 rounded-lg overflow-hidden border border-gray-800 relative">
      <style>{`
        .gem-arch-flow .react-flow__controls-button {
          background-color: #1f2937 !important;
          border-bottom-color: #374151 !important;
          color: #d1d5db !important;
          fill: #d1d5db !important;
        }
        .gem-arch-flow .react-flow__controls-button:hover {
          background-color: #374151 !important;
          color: #ffffff !important;
          fill: #ffffff !important;
        }
        .gem-arch-flow .react-flow__minimap {
          background-color: #111827 !important;
        }
      `}</style>
      <ReactFlow
        className="gem-arch-flow"
        nodes={rfNodes}
        edges={rfEdges}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onNodeClick={handleNodeClick}
        onNodeDoubleClick={handleNodeDoubleClick}
        onNodeMouseEnter={(_, node) => onNodeHover(node.id)}
        onNodeMouseLeave={() => onNodeHover(null)}
        nodeTypes={nodeTypes}
        connectionLineType={ConnectionLineType.SmoothStep}
        proOptions={{ hideAttribution: true }}
        fitView
        minZoom={0.15}
        maxZoom={1.6}
      >
        <Background color="#1f2937" gap={24} variant={BackgroundVariant.Dots} />
        <Controls
          showInteractive={false}
          className="!bg-gray-800 !border !border-gray-700 !rounded-lg !overflow-hidden !shadow-lg"
        />
        <ZoomLodBadge />
        <MiniMap
          maskColor="rgba(3, 7, 18, 0.72)"
          nodeColor={(n) => {
            const type = (n.data as ArchitectureNodeData | undefined)?.type;
            return type ? MINIMAP_COLORS[type] || '#4b5563' : '#4b5563';
          }}
          className="!bg-gray-900 !border !border-gray-700 !rounded-lg !shadow-lg"
        />
      </ReactFlow>
    </div>
  );
};

const ArchitectureGraph: React.FC<ArchitectureGraphProps> = (props) => (
  <ReactFlowProvider>
    <ArchitectureGraphContent {...props} />
  </ReactFlowProvider>
);

export default ArchitectureGraph;
