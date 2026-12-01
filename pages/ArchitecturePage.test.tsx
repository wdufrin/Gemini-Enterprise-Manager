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
import ArchitecturePage from './ArchitecturePage';
import { GraphEdge, GraphNode } from '../types';

vi.mock('../components/architecture/ArchitectureGraph', () => ({
  default: ({
    nodes,
    highlightedNodeIds,
    onNodeHover,
    onNodeClick,
    onDrillDomain,
    onToggleCluster,
  }: {
    nodes: GraphNode[];
    highlightedNodeIds?: Set<string> | null;
    onNodeHover?: (nodeId: string | null) => void;
    onNodeClick?: (nodeId: string) => void;
    onDrillDomain?: (domainKey: string) => void;
    onToggleCluster?: (clusterId: string) => void;
  }) => (
    <div
      data-testid="mock-architecture-graph"
      data-has-highlight={highlightedNodeIds ? 'true' : 'false'}
    >
      {nodes.map((n) => (
        <div
          key={n.id}
          data-testid={`graph-node-${n.id}`}
          data-dimmed={highlightedNodeIds && !highlightedNodeIds.has(n.id) ? 'true' : 'false'}
          onMouseEnter={() => onNodeHover?.(n.id)}
          onClick={() => onNodeClick?.(n.id)}
        >
          <span>{n.label}</span>
          {n.type === 'DomainBox' && onDrillDomain && (
            <button
              type="button"
              data-testid={`mock-drill-${n.id}`}
              onClick={() => onDrillDomain(n.id.replace(/^domain:/, ''))}
            >
              Drill
            </button>
          )}
          {n.type === 'Cluster' && onToggleCluster && (
            <button
              type="button"
              data-testid={`mock-expand-cluster-${n.id}`}
              onClick={() => onToggleCluster(n.id)}
            >
              Expand Cluster
            </button>
          )}
        </div>
      ))}
    </div>
  ),
}));

const sampleNodes: GraphNode[] = [
  { id: 'projects/123', type: 'Project', label: 'Project (123)', data: {} },
  { id: 'eng-1', type: 'Engine', label: 'HR Assistant App', location: 'global', data: {} },
  { id: 'vpc-1', type: 'VpcNetwork', label: 'corp-vpc', location: 'global', data: {} },
  { id: 'psci-1', type: 'NetworkAttachment', label: 'vertex-psci', location: 'us-central1', data: {} },
  {
    id: 'perim-1',
    type: 'VpcScPerimeter',
    label: 'GE Prod Perimeter',
    location: 'global',
    data: { _computed: { enforced: true, protectsGe: true } },
  },
];

const sampleEdges: GraphEdge[] = [
  { id: 'e1', source: 'psci-1', target: 'vpc-1', relation: 'invokes' },
  { id: 'e2', source: 'perim-1', target: 'projects/123', relation: 'guarded_by' },
];

describe('ArchitecturePage Component Key & Selective Collapse', () => {
  it('renders a collapsible Component & Edge Key that toggles open, filters active vs all types, and collapses cleanly', () => {
    render(
      <ArchitecturePage
        projectNumber="123"
        setProjectNumber={vi.fn()}
        onNavigate={vi.fn()}
        onDirectQuery={vi.fn()}
        nodes={sampleNodes}
        edges={sampleEdges}
        logs={['Scan complete']}
        isLoading={false}
        error={null}
        onScan={vi.fn()}
      />,
    );

    const toggleBtn = screen.getByTestId('architecture-legend-toggle');
    expect(toggleBtn).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('architecture-legend-panel')).not.toBeInTheDocument();

    // Open the Key
    fireEvent.click(toggleBtn);
    expect(toggleBtn).toHaveAttribute('aria-expanded', 'true');
    const panel = screen.getByTestId('architecture-legend-panel');
    expect(panel).toHaveTextContent('Engine / App');
    expect(panel).toHaveTextContent('VPC-SC Perimeter');
    expect(panel).toHaveTextContent('PSC-I Attachment');
    expect(panel).toHaveTextContent('Relationship Lines');
    // Types not in this project are hidden by default until "All Types" is toggled
    expect(panel).not.toHaveTextContent('Cloud Armor WAF');

    // Toggle "All Types" to reveal the full catalog palette
    fireEvent.click(screen.getByTestId('architecture-legend-show-all-btn'));
    expect(screen.getByTestId('architecture-legend-panel')).toHaveTextContent('Cloud Armor WAF');

    // Collapse the Key
    fireEvent.click(screen.getByRole('button', { name: 'Collapse Component Key' }));
    expect(screen.queryByTestId('architecture-legend-panel')).not.toBeInTheDocument();
  });

  it('allows collapsing one expanded section independently while keeping other expanded sections open', () => {
    render(
      <ArchitecturePage
        projectNumber="123"
        setProjectNumber={vi.fn()}
        onNavigate={vi.fn()}
        onDirectQuery={vi.fn()}
        nodes={sampleNodes}
        edges={sampleEdges}
        logs={['Scan complete']}
        isLoading={false}
        error={null}
        onScan={vi.fn()}
      />,
    );

    // Initially in High-Level Landscape: both domains are collapsed DomainBoxes
    expect(screen.getByTestId('graph-node-domain:apps')).toBeInTheDocument();
    expect(screen.getByTestId('graph-node-domain:networking')).toBeInTheDocument();
    expect(screen.queryByTestId('architecture-expanded-sections-bar')).not.toBeInTheDocument();

    // Expand TWO domains: Apps & Engines AND Networking & Perimeter
    fireEvent.click(screen.getByTestId('toggle-domain-apps'));
    fireEvent.click(screen.getByTestId('toggle-domain-networking'));

    expect(screen.getByTestId('architecture-expanded-sections-bar')).toBeInTheDocument();
    expect(screen.getByTestId('graph-node-eng-1')).toBeInTheDocument();
    expect(screen.getByTestId('graph-node-vpc-1')).toBeInTheDocument();
    expect(screen.getByTestId('collapse-section-domain-apps')).toBeInTheDocument();
    expect(screen.getByTestId('collapse-section-domain-networking')).toBeInTheDocument();
    expect(screen.getByTestId('collapse-all-sections-chip')).toBeInTheDocument();

    // Collapse ONLY Apps & Engines using its individual chip — Networking MUST stay expanded!
    fireEvent.click(screen.getByTestId('collapse-section-domain-apps'));

    expect(screen.getByTestId('graph-node-domain:apps')).toBeInTheDocument();
    expect(screen.queryByTestId('graph-node-eng-1')).not.toBeInTheDocument();
    expect(screen.getByTestId('graph-node-vpc-1')).toBeInTheDocument();
    expect(screen.queryByTestId('collapse-section-domain-apps')).not.toBeInTheDocument();
    expect(screen.getByTestId('collapse-section-domain-networking')).toBeInTheDocument();
  });

  it('never leaves tiles dimmed after hovering and expanding, drilling in, or jumping to an app', () => {
    render(
      <ArchitecturePage
        projectNumber="123"
        setProjectNumber={vi.fn()}
        onNavigate={vi.fn()}
        onDirectQuery={vi.fn()}
        nodes={sampleNodes}
        edges={sampleEdges}
        logs={['Scan complete']}
        isLoading={false}
        error={null}
        onScan={vi.fn()}
      />,
    );

    // Hover over Networking DomainBox (sets hoveredNodeId = 'domain:networking')
    fireEvent.mouseEnter(screen.getByTestId('graph-node-domain:networking'));
    expect(screen.getByTestId('mock-architecture-graph')).toHaveAttribute(
      'data-has-highlight',
      'true',
    );

    // Click Drill In WITHOUT mouseLeave firing (exact ReactFlow unmount behavior)
    fireEvent.click(screen.getByTestId('mock-drill-domain:networking'));
    // Stale hover must be cleared — NO visible tile should be dimmed!
    expect(screen.getByTestId('mock-architecture-graph')).toHaveAttribute(
      'data-has-highlight',
      'false',
    );
    expect(screen.getByTestId('graph-node-vpc-1')).toHaveAttribute('data-dimmed', 'false');

    // Select a node, then Jump to App where that selected node is no longer on canvas
    fireEvent.click(screen.getByTestId('graph-node-vpc-1'));
    fireEvent.change(screen.getByTestId('architecture-app-scope-select'), {
      target: { value: 'eng-1' },
    });
    expect(screen.getByTestId('mock-architecture-graph')).toHaveAttribute(
      'data-has-highlight',
      'false',
    );
    expect(screen.getByTestId('graph-node-eng-1')).toHaveAttribute('data-dimmed', 'false');
  });
});
