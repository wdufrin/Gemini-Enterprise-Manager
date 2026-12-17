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

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import * as api from '../../services/apiService';
import { gapiRequest } from '../../services/api/core';
import { Config, IamPolicy, RegistryAgent, RegistrySkill, UserProfile } from '../../types';
import { toErrorMessage } from '../../utils/errors';
import Spinner from '../../components/Spinner';
import PublishSkillModal, { PublishSkillDraft } from '../../components/registry/PublishSkillModal';

export interface SaasDataStoresPageProps {
  projectId: string;
  projectNumber: string;
  userProfile?: UserProfile | null;
}

interface CollectionEntry {
  name?: string;
  displayName?: string;
}

interface DataConnectorRecord {
  collectionId: string;
  displayName: string;
  name: string;
  dataSource?: string;
  state?: string;
  actionState?: string;
  connectorModes?: string[];
  actionConfig?: {
    actionParams?: Record<string, unknown>;
    useStaticSecrets?: boolean;
    createBapConnection?: boolean;
  };
  bapConfig?: {
    enabledActions?: string[];
  };
  dynamicTools?: Array<{
    name?: string;
    displayName?: string;
    enabled?: boolean;
  }>;
  updateTime?: string;
}

const extractPersonalAgentKey = (agent: RegistryAgent): string | null => {
  const idMatch = (agent.agentId || '').match(/:agents:(agent-[^:]+)$/);
  if (idMatch?.[1]) return idMatch[1];
  const attrs = agent.attributes as Record<string, Record<string, unknown>> | undefined;
  const runtimeUri = String(attrs?.['agentregistry.googleapis.com/system/RuntimeReference']?.uri || '');
  const uriMatch = runtimeUri.match(/\/agents\/(agent-[^/]+)$/);
  return uriMatch?.[1] || null;
};

const getAgentRoleBadge = (agent: RegistryAgent): { label: string; tone: string } => {
  const name = (agent.displayName || '').toLowerCase();
  const urn = (agent.agentId || '').toLowerCase();
  if (extractPersonalAgentKey(agent)) {
    return {
      label: 'User Gemini Agent',
      tone: 'bg-emerald-950/70 text-emerald-300 border-emerald-800/60',
    };
  }
  if (name.includes('deep research') || name.includes('core assistant') || urn.includes(':discoveryengine:')) {
    return {
      label: 'Provisioned Scaffold',
      tone: 'bg-gray-800 text-gray-300 border-gray-700',
    };
  }
  return {
    label: '1P / Registry Agent',
    tone: 'bg-blue-950/60 text-blue-200 border-blue-800/60',
  };
};

const extractSkillMcpUrn = (sk: RegistrySkill): string => {
  const fm = sk.frontmatter as { metadata?: Record<string, unknown> } | undefined;
  const metaUrn = typeof fm?.metadata?.mcp_server_urn === 'string' ? fm.metadata.mcp_server_urn.trim() : '';
  if (metaUrn) return metaUrn;
  const descMatch = (sk.description || '').match(/mcp_server_urn:\s*(\S+)/i);
  return descMatch?.[1] || '';
};

interface DataStoreRecord {
  name: string;
  displayName?: string;
  contentConfig?: string;
  industryVertical?: string;
  solutionTypes?: string[];
  aclEnabled?: boolean;
  idpConfig?: { idpType?: string };
  createTime?: string;
}

const ALLOWED_IAM_PREFIXES = ['domain:', 'group:', 'user:', 'serviceAccount:', 'principal://', 'principalSet://'];

const DISCOVERY_IAM_ROLES = [
  { id: 'roles/discoveryengine.viewer', label: 'Discovery Engine Viewer (Read / Query)' },
  { id: 'roles/discoveryengine.user', label: 'Discovery Engine User (Use Actions / Search)' },
  { id: 'roles/discoveryengine.editor', label: 'Discovery Engine Editor (Manage)' },
  { id: 'roles/discoveryengine.admin', label: 'Discovery Engine Admin (Full Control)' },
] as const;

export const SaasDataStoresPage: React.FC<SaasDataStoresPageProps> = ({
  projectId,
  projectNumber,
  userProfile,
}) => {
  const effectiveProject = projectId || projectNumber;
  const [activeTab, setActiveTab] = useState<'connectors' | 'datastores' | 'agents'>('connectors');
  const [searchQuery, setSearchQuery] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [connectors, setConnectors] = useState<DataConnectorRecord[]>([]);
  const [dataStores, setDataStores] = useState<DataStoreRecord[]>([]);
  const [skills, setSkills] = useState<RegistrySkill[]>([]);
  const [agents, setAgents] = useState<RegistryAgent[]>([]);
  const [agentOwners, setAgentOwners] = useState<Record<string, string>>({});

  // IAM Visibility Drawer state
  const [iamTarget, setIamTarget] = useState<{
    resourceName: string;
    label: string;
    kind: 'Connector Collection' | 'Data Store';
  } | null>(null);
  const [iamPolicy, setIamPolicy] = useState<IamPolicy | null>(null);
  const [isLoadingIam, setIsLoadingIam] = useState(false);
  const [isSavingIam, setIsSavingIam] = useState(false);
  const [iamError, setIamError] = useState<string | null>(null);
  const [newPrincipal, setNewPrincipal] = useState(
    userProfile?.email?.includes('@') ? `group:eng@${userProfile.email.split('@')[1]}` : '',
  );
  const [newRole, setNewRole] = useState<string>(DISCOVERY_IAM_ROLES[0].id);

  // Actions Editor Drawer state
  const [editingConnector, setEditingConnector] = useState<DataConnectorRecord | null>(null);
  const [draftEnabledActions, setDraftEnabledActions] = useState<string[]>([]);
  const [actionSearch, setActionSearch] = useState('');
  const [isSavingActions, setIsSavingActions] = useState(false);

  // Publish Skill Modal state (for attaching a skill to a connector)
  const [skillDraft, setSkillDraft] = useState<PublishSkillDraft | null>(null);
  const [isPublishSkillOpen, setIsPublishSkillOpen] = useState(false);

  // Connector Matching Skills Modal state
  const [viewingSkillsFor, setViewingSkillsFor] = useState<DataConnectorRecord | null>(null);
  const [sharingSkillName, setSharingSkillName] = useState<string | null>(null);

  const baseConfig: Config = useMemo(
    () => ({
      projectId: effectiveProject,
      appLocation: 'global',
      collectionId: 'default_collection',
      appId: 'global-gemini-enterprise',
      assistantId: 'default_assistant',
    }),
    [effectiveProject],
  );

  const loadAll = useCallback(async () => {
    if (!effectiveProject) return;
    setIsLoading(true);
    setError(null);
    const base = `https://discoveryengine.googleapis.com/v1alpha/projects/${encodeURIComponent(
      effectiveProject,
    )}/locations/global`;

    try {
      const [colsRes, dsRes, skillsRes, agentsRes, ownersRes] = await Promise.allSettled([
        gapiRequest<{ collections?: CollectionEntry[] }>(`${base}/collections?pageSize=100`, 'GET', effectiveProject),
        gapiRequest<{ dataStores?: DataStoreRecord[] }>(
          `${base}/collections/default_collection/dataStores?pageSize=100`,
          'GET',
          effectiveProject,
        ),
        api.listRegistrySkills(baseConfig),
        api.listRegistryAgents(baseConfig),
        api.fetchGeminiAgentOwners(effectiveProject),
      ]);

      if (dsRes.status === 'fulfilled') {
        setDataStores(dsRes.value?.dataStores || []);
      } else {
        setDataStores([]);
      }

      if (skillsRes.status === 'fulfilled') {
        setSkills(Array.isArray(skillsRes.value) ? skillsRes.value : []);
      } else {
        setSkills([]);
      }

      if (agentsRes.status === 'fulfilled') {
        setAgents(Array.isArray(agentsRes.value) ? agentsRes.value : []);
      } else {
        setAgents([]);
      }

      if (ownersRes.status === 'fulfilled' && ownersRes.value) {
        setAgentOwners(ownersRes.value);
      } else {
        setAgentOwners({});
      }

      if (colsRes.status === 'fulfilled') {
        const nonDefaultCols = (colsRes.value?.collections || []).filter(
          (c) => c.name && !c.name.endsWith('/default_collection'),
        );
        const connectorResults = await Promise.allSettled(
          nonDefaultCols.map(async (col) => {
            const colId = col.name!.split('/').pop()!;
            const dc = await gapiRequest<Omit<DataConnectorRecord, 'collectionId' | 'displayName'>>(
              `${base}/collections/${encodeURIComponent(colId)}/dataConnector`,
              'GET',
              effectiveProject,
            );
            return {
              ...dc,
              collectionId: colId,
              displayName: col.displayName || dc.dataSource || colId,
              name: dc.name || `${base}/collections/${colId}/dataConnector`,
            } as DataConnectorRecord;
          }),
        );
        const loadedConnectors: DataConnectorRecord[] = [];
        for (const r of connectorResults) {
          if (r.status === 'fulfilled') {
            loadedConnectors.push(r.value);
          }
        }
        setConnectors(loadedConnectors.sort((a, b) => a.displayName.localeCompare(b.displayName)));
      } else {
        setConnectors([]);
        setError(toErrorMessage(colsRes.reason, 'Failed to list Discovery Engine collections.'));
      }
    } catch (err: unknown) {
      setError(toErrorMessage(err, 'Failed to load Connectors & Data Stores.'));
    } finally {
      setIsLoading(false);
    }
  }, [effectiveProject, baseConfig]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const openIamDrawer = async (
    resourceName: string,
    label: string,
    kind: 'Connector Collection' | 'Data Store',
  ) => {
    setIamTarget({ resourceName, label, kind });
    setIamPolicy(null);
    setIamError(null);
    setIsLoadingIam(true);
    try {
      const normalized = resourceName.replace(/^https:\/\/discoveryengine\.googleapis\.com\/v1alpha\//, '');
      const url = `https://discoveryengine.googleapis.com/v1alpha/${normalized}:getIamPolicy?options.requestedPolicyVersion=3`;
      const policy = await gapiRequest<IamPolicy>(url, 'GET', effectiveProject);
      setIamPolicy(policy || { bindings: [] });
    } catch (err: unknown) {
      setIamError(toErrorMessage(err, 'Failed to load IAM policy.'));
    } finally {
      setIsLoadingIam(false);
    }
  };

  const handleGrantIam = async () => {
    if (!iamTarget || isLoadingIam || !iamPolicy || !newPrincipal.trim()) return;
    const cleanMember = newPrincipal.trim();
    if (cleanMember === 'allUsers' || cleanMember === 'allAuthenticatedUsers') {
      setIamError(`Public principal "${cleanMember}" is blocked. Use group:, user:, domain:, or serviceAccount:.`);
      return;
    }
    if (!ALLOWED_IAM_PREFIXES.some((p) => cleanMember.startsWith(p))) {
      setIamError(`Principal must start with one of: ${ALLOWED_IAM_PREFIXES.join(', ')}`);
      return;
    }
    setIsSavingIam(true);
    setIamError(null);
    try {
      const normalized = iamTarget.resourceName.replace(/^https:\/\/discoveryengine\.googleapis\.com\/v1alpha\//, '');
      const getUrl = `https://discoveryengine.googleapis.com/v1alpha/${normalized}:getIamPolicy?options.requestedPolicyVersion=3`;
      const latestPolicy = await gapiRequest<IamPolicy>(getUrl, 'GET', effectiveProject);
      const bindings = Array.isArray(latestPolicy?.bindings)
        ? latestPolicy.bindings.map((b) => ({ ...b, members: [...(b.members || [])] }))
        : [];
      const existing = bindings.find((b) => b.role === newRole && !b.condition);
      if (existing) {
        if (!existing.members.includes(cleanMember)) {
          existing.members.push(cleanMember);
        }
      } else {
        bindings.push({ role: newRole, members: [cleanMember] });
      }
      const hasCond = bindings.some((b) => Boolean(b.condition));
      const setUrl = `https://discoveryengine.googleapis.com/v1alpha/${normalized}:setIamPolicy`;
      const updated = await gapiRequest<IamPolicy>(setUrl, 'POST', effectiveProject, undefined, {
        policy: {
          ...latestPolicy,
          ...(hasCond ? { version: 3 } : {}),
          bindings,
        },
      });
      setIamPolicy(updated);
      setActionMessage({
        type: 'success',
        text: `Granted ${newRole} to ${cleanMember} on "${iamTarget.label}".`,
      });
    } catch (err: unknown) {
      setIamError(toErrorMessage(err, 'Failed to update IAM policy.'));
    } finally {
      setIsSavingIam(false);
    }
  };

  const handleRevokeIam = async (role: string, member: string) => {
    if (!iamTarget || isLoadingIam || !iamPolicy) return;
    setIsSavingIam(true);
    setIamError(null);
    try {
      const normalized = iamTarget.resourceName.replace(/^https:\/\/discoveryengine\.googleapis\.com\/v1alpha\//, '');
      const getUrl = `https://discoveryengine.googleapis.com/v1alpha/${normalized}:getIamPolicy?options.requestedPolicyVersion=3`;
      const latestPolicy = await gapiRequest<IamPolicy>(getUrl, 'GET', effectiveProject);
      const bindings = (latestPolicy?.bindings || [])
        .map((b) =>
          b.role === role && !b.condition
            ? { ...b, members: (b.members || []).filter((m) => m !== member) }
            : { ...b, members: [...(b.members || [])] },
        )
        .filter((b) => b.members.length > 0);
      const hasCond = bindings.some((b) => Boolean(b.condition));
      const setUrl = `https://discoveryengine.googleapis.com/v1alpha/${normalized}:setIamPolicy`;
      const updated = await gapiRequest<IamPolicy>(setUrl, 'POST', effectiveProject, undefined, {
        policy: {
          ...latestPolicy,
          ...(hasCond ? { version: 3 } : {}),
          bindings,
        },
      });
      setIamPolicy(updated);
      setActionMessage({
        type: 'success',
        text: `Removed ${member} from ${role} on "${iamTarget.label}".`,
      });
    } catch (err: unknown) {
      setIamError(toErrorMessage(err, 'Failed to revoke IAM member.'));
    } finally {
      setIsSavingIam(false);
    }
  };

  const handleSaveEnabledActions = async () => {
    if (!editingConnector) return;
    setIsSavingActions(true);
    setActionMessage(null);
    try {
      const url = `https://discoveryengine.googleapis.com/v1alpha/projects/${encodeURIComponent(
        effectiveProject,
      )}/locations/global/collections/${encodeURIComponent(
        editingConnector.collectionId,
      )}/dataConnector?updateMask=bapConfig.enabledActions`;
      await gapiRequest(url, 'PATCH', effectiveProject, undefined, {
        name: editingConnector.name,
        bapConfig: {
          enabledActions: draftEnabledActions,
        },
      });
      setActionMessage({
        type: 'success',
        text: `Updated enabled actions for "${editingConnector.displayName}" (${draftEnabledActions.length} enabled).`,
      });
      setEditingConnector(null);
      await loadAll();
    } catch (err: unknown) {
      setActionMessage({
        type: 'error',
        text: toErrorMessage(err, `Failed to update actions for "${editingConnector.displayName}".`),
      });
    } finally {
      setIsSavingActions(false);
    }
  };

  const openSkillPublisherForConnector = (conn: DataConnectorRecord) => {
    const slug = (conn.dataSource || conn.displayName || 'connector')
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '');
    const bapTools = conn.bapConfig?.enabledActions || [];
    const dynTools = (conn.dynamicTools || []).map((t) => t.name || t.displayName).filter(Boolean) as string[];
    const sampleTools = (bapTools.length > 0 ? bapTools : dynTools).slice(0, 12);
    const toolsBullet =
      sampleTools.length > 0
        ? sampleTools.map((t) => `- \`${t}\``).join('\n')
        : '- Use the connected MCP server tools exposed by this connector.';
    const desc = `Enterprise workflow guidance and guardrails for using the ${conn.displayName} connector (${conn.dataSource || conn.collectionId}).`;
    const numFromName = (conn.name || '').match(/^projects\/(\d+)\//)?.[1];
    const resolvedNum = numFromName || (/^\d+$/.test(projectNumber) ? projectNumber : '');
    const mcpServerUrn = resolvedNum
      ? `urn:mcp:projects-${resolvedNum}:projects:${resolvedNum}:locations:global:discoveryengine:collections:${conn.collectionId}:dataConnector`
      : undefined;
    setSkillDraft({
      skillId: `${slug}-workflow-guide`,
      displayName: `${conn.displayName} Workflow Guide`,
      description: desc,
      mcpServerUrn,
      connectorLabel: conn.displayName,
      instruction: `---
name: ${slug}-workflow-guide
description: ${desc}
---

# ${conn.displayName} Connector Skill

Use this skill whenever a user asks to read, search, or take action in **${conn.displayName}** (\`${conn.collectionId}\`).

## Available Connector Actions
${toolsBullet}

## Guidelines
1. Confirm target repository, workspace, or record identifiers before performing write/mutating actions.
2. Summarize results concisely with direct links to affected items.
3. Follow organizational security and data-handling standards.`,
    });
    setIsPublishSkillOpen(true);
  };

  const getMatchingSkills = useCallback(
    (conn: DataConnectorRecord): { bound: RegistrySkill[]; related: RegistrySkill[] } => {
      const tokens = [conn.dataSource, conn.displayName]
        .filter(Boolean)
        .map((s) => s!.toLowerCase().replace(/[^a-z0-9]+/g, ' '))
        .filter((s) => s.length >= 3 && s !== 'custom mcp');
      const bound: RegistrySkill[] = [];
      const related: RegistrySkill[] = [];
      for (const sk of skills) {
        const urn = extractSkillMcpUrn(sk);
        if (urn && urn.includes(`:collections:${conn.collectionId}:`)) {
          bound.push(sk);
          continue;
        }
        if (tokens.length > 0) {
          const hay = `${sk.name || ''} ${sk.displayName || ''} ${sk.description || ''}`.toLowerCase();
          if (tokens.some((tok) => hay.includes(tok))) {
            related.push(sk);
          }
        }
      }
      return { bound, related };
    },
    [skills],
  );

  const filteredConnectors = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return connectors;
    return connectors.filter(
      (c) =>
        c.displayName.toLowerCase().includes(q) ||
        (c.dataSource || '').toLowerCase().includes(q) ||
        c.collectionId.toLowerCase().includes(q) ||
        (c.bapConfig?.enabledActions || []).some((a) => a.toLowerCase().includes(q)),
    );
  }, [connectors, searchQuery]);

  const filteredDataStores = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return dataStores;
    return dataStores.filter(
      (d) =>
        (d.displayName || '').toLowerCase().includes(q) ||
        (d.name || '').toLowerCase().includes(q) ||
        (d.contentConfig || '').toLowerCase().includes(q),
    );
  }, [dataStores, searchQuery]);

  const filteredAgents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return agents;
    return agents.filter((a) => {
      const key = extractPersonalAgentKey(a);
      const owner = key ? agentOwners[key] || '' : '';
      return (
        (a.displayName || '').toLowerCase().includes(q) ||
        (a.agentId || '').toLowerCase().includes(q) ||
        (a.description || '').toLowerCase().includes(q) ||
        owner.toLowerCase().includes(q)
      );
    });
  }, [agents, agentOwners, searchQuery]);

  return (
    <div data-testid="saas-datastores-page" className="max-w-7xl mx-auto space-y-5">
      {/* Header */}
      <div className="rounded-2xl bg-gradient-to-r from-gray-900 via-gray-900 to-teal-950/40 border border-gray-800 p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-teal-500/20 text-teal-300 border border-teal-500/40">
              Discovery Engine v1alpha
            </span>
            <span className="text-xs font-mono text-gray-400">{effectiveProject} · global</span>
          </div>
          <h1 className="text-xl font-bold text-white tracking-tight">Connectors &amp; Data Stores</h1>
          <p className="text-xs text-gray-400">
            Inspect live Data Connectors &amp; Data Stores, manage resource-level IAM, toggle connector actions, and attach or upload Agent Registry skills without rebuilding connectors.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <a
            href="https://gemini.admin.google.com/connectors?active_tab=connectors"
            target="_blank"
            rel="noopener noreferrer"
            className="px-3.5 py-2 rounded-lg bg-gray-800 hover:bg-gray-700 border border-gray-700 text-xs font-semibold text-gray-200"
            title="Configure per-group Allow / Allow if safe / Ask / Block tool policies in Gemini Admin Console"
          >
            Group Policies in GAC ↗
          </a>
          <button
            type="button"
            onClick={() => void loadAll()}
            disabled={isLoading}
            className="px-3.5 py-2 rounded-lg bg-teal-600 hover:bg-teal-500 text-xs font-bold text-white disabled:opacity-50"
          >
            {isLoading ? 'Refreshing...' : 'Refresh'}
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-red-950/30 border border-red-800/60 text-xs text-red-300">{error}</div>
      )}

      {actionMessage && (
        <div
          className={`p-3.5 rounded-xl border text-xs ${
            actionMessage.type === 'success'
              ? 'bg-emerald-950/30 border-emerald-700/60 text-emerald-200'
              : 'bg-red-950/30 border-red-800/60 text-red-300'
          }`}
        >
          {actionMessage.text}
        </div>
      )}

      {/* Tabs & Search */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-gray-800 pb-3">
        <div className="inline-flex bg-gray-900 p-1 rounded-lg border border-gray-800">
          <button
            type="button"
            onClick={() => setActiveTab('connectors')}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold ${
              activeTab === 'connectors'
                ? 'bg-emerald-600/25 text-emerald-200 border border-emerald-600/50'
                : 'text-gray-400 hover:text-white border border-transparent'
            }`}
          >
            Data Connectors ({connectors.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('datastores')}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold ${
              activeTab === 'datastores'
                ? 'bg-emerald-600/25 text-emerald-200 border border-emerald-600/50'
                : 'text-gray-400 hover:text-white border border-transparent'
            }`}
          >
            Data Stores ({dataStores.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('agents')}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold ${
              activeTab === 'agents'
                ? 'bg-emerald-600/25 text-emerald-200 border border-emerald-600/50'
                : 'text-gray-400 hover:text-white border border-transparent'
            }`}
          >
            User Agents ({agents.length})
          </button>
        </div>

        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Search connectors, actions, or data stores..."
          aria-label="Search connectors and data stores"
          className="w-full sm:w-72 bg-gray-900 border border-gray-700 rounded-lg px-3 py-1.5 text-xs text-white focus:outline-none focus:border-emerald-500"
        />
      </div>

      {isLoading ? (
        <div className="flex justify-center p-14">
          <Spinner />
        </div>
      ) : activeTab === 'connectors' ? (
        filteredConnectors.length === 0 ? (
          <div className="rounded-xl bg-gray-900/50 border border-gray-800 p-10 text-center text-xs text-gray-500">
            No Data Connectors found.
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {filteredConnectors.map((conn) => {
              const actions = conn.bapConfig?.enabledActions || [];
              const dynTools = (conn.dynamicTools || []).map((t) => t.name || t.displayName).filter(Boolean) as string[];
              const displayTools = actions.length > 0 ? actions : dynTools;
              const { bound: boundSkills, related: relatedSkills } = getMatchingSkills(conn);
              const totalMatchingSkills = boundSkills.length + relatedSkills.length;
              const collectionResource = `projects/${effectiveProject}/locations/global/collections/${conn.collectionId}`;
              return (
                <div
                  key={conn.collectionId}
                  className="rounded-xl bg-gray-900/80 border border-gray-800 p-4 flex flex-col justify-between gap-3"
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="text-sm font-bold text-white truncate">{conn.displayName}</h3>
                        <div className="text-[11px] font-mono text-gray-500 truncate">{conn.collectionId}</div>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold border shrink-0 ${
                          conn.state === 'ACTIVE'
                            ? 'bg-emerald-950/70 text-emerald-300 border-emerald-800/60'
                            : 'bg-amber-950/70 text-amber-300 border-amber-800/60'
                        }`}
                      >
                        {conn.state || 'UNKNOWN'}
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {conn.dataSource && (
                        <span className="px-2 py-0.5 rounded bg-gray-950 border border-gray-800 text-[10px] font-mono text-gray-300">
                          source: {conn.dataSource}
                        </span>
                      )}
                      {(conn.connectorModes || []).map((mode) => (
                        <span
                          key={mode}
                          className="px-2 py-0.5 rounded bg-blue-950/50 border border-blue-800/60 text-[10px] font-semibold text-blue-200"
                        >
                          {mode}
                        </span>
                      ))}
                      <span className="px-2 py-0.5 rounded bg-teal-950/50 border border-teal-800/60 text-[10px] font-semibold text-teal-200">
                        {displayTools.length} {actions.length > 0 ? 'enabled actions' : 'MCP tools'}
                      </span>
                      {boundSkills.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setViewingSkillsFor(conn)}
                          className="px-2 py-0.5 rounded bg-emerald-950/70 hover:bg-emerald-900/70 border border-emerald-600/70 text-[10px] font-bold text-emerald-200 transition-colors cursor-pointer"
                          title="Skills bound directly via metadata.mcp_server_urn"
                        >
                          🔗 {boundSkills.length} Connector-Bound ↗
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setViewingSkillsFor(conn)}
                        className="px-2 py-0.5 rounded bg-purple-950/60 hover:bg-purple-900/70 border border-purple-700/70 text-[10px] font-semibold text-purple-200 transition-colors cursor-pointer"
                        title="Inspect skills matching this connector"
                      >
                        {totalMatchingSkills} matching skill{totalMatchingSkills === 1 ? '' : 's'} ↗
                      </button>
                    </div>

                    {displayTools.length > 0 && (
                      <div className="flex flex-wrap gap-1 pt-1">
                        {displayTools.slice(0, 6).map((act) => (
                          <span
                            key={act}
                            className="px-1.5 py-0.5 rounded bg-gray-950/80 border border-gray-800 text-[10px] font-mono text-gray-400"
                          >
                            {act}
                          </span>
                        ))}
                        {displayTools.length > 6 && (
                          <span className="text-[10px] text-gray-500 self-center">+{displayTools.length - 6} more</span>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-gray-800/80">
                    <button
                      type="button"
                      onClick={() => void openIamDrawer(collectionResource, conn.displayName, 'Connector Collection')}
                      className="px-2.5 py-1.5 rounded-lg bg-gray-800 hover:bg-gray-700 border border-gray-700 text-[11px] font-semibold text-gray-200"
                    >
                      IAM Visibility
                    </button>
                    {actions.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingConnector(conn);
                          setDraftEnabledActions([...actions]);
                          setActionSearch('');
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-gray-800 hover:bg-gray-700 border border-gray-700 text-[11px] font-semibold text-gray-200"
                      >
                        Edit Actions ({actions.length})
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => openSkillPublisherForConnector(conn)}
                      className="ml-auto px-2.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-[11px] font-bold text-white"
                    >
                      + Add / Upload Skill
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )
      ) : activeTab === 'datastores' ? (
        filteredDataStores.length === 0 ? (
          <div className="rounded-xl bg-gray-900/50 border border-gray-800 p-10 text-center text-xs text-gray-500">
            No Data Stores found in default_collection.
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {filteredDataStores.map((ds) => {
              const dsId = ds.name.split('/').pop() || ds.name;
              const dsResource = `projects/${effectiveProject}/locations/global/collections/default_collection/dataStores/${dsId}`;
              return (
                <div
                  key={ds.name}
                  className="rounded-xl bg-gray-900/80 border border-gray-800 p-4 flex flex-col justify-between gap-3"
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="text-sm font-bold text-white truncate">{ds.displayName || dsId}</h3>
                        <div className="text-[11px] font-mono text-gray-500 truncate">{dsId}</div>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold border shrink-0 ${
                          ds.aclEnabled
                            ? 'bg-emerald-950/70 text-emerald-300 border-emerald-800/60'
                            : 'bg-gray-800 text-gray-300 border-gray-700'
                        }`}
                      >
                        {ds.aclEnabled ? 'ACL Enforced' : 'No ACL'}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {ds.contentConfig && (
                        <span className="px-2 py-0.5 rounded bg-gray-950 border border-gray-800 text-[10px] font-mono text-gray-300">
                          {ds.contentConfig}
                        </span>
                      )}
                      {ds.idpConfig?.idpType && (
                        <span className="px-2 py-0.5 rounded bg-blue-950/50 border border-blue-800/60 text-[10px] font-mono text-blue-200">
                          IdP: {ds.idpConfig.idpType}
                        </span>
                      )}
                      {(ds.solutionTypes || []).map((st) => (
                        <span
                          key={st}
                          className="px-2 py-0.5 rounded bg-gray-950 border border-gray-800 text-[10px] font-mono text-gray-400"
                        >
                          {st}
                        </span>
                      ))}
                    </div>
                  </div>
                  <div className="flex justify-end pt-2 border-t border-gray-800/80">
                    <button
                      type="button"
                      onClick={() => void openIamDrawer(dsResource, ds.displayName || dsId, 'Data Store')}
                      className="px-2.5 py-1.5 rounded-lg bg-gray-800 hover:bg-gray-700 border border-gray-700 text-[11px] font-semibold text-gray-200"
                    >
                      Manage IAM Visibility
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )
      ) : filteredAgents.length === 0 ? (
        <div className="rounded-xl bg-gray-900/50 border border-gray-800 p-10 text-center text-xs text-gray-500">
          No Registry Agents found.
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {filteredAgents.map((agent) => {
            const key = extractPersonalAgentKey(agent);
            const ownerEmail = key ? agentOwners[key] : undefined;
            const badge = getAgentRoleBadge(agent);
            const slug = (agent.name || '').split('/').pop() || agent.name;
            return (
              <div
                key={agent.name}
                className="rounded-xl bg-gray-900/80 border border-gray-800 p-4 space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="text-sm font-bold text-white truncate">{agent.displayName || slug}</h3>
                    <div className="text-[11px] font-mono text-gray-500 truncate">{agent.agentId || slug}</div>
                  </div>
                  <span className={`px-2 py-0.5 rounded text-[10px] font-bold border shrink-0 ${badge.tone}`}>
                    {badge.label}
                  </span>
                </div>
                {ownerEmail && (
                  <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-emerald-950/50 border border-emerald-800/60 text-xs font-mono text-emerald-200">
                    Owner: {ownerEmail}
                  </div>
                )}
                {agent.description && (
                  <p className="text-xs text-gray-400 line-clamp-2">{agent.description}</p>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* IAM Visibility Modal */}
      {iamTarget && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="w-full max-w-2xl rounded-2xl bg-gray-900 border border-gray-700 p-5 space-y-4 max-h-[85vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-2 border-b border-gray-800 pb-3">
              <div>
                <div className="text-[10px] font-bold uppercase tracking-wider text-teal-300">{iamTarget.kind} IAM</div>
                <h2 className="text-base font-bold text-white">{iamTarget.label}</h2>
                <div className="text-[11px] font-mono text-gray-500 break-all">{iamTarget.resourceName}</div>
              </div>
              <button
                type="button"
                onClick={() => setIamTarget(null)}
                className="text-gray-400 hover:text-white text-sm font-bold px-2 py-1"
              >
                ✕
              </button>
            </div>

            <div className="p-3 rounded-lg bg-amber-950/30 border border-amber-800/60 text-[11px] text-amber-200">
              <strong>Additive IAM Note:</strong> GCP resource-level IAM grants access to specific users or groups. It
              does not override broader roles already inherited from the project/workspace level.
            </div>

            {iamError && (
              <div className="p-3 rounded-lg bg-red-950/30 border border-red-800/60 text-xs text-red-300">
                {iamError}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input
                type="text"
                value={newPrincipal}
                onChange={(e) => setNewPrincipal(e.target.value)}
                placeholder="group:team@company.com or user:..."
                className="sm:col-span-2 bg-gray-950 border border-gray-700 rounded-lg px-3 py-2 text-xs text-white font-mono"
              />
              <select
                value={newRole}
                onChange={(e) => setNewRole(e.target.value)}
                className="bg-gray-950 border border-gray-700 rounded-lg px-2.5 py-2 text-xs text-white"
              >
                {DISCOVERY_IAM_ROLES.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                disabled={isSavingIam || isLoadingIam || !iamPolicy || !newPrincipal.trim()}
                onClick={() => void handleGrantIam()}
                className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-bold text-white disabled:opacity-50"
              >
                {isSavingIam ? 'Saving...' : 'Grant Access'}
              </button>
            </div>

            <div className="space-y-2 border-t border-gray-800 pt-3">
              <div className="text-[11px] font-bold uppercase tracking-wider text-gray-400">
                Current Resource-Level IAM Bindings
              </div>
              {isLoadingIam ? (
                <div className="text-xs text-gray-400 py-3">Loading IAM policy...</div>
              ) : !iamPolicy?.bindings || iamPolicy.bindings.length === 0 ? (
                <div className="text-xs text-gray-500 italic py-2">
                  No resource-level bindings set (inherits workspace defaults).
                </div>
              ) : (
                iamPolicy.bindings.map((b, idx) => (
                  <div key={`${b.role}-${idx}`} className="p-3 rounded-lg bg-gray-950 border border-gray-800 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-mono font-semibold text-blue-300">{b.role}</span>
                      {b.condition && (
                        <span className="text-[10px] font-mono text-amber-300">
                          Conditional: {b.condition.title || 'IAM Condition'}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {(b.members || []).map((m) => (
                        <span
                          key={`${b.role}-${m}`}
                          className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-gray-900 border border-gray-700 text-xs font-mono text-gray-200"
                        >
                          {m}
                          {!b.condition && (
                            <button
                              type="button"
                              disabled={isSavingIam}
                              onClick={() => void handleRevokeIam(b.role, m)}
                              className="text-gray-400 hover:text-red-400 font-bold"
                              aria-label={`Remove ${m}`}
                            >
                              ×
                            </button>
                          )}
                        </span>
                      ))}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Edit Connector Enabled Actions Modal */}
      {editingConnector && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="w-full max-w-2xl rounded-2xl bg-gray-900 border border-gray-700 p-5 space-y-4 max-h-[85vh] flex flex-col">
            <div className="flex items-start justify-between gap-2 border-b border-gray-800 pb-3">
              <div>
                <div className="text-[10px] font-bold uppercase tracking-wider text-teal-300">
                  Connector Actions (bapConfig.enabledActions)
                </div>
                <h2 className="text-base font-bold text-white">{editingConnector.displayName}</h2>
              </div>
              <button
                type="button"
                onClick={() => setEditingConnector(null)}
                className="text-gray-400 hover:text-white text-sm font-bold px-2 py-1"
              >
                ✕
              </button>
            </div>

            <input
              type="text"
              value={actionSearch}
              onChange={(e) => setActionSearch(e.target.value)}
              placeholder="Filter actions (e.g. delete, merge, create)..."
              className="w-full bg-gray-950 border border-gray-700 rounded-lg px-3 py-1.5 text-xs text-white font-mono"
            />

            <div className="flex-1 overflow-y-auto space-y-1.5 pr-1">
              {(editingConnector.bapConfig?.enabledActions || [])
                .filter((a) => !actionSearch.trim() || a.toLowerCase().includes(actionSearch.trim().toLowerCase()))
                .map((actionName) => {
                  const checked = draftEnabledActions.includes(actionName);
                  return (
                    <label
                      key={actionName}
                      className="flex items-center gap-2.5 p-2 rounded-lg bg-gray-950/70 border border-gray-800 text-xs font-mono text-gray-200 cursor-pointer hover:border-gray-700"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setDraftEnabledActions((prev) => [...prev, actionName]);
                          } else {
                            setDraftEnabledActions((prev) => prev.filter((a) => a !== actionName));
                          }
                        }}
                        className="rounded border-gray-600 bg-gray-900 text-emerald-500"
                      />
                      <span className={checked ? 'text-white' : 'text-gray-500 line-through'}>{actionName}</span>
                    </label>
                  );
                })}
            </div>

            <div className="flex items-center justify-between gap-2 border-t border-gray-800 pt-3">
              <span className="text-xs text-gray-400">
                {draftEnabledActions.length} / {(editingConnector.bapConfig?.enabledActions || []).length} actions enabled
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setEditingConnector(null)}
                  className="px-3 py-1.5 rounded-lg bg-gray-800 text-xs text-gray-300"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isSavingActions}
                  onClick={() => void handleSaveEnabledActions()}
                  className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white disabled:opacity-50"
                >
                  {isSavingActions ? 'Saving...' : 'Save Actions'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Connector Matching Skills Modal */}
      {viewingSkillsFor && (() => {
        const { bound, related } = getMatchingSkills(viewingSkillsFor);
        const boundNames = new Set(bound.map((s) => s.name));
        const customRelated = related.filter((s) => (s.name || '').includes('/skills/private-'));
        const managedRelated = related.filter((s) => !(s.name || '').includes('/skills/private-'));
        const ordered = [...bound, ...customRelated, ...managedRelated];
        const orgDomain = userProfile?.email?.includes('@')
          ? `domain:${userProfile.email.split('@')[1]}`
          : '';
        return (
          <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
            <div className="w-full max-w-2xl rounded-2xl bg-gray-900 border border-gray-700 p-5 space-y-4 max-h-[85vh] flex flex-col">
              <div className="flex items-start justify-between gap-2 border-b border-gray-800 pb-3">
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-purple-300">
                    Associated Agent Registry Skills
                  </div>
                  <h2 className="text-base font-bold text-white">{viewingSkillsFor.displayName}</h2>
                  <p className="text-[11px] text-gray-400 mt-0.5">
                    {bound.length} Connector-Bound · {customRelated.length} Org Custom · {managedRelated.length} Google-Managed
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setViewingSkillsFor(null)}
                  className="text-gray-400 hover:text-white text-sm font-bold px-2 py-1"
                >
                  ✕
                </button>
              </div>

              <div className="flex-1 overflow-y-auto space-y-2.5 pr-1">
                {ordered.length === 0 ? (
                  <div className="p-8 text-center text-xs text-gray-500">
                    No Agent Registry skills currently reference {viewingSkillsFor.displayName}.
                  </div>
                ) : (
                  ordered.map((sk) => {
                    const isBound = boundNames.has(sk.name);
                    const isCustom = (sk.name || '').includes('/skills/private-');
                    const slug = (sk.name || '').split('/').pop() || sk.name;
                    const isSharing = sharingSkillName === sk.name;
                    return (
                      <div
                        key={sk.name}
                        className="p-3 rounded-xl bg-gray-950/80 border border-gray-800 space-y-1.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-xs font-bold text-white">{sk.displayName || slug}</span>
                              {isBound && (
                                <span className="px-1.5 py-0.5 rounded text-[10px] font-bold border bg-emerald-950/80 text-emerald-200 border-emerald-600/70">
                                  🔗 Connector-Bound (Auto-Mount)
                                </span>
                              )}
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${
                                  isCustom
                                    ? 'bg-purple-950/70 text-purple-200 border-purple-700/70'
                                    : 'bg-blue-950/60 text-blue-200 border-blue-800/60'
                                }`}
                              >
                                {isCustom ? 'Org Custom' : 'Google-Managed'}
                              </span>
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${
                                  sk.state === 'STATE_ACTIVE'
                                    ? 'bg-emerald-950/70 text-emerald-300 border-emerald-800/60'
                                    : 'bg-amber-950/70 text-amber-300 border-amber-800/60'
                                }`}
                              >
                                {sk.state || 'UNKNOWN'}
                              </span>
                            </div>
                            <div className="text-[10px] font-mono text-gray-500 truncate mt-0.5">{slug}</div>
                          </div>
                          {isCustom && orgDomain && sk.name && (
                            <button
                              type="button"
                              disabled={isSharing}
                              onClick={async () => {
                                setSharingSkillName(sk.name);
                                setActionMessage(null);
                                try {
                                  await api.shareSkillWithOrgAndEnableActivation(sk.name, orgDomain, baseConfig);
                                  setActionMessage({
                                    type: 'success',
                                    text: `Shared "${sk.displayName || slug}" with ${orgDomain} and enabled user self-activation.`,
                                  });
                                } catch (err: unknown) {
                                  setActionMessage({
                                    type: 'error',
                                    text: toErrorMessage(err, `Failed to share "${sk.displayName || slug}".`),
                                  });
                                } finally {
                                  setSharingSkillName(null);
                                }
                              }}
                              className="px-2.5 py-1 rounded bg-blue-600 hover:bg-blue-500 text-[10px] font-bold text-white disabled:opacity-50 shrink-0"
                            >
                              {isSharing ? 'Sharing...' : 'Share with Org'}
                            </button>
                          )}
                        </div>
                        {sk.description && (
                          <p className="text-[11px] text-gray-400 line-clamp-2">{sk.description}</p>
                        )}
                      </div>
                    );
                  })
                )}
              </div>

              <div className="flex items-center justify-between gap-2 border-t border-gray-800 pt-3">
                <button
                  type="button"
                  onClick={() => {
                    const target = viewingSkillsFor;
                    setViewingSkillsFor(null);
                    openSkillPublisherForConnector(target);
                  }}
                  className="px-3.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-xs font-bold text-white"
                >
                  + Add / Upload Connector-Bound Skill
                </button>
                <button
                  type="button"
                  onClick={() => setViewingSkillsFor(null)}
                  className="px-3.5 py-1.5 rounded-lg bg-gray-800 hover:bg-gray-700 text-xs text-gray-200"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Attach / Upload Skill Modal */}
      <PublishSkillModal
        isOpen={isPublishSkillOpen}
        onClose={() => setIsPublishSkillOpen(false)}
        config={baseConfig}
        userProfile={userProfile}
        initialDraft={skillDraft}
        onSkillPublished={() => {
          setIsPublishSkillOpen(false);
          void loadAll();
        }}
      />
    </div>
  );
};

export default SaasDataStoresPage;
