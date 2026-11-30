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

import React, { useState, useMemo } from 'react';
import {
  GraphNode,
  GraphEdge,
  Page,
  ReasoningEngine,
  CloudRunService,
  Agent,
  AppEngine,
  DataStore,
  DataConnector,
  Authorization,
  Assistant,
  AclConfig,
  LicenseConfig,
  LoggingSink,
  ManagedSslCertificate,
} from '../../types';
import { isSkillAgentResource } from '../../utils/skillExportUtils';
import {
  ArchitectureDomainKey,
  ClusterNodeData,
  DomainBoxData,
  extractLocationFromId,
} from './architectureUtils';

interface DetailsPanelProps {
  node: GraphNode | null | undefined;
  projectNumber: string;
  edges?: GraphEdge[];
  nodes?: GraphNode[];
  onClose: () => void;
  onSelectNode?: (nodeId: string) => void;
  onExpandDomain?: (domainKey: ArchitectureDomainKey) => void;
  onDrillDomain?: (domainKey: ArchitectureDomainKey) => void;
  onToggleCluster?: (clusterId: string) => void;
  onFocusEngine?: (engineId: string) => void;
  onNavigate: (page: Page, context?: unknown) => void;
  onDirectQuery: (engine: ReasoningEngine) => void;
}

const getGcpConsoleUrl = (node: GraphNode, projectNumber: string): string | null => {
  const { type, id } = node;
  if (!id.startsWith('projects/')) return null;
  const parts = id.split('/');
  const projectId = parts[1] || projectNumber;

  switch (type) {
    case 'Project':
      return `https://console.cloud.google.com/home/dashboard?project=${projectId}`;
    case 'ReasoningEngine': {
      const reLocation = parts[3];
      const reId = parts[parts.length - 1];
      return `https://console.cloud.google.com/vertex-ai/agents/agent-engines/locations/${reLocation}/agent-engines/${reId}?project=${projectId}`;
    }
    case 'Agent':
    case 'Skill': {
      const loc = parts[3] || 'global';
      const col = parts[5] || 'default_collection';
      const engineId = parts[7];
      return `https://console.cloud.google.com/gen-app-builder/locations/${loc}/collections/${col}/engines/${engineId}?project=${projectId}`;
    }
    case 'DataStore': {
      const dsLocation = parts[3] || 'global';
      const dsCollectionId = parts[5] || 'default_collection';
      const dsId = parts[parts.length - 1];
      return `https://console.cloud.google.com/gen-app-builder/locations/${dsLocation}/collections/${dsCollectionId}/dataStores/${dsId}?project=${projectId}`;
    }
    case 'DataConnector': {
      const connLocation = parts[3] || 'global';
      return `https://console.cloud.google.com/gen-app-builder/locations/${connLocation}/data-stores?project=${projectId}`;
    }
    case 'Authorization': {
      return `https://console.cloud.google.com/gen-app-builder/authorizations?project=${projectId}`;
    }
    case 'Engine':
    case 'Assistant': {
      const enLocation = parts[3] || 'global';
      const enCollectionId = parts[5] || 'default_collection';
      const enId = parts[7] || parts[parts.length - 1];
      return `https://console.cloud.google.com/gen-app-builder/locations/${enLocation}/collections/${enCollectionId}/engines/${enId}?project=${projectId}`;
    }
    case 'CloudRunService': {
      const crLocation = parts[3] || 'us-central1';
      const crService = parts[parts.length - 1];
      return `https://console.cloud.google.com/run/detail/${crLocation}/${crService}/metrics?project=${projectId}`;
    }
    case 'ModelArmorTemplate': {
      const maLocation = parts[3] || 'us-central1';
      const tplId = parts[parts.length - 1];
      return `https://console.cloud.google.com/security/modelarmor/templates/${maLocation}/${tplId}?project=${projectId}`;
    }
    case 'VpcNetwork': {
      const netName = parts[parts.length - 1];
      return `https://console.cloud.google.com/networking/networks/details/${netName}?project=${projectId}`;
    }
    case 'NetworkAttachment':
      return `https://console.cloud.google.com/net-services/psc/list/networkAttachments?project=${projectId}`;
    case 'PscEndpoint':
      return `https://console.cloud.google.com/net-services/psc/list/endpoints?project=${projectId}`;
    case 'DnsZone':
      return `https://console.cloud.google.com/net-services/dns/zones?project=${projectId}`;
    case 'CloudArmorPolicy':
      return `https://console.cloud.google.com/net-security/securitypolicies/list?project=${projectId}`;
    case 'AgentGateway':
      return `https://console.cloud.google.com/net-services/agent-gateways?project=${projectId}`;
    case 'AuthzPolicy':
      return `https://console.cloud.google.com/net-security/authz-policies?project=${projectId}`;
    case 'CmekKey':
      return `https://console.cloud.google.com/security/kms/keyrings?project=${projectId}`;
    default:
      return `https://console.cloud.google.com/?project=${projectId}`;
  }
};

const DetailItem: React.FC<{
  label: string;
  value?: string | null;
  children?: React.ReactNode;
}> = ({ label, value, children }) => {
  if (!value && !children) return null;
  return (
    <div>
      <dt className="text-xs font-semibold text-gray-400 uppercase tracking-wider">
        {label}
      </dt>
      <dd className="mt-1 text-sm text-gray-200 font-mono break-all">
        {children || value}
      </dd>
    </div>
  );
};

const ActionButton: React.FC<React.PropsWithChildren<{ onClick: () => void }>> = ({
  onClick,
  children,
}) => (
  <button
    type="button"
    onClick={onClick}
    className="w-full text-left px-3 py-2 text-sm font-medium text-blue-300 bg-gray-700/50 rounded-md hover:bg-blue-600 hover:text-white transition-colors flex items-center gap-3"
  >
    {children}
  </button>
);

const DetailsPanel: React.FC<DetailsPanelProps> = ({
  node,
  projectNumber,
  edges,
  nodes,
  onClose,
  onSelectNode,
  onExpandDomain,
  onDrillDomain,
  onToggleCluster,
  onFocusEngine,
  onNavigate,
  onDirectQuery,
}) => {
  const [showRawJson, setShowRawJson] = useState(false);

  const { lineage, blastRadiusCount } = useMemo(() => {
    if (!node || !edges) {
      return { lineage: { upstream: [], downstream: [] }, blastRadiusCount: 0 };
    }
    const nodeMap = new Map((nodes || []).map((n) => [n.id, n]));
    const upstream = edges
      .filter((e) => e.target === node.id)
      .map((e) => ({
        id: e.source,
        label: nodeMap.get(e.source)?.label || e.source.split('/').pop() || e.source,
        type: nodeMap.get(e.source)?.type || 'Resource',
        relation: e.relation,
      }));
    const downstream = edges
      .filter((e) => e.source === node.id)
      .map((e) => ({
        id: e.target,
        label: nodeMap.get(e.target)?.label || e.target.split('/').pop() || e.target,
        type: nodeMap.get(e.target)?.type || 'Resource',
        relation: e.relation,
      }));

    // Transitive upstream blast-radius: how many operational callers depend on this resource
    const visited = new Set<string>([node.id]);
    const queue = [node.id];
    let impactedCallers = 0;
    while (queue.length > 0) {
      const curr = queue.shift()!;
      for (const e of edges) {
        if (e.target === curr && !visited.has(e.source)) {
          visited.add(e.source);
          queue.push(e.source);
          const parentType = nodeMap.get(e.source)?.type;
          if (
            parentType &&
            parentType !== 'Project' &&
            parentType !== 'Location' &&
            parentType !== 'Collection'
          ) {
            impactedCallers++;
          }
        }
      }
    }

    return {
      lineage: { upstream, downstream },
      blastRadiusCount: impactedCallers,
    };
  }, [node, edges, nodes]);

  if (!node) return null;

  const consoleUrl = getGcpConsoleUrl(node, projectNumber);
  const extractParentEnginePath = (resourceId: string): string => {
    const parts = resourceId.split('/');
    return parts.length >= 8
      ? parts.slice(0, 8).join('/')
      : `projects/${projectNumber}/locations/${parts[3] || 'global'}/collections/default_collection/engines/${parts[7] || ''}`;
  };

  const renderDetails = () => {
    switch (node.type) {
      case 'Agent': {
        const agent = node.data as Partial<Agent> & { state?: string };
        return (
          <>
            <DetailItem label="Agent Type" value={node.subtype || 'Agent'} />
            <DetailItem label="Status" value={agent.state} />
            <DetailItem label="Description">
              {agent.description || 'Not set'}
            </DetailItem>
          </>
        );
      }
      case 'Skill': {
        const skill = node.data as Partial<Agent> & { state?: string };
        const instPreview = skill.skillAgentDefinition?.instruction?.trim();
        return (
          <>
            <DetailItem label="Skill Source" value={node.subtype || 'SKILL.md'} />
            <DetailItem label="Status" value={skill.state || 'Private'} />
            <DetailItem label="Description">
              {skill.description || 'Not set'}
            </DetailItem>
            {skill.skillAgentDefinition?.agentRegistrySkill && (
              <DetailItem
                label="Agent Registry Link"
                value={skill.skillAgentDefinition.agentRegistrySkill}
              />
            )}
            {instPreview && (
              <DetailItem label="SKILL.md Preview">
                <span className="line-clamp-4 font-sans text-xs text-gray-300">
                  {instPreview}
                </span>
              </DetailItem>
            )}
          </>
        );
      }
      case 'Assistant': {
        const ast = node.data as Partial<Assistant>;
        const ma = ast.customerPolicy?.modelArmorConfig;
        const respTpl =
          ma?.responseTemplate ||
          (typeof ma?.modelResponseTemplate === 'string' ? ma.modelResponseTemplate : undefined);
        return (
          <>
            <DetailItem
              label="Model Armor Guardrails"
              value={
                ma?.userPromptTemplate || respTpl
                  ? 'Configured'
                  : 'Not Configured (Unprotected)'
              }
            />
            {ma?.userPromptTemplate && (
              <DetailItem label="Prompt Template" value={ma.userPromptTemplate} />
            )}
            {respTpl && (
              <DetailItem label="Response Template" value={respTpl} />
            )}
          </>
        );
      }
      case 'ReasoningEngine': {
        const re = node.data as Partial<ReasoningEngine>;
        const pscCfg = re?.spec?.deploymentSpec?.pscInterfaceConfig;
        return (
          <>
            <DetailItem
              label="Location"
              value={node.location || extractLocationFromId(node.id)}
            />
            <DetailItem label="Agent Framework" value={re?.spec?.agentFramework} />
            <DetailItem
              label="PSC-I Network Attachment"
              value={pscCfg?.networkAttachment || 'None (Public Egress)'}
            />
            {pscCfg?.dnsPeeringConfigs?.length ? (
              <DetailItem
                label="PSC-I DNS Peering"
                value={pscCfg.dnsPeeringConfigs
                  .map((d) => `${d.domain || '*'} → ${d.targetNetwork || ''}`)
                  .join(', ')}
              />
            ) : null}
            <DetailItem
              label="Encryption"
              value={re?.encryptionSpec?.kmsKeyName || 'Google-Managed'}
            />
          </>
        );
      }
      case 'DataStore': {
        const ds = node.data as Partial<DataStore> & { error?: string };
        return (
          <>
            <DetailItem label="Content Config" value={ds.contentConfig} />
            {ds.error && <DetailItem label="Scan Note" value={ds.error} />}
          </>
        );
      }
      case 'DataConnector': {
        const conn = node.data as Partial<DataConnector>;
        return (
          <>
            <DetailItem label="Data Source" value={conn.dataSource || node.subtype} />
            <DetailItem label="State" value={conn.state} />
          </>
        );
      }
      case 'Engine': {
        const engine = node.data as Partial<AppEngine>;
        return (
          <>
            <DetailItem label="Solution Type" value={engine.solutionType} />
            <DetailItem
              label="Release Channel"
              value={engine.globalFeatureToggleState || 'GENERAL'}
            />
            <DetailItem
              label="Encryption"
              value={
                engine.cmekConfig?.kmsKey || engine.cmekConfig?.name
                  ? `CMEK (${engine.cmekConfig?.state || 'ACTIVE'})`
                  : 'Google-Managed'
              }
            />
            {engine.agentGatewaySetting?.defaultEgressAgentGateway?.name && (
              <DetailItem
                label="Egress Agent Gateway"
                value={engine.agentGatewaySetting.defaultEgressAgentGateway.name}
              />
            )}
          </>
        );
      }
      case 'Authorization': {
        const auth = node.data as Partial<Authorization>;
        return (
          <DetailItem label="Client ID" value={auth.serverSideOauth2?.clientId} />
        );
      }
      case 'CloudRunService': {
        const crService = node.data as CloudRunService;
        return (
          <>
            <DetailItem label="URL">{crService.uri}</DetailItem>
            <DetailItem
              label="Location"
              value={crService.location || node.location}
            />
            <DetailItem label="Ingress" value={crService.ingress || 'INGRESS_TRAFFIC_ALL'} />
            <DetailItem
              label="VPC Egress"
              value={
                crService.template?.vpcAccess?.networkInterfaces?.length
                  ? `Direct VPC (${crService.template.vpcAccess.networkInterfaces
                      .map((n) => n.network)
                      .filter(Boolean)
                      .join(', ')})`
                  : crService.template?.vpcAccess?.connector || 'Default (No VPC Egress)'
              }
            />
            <DetailItem label="CMEK Key" value={crService.template?.encryptionKey} />
            <DetailItem label="Image">
              {crService.template?.containers?.[0]?.image}
            </DetailItem>
          </>
        );
      }
      case 'ModelArmorTemplate': {
        const tpl = node.data as {
          userPromptTemplate?: boolean;
          modelResponseTemplate?: boolean;
        };
        const roles = [
          tpl?.userPromptTemplate ? 'User Prompt Inspection' : null,
          tpl?.modelResponseTemplate ? 'Model Response Inspection' : null,
        ]
          .filter(Boolean)
          .join(', ');
        return (
          <DetailItem
            label="Enforcement Scope"
            value={roles || 'Attached Template'}
          />
        );
      }
      case 'DomainBox': {
        const dom = node.data as DomainBoxData;
        return (
          <div className="space-y-3" data-testid="architecture-domain-members">
            <DetailItem label="Domain Summary" value={`${dom.totalCount} resources`} />
            <div>
              <dt className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-1.5">
                Resources ({dom.members.length})
              </dt>
              <ul className="space-y-1 max-h-56 overflow-y-auto pr-1">
                {dom.members.slice(0, 50).map((m) => (
                  <li key={m.id}>
                    <button
                      type="button"
                      onClick={() => {
                        if (m.type === 'Engine' && onFocusEngine) {
                          onFocusEngine(m.id);
                        } else {
                          onExpandDomain?.(dom.domainKey);
                          onSelectNode?.(m.id);
                        }
                      }}
                      className="w-full text-left px-2 py-1.5 rounded bg-gray-800/80 hover:bg-gray-700 border border-gray-700/80 text-xs text-gray-200 flex items-center justify-between gap-2 transition-colors"
                      title={m.id}
                    >
                      <span className="truncate font-medium">{m.label}</span>
                      <span className="text-[10px] font-mono text-gray-400 shrink-0">
                        {m.subtype || m.type}
                      </span>
                    </button>
                  </li>
                ))}
                {dom.members.length > 50 && (
                  <li className="text-[11px] text-gray-400 italic px-2 py-1">
                    Showing first 50 of {dom.members.length} — switch to Table (WCAG) or Drill In to search all.
                  </li>
                )}
              </ul>
            </div>
          </div>
        );
      }
      case 'Cluster': {
        const cluster = node.data as ClusterNodeData;
        return (
          <div className="space-y-3" data-testid="architecture-cluster-members">
            <DetailItem label="Breakdown" value={cluster.breakdown || `${cluster.memberCount} resources`} />
            <div>
              <dt className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-1.5">
                Cluster Members ({cluster.memberCount})
              </dt>
              <ul className="space-y-1 max-h-52 overflow-y-auto pr-1">
                {cluster.members.map((m) => (
                  <li key={m.id}>
                    <button
                      type="button"
                      onClick={() => {
                        onToggleCluster?.(cluster.clusterId);
                        onSelectNode?.(m.id);
                      }}
                      className="w-full text-left px-2 py-1.5 rounded bg-gray-800/80 hover:bg-gray-700 border border-gray-700/80 text-xs text-gray-200 flex items-center justify-between gap-2 transition-colors"
                      title={m.id}
                    >
                      <span className="truncate font-medium">{m.label}</span>
                      <span className="text-[10px] font-mono text-gray-400 shrink-0">
                        {m.subtype || m.type}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        );
      }
      case 'IdentityProvider': {
        const acl = node.data as Partial<AclConfig>;
        return (
          <>
            <DetailItem label="IdP Type" value={acl.idpConfig?.idpType} />
            <DetailItem
              label="Workforce Pool"
              value={acl.idpConfig?.externalIdpConfig?.workforcePoolName}
            />
          </>
        );
      }
      case 'LicensePool': {
        const lic = node.data as Partial<LicenseConfig>;
        return (
          <>
            <DetailItem label="Subscription Tier" value={lic.subscriptionTier} />
            <DetailItem
              label="Seats"
              value={lic.licenseCount !== undefined ? String(lic.licenseCount) : undefined}
            />
            <DetailItem label="State" value={lic.state} />
          </>
        );
      }
      case 'VanityDomain': {
        const cert = node.data as Partial<ManagedSslCertificate>;
        return (
          <>
            <DetailItem label="Domains" value={cert.managed?.domains?.join(', ')} />
            <DetailItem label="SSL Status" value={cert.managed?.status} />
          </>
        );
      }
      case 'CmekKey':
        return <DetailItem label="KMS Key Resource" value={node.id} />;
      case 'AgentGateway': {
        const gw = node.data as {
          protocols?: string[];
          networkConfig?: {
            dnsPeeringConfig?: { domains?: string[]; targetNetwork?: string };
          };
        };
        return (
          <>
            <DetailItem label="Gateway Resource" value={node.id} />
            <DetailItem label="Protocols" value={gw?.protocols?.join(', ')} />
            <DetailItem
              label="DNS Peering Target VPC"
              value={gw?.networkConfig?.dnsPeeringConfig?.targetNetwork}
            />
            <DetailItem
              label="DNS Peering Domains"
              value={gw?.networkConfig?.dnsPeeringConfig?.domains?.join(', ')}
            />
          </>
        );
      }
      case 'VpcScPerimeter': {
        const perim = node.data as {
          perimeterType?: string;
          _computed?: {
            enforced?: boolean;
            dryRunOnly?: boolean;
            restricted?: string[];
          };
        };
        return (
          <>
            <DetailItem
              label="Enforcement Mode"
              value={perim?._computed?.enforced ? 'Enforced' : 'Dry-Run Only'}
            />
            <DetailItem label="Perimeter Type" value={perim?.perimeterType} />
            <DetailItem
              label="Restricted Services"
              value={
                perim?._computed?.restricted?.length
                  ? perim._computed.restricted.join(', ')
                  : 'None listed'
              }
            />
          </>
        );
      }
      case 'VpcNetwork': {
        const vpc = node.data as {
          routingConfig?: { routingMode?: string };
          autoCreateSubnetworks?: boolean;
          hostProject?: string;
        };
        return (
          <>
            <DetailItem
              label="Subnet Mode"
              value={vpc?.autoCreateSubnetworks ? 'Auto' : 'Custom'}
            />
            <DetailItem label="Routing Mode" value={vpc?.routingConfig?.routingMode} />
            <DetailItem label="Host Project" value={vpc?.hostProject} />
          </>
        );
      }
      case 'NetworkAttachment': {
        const na = node.data as {
          network?: string;
          subnetworks?: string[];
          connectionPreference?: string;
          connectionEndpoints?: Array<{ status?: string }>;
        };
        return (
          <>
            <DetailItem label="VPC Network" value={na?.network} />
            <DetailItem label="Subnetworks" value={na?.subnetworks?.join(', ')} />
            <DetailItem label="Connection Preference" value={na?.connectionPreference} />
            <DetailItem
              label="Connected Producer Endpoints"
              value={
                na?.connectionEndpoints
                  ? String(na.connectionEndpoints.length)
                  : undefined
              }
            />
          </>
        );
      }
      case 'PscEndpoint': {
        const rule = node.data as {
          IPAddress?: string;
          target?: string;
          loadBalancingScheme?: string;
          pscConnectionStatus?: string;
        };
        return (
          <>
            <DetailItem label="IP Address" value={rule?.IPAddress} />
            <DetailItem label="Target" value={rule?.target} />
            <DetailItem label="Scheme" value={rule?.loadBalancingScheme} />
            <DetailItem label="PSC Connection Status" value={rule?.pscConnectionStatus} />
          </>
        );
      }
      case 'DnsZone': {
        const zone = node.data as { dnsName?: string; visibility?: string };
        return (
          <>
            <DetailItem label="DNS Domain" value={zone?.dnsName} />
            <DetailItem label="Visibility" value={zone?.visibility} />
          </>
        );
      }
      case 'CloudArmorPolicy': {
        const pol = node.data as { type?: string; rules?: unknown[]; description?: string };
        return (
          <>
            <DetailItem label="Policy Type" value={pol?.type} />
            <DetailItem
              label="Rule Count"
              value={pol?.rules ? String(pol.rules.length) : undefined}
            />
            <DetailItem label="Description" value={pol?.description} />
          </>
        );
      }
      case 'AuthzPolicy': {
        const ap = node.data as {
          action?: string;
          target?: { loadBalancingScheme?: string; resources?: string[] };
          httpRules?: unknown[];
        };
        return (
          <>
            <DetailItem label="Action" value={ap?.action} />
            <DetailItem label="Target Scheme" value={ap?.target?.loadBalancingScheme} />
            <DetailItem
              label="Target Resources"
              value={ap?.target?.resources?.join(', ')}
            />
            <DetailItem
              label="HTTP Rules"
              value={ap?.httpRules ? String(ap.httpRules.length) : undefined}
            />
          </>
        );
      }
      case 'RegistryMcpServer':
      case 'RegistryAgent':
      case 'RegistryEndpoint': {
        const reg = node.data as {
          description?: string;
          interfaces?: Array<{ url?: string; protocolBinding?: string }>;
          tools?: Array<{ name?: string }>;
        };
        return (
          <>
            <DetailItem label="Description" value={reg?.description} />
            <DetailItem
              label="Interfaces"
              value={reg?.interfaces?.map((i) => i.url || i.protocolBinding).filter(Boolean).join(', ')}
            />
            <DetailItem
              label="Registered Tools"
              value={reg?.tools?.length ? String(reg.tools.length) : undefined}
            />
          </>
        );
      }
      case 'TelemetrySink': {
        const sink = node.data as Partial<LoggingSink>;
        return (
          <>
            <DetailItem label="Destination" value={sink.destination} />
            <DetailItem label="Filter" value={sink.filter} />
          </>
        );
      }
      case 'RegistrySkill':
        return <DetailItem label="Cloud Agent Registry Skill" value={node.id} />;
      case 'ExternalTarget': {
        const ext = node.data as { expectedType?: string; error?: string };
        return (
          <>
            <DetailItem label="Expected Resource Type" value={ext?.expectedType} />
            <DetailItem label="Diagnostic" value={ext?.error} />
          </>
        );
      }
      default:
        return null;
    }
  };

  const renderActions = () => {
    const isSkill =
      node.type === 'Skill' ||
      (node.type === 'Agent' && isSkillAgentResource(node.data as Partial<Agent>));

    if (isSkill) {
      const enginePath = extractParentEnginePath(node.id);
      return (
        <>
          <ActionButton
            onClick={() => onNavigate(Page.ASSISTANT, { appEngineId: enginePath })}
          >
            <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
              <path fillRule="evenodd" d="M11.3 1.046A1 1 0 0112 2v5h4a1 1 0 01.82 1.573l-7 10A1 1 0 018 18v-5H4a1 1 0 01-.82-1.573l7-10a1 1 0 011.12-.38z" clipRule="evenodd" />
            </svg>
            Inspect in Parent Assistant
          </ActionButton>
          <ActionButton onClick={() => onNavigate(Page.SKILLS_REGISTRY)}>
            <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
              <path d="M9 4.804A7.968 7.968 0 005.5 4c-1.255 0-2.443.29-3.5.804v10A7.969 7.969 0 015.5 14c1.669 0 3.218.51 4.5 1.385A7.962 7.962 0 0114.5 14c1.255 0 2.443.29 3.5.804v-10A7.968 7.968 0 0014.5 4c-1.255 0-2.443.29-3.5.804V12a1 1 0 11-2 0V4.804z" />
            </svg>
            Open Skills Registry
          </ActionButton>
        </>
      );
    }

    switch (node.type) {
      case 'DomainBox': {
        const dom = node.data as DomainBoxData;
        return (
          <>
            {onDrillDomain && (
              <ActionButton onClick={() => onDrillDomain(dom.domainKey)}>
                <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
                  <path fillRule="evenodd" d="M10.293 3.293a1 1 0 011.414 0l6 6a1 1 0 010 1.414l-6 6a1 1 0 01-1.414-1.414L14.586 11H3a1 1 0 110-2h11.586l-4.293-4.293a1 1 0 010-1.414z" clipRule="evenodd" />
                </svg>
                Drill Into {dom.title}
              </ActionButton>
            )}
            {onExpandDomain && (
              <ActionButton onClick={() => onExpandDomain(dom.domainKey)}>
                <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
                  <path fillRule="evenodd" d="M10 5a1 1 0 011 1v3h3a1 1 0 110 2h-3v3a1 1 0 11-2 0v-3H6a1 1 0 110-2h3V6a1 1 0 011-1z" clipRule="evenodd" />
                </svg>
                Expand {dom.title} on Canvas
              </ActionButton>
            )}
          </>
        );
      }
      case 'Cluster': {
        const cluster = node.data as ClusterNodeData;
        return onToggleCluster ? (
          <ActionButton onClick={() => onToggleCluster(cluster.clusterId)}>
            <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
              <path fillRule="evenodd" d="M10 5a1 1 0 011 1v3h3a1 1 0 110 2h-3v3a1 1 0 11-2 0v-3H6a1 1 0 110-2h3V6a1 1 0 011-1z" clipRule="evenodd" />
            </svg>
            Explode {cluster.memberCount} Resources on Canvas
          </ActionButton>
        ) : null;
      }
      case 'Agent': {
        const enginePath = extractParentEnginePath(node.id);
        return (
          <>
            <ActionButton
              onClick={() => onNavigate(Page.ASSISTANT, { appEngineId: enginePath })}
            >
              <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
                <path fillRule="evenodd" d="M18 5v8a2 2 0 01-2 2h-5l-5 4v-4H4a2 2 0 01-2-2V5a2 2 0 012-2h12a2 2 0 012 2zM7 8H5v2h2V8zm2 0h2v2H9V8zm6 0h-2v2h2V8z" clipRule="evenodd" />
              </svg>
              Test in Playground
            </ActionButton>
            <ActionButton onClick={() => onNavigate(Page.AGENTS)}>
              <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
                <path d="M13 6a3 3 0 11-6 0 3 3 0 016 0zM18 8a2 2 0 11-4 0 2 2 0 014 0zM14 15a4 4 0 00-8 0v3h8v-3z" />
              </svg>
              Manage in GE Agent Manager
            </ActionButton>
          </>
        );
      }
      case 'Engine':
      case 'Assistant': {
        const enginePath =
          node.type === 'Engine' ? node.id : extractParentEnginePath(node.id);
        return (
          <>
            {node.type === 'Engine' && onFocusEngine && (
              <ActionButton onClick={() => onFocusEngine(node.id)}>
                <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
                  <path d="M10 12a2 2 0 100-4 2 2 0 000 4z" />
                  <path fillRule="evenodd" d="M.458 10C1.732 5.943 5.522 3 10 3s8.268 2.943 9.542 7c-1.274 4.057-5.064 7-9.542 7S1.732 14.057.458 10zM14 10a4 4 0 11-8 0 4 4 0 018 0z" clipRule="evenodd" />
                </svg>
                Focus Only This App
              </ActionButton>
            )}
            <ActionButton
              onClick={() => onNavigate(Page.ASSISTANT, { appEngineId: enginePath })}
            >
              <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
                <path fillRule="evenodd" d="M11.49 3.17c-.38-1.56-2.6-1.56-2.98 0a1.532 1.532 0 01-2.286.948c-1.372-.836-2.942.734-2.106 2.106.54.886.061 2.042-.947 2.287-1.561.379-1.561 2.6 0 2.978a1.532 1.532 0 01.947 2.287c-.836 1.372.734 2.942 2.106 2.106a1.532 1.532 0 012.287.947c.379 1.561 2.6 1.561 2.978 0a1.532 1.532 0 012.287-.947c1.372.836 2.942-.734 2.106-2.106a1.532 1.532 0 01.947-2.287c1.561-.379 1.561-2.6 0-2.978a1.532 1.532 0 01-.947-2.287c.836-1.372-.734-2.942-2.106-2.106a1.532 1.532 0 01-2.287-.947zM10 13a3 3 0 100-6 3 3 0 000 6z" clipRule="evenodd" />
              </svg>
              Open in Engines &amp; Assistants
            </ActionButton>
          </>
        );
      }
      case 'ReasoningEngine':
        return (
          <>
            <ActionButton onClick={() => onDirectQuery(node.data as ReasoningEngine)}>
              <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
                <path fillRule="evenodd" d="M10 2a8 8 0 100 16 8 8 0 000-16zM6 9a1 1 0 000 2h8a1 1 0 100-2H6z" clipRule="evenodd" />
              </svg>
              Direct Query
            </ActionButton>
            <ActionButton onClick={() => onNavigate(Page.AGENT_ENGINES)}>
              <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
                <path d="M5 3a2 2 0 00-2 2v2a2 2 0 002 2h2a2 2 0 002-2V5a2 2 0 00-2-2H5zM5 11a2 2 0 00-2 2v2a2 2 0 002 2h2a2 2 0 002-2v-2a2 2 0 00-2-2H5zM11 5a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2V5zM11 13a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2v-2z" />
              </svg>
              Open in Agent Runtimes
            </ActionButton>
          </>
        );
      case 'CloudRunService':
        return (
          <ActionButton
            onClick={() =>
              onNavigate(Page.AGENT_ENGINES, { serviceToEdit: node.data })
            }
          >
            <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
              <path fillRule="evenodd" d="M12.316 3.051a1 1 0 01.633 1.265l-4 12a1 1 0 01-1.898-.632l4-12a1 1 0 011.265-.633zM5.707 6.293a1 1 0 010 1.414L3.414 10l2.293 2.293a1 1 0 11-1.414 1.414l-3-3a1 1 0 010-1.414l3-3a1 1 0 011.214 0zm8.586 0a1 1 0 011.414 0l3 3a1 1 0 010 1.414l-3 3a1 1 0 11-1.414-1.414L16.586 10l-2.293-2.293a1 1 0 010-1.414z" clipRule="evenodd" />
            </svg>
            Inspect in Agent Runtimes
          </ActionButton>
        );
      case 'DataStore':
      case 'DataConnector':
        return (
          <ActionButton onClick={() => onNavigate(Page.DATA_STORES)}>
            <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
              <path d="M3 4a1 1 0 011-1h12a1 1 0 011 1v2a1 1 0 01-1 1H4a1 1 0 01-1-1V4zM3 10a1 1 0 011-1h12a1 1 0 011 1v2a1 1 0 01-1 1H4a1 1 0 01-1-1v-2z" />
            </svg>
            Open Connectors &amp; Data Stores
          </ActionButton>
        );
      case 'Authorization':
        return (
          <ActionButton onClick={() => onNavigate(Page.AUTHORIZATIONS)}>
            <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
              <path fillRule="evenodd" d="M18 8a6 6 0 01-7.743 5.743L10 14l-1 1-1 1H6v2H2v-4l4.257-4.257A6 6 0 1118 8zm-6-4a4 4 0 100 8 4 4 0 000-8z" clipRule="evenodd" />
            </svg>
            Manage in Authorizations
          </ActionButton>
        );
      case 'ModelArmorTemplate':
        return (
          <ActionButton onClick={() => onNavigate(Page.MODEL_ARMOR)}>
            <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
              <path fillRule="evenodd" d="M2.166 4.999A11.954 11.954 0 0010 1.944 11.954 11.954 0 0017.834 5c.11.65.166 1.32.166 2.001 0 5.225-3.34 9.67-8 11.317C5.34 16.67 2 12.225 2 7c0-.682.057-1.35.166-2.001z" clipRule="evenodd" />
            </svg>
            Open Model Armor Policy
          </ActionButton>
        );
      case 'LicensePool':
        return (
          <ActionButton onClick={() => onNavigate(Page.LICENSE)}>
            <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
              <path d="M4 4a2 2 0 00-2 2v1h16V6a2 2 0 00-2-2H4z" />
              <path fillRule="evenodd" d="M18 9H2v5a2 2 0 002 2h12a2 2 0 002-2V9z" clipRule="evenodd" />
            </svg>
            Open Licenses
          </ActionButton>
        );
      case 'TelemetrySink':
        return (
          <ActionButton onClick={() => onNavigate(Page.OBSERVABILITY)}>
            <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
              <path d="M2 11a1 1 0 011-1h2a1 1 0 011 1v5a1 1 0 01-1 1H3a1 1 0 01-1-1v-5zM8 7a1 1 0 011-1h2a1 1 0 011 1v9a1 1 0 01-1 1H9a1 1 0 01-1-1V7zM14 4a1 1 0 011-1h2a1 1 0 011 1v12a1 1 0 01-1 1h-2a1 1 0 01-1-1V4z" />
            </svg>
            Open Observability
          </ActionButton>
        );
      case 'RegistrySkill':
        return (
          <ActionButton onClick={() => onNavigate(Page.SKILLS_REGISTRY)}>
            <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
              <path d="M9 4.804A7.968 7.968 0 005.5 4c-1.255 0-2.443.29-3.5.804v10A7.969 7.969 0 015.5 14c1.669 0 3.218.51 4.5 1.385A7.962 7.962 0 0114.5 14c1.255 0 2.443.29 3.5.804v-10A7.968 7.968 0 0014.5 4c-1.255 0-2.443.29-3.5.804V12a1 1 0 11-2 0V4.804z" />
            </svg>
            Open Skills Registry
          </ActionButton>
        );
      default:
        return null;
    }
  };

  return (
    <div className="absolute right-4 top-16 w-80 lg:w-96 max-w-[calc(100%-2rem)] bg-gray-900/95 backdrop-blur-md rounded-xl shadow-2xl border border-gray-700 flex flex-col z-20 max-h-[calc(100%-5rem)] animate-fade-in-up overflow-hidden">
      <header className="p-4 border-b border-gray-700 flex justify-between items-start bg-gray-950/80 rounded-t-xl shrink-0">
        <div className="min-w-0 pr-2">
          <div className="flex items-center gap-2 flex-wrap">
            <p className="text-xs font-semibold text-blue-400 uppercase tracking-wide">
              {node.type}
            </p>
            {node.location && (
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-gray-800 text-gray-300 border border-gray-700">
                {node.location}
              </span>
            )}
          </div>
          <h2 className="text-lg font-bold text-white break-words leading-tight mt-1">
            {node.label}
          </h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="text-gray-400 hover:text-white hover:bg-gray-700 rounded-full p-1 transition-colors shrink-0"
          title="Close"
          aria-label="Close inspector"
        >
          <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
            <path fillRule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clipRule="evenodd" />
          </svg>
        </button>
      </header>

      <div className="flex-1 overflow-y-auto p-4 space-y-5">
        {/* Blast-Radius Summary */}
        {blastRadiusCount > 0 && (
          <div
            data-testid="architecture-blast-radius"
            className="p-3 rounded-lg bg-amber-950/40 border border-amber-800/60 text-xs text-amber-200"
          >
            <span className="font-semibold text-amber-300">Blast Radius:</span>{' '}
            Modifying or deleting this {node.type} impacts{' '}
            <strong className="text-white">{blastRadiusCount}</strong> upstream{' '}
            {blastRadiusCount === 1 ? 'resource' : 'resources'}.
          </div>
        )}

        <section>
          <h3 className="text-sm font-semibold text-gray-400 mb-3 border-b border-gray-700 pb-1">
            Resource Details
          </h3>
          <dl className="space-y-3">
            <DetailItem label="Full Resource Name" value={node.id} />
            <DetailItem
              label="Created"
              value={
                (node.data as Record<string, unknown>)?.createTime
                  ? new Date(
                      String((node.data as Record<string, unknown>).createTime),
                    ).toLocaleString()
                  : 'N/A'
              }
            />
            <DetailItem
              label="Last Updated"
              value={
                (node.data as Record<string, unknown>)?.updateTime
                  ? new Date(
                      String((node.data as Record<string, unknown>).updateTime),
                    ).toLocaleString()
                  : 'N/A'
              }
            />
            {renderDetails()}
          </dl>
        </section>

        <section data-testid="architecture-node-lineage">
          <h3 className="text-sm font-semibold text-gray-400 mb-2 border-b border-gray-700 pb-1">
            Edge Lineage ({lineage.upstream.length} Upstream / {lineage.downstream.length} Downstream)
          </h3>
          <div className="space-y-3 text-xs">
            <div>
              <span className="text-gray-400 font-semibold">Upstream Parents:</span>
              {lineage.upstream.length === 0 ? (
                <p className="text-gray-500 italic mt-0.5">Root / No upstream parent</p>
              ) : (
                <ul className="mt-1.5 space-y-1">
                  {lineage.upstream.map((u) => (
                    <li key={u.id}>
                      {onSelectNode ? (
                        <button
                          type="button"
                          onClick={() => onSelectNode(u.id)}
                          className="w-full text-left px-2 py-1 rounded bg-gray-800/80 hover:bg-gray-700 border border-gray-700/80 text-gray-200 font-mono truncate transition-colors"
                          title={`Jump to ${u.id}`}
                        >
                          <span className="text-blue-400">[{u.type}]</span> {u.label}
                        </button>
                      ) : (
                        <span className="text-gray-200 font-mono truncate block" title={u.id}>
                          <span className="text-blue-400">[{u.type}]</span> {u.label}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div>
              <span className="text-gray-400 font-semibold">Downstream Dependencies:</span>
              {lineage.downstream.length === 0 ? (
                <p className="text-gray-500 italic mt-0.5">
                  Leaf node / No downstream targets
                </p>
              ) : (
                <ul className="mt-1.5 space-y-1">
                  {lineage.downstream.map((d) => (
                    <li key={d.id}>
                      {onSelectNode ? (
                        <button
                          type="button"
                          onClick={() => onSelectNode(d.id)}
                          className="w-full text-left px-2 py-1 rounded bg-gray-800/80 hover:bg-gray-700 border border-gray-700/80 text-gray-200 font-mono truncate transition-colors"
                          title={`Jump to ${d.id}`}
                        >
                          <span className="text-emerald-400">[{d.type}]</span> {d.label}
                        </button>
                      ) : (
                        <span className="text-gray-200 font-mono truncate block" title={d.id}>
                          <span className="text-emerald-400">[{d.type}]</span> {d.label}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </section>

        <section>
          <div className="flex items-center justify-between border-b border-gray-700 pb-1 mb-2">
            <h3 className="text-sm font-semibold text-gray-400">
              Live GCP Verification
            </h3>
            <button
              type="button"
              data-testid="toggle-architecture-raw-json"
              onClick={() => setShowRawJson((prev) => !prev)}
              className="text-xs text-blue-400 hover:text-blue-300 font-mono underline"
            >
              {showRawJson ? 'Hide Raw JSON' : 'Raw Backend Resource JSON'}
            </button>
          </div>
          {showRawJson && (
            <pre
              data-testid="architecture-node-raw-json"
              className="bg-gray-950 text-green-300 text-xs font-mono p-2.5 rounded border border-gray-700 max-h-48 overflow-auto whitespace-pre-wrap"
            >
              {JSON.stringify(
                node.data ?? { id: node.id, label: node.label, type: node.type },
                null,
                2,
              )}
            </pre>
          )}
        </section>

        <section>
          <h3 className="text-sm font-semibold text-gray-400 mb-3 border-b border-gray-700 pb-1">
            Actions
          </h3>
          <div className="space-y-2">
            {consoleUrl && (
              <a
                href={consoleUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full text-left px-3 py-2 text-sm font-medium text-blue-300 bg-gray-700/50 rounded-md hover:bg-blue-600 hover:text-white transition-colors flex items-center gap-3"
              >
                <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
                  <path d="M11 3a1 1 0 100 2h2.586l-6.293 6.293a1 1 0 101.414 1.414L15 6.414V9a1 1 0 102 0V4a1 1 0 00-1-1h-5z" />
                  <path d="M5 5a2 2 0 00-2 2v8a2 2 0 002 2h8a2 2 0 002-2v-3a1 1 0 10-2 0v3H5V7h3a1 1 0 000-2H5z" />
                </svg>
                View in Cloud Console
              </a>
            )}
            {renderActions()}
          </div>
        </section>
      </div>
    </div>
  );
};

export default DetailsPanel;
