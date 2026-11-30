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

import {
  ArchitectureFinding,
  ArchitectureScanWarning,
  Assistant,
  GraphEdge,
  GraphEdgeRelation,
  GraphNode,
  NodeType,
} from '../../types';

export type LayoutDirection = 'LR' | 'TB';
export type ArchitectureDensityMode = 'overview' | 'full';

export type ArchitectureDomainKey =
  | 'ingress'
  | 'apps'
  | 'agents'
  | 'runtimes'
  | 'networking'
  | 'knowledge'
  | 'security'
  | 'issues';

export type ExplodableCategory =
  | 'ingress'
  | 'agents'
  | 'skills'
  | 'runtimes'
  | 'security'
  | 'knowledge'
  | 'unattached';

export interface DomainStatRow {
  label: string;
  count: number;
  tone?: 'default' | 'warning' | 'error' | 'success';
}

export interface DomainBoxData {
  domainKey: ArchitectureDomainKey;
  title: string;
  subtitle: string;
  totalCount: number;
  warningCount: number;
  stats: DomainStatRow[];
  members: GraphNode[];
  isTwoStageExpand: boolean;
}

export interface ClusterNodeData {
  clusterId: string;
  category: ExplodableCategory;
  domainKey?: ArchitectureDomainKey;
  memberCount: number;
  members: GraphNode[];
  breakdown: string;
  ownerEngineId?: string;
}

export interface LayeredGraphOptions {
  mode: ArchitectureDensityMode;
  expandedDomains: Set<ArchitectureDomainKey>;
  expandedClusterIds: Set<string>;
  drilledDomain: ArchitectureDomainKey | null;
  focusedEngineId: string | null;
  showScaffolding: boolean;
}

/** Backwards-compatible options alias for existing unit tests */
export interface ClusteredGraphOptions {
  mode: ArchitectureDensityMode;
  expandedClusterIds: Set<string>;
  explodedCategories: Set<ExplodableCategory>;
  focusedEngineId: string | null;
  showScaffolding: boolean;
}

export const DOMAIN_META: Record<
  ArchitectureDomainKey,
  { title: string; subtitle: string; order: number; rank: number }
> = {
  ingress: {
    title: 'Ingress & Access',
    subtitle: 'Identity, Licenses, Domains & DNS',
    order: 0,
    rank: 2,
  },
  apps: {
    title: 'Apps & Engines',
    subtitle: 'Gemini Enterprise Workspaces',
    order: 1,
    rank: 3,
  },
  agents: {
    title: 'Agents & Skills',
    subtitle: 'ADK, A2A, No-Code & Registry',
    order: 2,
    rank: 5,
  },
  runtimes: {
    title: 'Runtimes & Compute',
    subtitle: 'Vertex Agent Engines & Cloud Run',
    order: 3,
    rank: 6,
  },
  networking: {
    title: 'Networking & Perimeter',
    subtitle: 'VPC-SC, VPC, PSC-I, Gateways & WAF',
    order: 4,
    rank: 7,
  },
  knowledge: {
    title: 'Knowledge & Connectors',
    subtitle: 'Data Stores, 3P Connectors & MCP',
    order: 5,
    rank: 7,
  },
  security: {
    title: 'Security & Observability',
    subtitle: 'Model Armor, OAuth, CMEK & Sinks',
    order: 6,
    rank: 6,
  },
  issues: {
    title: 'External & Unattached',
    subtitle: 'Unresolved Refs & Orphan Pool',
    order: 7,
    rank: 8,
  },
};

export const SCAFFOLDING_NODE_TYPES = new Set<NodeType>([
  'Project',
  'Location',
  'Collection',
]);

export const NODE_TYPE_RANK: Record<NodeType, number> = {
  Project: 0,
  Location: 1,
  Collection: 2,
  DomainBox: 3,
  VpcScPerimeter: 1,
  VanityDomain: 2,
  DnsZone: 2,
  CloudArmorPolicy: 2,
  IdentityProvider: 2,
  LicensePool: 2,
  Engine: 3,
  Assistant: 4,
  Agent: 5,
  Skill: 5,
  Cluster: 5,
  ReasoningEngine: 6,
  CloudRunService: 6,
  ModelArmorTemplate: 6,
  Authorization: 6,
  CmekKey: 6,
  AgentGateway: 6,
  AuthzPolicy: 6,
  TelemetrySink: 6,
  RegistrySkill: 6,
  RegistryAgent: 6,
  RegistryMcpServer: 7,
  RegistryEndpoint: 7,
  NetworkAttachment: 7,
  PscEndpoint: 7,
  VpcNetwork: 8,
  DataConnector: 7,
  DataStore: 7,
  ExternalTarget: 7,
};

export const EDGE_RELATION_STYLES: Record<
  GraphEdgeRelation,
  { stroke: string; label: string; dashed?: boolean }
> = {
  contains: { stroke: '#64748b', label: 'contains' },
  invokes: { stroke: '#3b82f6', label: 'invokes' },
  grounded_by: { stroke: '#10b981', label: 'grounded by' },
  authenticates: { stroke: '#f59e0b', label: 'authenticates', dashed: true },
  guarded_by: { stroke: '#a855f7', label: 'guarded by', dashed: true },
  uses_skill: { stroke: '#ec4899', label: 'uses skill', dashed: true },
  entitled_by: { stroke: '#06b6d4', label: 'licensed by', dashed: true },
  logs_to: { stroke: '#6366f1', label: 'logs to', dashed: true },
  cross_region: { stroke: '#f97316', label: 'cross-region', dashed: true },
  broken: { stroke: '#ef4444', label: 'unresolved', dashed: true },
};

export interface PositionedNode {
  node: GraphNode;
  x: number;
  y: number;
  rank: number;
}

const NODE_WIDTH = 284;
const NODE_HEIGHT = 148;
const MAX_DIRECT_EXPAND_ITEMS = 16;

export function extractLocationFromId(id?: string): string | undefined {
  if (!id) return undefined;
  const match = id.match(/\/locations\/([^/]+)/);
  return match?.[1];
}

export function isCrossRegionResidencyDrift(
  discoveryLocation?: string,
  runtimeLocation?: string,
): boolean {
  if (!discoveryLocation || !runtimeLocation) return false;
  const src = discoveryLocation.toLowerCase();
  const dst = runtimeLocation.toLowerCase();
  if (src === 'global' || dst === 'global' || src === dst) return false;

  if (src === 'us') return !dst.startsWith('us-');
  if (src === 'eu') return !dst.startsWith('europe-');
  if (src === 'ca') return !dst.startsWith('northamerica-northeast');
  if (src === 'br') return !dst.startsWith('southamerica-east');
  if (src === 'sg') return dst !== 'asia-southeast1';
  return src !== dst;
}

function getEffectiveRank(node: GraphNode): number {
  if (node.type === 'DomainBox') {
    const data = node.data as DomainBoxData | undefined;
    return data ? DOMAIN_META[data.domainKey].rank : 3;
  }
  if (node.type === 'Cluster') {
    const data = node.data as ClusterNodeData | undefined;
    if (data?.domainKey) return DOMAIN_META[data.domainKey].rank;
    switch (data?.category) {
      case 'ingress':
        return 2;
      case 'agents':
      case 'skills':
        return 5;
      case 'runtimes':
      case 'security':
        return 6;
      case 'knowledge':
        return 7;
      case 'unattached':
        return 8;
      default:
        return 5;
    }
  }
  return NODE_TYPE_RANK[node.type] ?? 5;
}

function summarizeSubtypes(members: GraphNode[]): string {
  const counts = new Map<string, number>();
  members.forEach((m) => {
    const key = m.subtype || m.type;
    counts.set(key, (counts.get(key) || 0) + 1);
  });
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([k, count]) => `${count} ${k}`)
    .join(' · ');
}

function computeGroupStatus(
  members: GraphNode[],
): 'healthy' | 'warning' | 'error' | 'orphan' {
  if (members.some((m) => m.status === 'error')) return 'error';
  if (members.some((m) => m.status === 'warning' || m.type === 'ExternalTarget')) {
    return 'warning';
  }
  return 'healthy';
}

const RELATION_PRIORITY: Record<GraphEdgeRelation, number> = {
  broken: 10,
  cross_region: 9,
  guarded_by: 8,
  invokes: 7,
  authenticates: 6,
  grounded_by: 5,
  uses_skill: 4,
  logs_to: 3,
  entitled_by: 2,
  contains: 1,
};

function foldOneToOneAssistants(
  nodes: GraphNode[],
  edges: GraphEdge[],
): { nodes: GraphNode[]; edges: GraphEdge[] } {
  const clonedNodes = nodes.map((n) => ({
    ...n,
    badges: n.badges ? [...n.badges] : undefined,
  }));
  const nodeMap = new Map(clonedNodes.map((n) => [n.id, n]));
  const assistantsByEngine = new Map<string, string[]>();

  edges.forEach((e) => {
    const src = nodeMap.get(e.source);
    const dst = nodeMap.get(e.target);
    if (src?.type === 'Engine' && dst?.type === 'Assistant') {
      if (!assistantsByEngine.has(src.id)) assistantsByEngine.set(src.id, []);
      assistantsByEngine.get(src.id)!.push(dst.id);
    }
  });

  const foldedAssistantToEngine = new Map<string, string>();
  assistantsByEngine.forEach((astIds, engId) => {
    if (astIds.length === 1) {
      const astId = astIds[0];
      const eng = nodeMap.get(engId);
      const ast = nodeMap.get(astId);
      if (eng && ast) {
        foldedAssistantToEngine.set(astId, engId);
        const mergedBadges = new Set(eng.badges || []);
        (ast.badges || []).forEach((b) => mergedBadges.add(b));
        eng.badges = Array.from(mergedBadges);
        if (ast.status === 'warning' && (!eng.status || eng.status === 'healthy')) {
          eng.status = 'warning';
        }
      }
    }
  });

  if (foldedAssistantToEngine.size === 0) {
    return { nodes: clonedNodes, edges: edges.map((e) => ({ ...e })) };
  }

  const keptNodes = clonedNodes.filter((n) => !foldedAssistantToEngine.has(n.id));
  const remappedEdges: GraphEdge[] = [];
  const seenEdgeIds = new Set<string>();

  edges.forEach((e) => {
    const nextSource = foldedAssistantToEngine.get(e.source) || e.source;
    const nextTarget = foldedAssistantToEngine.get(e.target) || e.target;
    if (nextSource === nextTarget) return;
    const nextId = `${nextSource}__to__${nextTarget}`;
    if (seenEdgeIds.has(nextId)) return;
    seenEdgeIds.add(nextId);
    remappedEdges.push({ ...e, id: nextId, source: nextSource, target: nextTarget });
  });

  return { nodes: keptNodes, edges: remappedEdges };
}

function classifyNodeDomain(
  node: GraphNode,
  reachableFromOps: Set<string>,
): ArchitectureDomainKey | null {
  if (SCAFFOLDING_NODE_TYPES.has(node.type)) return null;
  if (node.type === 'ExternalTarget') return 'issues';
  const rec = node.data as Record<string, unknown> | undefined;
  if (rec?.error) return 'issues';

  const ORPHAN_TYPES = new Set<NodeType>([
    'ReasoningEngine',
    'CloudRunService',
    'DataStore',
    'DataConnector',
    'Authorization',
    'RegistrySkill',
    'LicensePool',
    'TelemetrySink',
  ]);
  if (ORPHAN_TYPES.has(node.type) && !reachableFromOps.has(node.id)) {
    return 'issues';
  }

  switch (node.type) {
    case 'IdentityProvider':
    case 'LicensePool':
    case 'VanityDomain':
    case 'DnsZone':
      return 'ingress';
    case 'Engine':
    case 'Assistant':
      return 'apps';
    case 'Agent':
    case 'Skill':
    case 'RegistrySkill':
    case 'RegistryAgent':
      return 'agents';
    case 'ReasoningEngine':
    case 'CloudRunService':
      return 'runtimes';
    case 'VpcScPerimeter':
    case 'VpcNetwork':
    case 'NetworkAttachment':
    case 'PscEndpoint':
    case 'AgentGateway':
    case 'AuthzPolicy':
    case 'CloudArmorPolicy':
      return 'networking';
    case 'DataStore':
    case 'DataConnector':
    case 'RegistryMcpServer':
    case 'RegistryEndpoint':
      return 'knowledge';
    case 'ModelArmorTemplate':
    case 'Authorization':
    case 'CmekKey':
    case 'TelemetrySink':
      return 'security';
    default:
      return 'issues';
  }
}

function buildDomainStats(
  domainKey: ArchitectureDomainKey,
  members: GraphNode[],
): DomainStatRow[] {
  const countBy = (predicate: (n: GraphNode) => boolean) =>
    members.filter(predicate).length;

  const rows: DomainStatRow[] = [];
  switch (domainKey) {
    case 'ingress': {
      const idps = countBy((n) => n.type === 'IdentityProvider');
      const licenses = countBy((n) => n.type === 'LicensePool');
      const domains = countBy((n) => n.type === 'VanityDomain');
      const dns = countBy((n) => n.type === 'DnsZone');
      if (idps) rows.push({ label: 'Identity Providers', count: idps });
      if (licenses) rows.push({ label: 'License Pools', count: licenses });
      if (domains) rows.push({ label: 'Vanity Domains', count: domains });
      if (dns) rows.push({ label: 'Cloud DNS Zones', count: dns });
      break;
    }
    case 'apps': {
      const engines = countBy((n) => n.type === 'Engine');
      const unprotected = countBy((n) => Boolean(n.badges?.includes('Unprotected')));
      const cmek = countBy((n) => Boolean(n.badges?.includes('CMEK')));
      const regions = new Set(members.map((m) => m.location).filter(Boolean)).size;
      if (engines) rows.push({ label: 'Engines / Apps', count: engines });
      if (regions) rows.push({ label: 'Active Regions', count: regions });
      if (cmek) rows.push({ label: 'CMEK Encrypted', count: cmek, tone: 'success' });
      if (unprotected) {
        rows.push({ label: 'No Model Armor', count: unprotected, tone: 'warning' });
      }
      break;
    }
    case 'agents': {
      const agents = countBy((n) => n.type === 'Agent');
      const skills = countBy((n) => n.type === 'Skill');
      const regItems = countBy(
        (n) => n.type === 'RegistrySkill' || n.type === 'RegistryAgent',
      );
      const adk = countBy((n) => n.type === 'Agent' && n.subtype === 'ADK');
      const a2a = countBy((n) => n.type === 'Agent' && n.subtype === 'A2A');
      if (agents) rows.push({ label: 'Agents', count: agents });
      if (skills) rows.push({ label: 'App Skills', count: skills });
      if (regItems) rows.push({ label: 'Agent Registry', count: regItems });
      if (adk && a2a) {
        rows.push({ label: `${adk} ADK · ${a2a} A2A`, count: adk + a2a });
      }
      break;
    }
    case 'runtimes': {
      const re = countBy((n) => n.type === 'ReasoningEngine');
      const cr = countBy((n) => n.type === 'CloudRunService');
      const pscI = countBy((n) => Boolean(n.badges?.includes('PSC-I')));
      const pubCr = countBy(
        (n) => n.type === 'CloudRunService' && Boolean(n.badges?.includes('Public Ingress')),
      );
      if (re) rows.push({ label: 'Vertex Agent Engines', count: re });
      if (cr) rows.push({ label: 'Cloud Run Services', count: cr });
      if (pscI) rows.push({ label: 'PSC-I Attached', count: pscI, tone: 'success' });
      if (pubCr) rows.push({ label: 'Public Cloud Run', count: pubCr, tone: 'warning' });
      break;
    }
    case 'networking': {
      const vpcSc = countBy((n) => n.type === 'VpcScPerimeter');
      const vpcs = countBy((n) => n.type === 'VpcNetwork');
      const psc = countBy(
        (n) => n.type === 'NetworkAttachment' || n.type === 'PscEndpoint',
      );
      const gwAndPolicy = countBy(
        (n) =>
          n.type === 'AgentGateway' ||
          n.type === 'AuthzPolicy' ||
          n.type === 'CloudArmorPolicy',
      );
      if (vpcSc) rows.push({ label: 'VPC-SC Perimeters', count: vpcSc, tone: 'success' });
      if (vpcs) rows.push({ label: 'VPC Networks', count: vpcs });
      if (psc) rows.push({ label: 'PSC-I & Endpoints', count: psc });
      if (gwAndPolicy) rows.push({ label: 'Gateways & Policies', count: gwAndPolicy });
      break;
    }
    case 'knowledge': {
      const ds = countBy((n) => n.type === 'DataStore');
      const conn = countBy((n) => n.type === 'DataConnector');
      const mcp = countBy(
        (n) => n.type === 'RegistryMcpServer' || n.type === 'RegistryEndpoint',
      );
      if (ds) rows.push({ label: 'Data Stores', count: ds });
      if (conn) rows.push({ label: '3P Connectors', count: conn });
      if (mcp) rows.push({ label: 'Registry MCP / Endpoints', count: mcp });
      break;
    }
    case 'security': {
      const ma = countBy((n) => n.type === 'ModelArmorTemplate');
      const auth = countBy((n) => n.type === 'Authorization');
      const cmek = countBy((n) => n.type === 'CmekKey');
      const sinks = countBy((n) => n.type === 'TelemetrySink');
      if (ma) rows.push({ label: 'Model Armor', count: ma, tone: 'success' });
      if (auth) rows.push({ label: 'OAuth Authorizations', count: auth });
      if (cmek) rows.push({ label: 'CMEK Keys', count: cmek });
      if (sinks) rows.push({ label: 'Telemetry Sinks', count: sinks });
      break;
    }
    case 'issues': {
      const ext = countBy(
        (n) =>
          n.type === 'ExternalTarget' ||
          Boolean((n.data as Record<string, unknown> | undefined)?.error),
      );
      const orphans = members.length - ext;
      if (ext) rows.push({ label: 'Unresolved / External', count: ext, tone: 'error' });
      if (orphans > 0) rows.push({ label: 'Unattached Resources', count: orphans, tone: 'warning' });
      break;
    }
  }
  return rows.slice(0, 4);
}

function domainToCategory(domainKey: ArchitectureDomainKey): ExplodableCategory {
  switch (domainKey) {
    case 'ingress':
      return 'ingress';
    case 'agents':
      return 'agents';
    case 'runtimes':
      return 'runtimes';
    case 'knowledge':
      return 'knowledge';
    case 'security':
      return 'security';
    case 'issues':
      return 'unattached';
    default:
      return 'agents';
  }
}

/**
 * Splits a large expanded domain (>16 nodes) into tidy Tier-2 sub-cluster boxes
 * (e.g. Apps by Region, Agents by Parent App or Subtype, Runtimes by Region,
 * Knowledge by Connector vs DataStore, Issues by Unresolved vs Resource Type)
 * so expanding a 600-agent domain NEVER explodes into an unreadable 600-box hairball.
 */
function buildDomainSubClusters(
  domainKey: ArchitectureDomainKey,
  members: GraphNode[],
  allNodesById: Map<string, GraphNode>,
  inboundByNode: Map<string, GraphEdge[]>,
): Array<{ clusterId: string; label: string; members: GraphNode[] }> {
  const buckets = new Map<string, { label: string; members: GraphNode[] }>();
  const pushToBucket = (key: string, label: string, node: GraphNode) => {
    if (!buckets.has(key)) buckets.set(key, { label, members: [] });
    buckets.get(key)!.members.push(node);
  };

  for (const m of members) {
    if (domainKey === 'apps') {
      const reg = m.location || 'global';
      pushToBucket(`region:${reg}`, `Apps in ${reg}`, m);
    } else if (domainKey === 'agents') {
      // Group Agents/Skills by their parent Engine (if attached), otherwise by subtype
      const parentEdge = (inboundByNode.get(m.id) || []).find((e) => {
        const p = allNodesById.get(e.source);
        return p && (p.type === 'Engine' || p.type === 'Assistant');
      });
      if (parentEdge) {
        const parent = allNodesById.get(parentEdge.source)!;
        const kind = m.type === 'Skill' ? 'Skills' : 'Agents';
        pushToBucket(
          `${parent.id}:${kind}`,
          `${parent.label} · ${kind}`,
          m,
        );
      } else {
        const sub = m.type === 'Skill' ? 'Skills' : m.subtype || 'Agents';
        pushToBucket(`sub:${sub}`, `${sub}`, m);
      }
    } else if (domainKey === 'runtimes') {
      const reg = m.location || 'us-central1';
      const kind = m.type === 'CloudRunService' ? 'Cloud Run' : 'Vertex Engines';
      pushToBucket(`${kind}:${reg}`, `${kind} (${reg})`, m);
    } else if (domainKey === 'networking') {
      const kind =
        m.type === 'VpcScPerimeter'
          ? 'VPC-SC Perimeters'
          : m.type === 'VpcNetwork'
          ? 'VPC Networks'
          : m.type === 'NetworkAttachment'
          ? 'PSC-I Attachments'
          : m.type === 'PscEndpoint'
          ? 'PSC & LB Endpoints'
          : m.type === 'AgentGateway'
          ? 'Agent Gateways'
          : m.type === 'AuthzPolicy'
          ? 'AuthzPolicies'
          : 'Cloud Armor WAF';
      pushToBucket(`net:${kind}`, kind, m);
    } else if (domainKey === 'knowledge') {
      const reg = m.location || 'global';
      const kind =
        m.type === 'DataConnector'
          ? 'Connectors'
          : m.type === 'RegistryMcpServer' || m.type === 'RegistryEndpoint'
          ? 'Agent Registry MCP'
          : 'Data Stores';
      pushToBucket(`${kind}:${reg}`, `${kind} (${reg})`, m);
    } else if (domainKey === 'security') {
      const kind =
        m.type === 'ModelArmorTemplate'
          ? 'Model Armor'
          : m.type === 'Authorization'
          ? 'OAuth Authorizations'
          : m.type === 'CmekKey'
          ? 'CMEK Keys'
          : 'Telemetry Sinks';
      pushToBucket(`sec:${kind}`, kind, m);
    } else if (domainKey === 'issues') {
      const isBroken =
        m.type === 'ExternalTarget' ||
        Boolean((m.data as Record<string, unknown> | undefined)?.error);
      if (isBroken) {
        pushToBucket('broken', 'Unresolved / External Refs', m);
      } else {
        pushToBucket(`orphan:${m.type}`, `Unattached ${m.type}s`, m);
      }
    } else {
      pushToBucket(`type:${m.type}`, `${m.type}s`, m);
    }
  }

  return Array.from(buckets.entries())
    .sort((a, b) => b[1].members.length - a[1].members.length)
    .map(([key, val]) => ({
      clusterId: `subcluster:${domainKey}:${key}`,
      label: `${val.label} (${val.members.length})`,
      members: val.members,
    }));
}

/**
 * C4-Style Progressive Architecture Graph Engine:
 * - Level 1 (Default `overview`): Always renders 4–7 big, crisp, 100%-readable High-Level Domain Boxes
 *   (`Ingress & Access`, `Apps & Engines`, `Agents & Skills`, `Runtimes & Compute`,
 *    `Knowledge & Connectors`, `Security & Observability`, `External & Unattached`).
 * - Selective Expand / Contract: Expand ANY domain box independently. Small domains (<=16) expand
 *   directly into individual cards; massive domains (>16, e.g. 639 Agents) expand into clean Tier-2
 *   sub-cluster boxes first so the diagram never turns into an unusable 600-box hairball.
 * - Drill-In (`drilledDomain` or `focusedEngineId`): Focus cleanly on a single domain or single App
 *   with breadcrumb navigation back to the high-level landscape.
 */
export function buildLayeredArchitectureGraph(
  rawNodes: GraphNode[],
  rawEdges: GraphEdge[],
  options: LayeredGraphOptions,
): {
  nodes: GraphNode[];
  edges: GraphEdge[];
  availableDomains: ArchitectureDomainKey[];
  isHighLevelLandscape: boolean;
} {
  const {
    mode,
    expandedDomains,
    expandedClusterIds,
    drilledDomain,
    focusedEngineId,
    showScaffolding,
  } = options;

  let working = filterScaffoldingNodes(rawNodes, rawEdges, showScaffolding);
  if (working.nodes.length === 0 && rawNodes.length > 0) {
    working = { nodes: [...rawNodes], edges: [...rawEdges] };
  }

  // Single-App Focus mode: isolate one Engine + upstream Ingress + downstream dependencies
  if (focusedEngineId && working.nodes.some((n) => n.id === focusedEngineId)) {
    const folded = mode === 'overview' ? foldOneToOneAssistants(working.nodes, working.edges) : working;
    const bySource = new Map<string, GraphEdge[]>();
    const byTarget = new Map<string, GraphEdge[]>();
    folded.edges.forEach((e) => {
      if (!bySource.has(e.source)) bySource.set(e.source, []);
      bySource.get(e.source)!.push(e);
      if (!byTarget.has(e.target)) byTarget.set(e.target, []);
      byTarget.get(e.target)!.push(e);
    });

    const keep = new Set<string>([focusedEngineId]);
    const qDown = [focusedEngineId];
    while (qDown.length > 0) {
      const curr = qDown.shift()!;
      for (const e of bySource.get(curr) || []) {
        if (!keep.has(e.target)) {
          keep.add(e.target);
          qDown.push(e.target);
        }
      }
    }
    for (const e of byTarget.get(focusedEngineId) || []) {
      keep.add(e.source);
    }

    const appNodes = folded.nodes.filter((n) => keep.has(n.id));
    const appEdges = folded.edges.filter((e) => keep.has(e.source) && keep.has(e.target));

    // Even inside a single App, cluster huge Agent/Skill/Knowledge lists (>8) unless expanded
    if (mode === 'overview' && appNodes.length > 14) {
      const clustered = buildClusteredArchitectureGraph(appNodes, appEdges, {
        mode: 'overview',
        expandedClusterIds,
        explodedCategories: new Set(),
        focusedEngineId: null,
        showScaffolding: false,
      });
      return {
        nodes: clustered.nodes,
        edges: clustered.edges,
        availableDomains: [],
        isHighLevelLandscape: false,
      };
    }

    return {
      nodes: appNodes,
      edges: appEdges,
      availableDomains: [],
      isHighLevelLandscape: false,
    };
  }

  // Full Detail mode: show all operational nodes directly
  if (mode === 'full') {
    return {
      nodes: working.nodes,
      edges: working.edges,
      availableDomains: [],
      isHighLevelLandscape: false,
    };
  }

  // Fold 1:1 Default Assistants onto their Engine cards
  const folded = foldOneToOneAssistants(working.nodes, working.edges);
  const activeNodeMap = new Map(folded.nodes.map((n) => [n.id, n]));
  const inboundByNode = new Map<string, GraphEdge[]>();
  const outboundByNode = new Map<string, GraphEdge[]>();
  folded.nodes.forEach((n) => {
    inboundByNode.set(n.id, []);
    outboundByNode.set(n.id, []);
  });
  folded.edges.forEach((e) => {
    outboundByNode.get(e.source)?.push(e);
    inboundByNode.get(e.target)?.push(e);
  });

  // Compute reachability from operational apps/agents/skills to identify unattached orphans
  const OPERATIONAL_ROOT_TYPES = new Set<NodeType>([
    'Engine',
    'Assistant',
    'Agent',
    'Skill',
  ]);
  const reachableFromOps = new Set<string>();
  const opsQueue = folded.nodes
    .filter((n) => OPERATIONAL_ROOT_TYPES.has(n.type))
    .map((n) => n.id);
  opsQueue.forEach((id) => reachableFromOps.add(id));
  while (opsQueue.length > 0) {
    const curr = opsQueue.shift()!;
    for (const e of outboundByNode.get(curr) || []) {
      if (!reachableFromOps.has(e.target)) {
        reachableFromOps.add(e.target);
        opsQueue.push(e.target);
      }
    }
    for (const e of inboundByNode.get(curr) || []) {
      const parent = activeNodeMap.get(e.source);
      if (
        parent &&
        (parent.type === 'IdentityProvider' ||
          parent.type === 'LicensePool' ||
          parent.type === 'VanityDomain')
      ) {
        reachableFromOps.add(e.source);
      }
    }
  }

  // Bucket every operational node into its High-Level Architecture Domain
  const domainMembers = new Map<ArchitectureDomainKey, GraphNode[]>();
  const nodeToDomain = new Map<string, ArchitectureDomainKey>();

  for (const node of folded.nodes) {
    const dom = classifyNodeDomain(node, reachableFromOps);
    if (!dom) continue;
    if (!domainMembers.has(dom)) domainMembers.set(dom, []);
    domainMembers.get(dom)!.push(node);
    nodeToDomain.set(node.id, dom);
  }

  const availableDomains = Array.from(domainMembers.keys()).sort(
    (a, b) => DOMAIN_META[a].order - DOMAIN_META[b].order,
  );

  // Determine which domains are visible (all in Landscape, or drilledDomain + connected neighbors when Drilled In)
  const visibleDomains = new Set<ArchitectureDomainKey>(availableDomains);
  if (drilledDomain && domainMembers.has(drilledDomain)) {
    visibleDomains.clear();
    visibleDomains.add(drilledDomain);
    // Keep directly connected neighbor domains as compact context boxes
    folded.edges.forEach((e) => {
      const srcDom = nodeToDomain.get(e.source);
      const dstDom = nodeToDomain.get(e.target);
      if (srcDom === drilledDomain && dstDom) visibleDomains.add(dstDom);
      if (dstDom === drilledDomain && srcDom) visibleDomains.add(srcDom);
    });
  }

  const outputNodes: GraphNode[] = [];
  const memberRemap = new Map<string, string>();

  for (const domKey of availableDomains) {
    if (!visibleDomains.has(domKey)) continue;
    const members = domainMembers.get(domKey) || [];
    if (members.length === 0) continue;

    const isExpanded = expandedDomains.has(domKey) || drilledDomain === domKey;
    const meta = DOMAIN_META[domKey];

    if (!isExpanded) {
      const domNodeId = `domain:${domKey}`;
      const stats = buildDomainStats(domKey, members);
      const warningCount = members.filter(
        (m) =>
          m.status === 'warning' ||
          m.status === 'error' ||
          m.type === 'ExternalTarget' ||
          Boolean(m.badges?.includes('Unprotected')),
      ).length;
      const boxData: DomainBoxData = {
        domainKey: domKey,
        title: meta.title,
        subtitle: meta.subtitle,
        totalCount: members.length,
        warningCount,
        stats,
        members,
        isTwoStageExpand: members.length > MAX_DIRECT_EXPAND_ITEMS,
      };
      members.forEach((m) => memberRemap.set(m.id, domNodeId));
      outputNodes.push({
        id: domNodeId,
        type: 'DomainBox',
        label: meta.title,
        subtype: meta.subtitle,
        status: computeGroupStatus(members),
        data: boxData,
      });
      continue;
    }

    // Domain IS expanded or drilled into:
    // Small domains (<=16 items) expand directly to individual cards.
    // Large domains (>16 items, e.g., 21 Apps or 639 Agents) expand into clean Tier-2 Sub-Clusters first,
    // and each Sub-Cluster can be expanded individually!
    if (members.length <= MAX_DIRECT_EXPAND_ITEMS) {
      members.forEach((m) => {
        outputNodes.push(m);
        memberRemap.set(m.id, m.id);
      });
    } else {
      const subClusters = buildDomainSubClusters(
        domKey,
        members,
        activeNodeMap,
        inboundByNode,
      );
      for (const sc of subClusters) {
        const subExpanded =
          expandedClusterIds.has(sc.clusterId) || sc.members.length === 1;
        if (subExpanded) {
          sc.members.forEach((m) => {
            outputNodes.push(m);
            memberRemap.set(m.id, m.id);
          });
        } else {
          const breakdown = summarizeSubtypes(sc.members);
          const cData: ClusterNodeData = {
            clusterId: sc.clusterId,
            category: domainToCategory(domKey),
            domainKey: domKey,
            memberCount: sc.members.length,
            members: sc.members,
            breakdown,
          };
          sc.members.forEach((m) => memberRemap.set(m.id, sc.clusterId));
          outputNodes.push({
            id: sc.clusterId,
            type: 'Cluster',
            label: sc.label,
            subtype: breakdown,
            status: computeGroupStatus(sc.members),
            badges: [`+ Explode (${sc.members.length})`],
            data: cData,
          });
        }
      }
    }
  }

  // Aggregate edges between the output nodes with live link counts!
  const edgeBuckets = new Map<
    string,
    { source: string; target: string; relation: GraphEdgeRelation; count: number }
  >();
  folded.edges.forEach((e) => {
    const src = memberRemap.get(e.source);
    const dst = memberRemap.get(e.target);
    if (!src || !dst || src === dst) return;
    const key = `${src}__to__${dst}`;
    const rel = e.relation || 'contains';
    const existing = edgeBuckets.get(key);
    if (!existing) {
      edgeBuckets.set(key, { source: src, target: dst, relation: rel, count: 1 });
    } else {
      existing.count++;
      if ((RELATION_PRIORITY[rel] || 0) > (RELATION_PRIORITY[existing.relation] || 0)) {
        existing.relation = rel;
      }
    }
  });

  const outputEdges: GraphEdge[] = Array.from(edgeBuckets.entries()).map(([id, b]) => {
    const baseLabel = EDGE_RELATION_STYLES[b.relation]?.label || 'links';
    return {
      id,
      source: b.source,
      target: b.target,
      relation: b.relation,
      label: b.count > 1 ? `${b.count} ${baseLabel}` : baseLabel,
    };
  });

  const isHighLevelLandscape =
    outputNodes.length > 0 && outputNodes.every((n) => n.type === 'DomainBox');

  return {
    nodes: outputNodes,
    edges: outputEdges,
    availableDomains,
    isHighLevelLandscape,
  };
}

/**
 * Legacy / Single-App sub-clustering helper (also retained for existing unit tests).
 */
export function buildClusteredArchitectureGraph(
  rawNodes: GraphNode[],
  rawEdges: GraphEdge[],
  options: ClusteredGraphOptions,
): {
  nodes: GraphNode[];
  edges: GraphEdge[];
  availableClusterCategories: ExplodableCategory[];
  totalClusters: number;
} {
  const {
    mode,
    expandedClusterIds,
    explodedCategories,
    focusedEngineId,
    showScaffolding,
  } = options;

  let working = filterScaffoldingNodes(rawNodes, rawEdges, showScaffolding);
  if (working.nodes.length === 0 && rawNodes.length > 0) {
    working = { nodes: [...rawNodes], edges: [...rawEdges] };
  }

  if (focusedEngineId && working.nodes.some((n) => n.id === focusedEngineId)) {
    const bySource = new Map<string, GraphEdge[]>();
    const byTarget = new Map<string, GraphEdge[]>();
    working.edges.forEach((e) => {
      if (!bySource.has(e.source)) bySource.set(e.source, []);
      bySource.get(e.source)!.push(e);
      if (!byTarget.has(e.target)) byTarget.set(e.target, []);
      byTarget.get(e.target)!.push(e);
    });
    const keep = new Set<string>([focusedEngineId]);
    const qDown = [focusedEngineId];
    while (qDown.length > 0) {
      const curr = qDown.shift()!;
      for (const e of bySource.get(curr) || []) {
        if (!keep.has(e.target)) {
          keep.add(e.target);
          qDown.push(e.target);
        }
      }
    }
    for (const e of byTarget.get(focusedEngineId) || []) {
      keep.add(e.source);
    }
    working.nodes = working.nodes.filter((n) => keep.has(n.id));
    working.edges = working.edges.filter((e) => keep.has(e.source) && keep.has(e.target));
  }

  if (mode === 'full') {
    return {
      nodes: working.nodes,
      edges: working.edges,
      availableClusterCategories: [],
      totalClusters: 0,
    };
  }

  working = foldOneToOneAssistants(working.nodes, working.edges);
  const activeNodeMap = new Map(working.nodes.map((n) => [n.id, n]));
  const inboundByNode = new Map<string, GraphEdge[]>();
  const outboundByNode = new Map<string, GraphEdge[]>();
  working.nodes.forEach((n) => {
    inboundByNode.set(n.id, []);
    outboundByNode.set(n.id, []);
  });
  working.edges.forEach((e) => {
    outboundByNode.get(e.source)?.push(e);
    inboundByNode.get(e.target)?.push(e);
  });

  const OPERATIONAL_ROOT_TYPES = new Set<NodeType>(['Engine', 'Assistant', 'Agent', 'Skill']);
  const ORPHAN_TYPES = new Set<NodeType>([
    'ReasoningEngine',
    'CloudRunService',
    'DataStore',
    'DataConnector',
    'Authorization',
    'RegistrySkill',
    'LicensePool',
    'TelemetrySink',
  ]);
  const reachableFromOps = new Set<string>();
  const opsQueue = working.nodes
    .filter((n) => OPERATIONAL_ROOT_TYPES.has(n.type))
    .map((n) => n.id);
  opsQueue.forEach((id) => reachableFromOps.add(id));
  while (opsQueue.length > 0) {
    const curr = opsQueue.shift()!;
    for (const e of outboundByNode.get(curr) || []) {
      if (!reachableFromOps.has(e.target)) {
        reachableFromOps.add(e.target);
        opsQueue.push(e.target);
      }
    }
  }

  const candidateClusters: Array<{
    clusterId: string;
    category: ExplodableCategory;
    label: string;
    memberIds: string[];
    ownerEngineId?: string;
    minToCollapse: number;
  }> = [];
  const assignedMemberIds = new Set<string>();

  working.nodes
    .filter((n) => n.type === 'Engine')
    .forEach((eng) => {
      const childEdges = outboundByNode.get(eng.id) || [];
      const agentIds = childEdges
        .map((e) => activeNodeMap.get(e.target))
        .filter((n): n is GraphNode => Boolean(n && n.type === 'Agent' && !assignedMemberIds.has(n.id)))
        .map((n) => n.id);
      if (agentIds.length >= 2) {
        agentIds.forEach((id) => assignedMemberIds.add(id));
        candidateClusters.push({
          clusterId: `cluster:agents:${eng.id}`,
          category: 'agents',
          label: `Agents (${agentIds.length})`,
          memberIds: agentIds,
          ownerEngineId: eng.id,
          minToCollapse: 2,
        });
      }

      const skillIds = childEdges
        .map((e) => activeNodeMap.get(e.target))
        .filter((n): n is GraphNode => Boolean(n && n.type === 'Skill' && !assignedMemberIds.has(n.id)))
        .map((n) => n.id);
      if (skillIds.length >= 2) {
        skillIds.forEach((id) => assignedMemberIds.add(id));
        candidateClusters.push({
          clusterId: `cluster:skills:${eng.id}`,
          category: 'skills',
          label: `Skills (${skillIds.length})`,
          memberIds: skillIds,
          ownerEngineId: eng.id,
          minToCollapse: 2,
        });
      }
    });

  const unattachedIds = working.nodes
    .filter((n) => ORPHAN_TYPES.has(n.type) && !reachableFromOps.has(n.id) && !assignedMemberIds.has(n.id))
    .map((n) => n.id);
  if (unattachedIds.length >= 2) {
    unattachedIds.forEach((id) => assignedMemberIds.add(id));
    candidateClusters.push({
      clusterId: 'cluster:unattached:pool',
      category: 'unattached',
      label: `Unattached Pool (${unattachedIds.length})`,
      memberIds: unattachedIds,
      minToCollapse: 2,
    });
  }

  const availableClusterCategories = Array.from(new Set(candidateClusters.map((c) => c.category)));
  const memberToClusterId = new Map<string, string>();
  const clusterNodes: GraphNode[] = [];

  for (const cluster of candidateClusters) {
    if (expandedClusterIds.has(cluster.clusterId) || explodedCategories.has(cluster.category)) {
      continue;
    }
    const members = cluster.memberIds
      .map((id) => activeNodeMap.get(id))
      .filter((n): n is GraphNode => Boolean(n));
    if (members.length < cluster.minToCollapse) continue;
    members.forEach((m) => memberToClusterId.set(m.id, cluster.clusterId));
    const breakdown = summarizeSubtypes(members);
    clusterNodes.push({
      id: cluster.clusterId,
      type: 'Cluster',
      label: cluster.label,
      subtype: breakdown,
      status: computeGroupStatus(members),
      badges: [`+ Expand (${members.length})`],
      data: {
        clusterId: cluster.clusterId,
        category: cluster.category,
        memberCount: members.length,
        members,
        breakdown,
        ownerEngineId: cluster.ownerEngineId,
      } as ClusterNodeData,
    });
  }

  const finalNodes = [
    ...working.nodes.filter((n) => !memberToClusterId.has(n.id)),
    ...clusterNodes,
  ];
  const mergedEdgesByKey = new Map<string, GraphEdge>();
  working.edges.forEach((e) => {
    const src = memberToClusterId.get(e.source) || e.source;
    const dst = memberToClusterId.get(e.target) || e.target;
    if (src === dst) return;
    const key = `${src}__to__${dst}`;
    const existing = mergedEdgesByKey.get(key);
    const nextRel = e.relation || 'contains';
    if (
      !existing ||
      (RELATION_PRIORITY[nextRel] || 0) > (RELATION_PRIORITY[existing.relation || 'contains'] || 0)
    ) {
      mergedEdgesByKey.set(key, { id: key, source: src, target: dst, relation: nextRel, label: e.label });
    }
  });

  return {
    nodes: finalNodes,
    edges: Array.from(mergedEdgesByKey.values()),
    availableClusterCategories,
    totalClusters: clusterNodes.length,
  };
}

/**
 * Computes clean, crossing-minimized coordinates:
 * - When all visible nodes are High-Level `DomainBox`es: renders a balanced 2-row executive
 *   architecture diagram (Top: Ingress -> Apps -> Agents -> Runtimes; Bottom: Security · Knowledge · Issues)
 *   so it ALWAYS fills widescreen monitors cleanly at ~100% legible zoom!
 * - Otherwise: 2-pass barycenter hierarchical layout with multi-column wrapping inside tall layers
 *   (>8 nodes in a single column wrap into 2 side-by-side sub-columns instead of a 3,500px skyscraper!).
 */
export function computeHierarchicalLayout(
  nodes: GraphNode[],
  edges: GraphEdge[],
  direction: LayoutDirection = 'LR',
): PositionedNode[] {
  if (nodes.length === 0) return [];

  // Executive 2-Row Landscape Layout when showing High-Level Domain Boxes
  if (nodes.every((n) => n.type === 'DomainBox')) {
    const BOX_X_GAP = 370;
    const BOX_Y_GAP = 270;
    const landscapeSlot: Record<ArchitectureDomainKey, { col: number; row: number }> = {
      ingress: { col: 0, row: 0 },
      apps: { col: 1, row: 0 },
      agents: { col: 2, row: 0 },
      runtimes: { col: 3, row: 0 },
      networking: { col: 0, row: 1 },
      security: { col: 1, row: 1 },
      knowledge: { col: 2, row: 1 },
      issues: { col: 3, row: 1 },
    };

    const positioned: PositionedNode[] = nodes.map((node) => {
      const dom = (node.data as DomainBoxData | undefined)?.domainKey || 'apps';
      const slot = landscapeSlot[dom] || { col: 0, row: 0 };
      return {
        node,
        x: slot.col * BOX_X_GAP,
        y: slot.row * BOX_Y_GAP,
        rank: slot.col,
      };
    });

    // Normalize left offset so leftmost box starts at x=0
    const minX = Math.min(...positioned.map((p) => p.x));
    return positioned.map((p) => ({ ...p, x: p.x - minX }));
  }

  const nodeById = new Map<string, GraphNode>();
  nodes.forEach((n) => nodeById.set(n.id, n));

  const validEdges = edges.filter(
    (e) => nodeById.has(e.source) && nodeById.has(e.target),
  );

  const byRawRank = new Map<number, GraphNode[]>();
  nodes.forEach((node) => {
    const rank = getEffectiveRank(node);
    if (!byRawRank.has(rank)) byRawRank.set(rank, []);
    byRawRank.get(rank)!.push(node);
  });

  const sortedRawRanks = Array.from(byRawRank.keys()).sort((a, b) => a - b);
  const layers: GraphNode[][] = sortedRawRanks.map((r) =>
    [...(byRawRank.get(r) || [])].sort((a, b) => {
      if (a.type !== b.type) return a.type.localeCompare(b.type);
      return String(a.label || '').localeCompare(String(b.label || ''));
    }),
  );

  const parentsOf = new Map<string, string[]>();
  const childrenOf = new Map<string, string[]>();
  validEdges.forEach((e) => {
    if (!parentsOf.has(e.target)) parentsOf.set(e.target, []);
    parentsOf.get(e.target)!.push(e.source);
    if (!childrenOf.has(e.source)) childrenOf.set(e.source, []);
    childrenOf.get(e.source)!.push(e.target);
  });

  const getIndexMap = () => {
    const idx = new Map<string, number>();
    layers.forEach((layer) => {
      layer.forEach((n, i) => idx.set(n.id, i));
    });
    return idx;
  };

  for (let pass = 0; pass < 2; pass++) {
    for (let l = 1; l < layers.length; l++) {
      const idxMap = getIndexMap();
      layers[l].sort((a, b) => {
        const aParents = (parentsOf.get(a.id) || [])
          .map((id) => idxMap.get(id))
          .filter((v): v is number => v !== undefined);
        const bParents = (parentsOf.get(b.id) || [])
          .map((id) => idxMap.get(id))
          .filter((v): v is number => v !== undefined);
        const aAvg =
          aParents.length > 0
            ? aParents.reduce((s, v) => s + v, 0) / aParents.length
            : Number.MAX_SAFE_INTEGER;
        const bAvg =
          bParents.length > 0
            ? bParents.reduce((s, v) => s + v, 0) / bParents.length
            : Number.MAX_SAFE_INTEGER;
        if (aAvg !== bAvg) return aAvg - bAvg;
        return String(a.label || '').localeCompare(String(b.label || ''));
      });
    }

    for (let l = layers.length - 2; l >= 0; l--) {
      const idxMap = getIndexMap();
      layers[l].sort((a, b) => {
        const aChildren = (childrenOf.get(a.id) || [])
          .map((id) => idxMap.get(id))
          .filter((v): v is number => v !== undefined);
        const bChildren = (childrenOf.get(b.id) || [])
          .map((id) => idxMap.get(id))
          .filter((v): v is number => v !== undefined);
        const aAvg =
          aChildren.length > 0
            ? aChildren.reduce((s, v) => s + v, 0) / aChildren.length
            : Number.MAX_SAFE_INTEGER;
        const bAvg =
          bChildren.length > 0
            ? bChildren.reduce((s, v) => s + v, 0) / bChildren.length
            : Number.MAX_SAFE_INTEGER;
        if (aAvg !== bAvg) return aAvg - bAvg;
        return String(a.label || '').localeCompare(String(b.label || ''));
      });
    }
  }

  const positioned: PositionedNode[] = [];

  if (direction === 'LR') {
    const SUB_COL_WIDTH = 320;
    const LAYER_GAP = 100;
    const ROW_GAP = 185;
    const MAX_PER_SUBCOL = 7;

    // Precompute how many sub-columns each layer uses so tall layers wrap cleanly
    const layerSubCols = layers.map((l) =>
      Math.max(1, Math.ceil(l.length / MAX_PER_SUBCOL)),
    );
    const maxRows = Math.max(
      ...layers.map((l, i) => Math.ceil(l.length / layerSubCols[i])),
      1,
    );

    let cursorX = 0;
    layers.forEach((layer, layerIdx) => {
      const subCols = layerSubCols[layerIdx];
      const rowsInLayer = Math.ceil(layer.length / subCols);
      const startY = ((maxRows - rowsInLayer) * ROW_GAP) / 2;

      layer.forEach((node, idx) => {
        const subCol = Math.floor(idx / rowsInLayer);
        const row = idx % rowsInLayer;
        positioned.push({
          node,
          x: cursorX + subCol * SUB_COL_WIDTH,
          y: startY + row * ROW_GAP,
          rank: layerIdx,
        });
      });

      cursorX += subCols * SUB_COL_WIDTH + LAYER_GAP;
    });
  } else {
    const COL_GAP = 320;
    const ROW_GAP = 210;
    const maxLayerSize = Math.max(...layers.map((l) => l.length), 1);
    layers.forEach((layer, rowIdx) => {
      const startX = ((maxLayerSize - layer.length) * COL_GAP) / 2;
      layer.forEach((node, colIdx) => {
        positioned.push({
          node,
          x: startX + colIdx * COL_GAP,
          y: rowIdx * ROW_GAP,
          rank: rowIdx,
        });
      });
    });
  }

  return positioned;
}

export function computeArchitectureFindings(
  nodes: GraphNode[],
  edges: GraphEdge[],
): ArchitectureFinding[] {
  const findings: ArchitectureFinding[] = [];
  const nodeById = new Map(nodes.map((n) => [n.id, n]));

  const guardedAssistantIds = new Set(
    edges.filter((e) => e.relation === 'guarded_by').map((e) => e.source),
  );
  const unprotectedAssistants = nodes.filter((n) => {
    if (n.type !== 'Assistant') return false;
    if (guardedAssistantIds.has(n.id)) return false;
    const assistant = n.data as Partial<Assistant> | undefined;
    const ma = assistant?.customerPolicy?.modelArmorConfig;
    const respTpl =
      ma?.responseTemplate ||
      (typeof ma?.modelResponseTemplate === 'string'
        ? ma.modelResponseTemplate
        : undefined);
    return !(ma?.userPromptTemplate || respTpl);
  });
  if (unprotectedAssistants.length > 0) {
    findings.push({
      id: 'finding-unprotected-assistants',
      severity: 'warning',
      category: 'unprotected_assistant',
      title: `${unprotectedAssistants.length} Assistant${unprotectedAssistants.length === 1 ? '' : 's'} without Model Armor`,
      detail:
        'No prompt or response Model Armor safety template is attached to these assistants.',
      nodeIds: unprotectedAssistants.map((n) => n.id),
    });
  }

  const brokenTargetIds = new Set<string>();
  const brokenNodeIds = new Set<string>();
  nodes.forEach((n) => {
    const rec = n.data as Record<string, unknown> | undefined;
    if (n.type === 'ExternalTarget' || Boolean(rec?.error)) {
      brokenTargetIds.add(n.id);
      brokenNodeIds.add(n.id);
    }
  });
  edges.forEach((e) => {
    if (e.relation === 'broken' || brokenTargetIds.has(e.target)) {
      brokenNodeIds.add(e.source);
      brokenNodeIds.add(e.target);
    }
  });
  if (brokenTargetIds.size > 0) {
    findings.push({
      id: 'finding-broken-links',
      severity: 'critical',
      category: 'broken_link',
      title: `${brokenTargetIds.size} Unresolved or External Reference${brokenTargetIds.size === 1 ? '' : 's'}`,
      detail:
        'Resources referenced by an Engine, Agent, or Skill were not found in this project or scanned regions (may be cross-project, deleted, or missing IAM visibility).',
      nodeIds: Array.from(brokenNodeIds),
    });
  }

  const driftNodeIds = new Set<string>();
  let driftEdgeCount = 0;
  edges.forEach((e) => {
    if (e.relation === 'cross_region') {
      driftEdgeCount++;
      driftNodeIds.add(e.source);
      driftNodeIds.add(e.target);
      return;
    }
    const src = nodeById.get(e.source);
    const dst = nodeById.get(e.target);
    if (!src || !dst) return;
    if (
      (src.type === 'Agent' || src.type === 'Assistant' || src.type === 'Engine') &&
      (dst.type === 'ReasoningEngine' || dst.type === 'CloudRunService')
    ) {
      const srcLoc = src.location || extractLocationFromId(src.id);
      const dstLoc = dst.location || extractLocationFromId(dst.id);
      if (isCrossRegionResidencyDrift(srcLoc, dstLoc)) {
        driftEdgeCount++;
        driftNodeIds.add(src.id);
        driftNodeIds.add(dst.id);
      }
    }
  });
  if (driftEdgeCount > 0) {
    findings.push({
      id: 'finding-cross-region-drift',
      severity: 'warning',
      category: 'cross_region_drift',
      title: `${driftEdgeCount} Cross-Region Residency Crossing${driftEdgeCount === 1 ? '' : 's'}`,
      detail:
        'A regional/DRZ Discovery Engine resource invokes a Vertex Agent Engine or Cloud Run runtime in a different geographic region.',
      nodeIds: Array.from(driftNodeIds),
    });
  }

  const OPERATIONAL_CALLER_TYPES = new Set<NodeType>([
    'Engine',
    'Assistant',
    'Agent',
    'Skill',
  ]);
  const ORPHAN_CANDIDATE_TYPES = new Set<NodeType>([
    'ReasoningEngine',
    'CloudRunService',
    'DataStore',
    'DataConnector',
    'Authorization',
    'RegistrySkill',
  ]);

  const linkedTargets = new Set<string>();
  edges.forEach((e) => {
    const src = nodeById.get(e.source);
    if (src && OPERATIONAL_CALLER_TYPES.has(src.type)) {
      linkedTargets.add(e.target);
    }
  });
  edges.forEach((e) => {
    const src = nodeById.get(e.source);
    if (src && src.type === 'DataConnector' && linkedTargets.has(src.id)) {
      linkedTargets.add(e.target);
    }
  });

  const orphans = nodes.filter(
    (n) => ORPHAN_CANDIDATE_TYPES.has(n.type) && !linkedTargets.has(n.id),
  );
  if (orphans.length > 0) {
    findings.push({
      id: 'finding-orphans',
      severity: 'info',
      category: 'orphan_resource',
      title: `${orphans.length} Unattached Resource${orphans.length === 1 ? '' : 's'}`,
      detail:
        'Runtimes, Data Stores, Connectors, OAuth Authorizations, or Registry Skills not linked to any scanned Engine, Agent, or Skill.',
      nodeIds: orphans.map((n) => n.id),
    });
  }

  // VPC-SC Coverage Gap check (only when a VPC-SC perimeter is present)
  const vpcScGapIds: string[] = [];
  for (const perim of nodes.filter((n) => n.type === 'VpcScPerimeter')) {
    const computed = (
      perim.data as
        | { _computed?: { dryRunOnly?: boolean; protectsGe?: boolean; protectsVertex?: boolean } }
        | undefined
    )?._computed;
    if (computed && (computed.dryRunOnly || !computed.protectsGe)) {
      vpcScGapIds.push(perim.id);
    }
  }
  if (vpcScGapIds.length > 0) {
    findings.push({
      id: 'finding-vpc-sc-gap',
      severity: 'warning',
      category: 'vpc_sc_gap',
      title: `${vpcScGapIds.length} VPC-SC Perimeter Gap${vpcScGapIds.length === 1 ? '' : 's'}`,
      detail:
        'VPC-SC perimeter covering this project is running in Dry-Run mode only or does not include discoveryengine.googleapis.com in restrictedServices.',
      nodeIds: vpcScGapIds,
    });
  }

  // Publicly Exposed Cloud Run Runtimes actively invoked by Gemini Enterprise Agents
  const publicLinkedCloudRun = nodes.filter(
    (n) =>
      n.type === 'CloudRunService' &&
      linkedTargets.has(n.id) &&
      Boolean(n.badges?.includes('Public Ingress')),
  );
  if (publicLinkedCloudRun.length > 0) {
    findings.push({
      id: 'finding-public-cloud-run',
      severity: 'warning',
      category: 'public_runtime',
      title: `${publicLinkedCloudRun.length} Public Cloud Run Agent Runtime${publicLinkedCloudRun.length === 1 ? '' : 's'}`,
      detail:
        'Cloud Run A2A/agent services invoked by Gemini Enterprise allow INGRESS_TRAFFIC_ALL. Consider restricting ingress to internal/load-balancer traffic or enforcing Cloud Armor/IAM.',
      nodeIds: publicLinkedCloudRun.map((n) => n.id),
    });
  }

  // Partial CMEK coverage (only flag when the project already uses CMEK on at least one resource)
  const hasAnyCmek = nodes.some((n) => n.type === 'CmekKey');
  if (hasAnyCmek) {
    const enginesWithoutCmek = nodes.filter(
      (n) => n.type === 'Engine' && !n.badges?.includes('CMEK'),
    );
    if (enginesWithoutCmek.length > 0) {
      findings.push({
        id: 'finding-missing-cmek',
        severity: 'warning',
        category: 'missing_cmek',
        title: `${enginesWithoutCmek.length} App${enginesWithoutCmek.length === 1 ? '' : 's'} without CMEK`,
        detail:
          'CMEK encryption is configured in this project, but these Gemini Enterprise Engines are using Google-managed encryption keys instead of CMEK.',
        nodeIds: enginesWithoutCmek.map((n) => n.id),
      });
    }
  }

  return findings;
}

export function filterScaffoldingNodes(
  nodes: GraphNode[],
  edges: GraphEdge[],
  showScaffolding: boolean,
): { nodes: GraphNode[]; edges: GraphEdge[] } {
  if (showScaffolding) return { nodes, edges };
  const visibleNodes = nodes.filter((n) => !SCAFFOLDING_NODE_TYPES.has(n.type));
  const visibleIds = new Set(visibleNodes.map((n) => n.id));
  const visibleEdges = edges.filter(
    (e) => visibleIds.has(e.source) && visibleIds.has(e.target),
  );
  return { nodes: visibleNodes, edges: visibleEdges };
}

export function exportArchitectureToMermaid(
  nodes: GraphNode[],
  edges: GraphEdge[],
): string {
  const idToAlias = new Map<string, string>();
  nodes.forEach((n, idx) => idToAlias.set(n.id, `N${idx + 1}`));

  const sanitizeLabel = (text: string) =>
    String(text || '')
      .replace(/"/g, "'")
      .replace(/[\r\n]+/g, ' ')
      .trim();

  const lines: string[] = ['flowchart LR'];

  const grouped = new Map<NodeType, GraphNode[]>();
  nodes.forEach((n) => {
    if (!grouped.has(n.type)) grouped.set(n.type, []);
    grouped.get(n.type)!.push(n);
  });

  grouped.forEach((groupNodes, type) => {
    lines.push(`  subgraph ${type}s["${type}s (${groupNodes.length})"]`);
    groupNodes.forEach((n) => {
      const alias = idToAlias.get(n.id)!;
      const meta = [n.subtype, n.location].filter(Boolean).join(' · ');
      const label = meta
        ? `${sanitizeLabel(n.label)} (${sanitizeLabel(meta)})`
        : sanitizeLabel(n.label);
      lines.push(`    ${alias}["${label}"]`);
    });
    lines.push('  end');
  });

  edges.forEach((e) => {
    const src = idToAlias.get(e.source);
    const dst = idToAlias.get(e.target);
    if (!src || !dst) return;
    const rel = e.relation || 'contains';
    const edgeLabel = sanitizeLabel(e.label || EDGE_RELATION_STYLES[rel]?.label || '');
    const isDashed = EDGE_RELATION_STYLES[rel]?.dashed;
    if (isDashed) {
      lines.push(`  ${src} -. "${edgeLabel}" .-> ${dst}`);
    } else if (edgeLabel && rel !== 'contains') {
      lines.push(`  ${src} -- "${edgeLabel}" --> ${dst}`);
    } else {
      lines.push(`  ${src} --> ${dst}`);
    }
  });

  return lines.join('\n');
}

function escapeCsvCell(value: string | number | undefined): string {
  const s = String(value ?? '');
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function exportArchitectureToCsv(
  nodes: GraphNode[],
  edges: GraphEdge[],
): string {
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const inbound = new Map<string, string[]>();
  const outbound = new Map<string, string[]>();
  nodes.forEach((n) => {
    inbound.set(n.id, []);
    outbound.set(n.id, []);
  });
  edges.forEach((e) => {
    if (outbound.has(e.source)) outbound.get(e.source)!.push(e.target);
    if (inbound.has(e.target)) inbound.get(e.target)!.push(e.source);
  });

  const headers = [
    'Resource Name',
    'Type',
    'Subtype',
    'Location',
    'Status',
    'Inbound Count',
    'Outbound Count',
    'Called By',
    'Connects To',
    'Full Resource ID',
  ];

  const rows = nodes.map((n) => {
    const inIds = inbound.get(n.id) || [];
    const outIds = outbound.get(n.id) || [];
    const inNames = inIds
      .map((id) => nodeMap.get(id)?.label || id.split('/').pop() || id)
      .join('; ');
    const outNames = outIds
      .map((id) => nodeMap.get(id)?.label || id.split('/').pop() || id)
      .join('; ');
    return [
      n.label,
      n.type,
      n.subtype || '',
      n.location || extractLocationFromId(n.id) || '',
      n.status || 'healthy',
      inIds.length,
      outIds.length,
      inNames,
      outNames,
      n.id,
    ]
      .map(escapeCsvCell)
      .join(',');
  });

  return [headers.join(','), ...rows].join('\n');
}

export function exportArchitectureToJson(
  nodes: GraphNode[],
  edges: GraphEdge[],
  findings: ArchitectureFinding[],
  warnings: ArchitectureScanWarning[],
  projectNumber: string,
): string {
  return JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      projectNumber,
      summary: {
        totalNodes: nodes.length,
        totalEdges: edges.length,
        findingsCount: findings.length,
        warningsCount: warnings.length,
      },
      findings,
      warnings,
      nodes: nodes.map((n) => ({
        id: n.id,
        type: n.type,
        label: n.label,
        location: n.location || extractLocationFromId(n.id) || null,
        subtype: n.subtype || null,
        status: n.status || 'healthy',
        badges: n.badges || [],
      })),
      edges,
    },
    null,
    2,
  );
}

const SVG_TYPE_ACCENT: Record<NodeType, string> = {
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

function escapeXml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function exportArchitectureToSvg(
  nodes: GraphNode[],
  edges: GraphEdge[],
  direction: LayoutDirection = 'LR',
): string {
  const positioned = computeHierarchicalLayout(nodes, edges, direction);
  if (positioned.length === 0) {
    return '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="120"><rect width="100%" height="100%" fill="#0f172a"/><text x="20" y="65" fill="#94a3b8" font-family="sans-serif" font-size="14">No resources to export</text></svg>';
  }

  const padding = 48;
  const maxX = Math.max(...positioned.map((p) => p.x + NODE_WIDTH));
  const maxY = Math.max(...positioned.map((p) => p.y + NODE_HEIGHT));
  const width = Math.ceil(maxX + padding * 2);
  const height = Math.ceil(maxY + padding * 2);

  const posMap = new Map(positioned.map((p) => [p.node.id, p]));

  const edgeSvgs = edges
    .map((e) => {
      const src = posMap.get(e.source);
      const dst = posMap.get(e.target);
      if (!src || !dst) return '';
      const rel = e.relation || 'contains';
      const style = EDGE_RELATION_STYLES[rel] || EDGE_RELATION_STYLES.contains;
      const x1 =
        direction === 'LR'
          ? src.x + padding + NODE_WIDTH
          : src.x + padding + NODE_WIDTH / 2;
      const y1 =
        direction === 'LR'
          ? src.y + padding + NODE_HEIGHT / 2
          : src.y + padding + NODE_HEIGHT;
      const x2 =
        direction === 'LR' ? dst.x + padding : dst.x + padding + NODE_WIDTH / 2;
      const y2 =
        direction === 'LR' ? dst.y + padding + NODE_HEIGHT / 2 : dst.y + padding;
      const midX = (x1 + x2) / 2;
      const midY = (y1 + y2) / 2;
      const d =
        direction === 'LR'
          ? `M ${x1} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2} ${y2}`
          : `M ${x1} ${y1} C ${x1} ${midY}, ${x2} ${midY}, ${x2} ${y2}`;
      const dashAttr = style.dashed ? ' stroke-dasharray="6,4"' : '';
      return `<path d="${d}" fill="none" stroke="${style.stroke}" stroke-width="2"${dashAttr} marker-end="url(#arrow)" opacity="0.85"/>`;
    })
    .filter(Boolean)
    .join('\n  ');

  const nodeSvgs = positioned
    .map((p) => {
      const x = p.x + padding;
      const y = p.y + padding;
      const accent = SVG_TYPE_ACCENT[p.node.type] || '#64748b';
      const title = escapeXml(
        p.node.label.length > 30 ? `${p.node.label.slice(0, 29)}…` : p.node.label,
      );
      const shortId =
        p.node.type === 'DomainBox'
          ? `${(p.node.data as DomainBoxData)?.totalCount || 0} resources`
          : p.node.type === 'Cluster'
          ? p.node.subtype || `${(p.node.data as ClusterNodeData)?.memberCount || 0} resources`
          : p.node.id.split('/').pop() || p.node.id;
      const subtitle = escapeXml(
        shortId.length > 34 ? `${shortId.slice(0, 33)}…` : shortId,
      );
      const meta = escapeXml(
        [p.node.type === 'DomainBox' ? 'Architecture Domain' : p.node.type, p.node.location]
          .filter(Boolean)
          .join(' · '),
      );
      return `<g transform="translate(${x}, ${y})">
    <rect width="${NODE_WIDTH}" height="${NODE_HEIGHT}" rx="10" fill="#1e293b" stroke="#334155" stroke-width="1.5"/>
    <rect width="${NODE_WIDTH}" height="6" rx="3" fill="${accent}"/>
    <text x="14" y="28" fill="#94a3b8" font-family="system-ui, sans-serif" font-size="10" font-weight="700">${meta}</text>
    <text x="14" y="54" fill="#f8fafc" font-family="system-ui, sans-serif" font-size="14" font-weight="700">${title}</text>
    <rect x="12" y="78" width="${NODE_WIDTH - 24}" height="28" rx="6" fill="#0f172a" stroke="#334155" stroke-width="1"/>
    <text x="20" y="96" fill="#94a3b8" font-family="ui-monospace, monospace" font-size="10">${subtitle}</text>
  </g>`;
    })
    .join('\n  ');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <defs>
    <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="#94a3b8"/>
    </marker>
  </defs>
  <rect width="100%" height="100%" fill="#0f172a"/>
  ${edgeSvgs}
  ${nodeSvgs}
</svg>`;
}
