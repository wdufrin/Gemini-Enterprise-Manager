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

import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import {
  buildClusteredArchitectureGraph,
  buildLayeredArchitectureGraph,
  ClusterNodeData,
  computeArchitectureFindings,
  computeHierarchicalLayout,
  DomainBoxData,
  exportArchitectureToCsv,
  exportArchitectureToJson,
  exportArchitectureToMermaid,
  exportArchitectureToSvg,
  filterScaffoldingNodes,
  isCrossRegionResidencyDrift,
} from './architectureUtils';
import DetailsPanel from './DetailsPanel';
import { GraphEdge, GraphNode, Page } from '../../types';

const sampleNodes: GraphNode[] = [
  {
    id: 'projects/123',
    type: 'Project',
    label: 'Project (123)',
    data: {},
  },
  {
    id: 'projects/123/locations/eu/collections/default_collection/engines/eu-app',
    type: 'Engine',
    label: 'EU Compliance Hub',
    location: 'eu',
    subtype: 'SEARCH',
    badges: ['CMEK'],
    data: { solutionType: 'SOLUTION_TYPE_SEARCH' },
  },
  {
    id: 'projects/123/locations/eu/collections/default_collection/engines/eu-app/assistants/default_assistant',
    type: 'Assistant',
    label: 'Default Assistant',
    location: 'eu',
    data: {},
  },
  {
    id: 'projects/123/locations/eu/collections/default_collection/engines/eu-app/assistants/default_assistant/agents/agent-1',
    type: 'Agent',
    label: 'Policy Agent',
    location: 'eu',
    subtype: 'ADK',
    data: { state: 'ENABLED' },
  },
  {
    id: 'projects/123/locations/eu/collections/default_collection/engines/eu-app/assistants/default_assistant/agents/skill-1',
    type: 'Skill',
    label: 'Jira Triage Skill',
    location: 'eu',
    subtype: 'SKILL.md',
    data: { state: 'ENABLED', skillAgentDefinition: { instruction: '# Triage' } },
  },
  {
    id: 'projects/123/locations/us-central1/reasoningEngines/re-1',
    type: 'ReasoningEngine',
    label: 'US Vertex Runtime',
    location: 'us-central1',
    data: {},
  },
  {
    id: 'projects/123/locations/us-central1/services/orphan-run',
    type: 'CloudRunService',
    label: 'Orphan Cloud Run',
    location: 'us-central1',
    data: { uri: 'https://orphan.run.app', location: 'us-central1' },
  },
  {
    id: 'projects/ext/locations/global/authorizations/missing-auth',
    type: 'ExternalTarget',
    label: 'missing-auth',
    subtype: 'Authorization',
    status: 'warning',
    data: { error: 'Not found in scanned project' },
  },
];

const sampleEdges: GraphEdge[] = [
  {
    id: 'e1',
    source: 'projects/123/locations/eu/collections/default_collection/engines/eu-app',
    target: 'projects/123/locations/eu/collections/default_collection/engines/eu-app/assistants/default_assistant',
    relation: 'contains',
  },
  {
    id: 'e2',
    source: 'projects/123/locations/eu/collections/default_collection/engines/eu-app/assistants/default_assistant',
    target: 'projects/123/locations/eu/collections/default_collection/engines/eu-app/assistants/default_assistant/agents/agent-1',
    relation: 'contains',
  },
  {
    id: 'e3',
    source: 'projects/123/locations/eu/collections/default_collection/engines/eu-app/assistants/default_assistant',
    target: 'projects/123/locations/eu/collections/default_collection/engines/eu-app/assistants/default_assistant/agents/skill-1',
    relation: 'uses_skill',
  },
  {
    id: 'e4',
    source: 'projects/123/locations/eu/collections/default_collection/engines/eu-app/assistants/default_assistant/agents/agent-1',
    target: 'projects/123/locations/us-central1/reasoningEngines/re-1',
    relation: 'cross_region',
  },
  {
    id: 'e5',
    source: 'projects/123/locations/eu/collections/default_collection/engines/eu-app/assistants/default_assistant/agents/agent-1',
    target: 'projects/ext/locations/global/authorizations/missing-auth',
    relation: 'broken',
  },
];

describe('architectureUtils — Governance Findings, Layout & Exporters', () => {
  it('accurately detects DRZ cross-region drift boundaries', () => {
    expect(isCrossRegionResidencyDrift('eu', 'us-central1')).toBe(true);
    expect(isCrossRegionResidencyDrift('eu', 'europe-west4')).toBe(false);
    expect(isCrossRegionResidencyDrift('us', 'us-east4')).toBe(false);
    expect(isCrossRegionResidencyDrift('us', 'europe-west1')).toBe(true);
    expect(isCrossRegionResidencyDrift('ca', 'northamerica-northeast1')).toBe(false);
    expect(isCrossRegionResidencyDrift('ca', 'us-central1')).toBe(true);
    expect(isCrossRegionResidencyDrift('global', 'us-central1')).toBe(false);
  });

  it('surfaces all 4 governance finding categories accurately', () => {
    const findings = computeArchitectureFindings(sampleNodes, sampleEdges);
    const categories = findings.map((f) => f.category);

    expect(categories).toContain('unprotected_assistant');
    expect(categories).toContain('broken_link');
    expect(categories).toContain('cross_region_drift');
    expect(categories).toContain('orphan_resource');

    const orphanFinding = findings.find((f) => f.category === 'orphan_resource');
    expect(orphanFinding?.nodeIds).toContain(
      'projects/123/locations/us-central1/services/orphan-run',
    );
    expect(orphanFinding?.nodeIds).not.toContain(
      'projects/123/locations/us-central1/reasoningEngines/re-1',
    );
  });

  it('filters scaffolding nodes by default and preserves them when toggled on', () => {
    const hidden = filterScaffoldingNodes(sampleNodes, sampleEdges, false);
    expect(hidden.nodes.some((n) => n.type === 'Project')).toBe(false);
    expect(hidden.nodes.some((n) => n.type === 'Engine')).toBe(true);

    const shown = filterScaffoldingNodes(sampleNodes, sampleEdges, true);
    expect(shown.nodes.some((n) => n.type === 'Project')).toBe(true);
  });

  it('computes Left-to-Right (LR) and Top-to-Bottom (TB) hierarchical positions cleanly', () => {
    const { nodes, edges } = filterScaffoldingNodes(sampleNodes, sampleEdges, false);
    const lr = computeHierarchicalLayout(nodes, edges, 'LR');
    const engLr = lr.find((p) => p.node.type === 'Engine')!;
    const agentLr = lr.find((p) => p.node.type === 'Agent')!;
    const reLr = lr.find((p) => p.node.type === 'ReasoningEngine')!;
    expect(engLr.x).toBeLessThan(agentLr.x);
    expect(agentLr.x).toBeLessThan(reLr.x);

    const tb = computeHierarchicalLayout(nodes, edges, 'TB');
    const engTb = tb.find((p) => p.node.type === 'Engine')!;
    const agentTb = tb.find((p) => p.node.type === 'Agent')!;
    expect(engTb.y).toBeLessThan(agentTb.y);
  });

  it('exports valid Mermaid, CSV, JSON, and SVG artifacts', () => {
    const { nodes, edges } = filterScaffoldingNodes(sampleNodes, sampleEdges, false);
    const mermaid = exportArchitectureToMermaid(nodes, edges);
    expect(mermaid).toContain('flowchart LR');
    expect(mermaid).toContain('EU Compliance Hub');
    expect(mermaid).toContain('-. "uses skill" .->');
    expect(mermaid).toContain('-. "unresolved" .->');

    const csv = exportArchitectureToCsv(nodes, edges);
    expect(csv.split('\n')[0]).toContain('Resource Name,Type,Subtype,Location');
    expect(csv).toContain('EU Compliance Hub,Engine,SEARCH,eu');

    const json = JSON.parse(
      exportArchitectureToJson(nodes, edges, [], [], '123'),
    );
    expect(json.projectNumber).toBe('123');
    expect(json.summary.totalNodes).toBe(nodes.length);

    const svg = exportArchitectureToSvg(nodes, edges, 'LR');
    expect(svg).toContain('<svg xmlns="http://www.w3.org/2000/svg"');
    expect(svg).toContain('EU Compliance Hub');
  });
});

describe('DetailsPanel — Skill Guard, Blast Radius & Fixed Navigation Actions', () => {
  it('never shows Test in Playground on Skill nodes and renders clickable lineage + Skills Registry navigation', () => {
    const onNavigate = vi.fn();
    const onSelectNode = vi.fn();
    const skillNode = sampleNodes.find((n) => n.type === 'Skill')!;

    render(
      <DetailsPanel
        node={skillNode}
        nodes={sampleNodes}
        edges={sampleEdges}
        projectNumber="123"
        onClose={vi.fn()}
        onSelectNode={onSelectNode}
        onNavigate={onNavigate}
        onDirectQuery={vi.fn()}
      />,
    );

    // Negative assertion: Skills cannot be tested directly as standalone agents
    expect(screen.queryByRole('button', { name: /Test in Playground/i })).toBeNull();

    // Positive assertions: Offers Skills Registry & Parent Assistant inspection + Blast Radius
    expect(screen.getByTestId('architecture-blast-radius')).toHaveTextContent(/impacts 2 upstream/i);
    fireEvent.click(screen.getByRole('button', { name: /Open Skills Registry/i }));
    expect(onNavigate).toHaveBeenCalledWith(Page.SKILLS_REGISTRY);

    // Upstream lineage parent is clickable
    fireEvent.click(screen.getByRole('button', { name: /Default Assistant/i }));
    expect(onSelectNode).toHaveBeenCalledWith(
      'projects/123/locations/eu/collections/default_collection/engines/eu-app/assistants/default_assistant',
    );
  });

  it('routes CloudRunService action to Page.AGENT_ENGINES instead of dead Page.A2A_TESTER redirect', () => {
    const onNavigate = vi.fn();
    const crNode = sampleNodes.find((n) => n.type === 'CloudRunService')!;

    render(
      <DetailsPanel
        node={crNode}
        nodes={sampleNodes}
        edges={sampleEdges}
        projectNumber="123"
        onClose={vi.fn()}
        onNavigate={onNavigate}
        onDirectQuery={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Inspect in Agent Runtimes/i }));
    expect(onNavigate).toHaveBeenCalledWith(Page.AGENT_ENGINES, {
      serviceToEdit: crNode.data,
    });
  });

  it('supports selective per-cluster explosion, per-category explosion, 1:1 Assistant folding, and App Focus scoping', () => {
    const bigNodes: GraphNode[] = [
      { id: 'idp-1', type: 'IdentityProvider', label: 'Okta Pool', location: 'global', data: {} },
      { id: 'eng-1', type: 'Engine', label: 'App One', location: 'global', badges: ['CMEK'], data: {} },
      { id: 'ast-1', type: 'Assistant', label: 'Default Assistant', location: 'global', badges: ['Model Armor'], data: {} },
      { id: 'ag-1', type: 'Agent', label: 'Agent A', location: 'global', subtype: 'ADK', data: {} },
      { id: 'ag-2', type: 'Agent', label: 'Agent B', location: 'global', subtype: 'A2A', data: {} },
      { id: 'sk-1', type: 'Skill', label: 'Skill A', location: 'global', subtype: 'SKILL.md', data: {} },
      { id: 'sk-2', type: 'Skill', label: 'Skill B', location: 'global', subtype: '1P Connector', data: {} },
      { id: 'eng-2', type: 'Engine', label: 'App Two', location: 'eu', data: {} },
      { id: 'orphan-1', type: 'DataStore', label: 'Orphan DS 1', location: 'global', data: {} },
      { id: 'orphan-2', type: 'CloudRunService', label: 'Orphan Run 2', location: 'us-central1', data: {} },
    ];
    const bigEdges: GraphEdge[] = [
      { id: 'e-idp', source: 'idp-1', target: 'eng-1', relation: 'authenticates' },
      { id: 'e-ast', source: 'eng-1', target: 'ast-1', relation: 'contains' },
      { id: 'e-ag1', source: 'ast-1', target: 'ag-1', relation: 'contains' },
      { id: 'e-ag2', source: 'ast-1', target: 'ag-2', relation: 'contains' },
      { id: 'e-sk1', source: 'ast-1', target: 'sk-1', relation: 'uses_skill' },
      { id: 'e-sk2', source: 'ast-1', target: 'sk-2', relation: 'uses_skill' },
    ];

    // 1. Default overview folds 1:1 Assistant onto Engine and clusters Agents, Skills, and Orphans
    const overview = buildClusteredArchitectureGraph(bigNodes, bigEdges, {
      mode: 'overview',
      expandedClusterIds: new Set(),
      explodedCategories: new Set(),
      focusedEngineId: null,
      showScaffolding: false,
    });
    expect(overview.nodes.some((n) => n.id === 'ast-1')).toBe(false);
    expect(overview.nodes.find((n) => n.id === 'eng-1')?.badges).toContain('Model Armor');
    expect(overview.nodes.some((n) => n.id === 'cluster:agents:eng-1')).toBe(true);
    expect(overview.nodes.some((n) => n.id === 'cluster:skills:eng-1')).toBe(true);
    expect(overview.nodes.some((n) => n.id === 'cluster:unattached:pool')).toBe(true);

    // 2. Selective per-cluster explosion: explode ONLY Agents for App One; Skills & Orphans stay collapsed
    const agentsExploded = buildClusteredArchitectureGraph(bigNodes, bigEdges, {
      mode: 'overview',
      expandedClusterIds: new Set(['cluster:agents:eng-1']),
      explodedCategories: new Set(),
      focusedEngineId: null,
      showScaffolding: false,
    });
    expect(agentsExploded.nodes.some((n) => n.id === 'ag-1')).toBe(true);
    expect(agentsExploded.nodes.some((n) => n.id === 'ag-2')).toBe(true);
    expect(agentsExploded.nodes.some((n) => n.id === 'cluster:agents:eng-1')).toBe(false);
    expect(agentsExploded.nodes.some((n) => n.id === 'cluster:skills:eng-1')).toBe(true);

    // 3. Selective category explosion: explode Skills category while Agents stay collapsed
    const skillsCategoryExploded = buildClusteredArchitectureGraph(bigNodes, bigEdges, {
      mode: 'overview',
      expandedClusterIds: new Set(),
      explodedCategories: new Set(['skills']),
      focusedEngineId: null,
      showScaffolding: false,
    });
    expect(skillsCategoryExploded.nodes.some((n) => n.id === 'sk-1')).toBe(true);
    expect(skillsCategoryExploded.nodes.some((n) => n.id === 'cluster:agents:eng-1')).toBe(true);

    // 4. App Focus mode isolates App One + its upstream IdP and drops unrelated App Two & orphans
    const focused = buildClusteredArchitectureGraph(bigNodes, bigEdges, {
      mode: 'full',
      expandedClusterIds: new Set(),
      explodedCategories: new Set(),
      focusedEngineId: 'eng-1',
      showScaffolding: false,
    });
    expect(focused.nodes.some((n) => n.id === 'eng-1')).toBe(true);
    expect(focused.nodes.some((n) => n.id === 'idp-1')).toBe(true);
    expect(focused.nodes.some((n) => n.id === 'eng-2')).toBe(false);
    expect(focused.nodes.some((n) => n.id === 'orphan-1')).toBe(false);

    // 5. DetailsPanel renders cluster members and triggers onToggleCluster when Explode is clicked
    const clusterNode = overview.nodes.find((n) => n.id === 'cluster:agents:eng-1')!;
    const onToggleCluster = vi.fn();
    render(
      <DetailsPanel
        node={clusterNode}
        nodes={overview.nodes}
        edges={overview.edges}
        projectNumber="123"
        onClose={vi.fn()}
        onToggleCluster={onToggleCluster}
        onNavigate={vi.fn()}
        onDirectQuery={vi.fn()}
      />,
    );
    expect(screen.getByTestId('architecture-cluster-members')).toHaveTextContent('Agent A');
    expect((clusterNode.data as ClusterNodeData).memberCount).toBe(2);
    fireEvent.click(screen.getByRole('button', { name: /Explode 2 Resources on Canvas/i }));
    expect(onToggleCluster).toHaveBeenCalledWith('cluster:agents:eng-1');
  });

  it('renders a massive 60+ resource project as clean High-Level DomainBoxes with 2-row layout, selective expand/contract, and two-stage sub-clustering', () => {
    const hugeNodes: GraphNode[] = [
      { id: 'idp-global', type: 'IdentityProvider', label: 'Google Workspace', location: 'global', data: {} },
      { id: 'ma-prod', type: 'ModelArmorTemplate', label: 'prod-guardrail', location: 'us-central1', data: {} },
    ];
    const hugeEdges: GraphEdge[] = [];

    // 20 Engines + 40 Agents + 10 Unattached Orphans
    for (let i = 1; i <= 20; i++) {
      const engId = `eng-${i}`;
      const astId = `ast-${i}`;
      const loc = i % 2 === 0 ? 'eu' : 'global';
      hugeNodes.push(
        { id: engId, type: 'Engine', label: `App ${i}`, location: loc, data: {} },
        { id: astId, type: 'Assistant', label: 'Default Assistant', location: loc, data: {} },
      );
      hugeEdges.push(
        { id: `idp-${i}`, source: 'idp-global', target: engId, relation: 'authenticates' },
        { id: `ea-${i}`, source: engId, target: astId, relation: 'contains' },
        { id: `ma-${i}`, source: astId, target: 'ma-prod', relation: 'guarded_by' },
      );
      for (let j = 1; j <= 2; j++) {
        const agId = `ag-${i}-${j}`;
        hugeNodes.push({
          id: agId,
          type: 'Agent',
          label: `Agent ${i}-${j}`,
          location: loc,
          subtype: j === 1 ? 'ADK' : 'No-Code',
          data: {},
        });
        hugeEdges.push({ id: `aa-${i}-${j}`, source: astId, target: agId, relation: 'contains' });
      }
    }
    for (let k = 1; k <= 10; k++) {
      hugeNodes.push({
        id: `orphan-${k}`,
        type: 'DataStore',
        label: `Unused DS ${k}`,
        location: 'global',
        data: {},
      });
    }

    // 1. Default high-level landscape must collapse all 92 nodes into <= 7 crisp DomainBox cards!
    const landscape = buildLayeredArchitectureGraph(hugeNodes, hugeEdges, {
      mode: 'overview',
      expandedDomains: new Set(),
      expandedClusterIds: new Set(),
      drilledDomain: null,
      focusedEngineId: null,
      showScaffolding: false,
    });
    expect(landscape.isHighLevelLandscape).toBe(true);
    expect(landscape.nodes.every((n) => n.type === 'DomainBox')).toBe(true);
    expect(landscape.nodes.length).toBeLessThanOrEqual(7);
    expect(landscape.nodes.some((n) => n.id === 'domain:apps')).toBe(true);
    expect(landscape.nodes.some((n) => n.id === 'domain:agents')).toBe(true);
    expect(landscape.nodes.some((n) => n.id === 'domain:issues')).toBe(true);

    // 2-row executive layout places Apps in row 0 (y=0) and Security in row 1 (y>0)
    const layout = computeHierarchicalLayout(landscape.nodes, landscape.edges, 'LR');
    const appsPos = layout.find((p) => p.node.id === 'domain:apps')!;
    const secPos = layout.find((p) => p.node.id === 'domain:security')!;
    expect(appsPos.y).toBe(0);
    expect(secPos.y).toBeGreaterThan(0);

    // 2. Expanding a small domain ('ingress') expands directly while Apps & Agents remain DomainBoxes
    const expandIngress = buildLayeredArchitectureGraph(hugeNodes, hugeEdges, {
      mode: 'overview',
      expandedDomains: new Set(['ingress']),
      expandedClusterIds: new Set(),
      drilledDomain: null,
      focusedEngineId: null,
      showScaffolding: false,
    });
    expect(expandIngress.nodes.some((n) => n.id === 'idp-global')).toBe(true);
    expect(expandIngress.nodes.some((n) => n.id === 'domain:apps')).toBe(true);
    expect(expandIngress.nodes.some((n) => n.id === 'domain:agents')).toBe(true);

    // 3. Expanding a massive domain ('apps' with 20 engines) expands into Tier-2 regional Sub-Clusters (not 20 raw cards!)
    const expandApps = buildLayeredArchitectureGraph(hugeNodes, hugeEdges, {
      mode: 'overview',
      expandedDomains: new Set(['apps']),
      expandedClusterIds: new Set(),
      drilledDomain: null,
      focusedEngineId: null,
      showScaffolding: false,
    });
    const appSubClusters = expandApps.nodes.filter((n) => n.type === 'Cluster');
    expect(appSubClusters.length).toBe(2); // global + eu
    expect(expandApps.nodes.some((n) => n.id === 'domain:agents')).toBe(true);

    // 4. DetailsPanel renders DomainBox member list + triggers Drill In & Expand callbacks
    const appsDomainNode = landscape.nodes.find((n) => n.id === 'domain:apps')!;
    expect((appsDomainNode.data as DomainBoxData).totalCount).toBe(20);
    const onDrillDomain = vi.fn();
    const onExpandDomain = vi.fn();
    render(
      <DetailsPanel
        node={appsDomainNode}
        nodes={landscape.nodes}
        edges={landscape.edges}
        projectNumber="123"
        onClose={vi.fn()}
        onDrillDomain={onDrillDomain}
        onExpandDomain={onExpandDomain}
        onNavigate={vi.fn()}
        onDirectQuery={vi.fn()}
      />,
    );
    expect(screen.getByTestId('architecture-domain-members')).toHaveTextContent('App 1');
    fireEvent.click(screen.getByRole('button', { name: /Drill Into Apps & Engines/i }));
    expect(onDrillDomain).toHaveBeenCalledWith('apps');
    fireEvent.click(screen.getByRole('button', { name: /Expand Apps & Engines on Canvas/i }));
    expect(onExpandDomain).toHaveBeenCalledWith('apps');
  });

  it('groups networking & perimeter resources into the dedicated Networking domain box and detects VPC-SC, Public Cloud Run, and partial CMEK findings', () => {
    const netNodes: GraphNode[] = [
      { id: 'eng-cmek', type: 'Engine', label: 'Encrypted App', location: 'us', badges: ['CMEK'], data: {} },
      { id: 'eng-plain', type: 'Engine', label: 'Unencrypted App', location: 'us', badges: [], data: {} },
      { id: 'ag-pub', type: 'Agent', label: 'A2A Agent', location: 'us', data: {} },
      {
        id: 'cr-pub',
        type: 'CloudRunService',
        label: 'public-a2a-svc',
        location: 'us-central1',
        badges: ['Public Ingress'],
        data: {},
      },
      { id: 'cmek-1', type: 'CmekKey', label: 'prod-kms-key', location: 'us', data: {} },
      { id: 'vpc-1', type: 'VpcNetwork', label: 'prod-vpc', location: 'global', data: {} },
      { id: 'psci-1', type: 'NetworkAttachment', label: 'vertex-psci', location: 'us-central1', data: {} },
      { id: 'agw-1', type: 'AgentGateway', label: 'prod-agw', location: 'us-central1', data: {} },
      {
        id: 'perim-dry',
        type: 'VpcScPerimeter',
        label: 'Dry Run Perimeter',
        location: 'global',
        status: 'warning',
        data: { _computed: { enforced: false, dryRunOnly: true, protectsGe: false } },
      },
    ];
    const netEdges: GraphEdge[] = [
      { id: 'e1', source: 'eng-cmek', target: 'cmek-1', relation: 'guarded_by' },
      { id: 'e2', source: 'eng-plain', target: 'ag-pub', relation: 'contains' },
      { id: 'e3', source: 'ag-pub', target: 'cr-pub', relation: 'invokes' },
      { id: 'e4', source: 'psci-1', target: 'vpc-1', relation: 'invokes' },
    ];

    const landscape = buildLayeredArchitectureGraph(netNodes, netEdges, {
      mode: 'overview',
      expandedDomains: new Set(),
      expandedClusterIds: new Set(),
      drilledDomain: null,
      focusedEngineId: null,
      showScaffolding: false,
    });
    const netBox = landscape.nodes.find((n) => n.id === 'domain:networking');
    expect(netBox).toBeDefined();
    expect((netBox!.data as DomainBoxData).totalCount).toBe(4); // VPC + PSC-I + AGW + VPC-SC

    const findings = computeArchitectureFindings(netNodes, netEdges);
    expect(findings.some((f) => f.category === 'vpc_sc_gap' && f.nodeIds.includes('perim-dry'))).toBe(true);
    expect(findings.some((f) => f.category === 'public_runtime' && f.nodeIds.includes('cr-pub'))).toBe(true);
    expect(findings.some((f) => f.category === 'missing_cmek' && f.nodeIds.includes('eng-plain'))).toBe(true);
    // Encrypted App MUST NOT be flagged for missing CMEK
    const cmekFinding = findings.find((f) => f.category === 'missing_cmek')!;
    expect(cmekFinding.nodeIds).not.toContain('eng-cmek');
  });
});
