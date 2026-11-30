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

import { useState, useRef, useCallback, useEffect } from 'react';
import {
  GraphNode,
  GraphEdge,
  GraphEdgeRelation,
  AppEngine,
  Assistant,
  Agent,
  Config,
  ArchitectureScanWarning,
} from '../types';
import { toErrorMessage } from '../utils/errors';
import { GEMINI_ENTERPRISE_LOCATION_IDS } from '../utils/locations';
import { isSkillAgentResource } from '../utils/skillExportUtils';
import {
  extractLocationFromId,
  isCrossRegionResidencyDrift,
} from '../components/architecture/architectureUtils';
import * as api from '../services/apiService';

export const ALL_REASONING_ENGINE_LOCATIONS = [
  'us-central1',
  'us-east1',
  'us-east4',
  'us-west1',
  'europe-west1',
  'europe-west2',
  'europe-west4',
  'asia-east1',
  'asia-southeast1',
];

export const ALL_DISCOVERY_LOCATIONS = [...GEMINI_ENTERPRISE_LOCATION_IDS];

export const ALL_CLOUD_RUN_LOCATIONS = [
  'us-central1',
  'us-east1',
  'us-east4',
  'us-west1',
  'europe-west1',
  'europe-west2',
  'europe-west4',
  'northamerica-northeast1',
  'asia-northeast1',
  'asia-southeast1',
  'southamerica-east1',
];

const SCAN_CONCURRENCY = 6;

interface CachedArchitectureScan {
  nodes: GraphNode[];
  edges: GraphEdge[];
  logs: string[];
  warnings: ArchitectureScanWarning[];
  scannedLocations: string[];
  lastScannedAt: string;
}

const architectureScanCache = new Map<string, CachedArchitectureScan>();

export function clearArchitectureScanCache(projectNumber?: string): void {
  if (projectNumber) {
    architectureScanCache.delete(projectNumber);
  } else {
    architectureScanCache.clear();
  }
}

async function runWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let nextIndex = 0;
  const runners = Array.from(
    { length: Math.min(Math.max(1, limit), items.length) },
    async () => {
      while (nextIndex < items.length) {
        const current = nextIndex++;
        results[current] = await worker(items[current]);
      }
    },
  );
  await Promise.all(runners);
  return results;
}

function isActionablePermissionOrServerError(message: string): boolean {
  return /401|403|PERMISSION_DENIED|UNAUTHENTICATED|500|503|INTERNAL|UNAVAILABLE/i.test(
    message,
  );
}

function detectAgentSubtype(agent: Agent): string {
  if (agent.adkAgentDefinition?.provisionedReasoningEngine?.reasoningEngine) {
    return 'ADK';
  }
  if (agent.a2aAgentDefinition?.jsonAgentCard) {
    return 'A2A';
  }
  if (agent.workflowAgentDefinition) {
    return 'Workflow';
  }
  if (
    agent.lowCodeAgentDefinition ||
    agent.noCodeAgentDefinition ||
    agent.agentDesignerAgentDefinition
  ) {
    return 'No-Code';
  }
  if (agent.managedAgentDefinition || agent.agentOrigin === 'GOOGLE') {
    return 'Managed';
  }
  return 'Agent';
}

function detectSkillSubtype(skill: Agent): string {
  const def = skill.skillAgentDefinition;
  const rec = skill as unknown as Record<string, unknown>;
  if (def?.geminiEnterpriseSkillConfig?.dataConnectorSkillConfig) {
    return '1P Connector';
  }
  if (rec.geminiEnterpriseSkillConfig || def?.geminiEnterpriseSkillConfig) {
    return 'Google (1P)';
  }
  if (def?.agentRegistrySkill || def?.skillRegistrySkill) {
    return 'Agent Registry';
  }
  if (def?.gcsUri || def?.importUri) {
    return 'Cloud Storage';
  }
  return 'SKILL.md';
}

export function formatTargetDisplayLabel(rawTargetId: string): string {
  const trimmed = rawTargetId.trim();
  if (!trimmed) return 'Unknown Target';

  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      const cleanPath = parsed.pathname.replace(/\/+$/, '');
      if (cleanPath && cleanPath.length <= 32) {
        return `${parsed.hostname}${cleanPath}`;
      }
      return parsed.hostname;
    } catch {
      // Fall through to path segment extraction if URL constructor rejects malformed URL
    }
  }

  const stripped = trimmed.replace(/\/+$/, '');
  return stripped.split('/').pop() || trimmed;
}

function normalizeUrl(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

function extractVpcNetworkName(networkRef?: string): string | null {
  if (!networkRef) return null;
  const match = networkRef.match(/\/networks\/([^/?#]+)/);
  if (match?.[1]) return match[1];
  const trimmed = networkRef.trim();
  if (!trimmed || trimmed.includes('/')) return null;
  return trimmed;
}

function extractProjectFromResource(ref?: string): string | null {
  if (!ref) return null;
  const match = ref.match(/projects\/([^/]+)/);
  return match?.[1] || null;
}

/**
 * Matches a DataStore resource name or short ID against already-discovered DataStore
 * and DataConnector nodes across collections and locations.
 * Handles federated connector entity refs returned by `:getAgentView` under
 * `.../locations/global/collections/default_collection/dataStores/<connectorColId>_<entity>`.
 */
function findMatchingDataStoreOrConnector(
  refOrId: string,
  preferredLocation: string | undefined,
  nodes: GraphNode[],
): GraphNode | undefined {
  const dsSuffixMatch = refOrId.match(
    /\/locations\/([^/]+)\/collections\/([^/]+)\/dataStores\/([^/]+)$/,
  );
  const refLoc = dsSuffixMatch?.[1] || extractLocationFromId(refOrId) || preferredLocation;
  const shortDsId =
    dsSuffixMatch?.[3] ||
    (refOrId.includes('/dataStores/') ? refOrId.split('/dataStores/')[1]?.split('/')[0] : refOrId);

  // Tier 1: Exact location + collection + dataStore ID match
  const exactMatch = dsSuffixMatch
    ? nodes.find((n) => n.type === 'DataStore' && n.id.endsWith(dsSuffixMatch[0]))
    : nodes.find((n) => n.type === 'DataStore' && n.id === refOrId);
  if (exactMatch) return exactMatch;

  if (!shortDsId) return undefined;

  // Tier 2: Same location, any collection (catches custom connector collections)
  if (refLoc) {
    const sameLocDs = nodes.find(
      (n) =>
        n.type === 'DataStore' &&
        (n.location === refLoc || extractLocationFromId(n.id) === refLoc) &&
        n.id.endsWith(`/dataStores/${shortDsId}`),
    );
    if (sameLocDs) return sameLocDs;
  }

  // Tier 3: Any location, same DataStore ID (catches global agentView refs to eu/us stores)
  const anyLocDs = nodes.find(
    (n) => n.type === 'DataStore' && n.id.endsWith(`/dataStores/${shortDsId}`),
  );
  if (anyLocDs) return anyLocDs;

  // Tier 4: Parent DataConnector match (federated entity refs like "<collectionId>_mail")
  const connectorMatches = nodes
    .filter((n) => n.type === 'DataConnector')
    .map((n) => {
      const colMatch = n.id.match(/\/collections\/([^/]+)\/dataConnector$/);
      const colId = colMatch?.[1];
      const entities = (n.data as { entities?: Array<{ dataStore?: string }> } | undefined)?.entities;
      const entityExactMatch =
        Array.isArray(entities) &&
        entities.some(
          (ent) =>
            typeof ent?.dataStore === 'string' &&
            ent.dataStore.endsWith(`/dataStores/${shortDsId}`),
        );
      const prefixScore =
        entityExactMatch
          ? Number.MAX_SAFE_INTEGER
          : colId && (shortDsId === colId || shortDsId.startsWith(`${colId}_`))
            ? colId.length
            : -1;
      const sameLoc =
        Boolean(refLoc) && (n.location === refLoc || extractLocationFromId(n.id) === refLoc);
      return { node: n, prefixScore, sameLoc };
    })
    .filter((m) => m.prefixScore >= 0)
    .sort((a, b) => {
      if (a.sameLoc !== b.sameLoc) return a.sameLoc ? -1 : 1;
      return b.prefixScore - a.prefixScore;
    });

  return connectorMatches[0]?.node;
}

export interface UseArchitectureScannerResult {
  nodes: GraphNode[];
  edges: GraphEdge[];
  logs: string[];
  warnings: ArchitectureScanWarning[];
  scannedLocations: string[];
  lastScannedAt: string | null;
  isLoading: boolean;
  error: string | null;
  elapsedSeconds: number;
  scan: () => Promise<void>;
  cancelScan: () => void;
  setNodes: React.Dispatch<React.SetStateAction<GraphNode[]>>;
  setEdges: React.Dispatch<React.SetStateAction<GraphEdge[]>>;
}

export function useArchitectureScanner(
  projectNumber: string,
): UseArchitectureScannerResult {
  const cached = projectNumber ? architectureScanCache.get(projectNumber) : undefined;
  const [nodes, setNodes] = useState<GraphNode[]>(cached?.nodes ?? []);
  const [edges, setEdges] = useState<GraphEdge[]>(cached?.edges ?? []);
  const [logs, setLogs] = useState<string[]>(cached?.logs ?? []);
  const [warnings, setWarnings] = useState<ArchitectureScanWarning[]>(
    cached?.warnings ?? [],
  );
  const [scannedLocations, setScannedLocations] = useState<string[]>(
    cached?.scannedLocations ?? [],
  );
  const [lastScannedAt, setLastScannedAt] = useState<string | null>(
    cached?.lastScannedAt ?? null,
  );
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  const abortRef = useRef<AbortController | null>(null);

  // Sync from cache when switching projects
  useEffect(() => {
    const projectCached = projectNumber
      ? architectureScanCache.get(projectNumber)
      : undefined;
    if (projectCached) {
      setNodes(projectCached.nodes);
      setEdges(projectCached.edges);
      setLogs(projectCached.logs);
      setWarnings(projectCached.warnings);
      setScannedLocations(projectCached.scannedLocations);
      setLastScannedAt(projectCached.lastScannedAt);
      setError(null);
    } else {
      setNodes([]);
      setEdges([]);
      setLogs([]);
      setWarnings([]);
      setScannedLocations([]);
      setLastScannedAt(null);
      setError(null);
    }
  }, [projectNumber]);

  // Track elapsed seconds during scan
  useEffect(() => {
    let interval: ReturnType<typeof setInterval> | null = null;
    if (isLoading) {
      interval = setInterval(() => {
        setElapsedSeconds((prev) => prev + 1);
      }, 1000);
    }
    return () => {
      if (interval) clearInterval(interval);
    };
  }, [isLoading]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (abortRef.current) {
        abortRef.current.abort();
      }
    };
  }, []);

  const cancelScan = useCallback(() => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    setIsLoading(false);
    setLogs((prev) => [
      ...prev,
      `[${new Date().toLocaleTimeString()}] Architecture scan cancelled by user.`,
    ]);
  }, []);

  const scan = useCallback(async () => {
    if (!projectNumber) {
      setError('Project ID/Number is required to scan the architecture.');
      return;
    }

    abortRef.current = new AbortController();
    const signal = abortRef.current.signal;
    setElapsedSeconds(0);
    setIsLoading(true);
    setError(null);
    setLogs([]);
    setWarnings([]);
    setNodes([]);
    setEdges([]);

    const collectedLogs: string[] = [];
    const collectedWarnings: ArchitectureScanWarning[] = [];

    const addLog = (message: string) => {
      const entry = `[${new Date().toLocaleTimeString()}] ${message}`;
      collectedLogs.push(entry);
      setLogs([...collectedLogs]);
    };

    const recordWarning = (scope: string, err: unknown) => {
      const msg = toErrorMessage(err);
      if (isActionablePermissionOrServerError(msg)) {
        collectedWarnings.push({ scope, message: msg });
      }
    };

    const newNodes: GraphNode[] = [];
    const newEdges: GraphEdge[] = [];
    const nodeById = new Map<string, GraphNode>();
    const foundEdgeIds = new Set<string>();

    const addNode = (node: GraphNode) => {
      const existing = nodeById.get(node.id);
      if (!existing) {
        const enriched: GraphNode = {
          ...node,
          location: node.location || extractLocationFromId(node.id),
        };
        newNodes.push(enriched);
        nodeById.set(node.id, enriched);
      } else {
        const prevData =
          typeof existing.data === 'object' && existing.data !== null
            ? existing.data
            : {};
        const nextData =
          typeof node.data === 'object' && node.data !== null ? node.data : {};
        existing.data = { ...prevData, ...nextData };
        if (node.location && !existing.location) existing.location = node.location;
        if (node.subtype && !existing.subtype) existing.subtype = node.subtype;
        if (node.status && !existing.status) existing.status = node.status;
        if (node.badges && node.badges.length > 0) {
          existing.badges = Array.from(
            new Set([...(existing.badges || []), ...node.badges]),
          );
        }
      }
    };

    const addEdge = (
      sourceId: string,
      targetId: string,
      relation: GraphEdgeRelation = 'contains',
      label?: string,
    ) => {
      const edgeId = `${sourceId}__to__${targetId}`;
      if (foundEdgeIds.has(edgeId)) return;
      if (nodeById.has(sourceId) && nodeById.has(targetId)) {
        foundEdgeIds.add(edgeId);
        newEdges.push({ id: edgeId, source: sourceId, target: targetId, relation, label });
      }
    };

    const ensureLocationNode = (projectNodeId: string, loc: string): string => {
      const locationNodeId = `${projectNodeId}/locations/${loc}`;
      if (!nodeById.has(locationNodeId)) {
        addNode({
          id: locationNodeId,
          type: 'Location',
          label: loc,
          location: loc,
          data: { name: locationNodeId },
        });
        addEdge(projectNodeId, locationNodeId, 'contains');
      }
      return locationNodeId;
    };

    const ensureCollectionNode = (
      projectNodeId: string,
      loc: string,
      collectionId: string,
      displayName?: string,
    ): string => {
      const locationNodeId = ensureLocationNode(projectNodeId, loc);
      const collectionNodeId = `projects/${projectNumber}/locations/${loc}/collections/${collectionId}`;
      if (!nodeById.has(collectionNodeId)) {
        addNode({
          id: collectionNodeId,
          type: 'Collection',
          label: displayName || collectionId,
          location: loc,
          data: { name: collectionNodeId },
        });
        addEdge(locationNodeId, collectionNodeId, 'contains');
      }
      return collectionNodeId;
    };

    /**
     * Resolves an edge target (creating an explicit `ExternalTarget` node instead of
     * silently dropping broken/cross-project/unscanned links) and flags DRZ cross-region drift.
     */
    const linkTargetOrExternal = (
      sourceId: string,
      rawTargetId: string,
      expectedType: string,
      relation: GraphEdgeRelation,
      sourceLocation?: string,
      matchedNodeId?: string,
    ) => {
      const targetId = matchedNodeId || rawTargetId;
      const existing = nodeById.get(targetId);
      if (existing) {
        const targetLoc = existing.location || extractLocationFromId(existing.id);
        const effectiveRel: GraphEdgeRelation =
          (relation === 'invokes' &&
            isCrossRegionResidencyDrift(sourceLocation, targetLoc))
            ? 'cross_region'
            : relation;
        addEdge(sourceId, existing.id, effectiveRel);
        return;
      }

      const targetLoc = extractLocationFromId(rawTargetId);
      const targetLabel = formatTargetDisplayLabel(rawTargetId);
      addLog(
        `UNRESOLVED_REF: ${sourceId.split('/').pop()} references ${expectedType} '${targetLabel}' which was not discovered in this project scan. Adding External/Unresolved node.`,
      );
      addNode({
        id: rawTargetId,
        type: 'ExternalTarget',
        label: targetLabel,
        location: targetLoc,
        subtype: expectedType,
        status: 'warning',
        badges: ['External / Unresolved'],
        data: {
          name: rawTargetId,
          expectedType,
          error: 'Not found in scanned project/regions (may be cross-project, deleted, or missing IAM permission).',
        },
      });
      addEdge(sourceId, rawTargetId, 'broken');
    };

    const apiConfig: Config = {
      projectId: projectNumber,
      appLocation: 'global',
      collectionId: '',
      appId: '',
      assistantId: '',
    };

    try {
      addLog('Starting parallel architecture scan...');

      const projectNodeId = `projects/${projectNumber}`;
      addNode({
        id: projectNodeId,
        type: 'Project',
        label: `Project (${projectNumber})`,
        data: { name: projectNodeId },
      });

      // Phase 1: Parallel scan of Authorizations, Vertex Agent Engines (paginated), and Cloud Run services
      addLog(
        `Scanning Authorizations (${ALL_DISCOVERY_LOCATIONS.length} locations), Agent Engines (${ALL_REASONING_ENGINE_LOCATIONS.length} regions), and Cloud Run (${ALL_CLOUD_RUN_LOCATIONS.length} regions) in parallel...`,
      );

      const [allAuthorizations, allReasoningEngines, allCloudRunServices] =
        await Promise.all([
          runWithConcurrency(ALL_DISCOVERY_LOCATIONS, SCAN_CONCURRENCY, async (loc) => {
            if (signal.aborted) return [];
            try {
              const res = await api.listAuthorizations({ ...apiConfig, appLocation: loc });
              return res.authorizations || [];
            } catch (e: unknown) {
              addLog(`NOTE: Could not fetch authorizations in ${loc}: ${toErrorMessage(e)}`);
              recordWarning(`Authorizations (${loc})`, e);
              return [];
            }
          }).then((res) => res.flat()),
          runWithConcurrency(
            ALL_REASONING_ENGINE_LOCATIONS,
            SCAN_CONCURRENCY,
            async (loc) => {
              if (signal.aborted) return [];
              try {
                if (typeof api.listAllReasoningEngines === 'function') {
                  return await api.listAllReasoningEngines({
                    ...apiConfig,
                    reasoningEngineLocation: loc,
                  });
                }
                const res = await api.listReasoningEngines({
                  ...apiConfig,
                  reasoningEngineLocation: loc,
                });
                return res.reasoningEngines || [];
              } catch (e: unknown) {
                addLog(`NOTE: Could not scan Agent Engines in ${loc}: ${toErrorMessage(e)}`);
                recordWarning(`Vertex Agent Engines (${loc})`, e);
                return [];
              }
            },
          ).then((res) => res.flat()),
          runWithConcurrency(ALL_CLOUD_RUN_LOCATIONS, SCAN_CONCURRENCY, async (loc) => {
            if (signal.aborted) return [];
            try {
              const res = await api.listCloudRunServices(
                {
                  projectId: projectNumber,
                  appLocation: loc,
                  collectionId: 'default_collection',
                  appId: '',
                },
                loc,
              );
              return res.services || [];
            } catch (e: unknown) {
              addLog(`NOTE: Could not scan Cloud Run in ${loc}: ${toErrorMessage(e)}`);
              recordWarning(`Cloud Run (${loc})`, e);
              return [];
            }
          }).then((res) => res.flat()),
        ]);

      if (signal.aborted) {
        addLog('Architecture scan cancelled.');
        return;
      }

      for (const auth of allAuthorizations) {
        const authLoc = extractLocationFromId(auth.name) || 'global';
        const locNodeId = ensureLocationNode(projectNodeId, authLoc);
        addNode({
          id: auth.name,
          type: 'Authorization',
          label: auth.name.split('/').pop() || auth.name,
          location: authLoc,
          subtype: 'OAuth 2.0',
          data: auth,
        });
        addEdge(locNodeId, auth.name, 'contains');
      }

      for (const re of allReasoningEngines) {
        const reLoc = extractLocationFromId(re.name) || 'us-central1';
        const locNodeId = ensureLocationNode(projectNodeId, reLoc);
        addNode({
          id: re.name,
          type: 'ReasoningEngine',
          label: re.displayName || re.name.split('/').pop() || 'Agent Engine',
          location: reLoc,
          subtype: 'Vertex AI',
          data: re,
        });
        addEdge(locNodeId, re.name, 'contains');
      }

      for (const service of allCloudRunServices) {
        const serviceLocation =
          service.location || extractLocationFromId(service.name) || 'us-central1';
        const locNodeId = ensureLocationNode(projectNodeId, serviceLocation);
        const serviceLabel =
          service.name?.split('/').pop() || service.name || 'Cloud Run Service';
        addNode({
          id: service.name,
          type: 'CloudRunService',
          label: serviceLabel,
          location: serviceLocation,
          subtype: 'Cloud Run',
          data: { ...service, location: serviceLocation },
        });
        addEdge(locNodeId, service.name, 'contains');
      }

      addLog(
        `Phase 1 complete: ${allAuthorizations.length} authorization(s), ${allReasoningEngines.length} Vertex Agent Engine(s), ${allCloudRunServices.length} Cloud Run service(s).`,
      );

      // Helper to resolve or register a VPC Network node (supporting Shared VPC host projects)
      const ensureVpcNetworkNode = (networkRef: string): string | null => {
        const netName = extractVpcNetworkName(networkRef);
        if (!netName) return null;
        const refProj = extractProjectFromResource(networkRef) || projectNumber;
        const existingByName = newNodes.find(
          (n) =>
            n.type === 'VpcNetwork' &&
            (n.id === `projects/${refProj}/global/networks/${netName}` ||
              n.id.endsWith(`/networks/${netName}`)),
        );
        if (existingByName) return existingByName.id;
        const isSharedVpc = refProj !== projectNumber;
        const vpcId = `projects/${refProj}/global/networks/${netName}`;
        addNode({
          id: vpcId,
          type: 'VpcNetwork',
          label: isSharedVpc ? `${netName} (Shared VPC)` : netName,
          location: 'global',
          subtype: isSharedVpc ? `Host: ${refProj}` : 'VPC Network',
          badges: isSharedVpc ? ['Shared VPC'] : undefined,
          data: { name: netName, selfLink: networkRef, hostProject: refProj },
        });
        return vpcId;
      };

      // Phase 1b: Project-Wide Networking, Perimeter, Agent Gateway, Model Armor & Telemetry Discovery
      const telemetrySinkIds: string[] = [];
      const vanityDomainIds: string[] = [];
      const discoveredAgentGatewayIds: string[] = [];
      await Promise.all([
        (async () => {
          if (typeof api.listLoggingSinks !== 'function') return;
          try {
            const sinkRes = await api.listLoggingSinks(projectNumber);
            const relevantSinks = (sinkRes?.sinks || []).filter((sink) => {
              const filter = String(sink.filter || '').toLowerCase();
              const dest = String(sink.destination || '').toLowerCase();
              return (
                filter.includes('discoveryengine') ||
                filter.includes('aiplatform') ||
                filter.includes('agent') ||
                dest.includes('bigquery.googleapis.com')
              );
            });
            for (const sink of relevantSinks) {
              const sinkId = `projects/${projectNumber}/sinks/${sink.name}`;
              const isBq = String(sink.destination || '').includes('bigquery.googleapis.com');
              addNode({
                id: sinkId,
                type: 'TelemetrySink',
                label: sink.name,
                location: 'global',
                subtype: isBq ? 'BigQuery Sink' : 'Log Sink',
                badges: sink.disabled ? ['Disabled'] : ['Active'],
                status: sink.disabled ? 'warning' : 'healthy',
                data: sink,
              });
              telemetrySinkIds.push(sinkId);
            }
          } catch (e: unknown) {
            addLog(`NOTE: Could not scan Cloud Logging sinks: ${toErrorMessage(e)}`);
          }
        })(),
        (async () => {
          if (typeof api.listManagedSslCertificates !== 'function') return;
          try {
            const sslRes = await api.listManagedSslCertificates(projectNumber);
            for (const cert of sslRes?.items || []) {
              const domains = cert.managed?.domains || [];
              if (domains.length === 0) continue;
              const certId = `projects/${projectNumber}/global/sslCertificates/${cert.name}`;
              const status = cert.managed?.status || 'UNKNOWN';
              addNode({
                id: certId,
                type: 'VanityDomain',
                label: domains[0],
                location: 'global',
                subtype: domains.length > 1 ? `+${domains.length - 1} domains` : 'Managed SSL',
                badges: [status],
                status: status === 'ACTIVE' ? 'healthy' : 'warning',
                data: cert,
              });
              vanityDomainIds.push(certId);
            }
          } catch (e: unknown) {
            addLog(`NOTE: Could not scan Managed SSL / Vanity Domains: ${toErrorMessage(e)}`);
          }
        })(),
        // VPC Networks
        (async () => {
          if (typeof api.listVpcNetworks !== 'function') return;
          try {
            const vpcRes = await api.listVpcNetworks(projectNumber);
            for (const net of vpcRes?.items || []) {
              if (!net?.name) continue;
              const vpcId = `projects/${projectNumber}/global/networks/${net.name}`;
              const isAuto = Boolean(net.autoCreateSubnetworks);
              addNode({
                id: vpcId,
                type: 'VpcNetwork',
                label: net.name,
                location: 'global',
                subtype: isAuto ? 'Auto VPC' : 'Custom VPC',
                data: net,
              });
            }
          } catch (e: unknown) {
            addLog(`NOTE: Could not scan VPC Networks: ${toErrorMessage(e)}`);
          }
        })(),
        // PSC-I Network Attachments (Compute Aggregated)
        (async () => {
          if (typeof api.listNetworkAttachments !== 'function') return;
          try {
            const naRes = await api.listNetworkAttachments(projectNumber, true);
            const itemsMap = naRes?.items || {};
            for (const [scopeKey, scopeVal] of Object.entries(itemsMap)) {
              const region = scopeKey.replace(/^regions\//, '') || 'global';
              for (const na of scopeVal?.networkAttachments || []) {
                if (!na?.name) continue;
                const naId = `projects/${projectNumber}/regions/${region}/networkAttachments/${na.name}`;
                const activeEndpoints = (na.connectionEndpoints || []).filter(
                  (ep) => ep.status === 'ACCEPTED',
                ).length;
                addNode({
                  id: naId,
                  type: 'NetworkAttachment',
                  label: na.name,
                  location: region,
                  subtype: 'PSC-I Attachment',
                  badges: [
                    na.connectionPreference === 'ACCEPT_MANUAL' ? 'Manual Approval' : 'PSC-I',
                    ...(activeEndpoints > 0 ? [`${activeEndpoints} active`] : []),
                  ],
                  data: na,
                });
                if (na.network) {
                  const vpcId = ensureVpcNetworkNode(na.network);
                  if (vpcId) addEdge(naId, vpcId, 'invokes');
                }
              }
            }
          } catch (e: unknown) {
            addLog(`NOTE: Could not scan PSC-I Network Attachments: ${toErrorMessage(e)}`);
          }
        })(),
        // PSC Endpoints & External LB Forwarding Rules
        (async () => {
          if (typeof api.listAggregatedForwardingRules !== 'function') return;
          try {
            const frRes = await api.listAggregatedForwardingRules(projectNumber);
            const itemsMap = frRes?.items || {};
            for (const [scopeKey, scopeVal] of Object.entries(itemsMap)) {
              const loc =
                scopeKey === 'global'
                  ? 'global'
                  : scopeKey.replace(/^regions\//, '') || 'global';
              for (const rule of scopeVal?.forwardingRules || []) {
                if (!rule?.name) continue;
                const targetLower = String(rule.target || '').toLowerCase();
                const isPscGoogleApis =
                  targetLower === 'all-apis' ||
                  targetLower === 'vpc-sc' ||
                  targetLower.endsWith('/all-apis') ||
                  targetLower.endsWith('/vpc-sc');
                const isPscServiceAttachment =
                  targetLower.includes('/serviceattachments/') || Boolean(rule.pscConnectionId);
                const isExternalLb =
                  String(rule.loadBalancingScheme || '').includes('EXTERNAL') ||
                  rule.name.startsWith('pscrl');
                if (!isPscGoogleApis && !isPscServiceAttachment && !isExternalLb) continue;

                const ruleId =
                  loc === 'global'
                    ? `projects/${projectNumber}/global/forwardingRules/${rule.name}`
                    : `projects/${projectNumber}/regions/${loc}/forwardingRules/${rule.name}`;
                const subtype = isPscGoogleApis
                  ? `PSC (${targetLower.includes('vpc-sc') ? 'vpc-sc' : 'all-apis'})`
                  : isPscServiceAttachment
                    ? 'PSC Endpoint'
                    : 'External LB';
                const badges: string[] = [];
                if (rule.IPAddress) badges.push(rule.IPAddress);
                if (rule.pscConnectionStatus) badges.push(rule.pscConnectionStatus);
                addNode({
                  id: ruleId,
                  type: 'PscEndpoint',
                  label: rule.name,
                  location: loc,
                  subtype,
                  badges: badges.length > 0 ? badges : undefined,
                  data: rule,
                });
                if (rule.network) {
                  const vpcId = ensureVpcNetworkNode(rule.network);
                  if (vpcId) addEdge(ruleId, vpcId, 'invokes');
                }
              }
            }
          } catch (e: unknown) {
            addLog(`NOTE: Could not scan PSC / Forwarding Rules: ${toErrorMessage(e)}`);
          }
        })(),
        // Cloud DNS Zones
        (async () => {
          if (typeof api.listDnsZones !== 'function') return;
          try {
            const dnsRes = await api.listDnsZones(projectNumber, true);
            const zones = dnsRes?.managedZones || dnsRes?.items || [];
            for (const zone of zones) {
              if (!zone?.name) continue;
              const zoneId = `projects/${projectNumber}/managedZones/${zone.name}`;
              const isPrivate = zone.visibility === 'private';
              addNode({
                id: zoneId,
                type: 'DnsZone',
                label: zone.dnsName ? String(zone.dnsName).replace(/\.$/, '') : zone.name,
                location: 'global',
                subtype: isPrivate ? 'Private DNS' : 'Public DNS',
                badges: [isPrivate ? 'Private' : 'Public'],
                data: zone,
              });
              const privateNetworks = (
                zone.privateVisibilityConfig as
                  | { networks?: Array<{ networkUrl?: string }> }
                  | undefined
              )?.networks;
              if (Array.isArray(privateNetworks)) {
                for (const netEntry of privateNetworks) {
                  if (netEntry?.networkUrl) {
                    const vpcId = ensureVpcNetworkNode(netEntry.networkUrl);
                    if (vpcId) addEdge(zoneId, vpcId, 'invokes');
                  }
                }
              }
            }
          } catch (e: unknown) {
            addLog(`NOTE: Could not scan Cloud DNS zones: ${toErrorMessage(e)}`);
          }
        })(),
        // Cloud Armor WAF Security Policies
        (async () => {
          if (typeof api.listSecurityPolicies !== 'function') return;
          try {
            const spRes = await api.listSecurityPolicies(projectNumber, true);
            for (const policy of spRes?.items || []) {
              if (!policy?.name) continue;
              const policyId = `projects/${projectNumber}/global/securityPolicies/${policy.name}`;
              addNode({
                id: policyId,
                type: 'CloudArmorPolicy',
                label: policy.name,
                location: 'global',
                subtype: policy.type || 'CLOUD_ARMOR',
                badges: policy.rules ? [`${policy.rules.length} rules`] : undefined,
                data: policy,
              });
            }
          } catch (e: unknown) {
            addLog(`NOTE: Could not scan Cloud Armor policies: ${toErrorMessage(e)}`);
          }
        })(),
        // Network Services Agent Gateways (all regions via locations/-)
        (async () => {
          if (typeof api.listAgentGateways !== 'function') return;
          try {
            const gwRes = await api.listAgentGateways(projectNumber, '-', true);
            for (const gw of gwRes?.agentGateways || []) {
              if (!gw?.name) continue;
              const gwLoc = extractLocationFromId(gw.name) || 'global';
              const isSelfManaged = Boolean(gw.selfManaged);
              addNode({
                id: gw.name,
                type: 'AgentGateway',
                label: gw.name.split('/').pop() || 'Agent Gateway',
                location: gwLoc,
                subtype: isSelfManaged ? 'Self-Managed SWP' : 'Managed Agent Gateway',
                badges: gw.protocols?.length ? gw.protocols : ['Egress Governance'],
                data: gw,
              });
              discoveredAgentGatewayIds.push(gw.name);
              const dnsPeeringNet = gw.networkConfig?.dnsPeeringConfig?.targetNetwork;
              if (dnsPeeringNet) {
                const vpcId = ensureVpcNetworkNode(dnsPeeringNet);
                if (vpcId) addEdge(gw.name, vpcId, 'invokes');
              }
            }
          } catch (e: unknown) {
            addLog(`NOTE: Could not scan Agent Gateways (networkservices API): ${toErrorMessage(e)}`);
          }
        })(),
        // Network Security AuthzPolicies (L7 Agent Gateway / LB enforcement)
        (async () => {
          if (typeof api.listAuthzPolicies !== 'function') return;
          try {
            const authzRes = await api.listAuthzPolicies(projectNumber, '-', true);
            for (const policy of authzRes?.authzPolicies || []) {
              if (!policy?.name) continue;
              const policyLoc = extractLocationFromId(policy.name) || 'global';
              addNode({
                id: policy.name,
                type: 'AuthzPolicy',
                label: policy.name.split('/').pop() || 'AuthzPolicy',
                location: policyLoc,
                subtype: policy.action || 'ALLOW',
                badges: policy.httpRules?.length ? [`${policy.httpRules.length} rules`] : undefined,
                data: policy,
              });
              for (const targetRes of policy.target?.resources || []) {
                const matchedTarget = newNodes.find(
                  (n) =>
                    n.id === targetRes ||
                    targetRes.endsWith(n.id) ||
                    n.id.endsWith(`/${targetRes.split('/').pop()}`),
                );
                if (matchedTarget) {
                  addEdge(policy.name, matchedTarget.id, 'guarded_by');
                }
              }
            }
          } catch (e: unknown) {
            addLog(`NOTE: Could not scan Network Security AuthzPolicies: ${toErrorMessage(e)}`);
          }
        })(),
        // VPC-SC Service Perimeters (via Org-level Access Context Manager)
        (async () => {
          if (typeof api.discoverVpcScPerimetersForProject !== 'function') return;
          try {
            const vpcScRes = await api.discoverVpcScPerimetersForProject(projectNumber);
            if (vpcScRes.accessDeniedReason) {
              addLog(`NOTE: VPC-SC inspection skipped: ${vpcScRes.accessDeniedReason}`);
              collectedWarnings.push({
                scope: 'VPC-SC Perimeter',
                message: vpcScRes.accessDeniedReason,
              });
              return;
            }
            for (const perim of vpcScRes.perimeters) {
              const projectKey = `projects/${projectNumber}`;
              const enforced = Boolean(perim.status?.resources?.includes(projectKey));
              const dryRunOnly =
                !enforced && Boolean(perim.spec?.resources?.includes(projectKey));
              const activeConfig = enforced ? perim.status : perim.spec;
              const restricted = activeConfig?.restrictedServices || [];
              const protectsGe = restricted.includes('discoveryengine.googleapis.com');
              const protectsVertex = restricted.includes('aiplatform.googleapis.com');
              const badges: string[] = [enforced ? 'Enforced' : 'Dry-Run'];
              if (protectsGe) badges.push('GE Restricted');
              else badges.push('GE Missing');
              if (protectsVertex) badges.push('Vertex Restricted');
              addNode({
                id: perim.name,
                type: 'VpcScPerimeter',
                label: perim.title || perim.name.split('/').pop() || 'VPC-SC Perimeter',
                location: 'global',
                subtype:
                  perim.perimeterType === 'PERIMETER_TYPE_BRIDGE'
                    ? 'VPC-SC Bridge'
                    : 'VPC-SC Perimeter',
                badges,
                status: dryRunOnly || !protectsGe ? 'warning' : 'healthy',
                data: {
                  ...perim,
                  _computed: { enforced, dryRunOnly, protectsGe, protectsVertex, restricted },
                },
              });
              addEdge(perim.name, projectNodeId, 'guarded_by');
            }
          } catch (e: unknown) {
            addLog(`NOTE: Could not inspect VPC-SC perimeters: ${toErrorMessage(e)}`);
          }
        })(),
        // Project-Wide Model Armor Templates & Floor Setting
        (async () => {
          if (typeof api.fetchModelArmorTemplates === 'function') {
            try {
              const maRes = await api.fetchModelArmorTemplates(apiConfig);
              for (const tpl of maRes?.templates || []) {
                if (!tpl?.name) continue;
                addNode({
                  id: tpl.name,
                  type: 'ModelArmorTemplate',
                  label: tpl.name.split('/').pop() || 'Model Armor Template',
                  location: extractLocationFromId(tpl.name) || 'global',
                  subtype: 'Model Armor',
                  badges: tpl.templateMetadata?.dataResidencyCompliant
                    ? ['DRZ Compliant']
                    : undefined,
                  data: tpl,
                });
              }
            } catch {
              // Model Armor API may not be enabled in all customer projects.
            }
          }
          if (typeof api.getFloorSetting === 'function') {
            try {
              const floor = await api.getFloorSetting(projectNumber, 'global');
              if (floor?.enableFloorSettingEnforcement) {
                const floorId =
                  floor.name || `projects/${projectNumber}/locations/global/floorSetting`;
                addNode({
                  id: floorId,
                  type: 'ModelArmorTemplate',
                  label: 'Model Armor Floor Setting',
                  location: 'global',
                  subtype: 'Project Floor Policy',
                  badges: ['Enforced', ...(floor.integratedServices || [])],
                  status: 'healthy',
                  data: floor,
                });
                addEdge(floorId, projectNodeId, 'guarded_by');
              }
            } catch {
              // Floor setting may not be configured or API disabled.
            }
          }
        })(),
      ]);

      // Post-Phase 1b: Enrich Vertex Agent Engines & Cloud Run Services with PSC-I, VPC Egress, Ingress & CMEK edges
      for (const re of allReasoningEngines) {
        const reNode = nodeById.get(re.name);
        const reBadges: string[] = [];
        const pscCfg = re.spec?.deploymentSpec?.pscInterfaceConfig;
        if (pscCfg?.networkAttachment) {
          reBadges.push('PSC-I');
          const naRef = pscCfg.networkAttachment;
          const naShort = naRef.split('/').pop() || naRef;
          const matchedNa = newNodes.find(
            (n) =>
              n.type === 'NetworkAttachment' &&
              (n.id === naRef || n.id.endsWith(`/networkAttachments/${naShort}`)),
          );
          const targetNaId = matchedNa?.id || naRef;
          if (!nodeById.has(targetNaId)) {
            addNode({
              id: targetNaId,
              type: 'NetworkAttachment',
              label: naShort,
              location: extractLocationFromId(naRef) || reNode?.location || 'us-central1',
              subtype: 'PSC-I Attachment',
              badges: ['PSC-I'],
              data: pscCfg,
            });
          }
          addEdge(re.name, targetNaId, 'invokes');
          for (const dnsPeer of pscCfg.dnsPeeringConfigs || []) {
            if (dnsPeer.targetNetwork) {
              const netPath = dnsPeer.targetNetwork.includes('/')
                ? dnsPeer.targetNetwork
                : `projects/${dnsPeer.targetProject || projectNumber}/global/networks/${dnsPeer.targetNetwork}`;
              const vpcId = ensureVpcNetworkNode(netPath);
              if (vpcId) addEdge(targetNaId, vpcId, 'invokes');
            }
          }
        }
        if (re.encryptionSpec?.kmsKeyName) {
          reBadges.push('CMEK');
          const kmsKey = re.encryptionSpec.kmsKeyName;
          addNode({
            id: kmsKey,
            type: 'CmekKey',
            label: kmsKey.split('/').pop() || 'CMEK Key',
            location: extractLocationFromId(kmsKey) || reNode?.location || 'global',
            subtype: 'Cloud KMS (Vertex)',
            badges: ['CMEK'],
            data: re.encryptionSpec,
          });
          addEdge(re.name, kmsKey, 'guarded_by');
        }
        if (reNode && reBadges.length > 0) {
          reNode.badges = Array.from(new Set([...(reNode.badges || []), ...reBadges]));
        }
      }

      for (const service of allCloudRunServices) {
        const crNode = nodeById.get(service.name);
        const crBadges: string[] = [];
        const ingress = service.ingress || 'INGRESS_TRAFFIC_ALL';
        if (
          ingress === 'INGRESS_TRAFFIC_INTERNAL_ONLY' ||
          ingress === 'INGRESS_TRAFFIC_INTERNAL_LOAD_BALANCER'
        ) {
          crBadges.push('Internal Only');
        } else {
          crBadges.push('Public Ingress');
        }
        const vpcAccess = service.template?.vpcAccess;
        if (vpcAccess?.networkInterfaces?.length) {
          crBadges.push('Direct VPC');
          for (const nic of vpcAccess.networkInterfaces) {
            if (nic.network) {
              const vpcId = ensureVpcNetworkNode(nic.network);
              if (vpcId) addEdge(service.name, vpcId, 'invokes');
            }
          }
        } else if (vpcAccess?.connector) {
          crBadges.push('VPC Connector');
        }
        if (service.template?.encryptionKey) {
          crBadges.push('CMEK');
          const kmsKey = service.template.encryptionKey;
          addNode({
            id: kmsKey,
            type: 'CmekKey',
            label: kmsKey.split('/').pop() || 'CMEK Key',
            location: extractLocationFromId(kmsKey) || crNode?.location || 'global',
            subtype: 'Cloud KMS (Cloud Run)',
            badges: ['CMEK'],
            data: { kmsKeyName: kmsKey },
          });
          addEdge(service.name, kmsKey, 'guarded_by');
        }
        if (crNode && crBadges.length > 0) {
          crNode.badges = Array.from(new Set([...(crNode.badges || []), ...crBadges]));
        }
      }

      // Phase 2: Parallel scan across all 10 Gemini Enterprise Discovery locations
      const pendingAgentReferences: Array<{
        sourceId: string;
        sourceLocation: string;
        agent: Agent;
        assistantConfig: Config;
      }> = [];

      await runWithConcurrency(ALL_DISCOVERY_LOCATIONS, SCAN_CONCURRENCY, async (location) => {
        if (signal.aborted) return;
        addLog(`Scanning discovery location: ${location}...`);
        const baseLocConfig: Config = {
          ...apiConfig,
          appLocation: location,
          collectionId: 'default_collection',
        };

        // Discover all collections (including third-party Connectors living in custom collections)
        const discoveredCollectionIds = new Set<string>(['default_collection']);
        const collectionDisplayNames = new Map<string, string>();
        if (typeof api.listCollections === 'function') {
          try {
            const colRes = await api.listCollections(baseLocConfig);
            for (const col of colRes.collections || []) {
              const colId = col.name?.split('/').pop();
              if (colId) {
                discoveredCollectionIds.add(colId);
                if (col.displayName) collectionDisplayNames.set(colId, col.displayName);
              }
            }
          } catch (e: unknown) {
            addLog(`NOTE: Could not list custom collections in ${location}: ${toErrorMessage(e)}`);
          }
        }

        // Scan each collection for DataConnectors and DataStores
        await runWithConcurrency(
          Array.from(discoveredCollectionIds),
          SCAN_CONCURRENCY,
          async (collectionId) => {
            if (signal.aborted) return;
            const colConfig: Config = { ...baseLocConfig, collectionId };
            let connectorNodeId: string | null = null;

            // Non-default collections typically host a DataConnector (SharePoint, Jira, Confluence, BYOMCP, etc.)
            if (collectionId !== 'default_collection' && typeof api.getDataConnector === 'function') {
              try {
                const connector = await api.getDataConnector(colConfig);
                if (connector && connector.name) {
                  const colNodeId = ensureCollectionNode(
                    projectNodeId,
                    location,
                    collectionId,
                    collectionDisplayNames.get(collectionId),
                  );
                  connectorNodeId = connector.name;
                  const sourceType =
                    connector.dataSource ||
                    (connector.bapConfig ? 'BYOMCP' : 'Connector');
                  const connBadges: string[] = [];
                  if (connector.state) connBadges.push(connector.state);
                  if (connector.staticIpEnabled || connector.params?.static_ip_enabled) {
                    connBadges.push('Static IP');
                  }
                  const usesAgw = Boolean(
                    connector.actionConfig?.actionParams?.use_agent_gateway_egress ||
                      connector.actionConfig?.actionParams?.agent_gateway_engine,
                  );
                  if (usesAgw) connBadges.push('Agent Gateway');
                  addNode({
                    id: connector.name,
                    type: 'DataConnector',
                    label:
                      collectionDisplayNames.get(collectionId) ||
                      connector.dataSource ||
                      collectionId,
                    location,
                    subtype: sourceType,
                    badges: connBadges.length > 0 ? connBadges : undefined,
                    data: connector,
                  });
                  addEdge(colNodeId, connector.name, 'contains');

                  if (usesAgw) {
                    const gwHint = connector.actionConfig?.actionParams?.agent_gateway_engine;
                    const matchedGw = gwHint
                      ? discoveredAgentGatewayIds.find(
                          (id) => id === gwHint || id.endsWith(`/${gwHint.split('/').pop()}`),
                        )
                      : discoveredAgentGatewayIds[0];
                    if (matchedGw) {
                      addEdge(connector.name, matchedGw, 'invokes');
                    }
                  }
                }
              } catch {
                // Not every custom collection has a DataConnector (some are standalone dataStore collections).
              }
            }

            try {
              const dataStoresResponse = await api.listResources('dataStores', colConfig);
              const dataStores = dataStoresResponse.dataStores || [];
              if (dataStores.length > 0) {
                const colNodeId = ensureCollectionNode(
                  projectNodeId,
                  location,
                  collectionId,
                  collectionDisplayNames.get(collectionId),
                );
                addLog(
                  `  Found ${dataStores.length} Data Store(s) in ${location}/${collectionId}.`,
                );
                for (const dataStore of dataStores) {
                  addNode({
                    id: dataStore.name,
                    type: 'DataStore',
                    label: dataStore.displayName || dataStore.name.split('/').pop() || 'Data Store',
                    location,
                    subtype: dataStore.contentConfig || 'Data Store',
                    data: dataStore,
                  });
                  addEdge(connectorNodeId || colNodeId, dataStore.name, 'contains');
                }
              }
            } catch (e: unknown) {
              addLog(
                `NOTE: Could not scan Data Stores in ${location}/${collectionId}: ${toErrorMessage(e)}`,
              );
              recordWarning(`Data Stores (${location}/${collectionId})`, e);
            }
          },
        );

        // Scan Engines in default_collection
        let engines: AppEngine[] = [];
        try {
          const enginesResponse = await api.listResources('engines', baseLocConfig);
          engines = enginesResponse.engines || [];
        } catch (e: unknown) {
          addLog(`NOTE: Could not scan Engines in '${location}': ${toErrorMessage(e)}`);
          recordWarning(`Engines (${location})`, e);
          return;
        }

        if (engines.length === 0) return;

        const defaultColNodeId = ensureCollectionNode(
          projectNodeId,
          location,
          'default_collection',
        );
        addLog(`  Found ${engines.length} App/Engine(s) in ${location}.`);

        // Discover Identity Provider (AclConfig), License Pools, and Agent Registry Skills for this active location
        let locationIdpNodeId: string | null = null;
        const locationLicensePools: Array<{ id: string; tier: string }> = [];
        await Promise.all([
          (async () => {
            if (typeof api.getAclConfig !== 'function') return;
            try {
              const acl = await api.getAclConfig(baseLocConfig);
              const idpType = acl?.idpConfig?.idpType;
              if (idpType && idpType !== 'IDP_TYPE_UNSPECIFIED') {
                const poolName = acl.idpConfig?.externalIdpConfig?.workforcePoolName;
                const idpId = `projects/${projectNumber}/locations/${location}/aclConfig`;
                const idpLabel =
                  idpType === 'THIRD_PARTY'
                    ? poolName?.split('/').pop() || 'Workforce Identity Pool'
                    : 'Google Workspace (IdP)';
                addNode({
                  id: idpId,
                  type: 'IdentityProvider',
                  label: idpLabel,
                  location,
                  subtype: idpType === 'THIRD_PARTY' ? 'Workforce IdP' : 'GSUITE',
                  data: acl,
                });
                locationIdpNodeId = idpId;
              }
            } catch {
              // ACL / IdP config may be unavailable on non-allowlisted locations or without IAM.
            }
          })(),
          (async () => {
            if (typeof api.listLicenseConfigs !== 'function') return;
            try {
              const licRes = await api.listLicenseConfigs(baseLocConfig);
              for (const lic of licRes?.licenseConfigs || []) {
                if (!lic.name) continue;
                const tier = lic.subscriptionTier || 'SUBSCRIPTION_TIER_UNSPECIFIED';
                const shortTier = tier.replace(/^SUBSCRIPTION_TIER_/, '');
                addNode({
                  id: lic.name,
                  type: 'LicensePool',
                  label: lic.displayName || shortTier,
                  location,
                  subtype: lic.licenseCount ? `${lic.licenseCount} seats` : shortTier,
                  badges: lic.state ? [lic.state] : undefined,
                  data: lic,
                });
                locationLicensePools.push({ id: lic.name, tier });
              }
            } catch {
              // License config read may require additional billing/licensing roles.
            }
          })(),
          (async () => {
            if (typeof api.listRegistrySkills !== 'function') return;
            try {
              const regSkills = await api.listRegistrySkills(baseLocConfig);
              for (const rs of regSkills || []) {
                if (!rs.name) continue;
                addNode({
                  id: rs.name,
                  type: 'RegistrySkill',
                  label: rs.displayName || rs.skillId || rs.name.split('/').pop() || 'Registry Skill',
                  location: extractLocationFromId(rs.name) || location,
                  subtype: 'Agent Registry',
                  data: rs,
                });
              }
            } catch {
              // Cloud Agent Registry API may not be enabled in all customer projects.
            }
          })(),
          (async () => {
            if (typeof api.listRegistryMcpServers !== 'function') return;
            try {
              const mcpServers = await api.listRegistryMcpServers(baseLocConfig);
              for (const srv of mcpServers || []) {
                if (!srv.name) continue;
                addNode({
                  id: srv.name,
                  type: 'RegistryMcpServer',
                  label: srv.displayName || srv.mcpServerId || srv.name.split('/').pop() || 'MCP Server',
                  location: extractLocationFromId(srv.name) || location,
                  subtype: 'Registry MCP',
                  badges: srv.tools?.length ? [`${srv.tools.length} tools`] : undefined,
                  data: srv,
                });
              }
            } catch {
              // Agent Registry MCP servers API may not be enabled.
            }
          })(),
          (async () => {
            if (typeof api.listRegistryAgents !== 'function') return;
            try {
              const regAgents = await api.listRegistryAgents(baseLocConfig);
              for (const ra of regAgents || []) {
                if (!ra.name) continue;
                addNode({
                  id: ra.name,
                  type: 'RegistryAgent',
                  label: ra.displayName || ra.agentId || ra.name.split('/').pop() || 'Registry Agent',
                  location: extractLocationFromId(ra.name) || location,
                  subtype: ra.version ? `v${ra.version}` : 'Registry Agent',
                  data: ra,
                });
              }
            } catch {
              // Agent Registry Agents API may not be enabled.
            }
          })(),
          (async () => {
            if (typeof api.listRegistryEndpoints !== 'function') return;
            try {
              const regEndpoints = await api.listRegistryEndpoints(baseLocConfig);
              for (const ep of regEndpoints || []) {
                if (!ep.name) continue;
                addNode({
                  id: ep.name,
                  type: 'RegistryEndpoint',
                  label: ep.displayName || ep.endpointId || ep.name.split('/').pop() || 'Registry Endpoint',
                  location: extractLocationFromId(ep.name) || location,
                  subtype: 'Registry Endpoint',
                  data: ep,
                });
              }
            } catch {
              // Agent Registry Endpoints API may not be enabled.
            }
          })(),
          (async () => {
            if (typeof api.listCmekConfigs !== 'function') return;
            try {
              const cmekRes = await api.listCmekConfigs(baseLocConfig, true);
              for (const cfg of cmekRes?.cmekConfigs || []) {
                const keyId = cfg.kmsKey || cfg.name;
                if (!keyId) continue;
                addNode({
                  id: keyId,
                  type: 'CmekKey',
                  label: keyId.split('/').pop() || 'CMEK Config',
                  location: extractLocationFromId(keyId) || location,
                  subtype: cfg.isDefault ? 'Default CMEK' : 'Discovery CMEK',
                  badges: [
                    ...(cfg.state ? [cfg.state] : ['CMEK']),
                    ...(cfg.isDefault ? ['Default'] : []),
                  ],
                  status: cfg.state && cfg.state !== 'ACTIVE' ? 'warning' : 'healthy',
                  data: cfg,
                });
                for (const srk of cfg.singleRegionKeys || []) {
                  if (!srk.kmsKey) continue;
                  addNode({
                    id: srk.kmsKey,
                    type: 'CmekKey',
                    label: srk.kmsKey.split('/').pop() || 'Single-Region KMS Key',
                    location: extractLocationFromId(srk.kmsKey) || location,
                    subtype: 'Single-Region KMS',
                    badges: ['CMEK'],
                    data: srk,
                  });
                }
              }
            } catch {
              // CMEK configs may not be configured in this location.
            }
          })(),
        ]);

        await runWithConcurrency(engines, SCAN_CONCURRENCY, async (engine) => {
          if (signal.aborted) return;

          // Fetch full engine details for CMEK, Egress Gateway, and linked DataStores
          let fullEngine = engine;
          try {
            const detailed = await api.getEngine(engine.name, baseLocConfig);
            if (detailed) fullEngine = detailed;
          } catch (e: unknown) {
            addLog(
              `    - NOTE: Could not fetch full details for engine '${engine.displayName}': ${toErrorMessage(e)}`,
            );
          }

          const engineBadges: string[] = [];
          if (fullEngine.cmekConfig?.kmsKey || fullEngine.cmekConfig?.name) {
            engineBadges.push('CMEK');
          }
          if (fullEngine.agentGatewaySetting?.defaultEgressAgentGateway?.name) {
            engineBadges.push('Egress Gateway');
          }
          if (fullEngine.globalFeatureToggleState === 'EARLY') {
            engineBadges.push('Early Channel');
          }

          addNode({
            id: fullEngine.name,
            type: 'Engine',
            label: fullEngine.displayName || fullEngine.name.split('/').pop() || 'Engine',
            location,
            subtype: fullEngine.solutionType?.replace('SOLUTION_TYPE_', '') || 'App',
            badges: engineBadges,
            data: fullEngine,
          });
          addEdge(defaultColNodeId, fullEngine.name, 'contains');

          // Link Ingress / Identity / License / Vanity / Encryption / Egress / Telemetry nodes
          if (locationIdpNodeId) {
            addEdge(locationIdpNodeId, fullEngine.name, 'authenticates');
          }
          const requiredTier = fullEngine.searchEngineConfig?.requiredSubscriptionTier;
          for (const pool of locationLicensePools) {
            if (!requiredTier || requiredTier === 'SUBSCRIPTION_TIER_UNSPECIFIED' || pool.tier === requiredTier) {
              addEdge(pool.id, fullEngine.name, 'entitled_by');
            }
          }
          for (const certId of vanityDomainIds) {
            addEdge(certId, fullEngine.name, 'invokes');
          }

          const cmekResource = fullEngine.cmekConfig?.kmsKey || fullEngine.cmekConfig?.name;
          if (cmekResource) {
            addNode({
              id: cmekResource,
              type: 'CmekKey',
              label: cmekResource.split('/').pop() || 'CMEK Key',
              location: extractLocationFromId(cmekResource) || location,
              subtype: 'Cloud KMS',
              badges: fullEngine.cmekConfig?.state ? [fullEngine.cmekConfig.state] : ['CMEK'],
              data: fullEngine.cmekConfig,
            });
            addEdge(fullEngine.name, cmekResource, 'guarded_by');
          }

          const egressGateway =
            fullEngine.agentGatewaySetting?.defaultEgressAgentGateway?.name;
          if (egressGateway) {
            addNode({
              id: egressGateway,
              type: 'AgentGateway',
              label: egressGateway.split('/').pop() || 'Egress Gateway',
              location: extractLocationFromId(egressGateway) || location,
              subtype: 'Egress Gateway',
              data: fullEngine.agentGatewaySetting?.defaultEgressAgentGateway,
            });
            addEdge(fullEngine.name, egressGateway, 'invokes');
          }

          for (const sinkId of telemetrySinkIds) {
            if (!fullEngine.disableAnalytics) {
              addEdge(fullEngine.name, sinkId, 'logs_to');
            }
          }

          // Link engine.dataStoreIds (matches default_collection, custom connector collections, and federated DataConnectors)
          if (fullEngine.dataStoreIds && fullEngine.dataStoreIds.length > 0) {
            for (const dsId of fullEngine.dataStoreIds) {
              const matchedNode = findMatchingDataStoreOrConnector(dsId, location, newNodes);
              const targetDsNodeId =
                matchedNode?.id ||
                `projects/${projectNumber}/locations/${location}/collections/default_collection/dataStores/${dsId}`;

              if (!nodeById.has(targetDsNodeId)) {
                addLog(
                  `    - WARNING: Engine '${fullEngine.displayName}' links to DataStore '${dsId}' which was not found in initial scan.`,
                );
                addNode({
                  id: targetDsNodeId,
                  type: 'DataStore',
                  label: dsId,
                  location,
                  status: 'warning',
                  badges: ['Unresolved'],
                  data: { name: targetDsNodeId, error: 'Not found in initial scan' },
                });
                addEdge(fullEngine.name, targetDsNodeId, 'broken');
              } else {
                addEdge(fullEngine.name, targetDsNodeId, 'grounded_by');
              }
            }
          }

          // List Assistants for this engine
          let assistants: Assistant[] = [];
          try {
            const assistantConfig: Config = {
              ...baseLocConfig,
              appId: fullEngine.name.split('/').pop()!,
            };
            const assistantsResponse = await api.listResources('assistants', assistantConfig);
            assistants = assistantsResponse.assistants || [];
          } catch (assistantListErr: unknown) {
            addLog(
              `    - WARNING: Could not list assistants for engine '${fullEngine.displayName}': ${toErrorMessage(assistantListErr)}`,
            );
            recordWarning(`Assistants (${fullEngine.displayName})`, assistantListErr);
            return;
          }

          await runWithConcurrency(assistants, SCAN_CONCURRENCY, async (assistant) => {
            if (signal.aborted) return;

            const maConfig = assistant.customerPolicy?.modelArmorConfig;
            const respTemplate =
              maConfig?.responseTemplate ||
              (typeof maConfig?.modelResponseTemplate === 'string'
                ? maConfig.modelResponseTemplate
                : undefined);
            const templates = Array.from(
              new Set(
                [maConfig?.userPromptTemplate, respTemplate].filter(
                  (t): t is string => typeof t === 'string' && t.trim().length > 0,
                ),
              ),
            );

            addNode({
              id: assistant.name,
              type: 'Assistant',
              label:
                assistant.displayName || assistant.name.split('/').pop() || 'Assistant',
              location,
              subtype: templates.length > 0 ? 'Model Armor Protected' : 'No Model Armor',
              status: templates.length > 0 ? 'healthy' : 'warning',
              badges: templates.length > 0 ? ['Model Armor'] : ['Unprotected'],
              data: assistant,
            });
            addEdge(fullEngine.name, assistant.name, 'contains');

            // Model Armor template nodes + guarded_by edges
            for (const tplName of templates) {
              const tplLoc = extractLocationFromId(tplName) || location;
              addNode({
                id: tplName,
                type: 'ModelArmorTemplate',
                label: tplName.split('/').pop() || tplName,
                location: tplLoc,
                subtype: 'Guardrail',
                badges: ['Model Armor'],
                data: {
                  name: tplName,
                  userPromptTemplate: maConfig?.userPromptTemplate === tplName,
                  modelResponseTemplate: respTemplate === tplName,
                },
              });
              addEdge(assistant.name, tplName, 'guarded_by');
            }

            // List Agents & Skills under this assistant
            const assistantConfig: Config = {
              ...baseLocConfig,
              appId: fullEngine.name.split('/').pop()!,
              assistantId: assistant.name.split('/').pop()!,
            };
            let agents: Agent[] = [];
            try {
              const agentsResponse = await api.listResources('agents', assistantConfig);
              agents = agentsResponse.agents || [];
            } catch (agentListErr: unknown) {
              addLog(
                `      - WARNING: Could not list agents for assistant '${assistant.displayName}': ${toErrorMessage(agentListErr)}`,
              );
              recordWarning(`Agents (${assistant.displayName || fullEngine.displayName})`, agentListErr);
              return;
            }

            for (const agent of agents) {
              if (signal.aborted) return;
              const isSkill = isSkillAgentResource(agent);
              if (isSkill) {
                addNode({
                  id: agent.name,
                  type: 'Skill',
                  label: agent.displayName || agent.name.split('/').pop() || 'Skill',
                  location,
                  subtype: detectSkillSubtype(agent),
                  badges: agent.state ? [agent.state] : undefined,
                  data: agent,
                });
                addEdge(assistant.name, agent.name, 'uses_skill');
              } else {
                addNode({
                  id: agent.name,
                  type: 'Agent',
                  label: agent.displayName || agent.name.split('/').pop() || 'Agent',
                  location,
                  subtype: detectAgentSubtype(agent),
                  badges: agent.state ? [agent.state] : undefined,
                  data: agent,
                });
                addEdge(assistant.name, agent.name, 'contains');
              }
              pendingAgentReferences.push({
                sourceId: agent.name,
                sourceLocation: location,
                agent,
                assistantConfig,
              });
            }
          });
        });
      });

      if (signal.aborted) {
        addLog('Architecture scan cancelled.');
        return;
      }

      // Link DataConnectors referencing Agent Registry MCP servers now that all Registry servers are discovered
      for (const connNode of newNodes.filter((n) => n.type === 'DataConnector')) {
        const regMcpRef = (
          connNode.data as
            | { actionConfig?: { actionParams?: { registry_mcp_server_name?: string } } }
            | undefined
        )?.actionConfig?.actionParams?.registry_mcp_server_name;
        if (regMcpRef) {
          const matchedMcp = newNodes.find(
            (n) =>
              n.type === 'RegistryMcpServer' &&
              (n.id === regMcpRef || n.id.endsWith(`/${regMcpRef.split('/').pop()}`)),
          );
          linkTargetOrExternal(
            connNode.id,
            regMcpRef,
            'RegistryMcpServer',
            'invokes',
            connNode.location,
            matchedMcp?.id,
          );
        }
      }

      // Phase 3: Wire Agent & Skill dependencies (Runtimes, Cloud Run, Auth, Dependent Skills, Connectors, DataStores)
      let privateAgentViewDeniedCount = 0;
      const fetchedExternalDataStorePromises = new Map<string, Promise<string>>();

      await runWithConcurrency(
        pendingAgentReferences,
        SCAN_CONCURRENCY,
        async ({ sourceId, sourceLocation, agent, assistantConfig }) => {
          if (signal.aborted) return;

          // 3a. ADK Vertex AI Reasoning Engine
          const reName =
            agent.adkAgentDefinition?.provisionedReasoningEngine?.reasoningEngine;
          if (reName) {
            const reSuffixMatch = reName.match(
              /\/locations\/[^/]+\/reasoningEngines\/[^/]+$/,
            );
            const matchingReNode = reSuffixMatch
              ? newNodes.find(
                  (n) => n.type === 'ReasoningEngine' && n.id.endsWith(reSuffixMatch[0]),
                )
              : undefined;
            linkTargetOrExternal(
              sourceId,
              reName,
              'ReasoningEngine',
              'invokes',
              sourceLocation,
              matchingReNode?.id,
            );
          }

          // 3b. A2A Agent Card URL -> Reasoning Engine or Cloud Run Service or External Endpoint
          if (agent.a2aAgentDefinition?.jsonAgentCard) {
            try {
              const card = JSON.parse(agent.a2aAgentDefinition.jsonAgentCard);
              const agentUrl = typeof card.url === 'string' ? card.url.trim() : '';
              if (agentUrl) {
                if (agentUrl.includes('/reasoningEngines/')) {
                  const parts = agentUrl.split('/reasoningEngines/');
                  if (parts.length > 1) {
                    const engineId = parts[1].split(/[/?#]/)[0];
                    const matchingRe = allReasoningEngines.find((re) =>
                      re.name.endsWith(`/reasoningEngines/${engineId}`),
                    );
                    linkTargetOrExternal(
                      sourceId,
                      matchingRe ? matchingRe.name : agentUrl,
                      'ReasoningEngine',
                      'invokes',
                      sourceLocation,
                      matchingRe?.name,
                    );
                  }
                } else {
                  const normalizedAgentUrl = normalizeUrl(agentUrl);
                  const matchingService = allCloudRunServices.find((s) => {
                    if (!s.uri) return false;
                    const normalizedServiceUri = normalizeUrl(s.uri);
                    return (
                      normalizedAgentUrl === normalizedServiceUri ||
                      normalizedAgentUrl.startsWith(`${normalizedServiceUri}/`)
                    );
                  });
                  linkTargetOrExternal(
                    sourceId,
                    matchingService ? matchingService.name : agentUrl,
                    'CloudRunService',
                    'invokes',
                    sourceLocation,
                    matchingService?.name,
                  );
                }
              }
            } catch (e: unknown) {
              addLog(
                `      - WARNING: Failed to parse A2A agent card JSON for '${agent.displayName}': ${toErrorMessage(e)}`,
              );
            }
          }

          // 3c. Authorizations (modern authorizationConfig.toolAuthorizations + legacy authorizations)
          const authRefs = Array.from(
            new Set([
              ...(agent.authorizationConfig?.toolAuthorizations || []),
              ...(agent.authorizations || []),
            ]),
          );
          for (const authName of authRefs) {
            const authSuffixMatch = authName.match(
              /\/locations\/[^/]+\/authorizations\/[^/]+$/,
            );
            const matchingAuthNode = authSuffixMatch
              ? newNodes.find(
                  (n) => n.type === 'Authorization' && n.id.endsWith(authSuffixMatch[0]),
                )
              : undefined;
            linkTargetOrExternal(
              sourceId,
              authName,
              'Authorization',
              'authenticates',
              sourceLocation,
              matchingAuthNode?.id,
            );
          }

          // 3d. Skill-to-Skill & Agent Registry Skill dependencies
          for (const depSkill of agent.skillAgentDefinition?.dependentSkillAgents || []) {
            const matchingSkill = newNodes.find(
              (n) =>
                n.type === 'Skill' &&
                (n.id === depSkill || n.id.endsWith(`/${depSkill.split('/').pop()}`)),
            );
            if (matchingSkill) {
              addEdge(sourceId, matchingSkill.id, 'uses_skill');
            }
          }
          const linkedRegistrySkill =
            agent.skillAgentDefinition?.agentRegistrySkill ||
            agent.skillAgentDefinition?.skillRegistrySkill;
          if (linkedRegistrySkill) {
            const matchingReg = newNodes.find(
              (n) =>
                n.type === 'RegistrySkill' &&
                (n.id === linkedRegistrySkill ||
                  linkedRegistrySkill.startsWith(n.id) ||
                  n.id.endsWith(`/${linkedRegistrySkill.split('/').pop()}`)),
            );
            if (matchingReg) {
              addEdge(sourceId, matchingReg.id, 'uses_skill');
            } else {
              addNode({
                id: linkedRegistrySkill,
                type: 'RegistrySkill',
                label: linkedRegistrySkill.split('/').pop() || 'Registry Skill',
                location: extractLocationFromId(linkedRegistrySkill) || sourceLocation,
                subtype: 'Agent Registry',
                data: { name: linkedRegistrySkill },
              });
              addEdge(sourceId, linkedRegistrySkill, 'uses_skill');
            }
          }

          // 3e. Explicit Agent / Workflow dataConnectors references
          const workflowFlowNodes = agent.workflowAgentDefinition?.agentFlow?.nodes || [];
          const connectorRefs = [
            ...(agent.dataConnectors || []),
            ...workflowFlowNodes.flatMap((node) => [
              ...(node.connectorNode?.dataConnector ? [node.connectorNode.dataConnector] : []),
              ...(node.connectorEventTrigger?.dataConnector
                ? [node.connectorEventTrigger.dataConnector]
                : []),
              ...(node.mcpNode?.dataConnector ? [node.mcpNode.dataConnector] : []),
              ...(node.agentNode?.connectorToolSelections
                ?.map((sel) => sel.dataConnector)
                .filter((dc): dc is NonNullable<typeof dc> => Boolean(dc)) || []),
            ]),
          ];
          for (const ref of connectorRefs) {
            const rawPath = ref.dataConnector || ref.collection;
            if (typeof rawPath !== 'string' || !rawPath) continue;
            const refPath = rawPath;
            const matchingConnector = newNodes.find(
              (n) =>
                (n.type === 'DataConnector' || n.type === 'DataStore') &&
                (n.id === refPath ||
                  n.id.includes(refPath) ||
                  refPath.includes(n.id)),
            );
            if (matchingConnector) {
              addEdge(sourceId, matchingConnector.id, 'grounded_by');
            }
          }

          // 3f. Agent View -> DataStore & DataConnector lineage (skip for pure SKILL.md resources that have no view)
          if (typeof api.getAgentView === 'function' && !isSkillAgentResource(agent)) {
            try {
              const agentView = await api.getAgentView(agent.name, assistantConfig);
              const findResourceRefs = (obj: unknown): string[] => {
                if (!obj || typeof obj !== 'object') return [];
                return Object.values(obj).flatMap((value: unknown) => {
                  if (
                    typeof value === 'string' &&
                    (value.includes('/dataStores/') || value.includes('/dataConnector'))
                  ) {
                    return [value];
                  }
                  if (typeof value === 'object') return findResourceRefs(value);
                  return [];
                });
              };
              const refs = [...new Set(findResourceRefs(agentView))];
              for (const refId of refs) {
                if (refId.includes('/dataConnector')) {
                  const matchingConn = newNodes.find(
                    (n) => n.type === 'DataConnector' && (n.id === refId || refId.startsWith(n.id)),
                  );
                  linkTargetOrExternal(
                    sourceId,
                    refId,
                    'DataConnector',
                    'grounded_by',
                    sourceLocation,
                    matchingConn?.id,
                  );
                  continue;
                }

                const resolvedTargetNode = findMatchingDataStoreOrConnector(
                  refId,
                  sourceLocation,
                  newNodes,
                );
                if (resolvedTargetNode) {
                  addEdge(sourceId, resolvedTargetNode.id, 'grounded_by');
                  continue;
                }

                const canonicalDsId = refId;
                if (!nodeById.has(canonicalDsId)) {
                  let fetchPromise = fetchedExternalDataStorePromises.get(canonicalDsId);
                  if (!fetchPromise) {
                    fetchPromise = (async () => {
                      try {
                        const dataStore = await api.getDataStore(refId, assistantConfig);
                        const nodeId = dataStore.name || canonicalDsId;
                        addNode({
                          id: nodeId,
                          type: 'DataStore',
                          label: dataStore.displayName || formatTargetDisplayLabel(nodeId),
                          location: extractLocationFromId(nodeId) || sourceLocation,
                          subtype: dataStore.contentConfig || 'Data Store',
                          data: dataStore,
                        });
                        return nodeId;
                      } catch (dsError: unknown) {
                        addLog(
                          `WARNING: Could not fetch details for DataStore ${refId}: ${toErrorMessage(dsError)}`,
                        );
                        addNode({
                          id: canonicalDsId,
                          type: 'DataStore',
                          label: formatTargetDisplayLabel(refId),
                          location: extractLocationFromId(canonicalDsId) || sourceLocation,
                          status: 'warning',
                          badges: ['Unresolved'],
                          data: { name: canonicalDsId, error: 'Could not fetch details' },
                        });
                        return canonicalDsId;
                      }
                    })();
                    fetchedExternalDataStorePromises.set(canonicalDsId, fetchPromise);
                  }
                  const resolvedId = await fetchPromise;
                  const resolvedNode = nodeById.get(resolvedId);
                  addEdge(
                    sourceId,
                    resolvedId,
                    resolvedNode?.status === 'warning' ? 'broken' : 'grounded_by',
                  );
                  continue;
                }
                const existingNode = nodeById.get(canonicalDsId);
                addEdge(
                  sourceId,
                  canonicalDsId,
                  existingNode?.status === 'warning' ? 'broken' : 'grounded_by',
                );
              }
            } catch (viewError: unknown) {
              const msg = toErrorMessage(viewError);
              if (
                /permission_denied|does not have permissions to view this agent|403/i.test(msg)
              ) {
                privateAgentViewDeniedCount++;
              } else {
                addLog(
                  `NOTE: Could not get agent view for ${agent.displayName}: ${msg}`,
                );
              }
            }
          }
        },
      );

      if (privateAgentViewDeniedCount > 0) {
        addLog(
          `NOTE: Skipped getAgentView for ${privateAgentViewDeniedCount} private/restricted user-owned agent(s) without viewer access (expected for other users' private No-Code agents).`,
        );
      }

      if (signal.aborted) {
        addLog('Architecture scan cancelled.');
        return;
      }

      const timestamp = new Date().toISOString();
      addLog(
        `Scan complete: ${newNodes.length} nodes, ${newEdges.length} edges${
          collectedWarnings.length > 0 ? `, ${collectedWarnings.length} permission/API warning(s)` : ''
        }.`,
      );

      architectureScanCache.set(projectNumber, {
        nodes: newNodes,
        edges: newEdges,
        logs: [...collectedLogs],
        warnings: [...collectedWarnings],
        scannedLocations: [...ALL_DISCOVERY_LOCATIONS],
        lastScannedAt: timestamp,
      });

      setNodes(newNodes);
      setEdges(newEdges);
      setWarnings(collectedWarnings);
      setScannedLocations([...ALL_DISCOVERY_LOCATIONS]);
      setLastScannedAt(timestamp);
    } catch (err: unknown) {
      if (signal.aborted) return;
      const message = toErrorMessage(err) || 'An unknown error occurred';
      setError(message);
      addLog(`FATAL ERROR: ${message}`);
    } finally {
      if (abortRef.current?.signal === signal) {
        setIsLoading(false);
      }
    }
  }, [projectNumber]);

  return {
    nodes,
    edges,
    logs,
    warnings,
    scannedLocations,
    lastScannedAt,
    isLoading,
    error,
    elapsedSeconds,
    scan,
    cancelScan,
    setNodes,
    setEdges,
  };
}
