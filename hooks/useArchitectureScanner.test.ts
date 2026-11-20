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

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, render, screen, fireEvent } from '@testing-library/react';
import React from 'react';
import {
  useArchitectureScanner,
  ALL_DISCOVERY_LOCATIONS,
} from './useArchitectureScanner';
import { GEMINI_ENTERPRISE_LOCATION_IDS } from '../utils/locations';
import * as api from '../services/apiService';
import * as coreApi from '../services/api/core';
import { listCloudRunServices } from '../services/api/cloudRun';
import { ArchitectureMatrixTable } from '../components/architecture/ArchitectureMatrixTable';
import { GraphNode } from '../types';

vi.mock('../services/apiService', () => ({
  listAuthorizations: vi.fn(),
  listReasoningEngines: vi.fn(),
  listCloudRunServices: vi.fn(),
  listResources: vi.fn(),
  getEngine: vi.fn(),
  getAgentView: vi.fn(),
  getDataStore: vi.fn(),
}));

describe('useArchitectureScanner hook', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('initializes with default empty state', () => {
    const { result } = renderHook(() => useArchitectureScanner(''));
    expect(result.current.nodes).toEqual([]);
    expect(result.current.edges).toEqual([]);
    expect(result.current.logs).toEqual([]);
    expect(result.current.isLoading).toBe(false);
    expect(result.current.error).toBeNull();
    expect(result.current.elapsedSeconds).toBe(0);
  });

  it('sets error when scanning without projectNumber', async () => {
    const { result } = renderHook(() => useArchitectureScanner(''));

    await act(async () => {
      await result.current.scan();
    });

    expect(result.current.error).toContain('Project ID/Number is required');
    expect(result.current.isLoading).toBe(false);
  });

  it('scans architecture and populates nodes and edges', async () => {
    (api.listAuthorizations as any).mockResolvedValue({
      authorizations: [{ name: 'projects/123/locations/global/authorizations/auth-1' }],
    });
    (api.listReasoningEngines as any).mockResolvedValue({ reasoningEngines: [] });
    (api.listCloudRunServices as any).mockResolvedValue({ services: [] });
    (api.listResources as any).mockImplementation((type: string) => {
      if (type === 'dataStores') return Promise.resolve({ dataStores: [] });
      if (type === 'engines') return Promise.resolve({ engines: [] });
      return Promise.resolve({});
    });

    const { result } = renderHook(() => useArchitectureScanner('123'));

    await act(async () => {
      await result.current.scan();
    });

    expect(result.current.isLoading).toBe(false);
    expect(result.current.error).toBeNull();
    expect(result.current.nodes.length).toBeGreaterThan(0);
    // At least Project node, Authorization node, and Location nodes
    expect(result.current.nodes.some((n) => n.id === 'projects/123')).toBe(true);
    expect(result.current.nodes.some((n) => n.id === 'projects/123/locations/global/authorizations/auth-1')).toBe(true);
  });

  it('cancels scan when cancelScan is called', async () => {
    const { result } = renderHook(() => useArchitectureScanner('123'));

    act(() => {
      result.current.cancelScan();
    });

    expect(result.current.isLoading).toBe(false);
    expect(result.current.logs.some((l) => l.includes('cancelled'))).toBe(true);
  });

  it('expands ALL_DISCOVERY_LOCATIONS to all 10 GEMINI_ENTERPRISE_LOCATION_IDS and scans every DRZ location', async () => {
    expect(ALL_DISCOVERY_LOCATIONS).toEqual(GEMINI_ENTERPRISE_LOCATION_IDS);
    expect(ALL_DISCOVERY_LOCATIONS).toHaveLength(10);

    (api.listAuthorizations as any).mockResolvedValue({ authorizations: [] });
    (api.listReasoningEngines as any).mockResolvedValue({ reasoningEngines: [] });
    (api.listCloudRunServices as any).mockResolvedValue({ services: [] });
    (api.listResources as any).mockResolvedValue({});

    const { result } = renderHook(() => useArchitectureScanner('123'));
    await act(async () => {
      await result.current.scan();
    });

    for (const loc of GEMINI_ENTERPRISE_LOCATION_IDS) {
      expect(
        result.current.nodes.some((n) => n.id === `projects/123/locations/${loc}`),
        `missing location node for ${loc}`,
      ).toBe(true);
    }
  });

  it('parses missing Cloud Run service.location from service.name, falls back safely on malformed name, and deduplicates overlapping edges', async () => {
    (api.listAuthorizations as any).mockResolvedValue({ authorizations: [] });
    (api.listReasoningEngines as any).mockResolvedValue({ reasoningEngines: [] });
    (api.listCloudRunServices as any).mockImplementation((_cfg: unknown, loc: string) => {
      if (loc === 'asia-northeast1') {
        // Cloud Run v2 API omits top-level `location`; also overlaps with Discovery location `asia-northeast1`
        return Promise.resolve({
          services: [
            {
              name: 'projects/123/locations/asia-northeast1/services/mcp-gateway',
              uri: 'https://mcp-gateway.run.app',
              createTime: '2026-01-01T00:00:00Z',
              updateTime: '2026-01-01T00:00:00Z',
            },
            // Adversarial malformed service name without `/locations/<region>/`
            {
              name: 'malformed-cloud-run-service',
              uri: 'https://malformed.run.app',
              createTime: '2026-01-01T00:00:00Z',
              updateTime: '2026-01-01T00:00:00Z',
            },
          ],
        });
      }
      return Promise.resolve({ services: [] });
    });
    (api.listResources as any).mockImplementation((type: string, cfg: { appLocation: string }) => {
      if (type === 'dataStores' && cfg.appLocation === 'global') {
        return Promise.resolve({
          dataStores: [
            {
              name: 'projects/123/locations/global/collections/default_collection/dataStores/ds-1',
              displayName: 'DS One',
            },
          ],
        });
      }
      if (type === 'engines' && cfg.appLocation === 'global') {
        return Promise.resolve({
          engines: [
            {
              name: 'projects/123/locations/global/collections/default_collection/engines/eng-1',
              displayName: 'Engine One',
            },
          ],
        });
      }
      return Promise.resolve({});
    });
    (api.getEngine as any).mockResolvedValue({
      name: 'projects/123/locations/global/collections/default_collection/engines/eng-1',
      displayName: 'Engine One',
      // Duplicate dataStoreIds to verify edge deduplication
      dataStoreIds: ['ds-1', 'ds-1'],
    });

    const { result } = renderHook(() => useArchitectureScanner('123'));
    await act(async () => {
      await result.current.scan();
    });

    // No `/locations/undefined` node created
    expect(result.current.nodes.some((n) => n.id.includes('undefined'))).toBe(false);
    // Parsed from service.name -> asia-northeast1
    expect(
      result.current.nodes.some(
        (n) => n.id === 'projects/123/locations/asia-northeast1/services/mcp-gateway',
      ),
    ).toBe(true);
    // Malformed name safely fell back to us-central1
    expect(
      result.current.edges.some(
        (e) =>
          e.source === 'projects/123/locations/us-central1' &&
          e.target === 'malformed-cloud-run-service',
      ),
    ).toBe(true);

    // Zero duplicate edge IDs across entire graph (including overlapping asia-northeast1 & duplicate dataStoreIds)
    const edgeIds = result.current.edges.map((e) => e.id);
    expect(new Set(edgeIds).size).toBe(edgeIds.length);
  });

  it('enriches Cloud Run v2 services in listCloudRunServices with parsed location or fallback region', async () => {
    const reqSpy = vi.spyOn(coreApi, 'gapiRequest').mockResolvedValueOnce({
      services: [
        {
          name: 'projects/proj-1/locations/europe-west1/services/svc-a',
          uri: 'https://svc-a.run.app',
        },
        {
          name: 'unusual-name-no-location',
          uri: 'https://svc-b.run.app',
        },
      ],
    });

    const res = await listCloudRunServices(
      { projectId: 'proj-1', appLocation: 'global', collectionId: 'default_collection', appId: '' },
      'europe-west1',
    );

    expect(res.services?.[0].location).toBe('europe-west1');
    expect(res.services?.[1].location).toBe('europe-west1');
    reqSpy.mockRestore();
  });

  it('ArchitectureMatrixTable handles nodes with missing/undefined labels without throwing TypeError during filter and sort', () => {
    const malformedNodes = [
      { id: 'node-1', type: 'Agent', label: undefined as unknown as string, data: {} },
      { id: 'node-2', type: 'Engine', label: 'Beta Engine', data: {} },
      { id: 'node-3', type: 'DataStore', label: null as unknown as string, data: {} },
    ] as GraphNode[];

    render(
      React.createElement(ArchitectureMatrixTable, {
        nodes: malformedNodes,
        edges: [],
        selectedNodeId: null,
        onSelectNode: vi.fn(),
        searchQuery: 'beta',
      }),
    );

    expect(screen.getByText('Beta Engine')).toBeInTheDocument();
    // Trigger sort toggle on Resource Name with undefined labels present
    fireEvent.click(screen.getByRole('button', { name: /Sort by Resource Name/i }));
    expect(screen.getByText('Beta Engine')).toBeInTheDocument();
  });
});
