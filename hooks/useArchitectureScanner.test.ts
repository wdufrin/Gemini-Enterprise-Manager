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
import { renderHook, act, render, screen } from '@testing-library/react';
import React from 'react';
import {
  useArchitectureScanner,
  clearArchitectureScanCache,
  ALL_DISCOVERY_LOCATIONS,
  formatTargetDisplayLabel,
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
  listAllReasoningEngines: vi.fn(),
  listCloudRunServices: vi.fn(),
  listCollections: vi.fn(),
  getDataConnector: vi.fn(),
  getAclConfig: vi.fn(),
  listLicenseConfigs: vi.fn(),
  listRegistrySkills: vi.fn(),
  listRegistryMcpServers: vi.fn(),
  listRegistryAgents: vi.fn(),
  listRegistryEndpoints: vi.fn(),
  listCmekConfigs: vi.fn(),
  listLoggingSinks: vi.fn(),
  listManagedSslCertificates: vi.fn(),
  listVpcNetworks: vi.fn(),
  listNetworkAttachments: vi.fn(),
  listAggregatedForwardingRules: vi.fn(),
  listDnsZones: vi.fn(),
  listSecurityPolicies: vi.fn(),
  listAgentGateways: vi.fn(),
  listAuthzPolicies: vi.fn(),
  discoverVpcScPerimetersForProject: vi.fn(),
  fetchModelArmorTemplates: vi.fn(),
  getFloorSetting: vi.fn(),
  listResources: vi.fn(),
  getEngine: vi.fn(),
  getAgentView: vi.fn(),
  getDataStore: vi.fn(),
}));

describe('useArchitectureScanner hook', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearArchitectureScanCache();
    (api.listAllReasoningEngines as any).mockResolvedValue([]);
    (api.listCollections as any).mockResolvedValue({ collections: [] });
    (api.getDataConnector as any).mockRejectedValue(new Error('404 Not Found'));
    (api.getAclConfig as any).mockResolvedValue({});
    (api.listLicenseConfigs as any).mockResolvedValue({ licenseConfigs: [] });
    (api.listRegistrySkills as any).mockResolvedValue([]);
    (api.listRegistryMcpServers as any).mockResolvedValue([]);
    (api.listRegistryAgents as any).mockResolvedValue([]);
    (api.listRegistryEndpoints as any).mockResolvedValue([]);
    (api.listCmekConfigs as any).mockResolvedValue({ cmekConfigs: [] });
    (api.listLoggingSinks as any).mockResolvedValue({ sinks: [] });
    (api.listManagedSslCertificates as any).mockResolvedValue({ items: [] });
    (api.listVpcNetworks as any).mockResolvedValue({ items: [] });
    (api.listNetworkAttachments as any).mockResolvedValue({ items: {} });
    (api.listAggregatedForwardingRules as any).mockResolvedValue({ items: {} });
    (api.listDnsZones as any).mockResolvedValue({ managedZones: [] });
    (api.listSecurityPolicies as any).mockResolvedValue({ items: [] });
    (api.listAgentGateways as any).mockResolvedValue({ agentGateways: [] });
    (api.listAuthzPolicies as any).mockResolvedValue({ authzPolicies: [] });
    (api.discoverVpcScPerimetersForProject as any).mockResolvedValue({ perimeters: [] });
    (api.fetchModelArmorTemplates as any).mockResolvedValue({ templates: [] });
    (api.getFloorSetting as any).mockResolvedValue({});
  });

  it('initializes with default empty state', () => {
    const { result } = renderHook(() => useArchitectureScanner(''));
    expect(result.current.nodes).toEqual([]);
    expect(result.current.edges).toEqual([]);
    expect(result.current.logs).toEqual([]);
    expect(result.current.warnings).toEqual([]);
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

  it('scans architecture, populates nodes and edges, and caches results across remounts', async () => {
    (api.listAuthorizations as any).mockImplementation((cfg: { appLocation: string }) =>
      cfg.appLocation === 'global'
        ? Promise.resolve({
            authorizations: [{ name: 'projects/123/locations/global/authorizations/auth-1' }],
          })
        : Promise.resolve({ authorizations: [] }),
    );
    (api.listCloudRunServices as any).mockResolvedValue({ services: [] });
    (api.listResources as any).mockResolvedValue({});

    const { result, unmount } = renderHook(() => useArchitectureScanner('123'));

    await act(async () => {
      await result.current.scan();
    });

    expect(result.current.isLoading).toBe(false);
    expect(result.current.error).toBeNull();
    expect(result.current.lastScannedAt).toBeTruthy();
    expect(result.current.nodes.some((n) => n.id === 'projects/123')).toBe(true);
    expect(
      result.current.nodes.some(
        (n) => n.id === 'projects/123/locations/global/authorizations/auth-1',
      ),
    ).toBe(true);
    // Authorization is connected to its Location node (not orphaned without parent)
    expect(
      result.current.edges.some(
        (e) =>
          e.source === 'projects/123/locations/global' &&
          e.target === 'projects/123/locations/global/authorizations/auth-1',
      ),
    ).toBe(true);

    unmount();

    // Remounting for same project hydrates immediately from cache
    const remounted = renderHook(() => useArchitectureScanner('123'));
    expect(
      remounted.result.current.nodes.some(
        (n) => n.id === 'projects/123/locations/global/authorizations/auth-1',
      ),
    ).toBe(true);
  });

  it('cancels scan when cancelScan is called', async () => {
    const { result } = renderHook(() => useArchitectureScanner('123'));

    act(() => {
      result.current.cancelScan();
    });

    expect(result.current.isLoading).toBe(false);
    expect(result.current.logs.some((l) => l.includes('cancelled'))).toBe(true);
  });

  it('scans all 10 GEMINI_ENTERPRISE_LOCATION_IDS without creating empty Location/Collection clutter nodes', async () => {
    expect(ALL_DISCOVERY_LOCATIONS).toEqual(GEMINI_ENTERPRISE_LOCATION_IDS);
    expect(ALL_DISCOVERY_LOCATIONS).toHaveLength(10);

    (api.listAuthorizations as any).mockResolvedValue({ authorizations: [] });
    (api.listCloudRunServices as any).mockResolvedValue({ services: [] });
    (api.listResources as any).mockResolvedValue({});

    const { result } = renderHook(() => useArchitectureScanner('123'));
    await act(async () => {
      await result.current.scan();
    });

    expect(result.current.scannedLocations).toEqual(GEMINI_ENTERPRISE_LOCATION_IDS);

    const calledEngineLocations = new Set(
      (api.listResources as any).mock.calls
        .filter((call: unknown[]) => call[0] === 'engines')
        .map((call: unknown[]) => (call[1] as { appLocation: string }).appLocation),
    );
    for (const loc of GEMINI_ENTERPRISE_LOCATION_IDS) {
      expect(calledEngineLocations.has(loc), `did not scan engines in ${loc}`).toBe(true);
    }

    // Empty regions must NOT pollute the graph with empty Location / Collection scaffolding nodes
    expect(result.current.nodes.filter((n) => n.type === 'Location')).toHaveLength(0);
    expect(result.current.nodes.filter((n) => n.type === 'Collection')).toHaveLength(0);
  });

  it('classifies Skills distinctly from Agents, discovers Connectors & Model Armor, flags cross-region DRZ drift, and preserves unresolved external targets', async () => {
    (api.listAuthorizations as any).mockResolvedValue({ authorizations: [] });
    (api.listCloudRunServices as any).mockResolvedValue({ services: [] });
    (api.listAllReasoningEngines as any).mockImplementation(
      (cfg: { reasoningEngineLocation: string }) => {
        if (cfg.reasoningEngineLocation === 'us-central1') {
          return Promise.resolve([
            {
              name: 'projects/123/locations/us-central1/reasoningEngines/re-us-1',
              displayName: 'US Vertex Runtime',
            },
          ]);
        }
        return Promise.resolve([]);
      },
    );

    (api.listCollections as any).mockImplementation((cfg: { appLocation: string }) => {
      if (cfg.appLocation === 'eu') {
        return Promise.resolve({
          collections: [
            {
              name: 'projects/123/locations/eu/collections/jira-conn-col',
              displayName: 'Jira Enterprise',
            },
          ],
        });
      }
      return Promise.resolve({ collections: [] });
    });

    (api.getDataConnector as any).mockImplementation((cfg: { collectionId: string }) => {
      if (cfg.collectionId === 'jira-conn-col') {
        return Promise.resolve({
          name: 'projects/123/locations/eu/collections/jira-conn-col/dataConnector',
          dataSource: 'jira',
          state: 'ACTIVE',
        });
      }
      return Promise.reject(new Error('404 Not Found'));
    });

    (api.listResources as any).mockImplementation(
      (type: string, cfg: { appLocation: string; collectionId?: string }) => {
        if (type === 'dataStores' && cfg.appLocation === 'eu' && cfg.collectionId === 'jira-conn-col') {
          return Promise.resolve({
            dataStores: [
              {
                name: 'projects/123/locations/eu/collections/jira-conn-col/dataStores/jira-issues',
                displayName: 'Jira Issues',
              },
            ],
          });
        }
        if (type === 'engines' && cfg.appLocation === 'eu') {
          return Promise.resolve({
            engines: [
              {
                name: 'projects/123/locations/eu/collections/default_collection/engines/eu-app',
                displayName: 'EU Compliance Hub',
              },
            ],
          });
        }
        if (type === 'assistants' && cfg.appLocation === 'eu') {
          return Promise.resolve({
            assistants: [
              {
                name: 'projects/123/locations/eu/collections/default_collection/engines/eu-app/assistants/default_assistant',
                displayName: 'Default Assistant',
                customerPolicy: {
                  modelArmorConfig: {
                    userPromptTemplate: 'projects/123/locations/europe-west4/templates/eu-guardrail',
                  },
                },
              },
            ],
          });
        }
        if (type === 'agents' && cfg.appLocation === 'eu') {
          return Promise.resolve({
            agents: [
              // Real ADK agent crossing DRZ boundary (eu -> us-central1) + referencing missing cross-project auth
              {
                name: 'projects/123/locations/eu/collections/default_collection/engines/eu-app/assistants/default_assistant/agents/eu-adk-agent',
                displayName: 'EU ADK Agent',
                state: 'ENABLED',
                adkAgentDefinition: {
                  provisionedReasoningEngine: {
                    reasoningEngine: 'projects/123/locations/us-central1/reasoningEngines/re-us-1',
                  },
                },
                authorizationConfig: {
                  toolAuthorizations: ['projects/other-proj/locations/global/authorizations/missing-oauth'],
                },
              },
              // Skill resource (NOT a standalone Agent!)
              {
                name: 'projects/123/locations/eu/collections/default_collection/engines/eu-app/assistants/default_assistant/agents/jira-triage-skill',
                displayName: 'Jira Triage Skill',
                state: 'ENABLED',
                skillAgentDefinition: {
                  instruction: '# Triage Jira tickets',
                },
              },
            ],
          });
        }
        return Promise.resolve({});
      },
    );

    (api.getEngine as any).mockResolvedValue({
      name: 'projects/123/locations/eu/collections/default_collection/engines/eu-app',
      displayName: 'EU Compliance Hub',
      cmekConfig: { name: 'projects/123/locations/eu/cmekConfigs/cmek-1', state: 'ACTIVE' },
      dataStoreIds: ['jira-issues'],
    });
    (api.getAgentView as any).mockResolvedValue({});

    const { result } = renderHook(() => useArchitectureScanner('123'));
    await act(async () => {
      await result.current.scan();
    });

    // Connector discovered in custom collection and linked to its DataStore
    const connectorNode = result.current.nodes.find((n) => n.type === 'DataConnector');
    expect(connectorNode?.label).toBe('Jira Enterprise');
    expect(
      result.current.edges.some(
        (e) =>
          e.source === connectorNode?.id &&
          e.target === 'projects/123/locations/eu/collections/jira-conn-col/dataStores/jira-issues',
      ),
    ).toBe(true);

    // Model Armor template discovered and wired with guarded_by
    expect(
      result.current.nodes.some(
        (n) =>
          n.type === 'ModelArmorTemplate' &&
          n.id === 'projects/123/locations/europe-west4/templates/eu-guardrail',
      ),
    ).toBe(true);
    expect(
      result.current.edges.some(
        (e) =>
          e.relation === 'guarded_by' &&
          e.target === 'projects/123/locations/europe-west4/templates/eu-guardrail',
      ),
    ).toBe(true);

    // Skill classified as Skill (NOT Agent!) and wired with uses_skill
    const skillNode = result.current.nodes.find((n) => n.id.endsWith('/jira-triage-skill'));
    expect(skillNode?.type).toBe('Skill');
    expect(
      result.current.edges.some(
        (e) => e.target === skillNode?.id && e.relation === 'uses_skill',
      ),
    ).toBe(true);

    // Cross-region DRZ drift edge (eu -> us-central1)
    expect(
      result.current.edges.some(
        (e) =>
          e.source.endsWith('/eu-adk-agent') &&
          e.target.endsWith('/re-us-1') &&
          e.relation === 'cross_region',
      ),
    ).toBe(true);

    // Missing/cross-project OAuth creates explicit ExternalTarget node + broken edge instead of silently dropping
    const extNode = result.current.nodes.find((n) => n.type === 'ExternalTarget');
    expect(extNode?.id).toContain('missing-oauth');
    expect(
      result.current.edges.some(
        (e) => e.source.endsWith('/eu-adk-agent') && e.target === extNode?.id && e.relation === 'broken',
      ),
    ).toBe(true);
  });

  it('surfaces 403 PERMISSION_DENIED errors as actionable scan warnings instead of silently swallowing them', async () => {
    (api.listAuthorizations as any).mockResolvedValue({ authorizations: [] });
    (api.listCloudRunServices as any).mockImplementation((_cfg: unknown, loc: string) => {
      if (loc === 'us-central1') {
        return Promise.reject(new Error('403 PERMISSION_DENIED: roles/run.viewer required'));
      }
      return Promise.resolve({ services: [] });
    });
    (api.listResources as any).mockResolvedValue({});

    const { result } = renderHook(() => useArchitectureScanner('123'));
    await act(async () => {
      await result.current.scan();
    });

    expect(result.current.warnings.length).toBeGreaterThanOrEqual(1);
    expect(result.current.warnings[0].scope).toContain('Cloud Run (us-central1)');
    expect(result.current.warnings[0].message).toContain('403 PERMISSION_DENIED');
  });

  it('parses missing Cloud Run service.location from service.name, falls back safely on malformed name, and deduplicates overlapping edges', async () => {
    (api.listAuthorizations as any).mockResolvedValue({ authorizations: [] });
    (api.listCloudRunServices as any).mockImplementation((_cfg: unknown, loc: string) => {
      if (loc === 'asia-northeast1') {
        return Promise.resolve({
          services: [
            {
              name: 'projects/123/locations/asia-northeast1/services/mcp-gateway',
              uri: 'https://mcp-gateway.run.app',
              createTime: '2026-01-01T00:00:00Z',
              updateTime: '2026-01-01T00:00:00Z',
            },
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
      dataStoreIds: ['ds-1', 'ds-1'],
    });

    const { result } = renderHook(() => useArchitectureScanner('123'));
    await act(async () => {
      await result.current.scan();
    });

    expect(result.current.nodes.some((n) => n.id.includes('undefined'))).toBe(false);
    expect(
      result.current.nodes.some(
        (n) => n.id === 'projects/123/locations/asia-northeast1/services/mcp-gateway',
      ),
    ).toBe(true);
    expect(
      result.current.edges.some(
        (e) =>
          e.source === 'projects/123/locations/us-central1' &&
          e.target === 'malformed-cloud-run-service',
      ),
    ).toBe(true);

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
  });

  it('discovers IdentityProvider, LicensePool, VanityDomain, CmekKey, AgentGateway, TelemetrySink, and RegistrySkill from live GCP APIs', async () => {
    (api.listAuthorizations as any).mockResolvedValue({ authorizations: [] });
    (api.listCloudRunServices as any).mockResolvedValue({ services: [] });
    (api.listLoggingSinks as any).mockResolvedValue({
      sinks: [
        {
          name: 'ge-audit-bq-sink',
          destination: 'bigquery.googleapis.com/projects/123/datasets/ge_logs',
          filter: 'resource.type="discoveryengine.googleapis.com/Engine"',
        },
      ],
    });
    (api.listManagedSslCertificates as any).mockResolvedValue({
      items: [
        {
          name: 'ai-portal-cert',
          managed: { domains: ['ai.customer.com'], status: 'ACTIVE' },
        },
      ],
    });
    (api.getAclConfig as any).mockResolvedValue({
      idpConfig: {
        idpType: 'THIRD_PARTY',
        externalIdpConfig: { workforcePoolName: 'locations/global/workforcePools/okta-corp' },
      },
    });
    (api.listLicenseConfigs as any).mockResolvedValue({
      licenseConfigs: [
        {
          name: 'projects/123/locations/global/licenseConfigs/ent-plus',
          displayName: 'Enterprise Plus Pool',
          subscriptionTier: 'SUBSCRIPTION_TIER_SEARCH_AND_ASSISTANT',
          licenseCount: 500,
          state: 'ACTIVE',
        },
      ],
    });
    (api.listRegistrySkills as any).mockResolvedValue([
      {
        name: 'projects/123/locations/global/skills/sec-review',
        displayName: 'Security Review Skill',
        skillId: 'sec-review',
      },
    ]);
    (api.listResources as any).mockImplementation((type: string, cfg: { appLocation: string }) => {
      if (type === 'engines' && cfg.appLocation === 'global') {
        return Promise.resolve({
          engines: [
            {
              name: 'projects/123/locations/global/collections/default_collection/engines/corp-hub',
              displayName: 'Corp Hub',
            },
          ],
        });
      }
      if (type === 'assistants' && cfg.appLocation === 'global') {
        return Promise.resolve({
          assistants: [
            {
              name: 'projects/123/locations/global/collections/default_collection/engines/corp-hub/assistants/default_assistant',
              displayName: 'Default Assistant',
            },
          ],
        });
      }
      if (type === 'agents' && cfg.appLocation === 'global') {
        return Promise.resolve({
          agents: [
            {
              name: 'projects/123/locations/global/collections/default_collection/engines/corp-hub/assistants/default_assistant/agents/sec-skill',
              displayName: 'Sec Skill',
              skillAgentDefinition: {
                agentRegistrySkill: 'projects/123/locations/global/skills/sec-review',
              },
            },
          ],
        });
      }
      return Promise.resolve({});
    });
    (api.getEngine as any).mockResolvedValue({
      name: 'projects/123/locations/global/collections/default_collection/engines/corp-hub',
      displayName: 'Corp Hub',
      cmekConfig: {
        kmsKey: 'projects/123/locations/global/keyRings/ge/cryptoKeys/main-key',
        state: 'ACTIVE',
      },
      agentGatewaySetting: {
        defaultEgressAgentGateway: {
          name: 'projects/123/locations/us-central1/agentGateways/corp-egress',
        },
      },
      searchEngineConfig: {
        requiredSubscriptionTier: 'SUBSCRIPTION_TIER_SEARCH_AND_ASSISTANT',
      },
    });

    const { result } = renderHook(() => useArchitectureScanner('123'));
    await act(async () => {
      await result.current.scan();
    });

    expect(result.current.nodes.some((n) => n.type === 'IdentityProvider' && n.label === 'okta-corp')).toBe(true);
    expect(result.current.nodes.some((n) => n.type === 'LicensePool' && n.label === 'Enterprise Plus Pool')).toBe(true);
    expect(result.current.nodes.some((n) => n.type === 'VanityDomain' && n.label === 'ai.customer.com')).toBe(true);
    expect(result.current.nodes.some((n) => n.type === 'CmekKey' && n.label === 'main-key')).toBe(true);
    expect(result.current.nodes.some((n) => n.type === 'AgentGateway' && n.label === 'corp-egress')).toBe(true);
    expect(result.current.nodes.some((n) => n.type === 'TelemetrySink' && n.label === 'ge-audit-bq-sink')).toBe(true);
    expect(result.current.nodes.some((n) => n.type === 'RegistrySkill' && n.label === 'Security Review Skill')).toBe(true);

    // Verify real edges connect everything to the Engine / Skill
    expect(result.current.edges.some((e) => e.relation === 'authenticates' && e.target.endsWith('/corp-hub'))).toBe(true);
    expect(result.current.edges.some((e) => e.relation === 'entitled_by' && e.target.endsWith('/corp-hub'))).toBe(true);
    expect(result.current.edges.some((e) => e.relation === 'logs_to' && e.source.endsWith('/corp-hub'))).toBe(true);
    expect(
      result.current.edges.some(
        (e) =>
          e.source.endsWith('/sec-skill') &&
          e.target === 'projects/123/locations/global/skills/sec-review' &&
          e.relation === 'uses_skill',
      ),
    ).toBe(true);
  });

  it('resolves federated connector DataStore refs from getAgentView to parent DataConnectors without 404s, while still flagging genuinely missing DataStores', async () => {
    (api.listAuthorizations as any).mockResolvedValue({ authorizations: [] });
    (api.listCloudRunServices as any).mockResolvedValue({ services: [] });
    (api.listCollections as any).mockImplementation((cfg: { appLocation: string }) => {
      if (cfg.appLocation === 'global') {
        return Promise.resolve({
          collections: [
            {
              name: 'projects/123/locations/global/collections/outlook-federated_1772032429786',
              displayName: 'Outlook Federated',
            },
          ],
        });
      }
      if (cfg.appLocation === 'eu') {
        return Promise.resolve({
          collections: [
            {
              name: 'projects/123/locations/eu/collections/eu-jira-federated_1773173592634',
              displayName: 'EU Jira Federated',
            },
          ],
        });
      }
      return Promise.resolve({ collections: [] });
    });

    (api.getDataConnector as any).mockImplementation(
      (cfg: { appLocation: string; collectionId: string }) => {
        if (cfg.collectionId === 'outlook-federated_1772032429786') {
          return Promise.resolve({
            name: 'projects/123/locations/global/collections/outlook-federated_1772032429786/dataConnector',
            dataSource: 'outlook',
            state: 'ACTIVE',
          });
        }
        if (cfg.collectionId === 'eu-jira-federated_1773173592634') {
          return Promise.resolve({
            name: 'projects/123/locations/eu/collections/eu-jira-federated_1773173592634/dataConnector',
            dataSource: 'jira',
            state: 'ACTIVE',
          });
        }
        return Promise.reject(new Error('404 Not Found'));
      },
    );

    (api.listResources as any).mockImplementation((type: string, cfg: { appLocation: string }) => {
      if (type === 'engines' && cfg.appLocation === 'global') {
        return Promise.resolve({
          engines: [
            {
              name: 'projects/123/locations/global/collections/default_collection/engines/fed-app',
              displayName: 'Federated App',
            },
          ],
        });
      }
      if (type === 'assistants' && cfg.appLocation === 'global') {
        return Promise.resolve({
          assistants: [
            {
              name: 'projects/123/locations/global/collections/default_collection/engines/fed-app/assistants/default_assistant',
              displayName: 'Default Assistant',
            },
          ],
        });
      }
      if (type === 'agents' && cfg.appLocation === 'global') {
        return Promise.resolve({
          agents: [
            {
              name: 'projects/123/locations/global/collections/default_collection/engines/fed-app/assistants/default_assistant/agents/fed-agent',
              displayName: 'Federated Agent',
            },
          ],
        });
      }
      return Promise.resolve({});
    });

    (api.getEngine as any).mockResolvedValue({
      name: 'projects/123/locations/global/collections/default_collection/engines/fed-app',
      displayName: 'Federated App',
    });

    // getAgentView returns default_collection-normalized paths for federated entities + 1 genuinely missing store
    (api.getAgentView as any).mockResolvedValue({
      tools: [
        {
          dataStore:
            'projects/123/locations/global/collections/default_collection/dataStores/outlook-federated_1772032429786_mail',
        },
        {
          dataStore:
            'projects/123/locations/global/collections/default_collection/dataStores/eu-jira-federated_1773173592634_project',
        },
        {
          dataStore:
            'projects/123/locations/global/collections/default_collection/dataStores/deleted-store-404',
        },
      ],
    });
    (api.getDataStore as any).mockRejectedValue(new Error('DataStore deleted-store-404 not found'));

    const { result } = renderHook(() => useArchitectureScanner('123'));
    await act(async () => {
      await result.current.scan();
    });

    // Federated entity refs must link cleanly to their parent DataConnector nodes with ZERO api.getDataStore calls for them
    expect(
      result.current.edges.some(
        (e) =>
          e.source.endsWith('/fed-agent') &&
          e.target ===
            'projects/123/locations/global/collections/outlook-federated_1772032429786/dataConnector' &&
          e.relation === 'grounded_by',
      ),
    ).toBe(true);
    expect(
      result.current.edges.some(
        (e) =>
          e.source.endsWith('/fed-agent') &&
          e.target ===
            'projects/123/locations/eu/collections/eu-jira-federated_1773173592634/dataConnector' &&
          e.relation === 'grounded_by',
      ),
    ).toBe(true);

    // Only the genuinely missing DataStore triggers api.getDataStore and creates a broken/unresolved node
    expect(api.getDataStore).toHaveBeenCalledTimes(1);
    expect(api.getDataStore).toHaveBeenCalledWith(
      'projects/123/locations/global/collections/default_collection/dataStores/deleted-store-404',
      expect.any(Object),
    );
    const brokenNode = result.current.nodes.find((n) => n.id.endsWith('/deleted-store-404'));
    expect(brokenNode?.status).toBe('warning');
    expect(
      result.current.edges.some(
        (e) => e.source.endsWith('/fed-agent') && e.target === brokenNode?.id && e.relation === 'broken',
      ),
    ).toBe(true);
  });

  it('formats A2A external URLs cleanly without empty or generic labels and matches Cloud Run URLs across trailing slashes', async () => {
    expect(formatTargetDisplayLabel('https://ext-agent.run.app/')).toBe('ext-agent.run.app');
    expect(formatTargetDisplayLabel('https://ext-agent.run.app/a2a')).toBe('ext-agent.run.app/a2a');
    expect(formatTargetDisplayLabel('https://ext-agent.run.app/a2a/')).toBe('ext-agent.run.app/a2a');
    expect(formatTargetDisplayLabel('projects/123/locations/global/authorizations/my-auth/')).toBe(
      'my-auth',
    );

    (api.listAuthorizations as any).mockResolvedValue({ authorizations: [] });
    (api.listCloudRunServices as any).mockImplementation((cfg: { appLocation: string }) => {
      if (cfg.appLocation === 'us-central1') {
        return Promise.resolve({
          services: [
            {
              name: 'projects/123/locations/us-central1/services/known-a2a-svc',
              uri: 'https://known-a2a-svc-abc.us-central1.run.app/',
            },
          ],
        });
      }
      return Promise.resolve({ services: [] });
    });
    (api.listResources as any).mockImplementation((type: string, cfg: { appLocation: string }) => {
      if (type === 'engines' && cfg.appLocation === 'global') {
        return Promise.resolve({
          engines: [
            {
              name: 'projects/123/locations/global/collections/default_collection/engines/a2a-app',
              displayName: 'A2A App',
            },
          ],
        });
      }
      if (type === 'assistants' && cfg.appLocation === 'global') {
        return Promise.resolve({
          assistants: [
            {
              name: 'projects/123/locations/global/collections/default_collection/engines/a2a-app/assistants/default_assistant',
              displayName: 'Default Assistant',
            },
          ],
        });
      }
      if (type === 'agents' && cfg.appLocation === 'global') {
        return Promise.resolve({
          agents: [
            {
              name: 'projects/123/locations/global/collections/default_collection/engines/a2a-app/assistants/default_assistant/agents/local-a2a',
              displayName: 'Local A2A',
              a2aAgentDefinition: {
                jsonAgentCard: JSON.stringify({
                  url: 'https://known-a2a-svc-abc.us-central1.run.app/a2a',
                }),
              },
            },
            {
              name: 'projects/123/locations/global/collections/default_collection/engines/a2a-app/assistants/default_assistant/agents/ext-trailing-slash',
              displayName: 'Ext Slash A2A',
              a2aAgentDefinition: {
                jsonAgentCard: JSON.stringify({ url: 'https://partner-agent.example.com/' }),
              },
            },
            {
              name: 'projects/123/locations/global/collections/default_collection/engines/a2a-app/assistants/default_assistant/agents/ext-a2a-suffix',
              displayName: 'Ext Path A2A',
              a2aAgentDefinition: {
                jsonAgentCard: JSON.stringify({ url: 'https://other-partner.example.com/a2a' }),
              },
            },
          ],
        });
      }
      return Promise.resolve({});
    });
    (api.getEngine as any).mockResolvedValue({
      name: 'projects/123/locations/global/collections/default_collection/engines/a2a-app',
      displayName: 'A2A App',
    });
    (api.getAgentView as any).mockResolvedValue({});

    const { result } = renderHook(() => useArchitectureScanner('123'));
    await act(async () => {
      await result.current.scan();
    });

    // Local A2A agent matches Cloud Run service despite trailing slash difference on service.uri
    expect(
      result.current.edges.some(
        (e) =>
          e.source.endsWith('/local-a2a') &&
          e.target === 'projects/123/locations/us-central1/services/known-a2a-svc' &&
          e.relation === 'invokes',
      ),
    ).toBe(true);

    // External A2A endpoints receive readable hostname/path labels (never '' or 'a2a')
    const extSlashNode = result.current.nodes.find(
      (n) => n.id === 'https://partner-agent.example.com/',
    );
    expect(extSlashNode?.type).toBe('ExternalTarget');
    expect(extSlashNode?.label).toBe('partner-agent.example.com');

    const extPathNode = result.current.nodes.find(
      (n) => n.id === 'https://other-partner.example.com/a2a',
    );
    expect(extPathNode?.type).toBe('ExternalTarget');
    expect(extPathNode?.label).toBe('other-partner.example.com/a2a');
  });

  it('aggregates private agent getAgentView permission_denied errors into one summary line while preserving non-permission errors', async () => {
    (api.listAuthorizations as any).mockResolvedValue({ authorizations: [] });
    (api.listCloudRunServices as any).mockResolvedValue({ services: [] });
    (api.listResources as any).mockImplementation((type: string, cfg: { appLocation: string }) => {
      if (type === 'engines' && cfg.appLocation === 'global') {
        return Promise.resolve({
          engines: [
            {
              name: 'projects/123/locations/global/collections/default_collection/engines/priv-app',
              displayName: 'Private Agents App',
            },
          ],
        });
      }
      if (type === 'assistants' && cfg.appLocation === 'global') {
        return Promise.resolve({
          assistants: [
            {
              name: 'projects/123/locations/global/collections/default_collection/engines/priv-app/assistants/default_assistant',
              displayName: 'Default Assistant',
            },
          ],
        });
      }
      if (type === 'agents' && cfg.appLocation === 'global') {
        return Promise.resolve({
          agents: [
            {
              name: 'projects/123/locations/global/collections/default_collection/engines/priv-app/assistants/default_assistant/agents/priv-1',
              displayName: 'Private Agent 1',
            },
            {
              name: 'projects/123/locations/global/collections/default_collection/engines/priv-app/assistants/default_assistant/agents/priv-2',
              displayName: 'Private Agent 2',
            },
            {
              name: 'projects/123/locations/global/collections/default_collection/engines/priv-app/assistants/default_assistant/agents/broken-500',
              displayName: 'Broken 500 Agent',
            },
          ],
        });
      }
      return Promise.resolve({});
    });
    (api.getEngine as any).mockResolvedValue({
      name: 'projects/123/locations/global/collections/default_collection/engines/priv-app',
      displayName: 'Private Agents App',
    });
    (api.getAgentView as any).mockImplementation((agentName: string) => {
      if (agentName.endsWith('/broken-500')) {
        return Promise.reject(new Error('500 INTERNAL backend crash'));
      }
      return Promise.reject(
        new Error('generic::permission_denied: User does not have permissions to view this agent.'),
      );
    });

    const { result } = renderHook(() => useArchitectureScanner('123'));
    await act(async () => {
      await result.current.scan();
    });

    // Two permission_denied errors collapse into ONE summary log
    const summaryLogs = result.current.logs.filter((l) =>
      l.includes('Skipped getAgentView for 2 private/restricted user-owned agent(s)'),
    );
    expect(summaryLogs).toHaveLength(1);
    expect(
      result.current.logs.some((l) => l.includes('Could not get agent view for Private Agent 1')),
    ).toBe(false);

    // Non-permission 500 error MUST still be logged individually
    expect(
      result.current.logs.some(
        (l) =>
          l.includes('Could not get agent view for Broken 500 Agent') &&
          l.includes('500 INTERNAL backend crash'),
      ),
    ).toBe(true);
  });

  it('discovers VPC networks, PSC-I attachments, PSC endpoints, Agent Gateways, AuthzPolicies, Cloud Armor, VPC-SC perimeters, CMEK, Model Armor floor, and Agent Registry MCP/Agents/Endpoints', async () => {
    (api.listAuthorizations as any).mockResolvedValue({ authorizations: [] });
    (api.listVpcNetworks as any).mockResolvedValue({
      items: [{ name: 'corp-vpc', autoCreateSubnetworks: false }],
    });
    (api.listNetworkAttachments as any).mockResolvedValue({
      items: {
        'regions/us-central1': {
          networkAttachments: [
            {
              name: 'vertex-psci-na',
              network: 'https://www.googleapis.com/compute/v1/projects/123/global/networks/corp-vpc',
              connectionPreference: 'ACCEPT_AUTOMATIC',
              connectionEndpoints: [{ status: 'ACCEPTED' }],
            },
          ],
        },
      },
    });
    (api.listAggregatedForwardingRules as any).mockResolvedValue({
      items: {
        global: {
          forwardingRules: [
            {
              name: 'psc-googleapis-ep',
              IPAddress: '10.10.0.5',
              target: 'vpc-sc',
              network: 'projects/123/global/networks/corp-vpc',
              creationTimestamp: '2026-01-01',
            },
          ],
        },
      },
    });
    (api.listDnsZones as any).mockResolvedValue({
      managedZones: [
        {
          name: 'corp-private-zone',
          dnsName: 'internal.corp.example.',
          visibility: 'private',
          privateVisibilityConfig: {
            networks: [{ networkUrl: 'projects/123/global/networks/corp-vpc' }],
          },
        },
      ],
    });
    (api.listSecurityPolicies as any).mockResolvedValue({
      items: [{ name: 'ge-waf-policy', type: 'CLOUD_ARMOR', rules: [{ priority: 1000, action: 'allow' }] }],
    });
    (api.listAgentGateways as any).mockResolvedValue({
      agentGateways: [
        {
          name: 'projects/123/locations/us-central1/agentGateways/corp-agw',
          protocols: ['MCP', 'HTTP'],
          networkConfig: {
            dnsPeeringConfig: {
              domains: ['mcp.internal.corp.'],
              targetNetwork: 'projects/123/global/networks/corp-vpc',
            },
          },
        },
      ],
    });
    (api.listAuthzPolicies as any).mockResolvedValue({
      authzPolicies: [
        {
          name: 'projects/123/locations/us-central1/authzPolicies/agw-allow-mcp',
          action: 'ALLOW',
          target: {
            resources: ['projects/123/locations/us-central1/agentGateways/corp-agw'],
          },
          httpRules: [{}],
        },
      ],
    });
    (api.discoverVpcScPerimetersForProject as any).mockResolvedValue({
      orgId: '99999',
      perimeters: [
        {
          name: 'accessPolicies/777/servicePerimeters/ge_prod_perimeter',
          title: 'GE Prod Perimeter',
          perimeterType: 'PERIMETER_TYPE_REGULAR',
          status: {
            resources: ['projects/123'],
            restrictedServices: ['discoveryengine.googleapis.com', 'aiplatform.googleapis.com'],
          },
        },
      ],
    });
    (api.getFloorSetting as any).mockResolvedValue({
      name: 'projects/123/locations/global/floorSetting',
      enableFloorSettingEnforcement: true,
      integratedServices: ['AI_PLATFORM'],
    });
    (api.listAllReasoningEngines as any).mockImplementation((cfg: { reasoningEngineLocation: string }) => {
      if (cfg.reasoningEngineLocation === 'us-central1') {
        return Promise.resolve([
          {
            name: 'projects/123/locations/us-central1/reasoningEngines/re-psci-1',
            displayName: 'PSC-I Agent Runtime',
            encryptionSpec: {
              kmsKeyName: 'projects/123/locations/us-central1/keyRings/ai/cryptoKeys/vertex-key',
            },
            spec: {
              deploymentSpec: {
                pscInterfaceConfig: {
                  networkAttachment: 'projects/123/regions/us-central1/networkAttachments/vertex-psci-na',
                },
              },
            },
          },
        ]);
      }
      return Promise.resolve([]);
    });
    (api.listCloudRunServices as any).mockImplementation((cfg: { appLocation: string }) => {
      if (cfg.appLocation === 'us-central1') {
        return Promise.resolve({
          services: [
            {
              name: 'projects/123/locations/us-central1/services/internal-a2a',
              uri: 'https://internal-a2a.run.app',
              ingress: 'INGRESS_TRAFFIC_INTERNAL_ONLY',
              template: {
                vpcAccess: { networkInterfaces: [{ network: 'corp-vpc' }] },
                encryptionKey: 'projects/123/locations/us-central1/keyRings/ai/cryptoKeys/cr-key',
              },
            },
          ],
        });
      }
      return Promise.resolve({ services: [] });
    });
    (api.listCmekConfigs as any).mockImplementation((cfg: { appLocation: string }) => {
      if (cfg.appLocation === 'global') {
        return Promise.resolve({
          cmekConfigs: [
            {
              name: 'projects/123/locations/global/cmekConfigs/default_cmek_config',
              kmsKey: 'projects/123/locations/global/keyRings/ge/cryptoKeys/ge-master',
              state: 'ACTIVE',
              isDefault: true,
            },
          ],
        });
      }
      return Promise.resolve({ cmekConfigs: [] });
    });
    (api.listRegistryMcpServers as any).mockImplementation((cfg: { appLocation: string }) =>
      cfg.appLocation === 'global'
        ? Promise.resolve([
            {
              name: 'projects/123/locations/global/mcpServers/jira-mcp',
              displayName: 'Jira Governed MCP',
              tools: [{ name: 'create_issue' }],
            },
          ])
        : Promise.resolve([]),
    );
    (api.listRegistryAgents as any).mockImplementation((cfg: { appLocation: string }) =>
      cfg.appLocation === 'global'
        ? Promise.resolve([
            {
              name: 'projects/123/locations/global/agents/catalog-agent',
              displayName: 'Catalog Agent',
              version: '1.0',
            },
          ])
        : Promise.resolve([]),
    );
    (api.listRegistryEndpoints as any).mockImplementation((cfg: { appLocation: string }) =>
      cfg.appLocation === 'global'
        ? Promise.resolve([
            {
              name: 'projects/123/locations/global/endpoints/mcp-ep',
              displayName: 'MCP Endpoint',
            },
          ])
        : Promise.resolve([]),
    );
    (api.listResources as any).mockImplementation((type: string, cfg: { appLocation: string }) => {
      if (type === 'engines' && cfg.appLocation === 'global') {
        return Promise.resolve({
          engines: [
            {
              name: 'projects/123/locations/global/collections/default_collection/engines/ent-app',
              displayName: 'Enterprise App',
            },
          ],
        });
      }
      return Promise.resolve({});
    });
    (api.getEngine as any).mockResolvedValue({
      name: 'projects/123/locations/global/collections/default_collection/engines/ent-app',
      displayName: 'Enterprise App',
    });

    const { result } = renderHook(() => useArchitectureScanner('123'));
    await act(async () => {
      await result.current.scan();
    });

    // Verify every single networking, security & Agent Platform node type was created
    expect(result.current.nodes.some((n) => n.type === 'VpcNetwork' && n.label === 'corp-vpc')).toBe(true);
    expect(result.current.nodes.some((n) => n.type === 'NetworkAttachment' && n.label === 'vertex-psci-na')).toBe(true);
    expect(result.current.nodes.some((n) => n.type === 'PscEndpoint' && n.subtype === 'PSC (vpc-sc)')).toBe(true);
    expect(result.current.nodes.some((n) => n.type === 'DnsZone' && n.subtype === 'Private DNS')).toBe(true);
    expect(result.current.nodes.some((n) => n.type === 'CloudArmorPolicy' && n.label === 'ge-waf-policy')).toBe(true);
    expect(result.current.nodes.some((n) => n.type === 'AgentGateway' && n.label === 'corp-agw')).toBe(true);
    expect(result.current.nodes.some((n) => n.type === 'AuthzPolicy' && n.label === 'agw-allow-mcp')).toBe(true);
    expect(result.current.nodes.some((n) => n.type === 'VpcScPerimeter' && n.label === 'GE Prod Perimeter')).toBe(true);
    expect(result.current.nodes.some((n) => n.type === 'ModelArmorTemplate' && n.subtype === 'Project Floor Policy')).toBe(true);
    expect(result.current.nodes.some((n) => n.type === 'CmekKey' && n.label === 'ge-master')).toBe(true);
    expect(result.current.nodes.some((n) => n.type === 'CmekKey' && n.label === 'vertex-key')).toBe(true);
    expect(result.current.nodes.some((n) => n.type === 'RegistryMcpServer' && n.label === 'Jira Governed MCP')).toBe(true);
    expect(result.current.nodes.some((n) => n.type === 'RegistryAgent' && n.label === 'Catalog Agent')).toBe(true);
    expect(result.current.nodes.some((n) => n.type === 'RegistryEndpoint' && n.label === 'MCP Endpoint')).toBe(true);

    // Verify real wiring edges: ReasoningEngine -> PSC-I -> VPC, CloudRun -> VPC & CMEK, AuthzPolicy -> AgentGateway -> VPC, VPC-SC -> Project
    expect(
      result.current.edges.some(
        (e) =>
          e.source.endsWith('/re-psci-1') &&
          e.target.endsWith('/networkAttachments/vertex-psci-na') &&
          e.relation === 'invokes',
      ),
    ).toBe(true);
    expect(
      result.current.edges.some(
        (e) =>
          e.source.endsWith('/networkAttachments/vertex-psci-na') &&
          e.target.endsWith('/networks/corp-vpc') &&
          e.relation === 'invokes',
      ),
    ).toBe(true);
    expect(
      result.current.edges.some(
        (e) =>
          e.source.endsWith('/services/internal-a2a') &&
          e.target.endsWith('/networks/corp-vpc') &&
          e.relation === 'invokes',
      ),
    ).toBe(true);
    expect(
      result.current.edges.some(
        (e) =>
          e.source.endsWith('/authzPolicies/agw-allow-mcp') &&
          e.target.endsWith('/agentGateways/corp-agw') &&
          e.relation === 'guarded_by',
      ),
    ).toBe(true);
    expect(
      result.current.edges.some(
        (e) =>
          e.source.endsWith('/servicePerimeters/ge_prod_perimeter') &&
          e.target === 'projects/123' &&
          e.relation === 'guarded_by',
      ),
    ).toBe(true);
  });

  it('surfaces an explicit warning when Org-level IAM denies VPC-SC inspection instead of fabricating compliance', async () => {
    (api.listAuthorizations as any).mockResolvedValue({ authorizations: [] });
    (api.listCloudRunServices as any).mockResolvedValue({ services: [] });
    (api.listResources as any).mockResolvedValue({});
    (api.discoverVpcScPerimetersForProject as any).mockResolvedValue({
      perimeters: [],
      orgId: '99999',
      accessDeniedReason: 'Org-level Access Context Manager permission required (403 PERMISSION_DENIED).',
    });

    const { result } = renderHook(() => useArchitectureScanner('123'));
    await act(async () => {
      await result.current.scan();
    });

    expect(result.current.nodes.filter((n) => n.type === 'VpcScPerimeter')).toHaveLength(0);
    expect(
      result.current.warnings.some(
        (w) => w.scope === 'VPC-SC Perimeter' && w.message.includes('403 PERMISSION_DENIED'),
      ),
    ).toBe(true);
  });
});
