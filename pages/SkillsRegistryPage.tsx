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

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { Config, Page, RegistrySkill, SkillScanningPolicy, UserProfile } from '../types';
import * as api from '../services/apiService';
import PublishSkillModal from '../components/registry/PublishSkillModal';
import RegistrySkillDetailModal from '../components/registry/RegistrySkillDetailModal';
import ExportSkillsModal from '../components/assistants/ExportSkillsModal';
import CurlInfoModal from '../components/CurlInfoModal';
import { PageShell } from '../components/layout/PageShell';
import { PageHeader } from '../components/layout/PageHeader';
import { useWorkspaceScope } from '../context/WorkspaceScopeContext';
import { useToast } from '../context/ToastContext';
import { normalizeRegistrySkillForExport } from '../utils/skillExportUtils';
import { GEMINI_ENTERPRISE_LOCATIONS } from '../utils/locations';

interface SkillsRegistryPageProps {
  projectNumber: string;
  projectId?: string;
  setProjectNumber: (projectNumber: string) => void;
  accessToken: string;
  userProfile: UserProfile | null;
}

const getSkillEffectiveScanPolicy = (
  skill: RegistrySkill,
): SkillScanningPolicy | 'GOOGLE_VERIFIED' => {
  const explicit = skill.scanningConfig?.policy;
  if (
    explicit === 'ENABLED_BLOCKING' ||
    explicit === 'ENABLED_NONBLOCKING' ||
    explicit === 'DISABLED'
  ) {
    return explicit;
  }
  const pub = (skill.publisher || '').toLowerCase();
  if (pub.includes('cloud.google.com') || pub.includes('discoveryengine.googleapis.com')) {
    return 'GOOGLE_VERIFIED';
  }
  return 'ENABLED_BLOCKING';
};

const SkillsRegistryPage: React.FC<SkillsRegistryPageProps> = ({
  projectNumber,
  projectId = '',
  setProjectNumber: _setProjectNumber,
  accessToken: _accessToken,
  userProfile,
}) => {
  const { toast } = useToast();
  const {
    appLocation: selectedLocation,
    setAppLocation: setSelectedLocation,
  } = useWorkspaceScope();
  const [skills, setSkills] = useState<RegistrySkill[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [isCurlModalOpen, setIsCurlModalOpen] = useState<boolean>(false);
  const [isOrgPolicyOpen, setIsOrgPolicyOpen] = useState<boolean>(false);
  const [orgPolicyStrictBlocking, setOrgPolicyStrictBlocking] = useState<boolean>(true);
  const [selectedPublisher, setSelectedPublisher] = useState<string>('ALL');
  const [selectedStatus, setSelectedStatus] = useState<string>('ALL');
  const [selectedScanFilter, setSelectedScanFilter] = useState<string>('ALL');

  const [isPublishModalOpen, setIsPublishModalOpen] = useState<boolean>(false);
  const [isExportModalOpen, setIsExportModalOpen] = useState<boolean>(false);
  const [inspectingSkill, setInspectingSkill] = useState<RegistrySkill | null>(null);
  const skillsFetchSeqRef = useRef(0);

  const currentConfig: Config = useMemo(
    () => ({
      projectId: projectId || projectNumber,
      appLocation: selectedLocation,
      collectionId: 'default_collection',
      appId: 'default_engine',
      assistantId: 'default_assistant',
    }),
    [projectId, projectNumber, selectedLocation],
  );

  const fetchSkills = useCallback(async () => {
    const seq = ++skillsFetchSeqRef.current;
    setIsLoading(true);
    setError(null);
    setSkills([]);
    try {
      const result = await api.listRegistrySkills(currentConfig);
      if (seq !== skillsFetchSeqRef.current) return;
      setSkills(result);
    } catch (err: unknown) {
      if (seq !== skillsFetchSeqRef.current) return;
      console.error('Failed to list Agent Registry skills:', err);
      setError(
        err instanceof Error
          ? err.message
          : 'Failed to fetch enterprise skills from Google Cloud Agent Registry.',
      );
    } finally {
      if (seq === skillsFetchSeqRef.current) {
        setIsLoading(false);
      }
    }
  }, [currentConfig]);

  useEffect(() => {
    fetchSkills();
  }, [fetchSkills]);

const getSkillPublisherKey = (skill: RegistrySkill): string => {
  if (skill.publisher) {
    return skill.publisher.split('/').pop() || skill.publisher;
  }
  const fm = skill.frontmatter as { metadata?: Record<string, unknown> } | undefined;
  const hasMcpUrn =
    (typeof fm?.metadata?.mcp_server_urn === 'string' && fm.metadata.mcp_server_urn.trim().length > 0) ||
    /mcp_server_urn:\s*\S+/i.test(skill.description || '');
  if (hasMcpUrn) return 'Connector-Bound (Org)';
  return 'Org Custom (Private)';
};

const isOrgCustomSkill = (skill: RegistrySkill): boolean => !skill.publisher;

const isConnectorBoundSkill = (skill: RegistrySkill): boolean => {
  const fm = skill.frontmatter as { metadata?: Record<string, unknown> } | undefined;
  return (
    (typeof fm?.metadata?.mcp_server_urn === 'string' && fm.metadata.mcp_server_urn.trim().length > 0) ||
    /mcp_server_urn:\s*\S+/i.test(skill.description || '')
  );
};

// Extract unique publishers (including Org Custom & Connector-Bound skills without a `publisher` resource)
  const publishers = useMemo(() => {
    const pubSet = new Set<string>();
    skills.forEach((s) => {
      pubSet.add(getSkillPublisherKey(s));
    });
    return Array.from(pubSet).sort((a, b) => {
      const aCustom = a.startsWith('Org Custom') || a.startsWith('Connector-Bound');
      const bCustom = b.startsWith('Org Custom') || b.startsWith('Connector-Bound');
      if (aCustom && !bCustom) return -1;
      if (!aCustom && bCustom) return 1;
      return a.localeCompare(b);
    });
  }, [skills]);

  // Statistics
  const totalCount = skills.length;
  const activeCount = skills.filter((s) => s.state === 'STATE_ACTIVE').length;
  const draftCount = skills.filter((s) => s.state === 'STATE_DRAFT').length;
  const blockingProtectedCount = skills.filter((s) => {
    const p = getSkillEffectiveScanPolicy(s);
    return p === 'ENABLED_BLOCKING' || p === 'GOOGLE_VERIFIED';
  }).length;
  const publisherCount = publishers.length;

  // Filtered skills
  const filteredSkills = useMemo(() => {
    return skills.filter((skill) => {
      // Publisher filter
      if (selectedPublisher === '__ORG_ALL__') {
        if (!isOrgCustomSkill(skill)) return false;
      } else if (selectedPublisher === '__CONNECTOR_BOUND__') {
        if (!isConnectorBoundSkill(skill)) return false;
      } else if (selectedPublisher !== 'ALL') {
        const pub = getSkillPublisherKey(skill);
        if (pub !== selectedPublisher) return false;
      }

      // Status filter
      if (selectedStatus === 'ACTIVE' && skill.state !== 'STATE_ACTIVE') return false;
      if (selectedStatus === 'DRAFT' && skill.state !== 'STATE_DRAFT' && skill.state !== 'STATE_DISABLED') return false;
      if (selectedStatus === 'DISABLED' && skill.state !== 'STATE_DISABLED') return false;

      // Scan Policy filter
      if (selectedScanFilter !== 'ALL') {
        const effPolicy = getSkillEffectiveScanPolicy(skill);
        if (effPolicy !== selectedScanFilter) return false;
      }

      // Search query
      if (!searchQuery.trim()) return true;
      const q = searchQuery.toLowerCase();
      const name = (skill.displayName || '').toLowerCase();
      const id = (skill.name || '').toLowerCase();
      const urn = (skill.skillId || '').toLowerCase();
      const desc = (skill.description || '').toLowerCase();
      return name.includes(q) || id.includes(q) || urn.includes(q) || desc.includes(q);
    });
  }, [skills, selectedPublisher, selectedStatus, selectedScanFilter, searchQuery]);

  const exportRecords = useMemo(
    () => filteredSkills.map((s) => normalizeRegistrySkillForExport(s)),
    [filteredSkills],
  );

  const activeInspectingSkill = useMemo(() => {
    if (!inspectingSkill) return null;
    return skills.find((s) => s.name === inspectingSkill.name) || inspectingSkill;
  }, [inspectingSkill, skills]);

  const orgConstraintYaml = useMemo(() => {
    if (orgPolicyStrictBlocking) {
      return [
        'name: organizations/ORG_ID/customConstraints/custom.skillsScanningEnforcement',
        'resourceTypes:',
        '  - agentregistry.googleapis.com/Skill',
        'methodTypes:',
        '  - CREATE',
        '  - UPDATE',
        'condition: resource.scanningConfig.policy == "ENABLED_BLOCKING"',
        'actionType: ALLOW',
        'displayName: Enforce Blocking Security Scanning on Agent Registry Skills',
        'description: Requires ENABLED_BLOCKING vulnerability & secret scanning on all organization skills.',
      ].join('\n');
    }
    return [
      'name: organizations/ORG_ID/customConstraints/custom.skillsScanningEnforcement',
      'resourceTypes:',
      '  - agentregistry.googleapis.com/Skill',
      'methodTypes:',
      '  - CREATE',
      '  - UPDATE',
      'condition: resource.scanningConfig.policy == "DISABLED"',
      'actionType: DENY',
      'displayName: Prevent Disabling Security Scanning on Agent Registry Skills',
      'description: Prevents skill authors from setting scanningConfig.policy to DISABLED.',
    ].join('\n');
  }, [orgPolicyStrictBlocking]);

  const handleCopyOrgPolicy = () => {
    navigator.clipboard.writeText(orgConstraintYaml);
    toast.success('Copied Custom Org Policy constraint YAML to clipboard.');
  };

  return (
    <PageShell variant="wide" className="animate-fade-in">
      <PageHeader
        title="Skills Registry"
        subtitle={
          <>
            Central organization-wide catalog with automated LLM security scanning. Active skills populate the Gemini Enterprise <strong>Browse skills</strong> gallery where employees click <strong>+ Install</strong> to add them to their workspace.
          </>
        }
        badges={
          <span className="px-2 py-0.5 text-xs font-semibold bg-purple-900/60 text-purple-300 rounded border border-purple-700 font-mono">
            agentregistry.googleapis.com (v1 GA)
          </span>
        }
        icon={
          <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" />
          </svg>
        }
        consolePage={Page.SKILLS_REGISTRY}
        projectId={projectId}
        projectNumber={projectNumber}
        onRefresh={fetchSkills}
        isRefreshing={isLoading}
        secondaryActions={
          <>
            <button
              type="button"
              data-testid="toggle-org-scan-policy-btn"
              onClick={() => setIsOrgPolicyOpen((prev) => !prev)}
              className={`px-3 h-9 text-xs font-semibold rounded-lg border transition-colors shrink-0 inline-flex items-center gap-1.5 ${
                isOrgPolicyOpen
                  ? 'bg-emerald-800/70 text-emerald-100 border-emerald-500'
                  : 'bg-gray-800 hover:bg-gray-700 text-emerald-300 border-emerald-500/40'
              }`}
              title="View Google Cloud Custom Org Policy constraint for enforcing skill auto-scanning"
            >
              <span>🛡️ Org Scan Policy</span>
            </button>
            <button
              type="button"
              onClick={() => setIsCurlModalOpen(true)}
              aria-label="View REST API (cURL) Reference"
              className="px-2.5 h-9 bg-gray-800 hover:bg-gray-700 text-purple-300 hover:text-purple-200 rounded-lg transition-colors border border-purple-500/30 shrink-0 inline-flex items-center justify-center"
              title="View REST API (cURL) Reference for agentregistry.googleapis.com"
            >
              <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 20l4-16m4 4l4 4-4 4M6 16l-4-4 4-4" />
              </svg>
            </button>
            <button
              type="button"
              onClick={() => setIsExportModalOpen(true)}
              disabled={filteredSkills.length === 0}
              className="px-3 h-9 bg-gray-800 hover:bg-gray-700 disabled:opacity-50 text-gray-100 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 border border-gray-700 transition-colors shrink-0"
              title="Export filtered registry skills to CSV, JSON, JSONL, or SKILL.md"
            >
              <svg className="w-4 h-4 text-blue-400" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
              </svg>
              <span>Export Skills</span>
            </button>
          </>
        }
        primaryAction={{
          label: '+ Publish Enterprise Skill',
          onClick: () => setIsPublishModalOpen(true),
        }}
      >
        <div className="space-y-3.5">
          {/* Region Selector synced with WorkspaceScopeContext */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-[210px] sm:min-w-[260px]">
              <label
                htmlFor="skills-registry-location-select"
                className="block text-[11px] font-semibold uppercase tracking-wider text-gray-400 mb-1"
              >
                Region
              </label>
              <select
                id="skills-registry-location-select"
                aria-label="Agent Registry location"
                value={selectedLocation}
                onChange={(e) => setSelectedLocation(e.target.value)}
                className="w-full h-9 bg-gray-950/90 border border-gray-700/90 rounded-lg px-3 text-xs sm:text-sm text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                {(
                  GEMINI_ENTERPRISE_LOCATIONS as unknown as ReadonlyArray<
                    string | { value?: string; id?: string; label?: string; name?: string }
                  >
                ).map((loc) => {
                  const locValue =
                    typeof loc === 'string' ? loc : loc.value ?? loc.id ?? 'global';
                  const locLabel =
                    typeof loc === 'string' ? loc : loc.label ?? loc.name ?? locValue;
                  return (
                    <option key={locValue} value={locValue} className="bg-gray-900 text-gray-100">
                      {locLabel}
                    </option>
                  );
                })}
              </select>
            </div>
          </div>

          {/* KPI Summary Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="p-3 bg-gray-950/60 rounded-lg border border-gray-800 flex items-center justify-between">
              <span className="text-xs text-gray-400 font-medium">Total Central Skills</span>
              <span className="text-base font-bold text-white">{totalCount}</span>
            </div>
            <div className="p-3 bg-gray-950/60 rounded-lg border border-gray-800 flex items-center justify-between">
              <span className="text-xs text-green-400 font-medium flex items-center gap-1.5">
                🟢 Active in Catalog
              </span>
              <span className="text-base font-bold text-green-300">{activeCount}</span>
            </div>
            <div className="p-3 bg-gray-950/60 rounded-lg border border-gray-800 flex items-center justify-between">
              <span className="text-xs text-yellow-400 font-medium flex items-center gap-1.5">
                🟡 Draft / Staging
              </span>
              <span className="text-base font-bold text-yellow-300">{draftCount}</span>
            </div>
            <div className="p-3 bg-gray-950/60 rounded-lg border border-gray-800 flex items-center justify-between">
              <span className="text-xs text-emerald-400 font-medium flex items-center gap-1.5">
                🛡️ Blocking Scan
              </span>
              <span className="text-base font-bold text-emerald-300">{blockingProtectedCount}</span>
            </div>
            <div className="p-3 bg-gray-950/60 rounded-lg border border-gray-800 flex items-center justify-between col-span-2 lg:col-span-1">
              <span className="text-xs text-purple-400 font-medium flex items-center gap-1.5">
                🏷️ Publishers
              </span>
              <span className="text-base font-bold text-purple-300">{publisherCount}</span>
            </div>
          </div>
        </div>
      </PageHeader>

      {/* Expandable Org-Wide Scan Enforcement Constraint Guide */}
      {isOrgPolicyOpen && (
        <div
          data-testid="org-scan-policy-panel"
          className="bg-gray-850 rounded-lg p-5 border border-emerald-700/60 shadow-lg space-y-3"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-emerald-300 flex items-center gap-2">
                <span>🛡️ Organization-Wide Auto-Scanning Guardrail</span>
                <code className="text-[11px] font-mono bg-gray-900 text-gray-200 px-2 py-0.5 rounded border border-gray-700">
                  custom.skillsScanningEnforcement
                </code>
              </h3>
              <p className="text-xs text-gray-400 mt-1">
                Prevent developers across your Google Cloud organization or folder from disabling automated vulnerability and secret scanning on <code className="font-mono">agentregistry.googleapis.com/Skill</code> resources.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <div className="inline-flex bg-gray-900 p-0.5 rounded-lg border border-gray-700">
                <button
                  type="button"
                  onClick={() => setOrgPolicyStrictBlocking(true)}
                  className={`px-2.5 py-1 rounded text-[11px] font-semibold transition-colors ${
                    orgPolicyStrictBlocking
                      ? 'bg-emerald-700 text-white'
                      : 'text-gray-400 hover:text-gray-200'
                  }`}
                >
                  Require Blocking
                </button>
                <button
                  type="button"
                  onClick={() => setOrgPolicyStrictBlocking(false)}
                  className={`px-2.5 py-1 rounded text-[11px] font-semibold transition-colors ${
                    !orgPolicyStrictBlocking
                      ? 'bg-emerald-700 text-white'
                      : 'text-gray-400 hover:text-gray-200'
                  }`}
                >
                  Deny Disabled Only
                </button>
              </div>
              <button
                type="button"
                onClick={handleCopyOrgPolicy}
                className="px-3 py-1.5 bg-gray-700 hover:bg-gray-600 text-gray-100 rounded-lg text-xs font-semibold border border-gray-600 transition-colors"
              >
                Copy YAML
              </button>
            </div>
          </div>
          <pre className="p-3.5 bg-gray-950 border border-gray-800 rounded-lg text-[11px] font-mono text-emerald-200 overflow-x-auto">
            {orgConstraintYaml}
          </pre>
          <div className="text-[11px] text-gray-400 font-mono">
            Apply via CLI: <span className="text-gray-300">gcloud org-policies set-custom-constraint constraint.yaml</span>
          </div>
        </div>
      )}

      {/* Filter and Search Bar */}
      <div className="bg-gray-800 rounded-lg p-3.5 border border-gray-700 flex flex-col lg:flex-row items-center justify-between gap-3 shadow-sm">
        {/* Search */}
        <div className="relative w-full lg:w-80">
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search skills by name, URN, description..."
            className="w-full pl-9 pr-3 py-1.5 bg-gray-900 border border-gray-700 rounded-lg text-xs text-gray-200 placeholder-gray-500 focus:outline-none focus:border-blue-500"
          />
          <svg className="h-4 w-4 absolute left-3 top-2 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
          </svg>
        </div>

        {/* Filter Dropdowns */}
        <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto justify-end">
          <select
            aria-label="Filter by publisher"
            value={selectedPublisher}
            onChange={(e) => setSelectedPublisher(e.target.value)}
            className="px-3 py-1.5 bg-gray-900 border border-gray-700 rounded-lg text-xs text-gray-300 focus:outline-none focus:border-blue-500"
          >
            <option value="ALL">All Publishers</option>
            <option value="__ORG_ALL__">🏢 All Org Custom Skills</option>
            <option value="__CONNECTOR_BOUND__">🔗 Connector-Bound (MCP)</option>
            {publishers.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by status"
            value={selectedStatus}
            onChange={(e) => setSelectedStatus(e.target.value)}
            className="px-3 py-1.5 bg-gray-900 border border-gray-700 rounded-lg text-xs text-gray-300 focus:outline-none focus:border-blue-500"
          >
            <option value="ALL">All Statuses</option>
            <option value="ACTIVE">🟢 Active</option>
            <option value="DRAFT">🟡 Draft / Disabled</option>
            <option value="DISABLED">⛔ Disabled Only</option>
          </select>

          <select
            aria-label="Filter by auto-scan policy"
            data-testid="registry-scan-policy-filter"
            value={selectedScanFilter}
            onChange={(e) => setSelectedScanFilter(e.target.value)}
            className="px-3 py-1.5 bg-gray-900 border border-gray-700 rounded-lg text-xs text-gray-300 focus:outline-none focus:border-blue-500"
          >
            <option value="ALL">All Scan Policies</option>
            <option value="ENABLED_BLOCKING">🛡️ Blocking Scan</option>
            <option value="ENABLED_NONBLOCKING">👁️ Non-Blocking Audit</option>
            <option value="DISABLED">⚪ Scan Disabled</option>
            <option value="GOOGLE_VERIFIED">✨ Google 1P Verified</option>
          </select>
        </div>
      </div>

      {/* Error Display */}
      {error &&
        (() => {
          const isApiNotEnabledOrPerm =
            /403|404|SERVICE_DISABLED|has not been used|PERMISSION_DENIED/i.test(error);
          return (
            <div
              role="alert"
              data-testid="skills-registry-error-banner"
              className={`p-4 rounded-lg border text-xs space-y-2 ${
                isApiNotEnabledOrPerm
                  ? 'bg-amber-950/40 border-amber-700/80 text-amber-200'
                  : 'bg-red-900/40 border-red-700 text-red-200'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-bold text-sm flex items-center gap-2">
                  <span>
                    {isApiNotEnabledOrPerm
                      ? '⚠️ Cloud Agent Registry API Prerequisite / Permission Notice'
                      : '❌ Failed to Load Enterprise Skills from Cloud Agent Registry'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={fetchSkills}
                  className="px-3 py-1 rounded bg-gray-800 hover:bg-gray-700 text-white font-semibold border border-gray-600 transition-colors"
                >
                  Retry
                </button>
              </div>
              <p className="font-mono text-[11px] break-all opacity-90">{error}</p>
              <p className="text-gray-300 leading-relaxed">
                {isApiNotEnabledOrPerm
                  ? `Ensure the Cloud Agent Registry API (agentregistry.googleapis.com/v1) is enabled in project "${currentConfig.projectId}" and your account holds roles/agentregistry.viewer or roles/agentregistry.admin. Run: gcloud services enable agentregistry.googleapis.com --project=${currentConfig.projectId}`
                  : `The live request to agentregistry.googleapis.com/v1 in region "${selectedLocation}" returned an unexpected backend error. Verify network connectivity or switch regions (Global / US / EU) and click Retry.`}
              </p>
            </div>
          );
        })()}

      {/* Skills Table */}
      {isLoading ? (
        <div className="bg-gray-800 rounded-lg p-12 border border-gray-700 text-center text-gray-400 text-sm">
          <svg className="animate-spin h-6 w-6 mx-auto mb-2 text-blue-500" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
          </svg>
          Loading enterprise skills from Google Cloud Agent Registry...
        </div>
      ) : filteredSkills.length === 0 ? (
        <div className="bg-gray-800 rounded-lg p-10 border border-gray-700 text-center space-y-3">
          <div className="inline-flex p-3 bg-gray-900 text-gray-500 rounded-full border border-gray-700">
            <svg className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" />
            </svg>
          </div>
          <h4 className="text-sm font-bold text-gray-200">No Enterprise Skills Found</h4>
          <p className="text-xs text-gray-400 max-w-md mx-auto leading-relaxed">
            {searchQuery || selectedScanFilter !== 'ALL'
              ? 'No skills matched your search or scan policy filter. Try clearing filters.'
              : 'Publish your first company-wide skill to Google Cloud Agent Registry to make it discoverable in Gemini Enterprise.'}
          </p>
          <button
            type="button"
            onClick={() => setIsPublishModalOpen(true)}
            className="mt-2 px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 transition-colors shadow"
          >
            <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
            </svg>
            Publish First Skill
          </button>
        </div>
      ) : (
        <div className="bg-gray-800 shadow-xl rounded-lg overflow-hidden border border-gray-700">
          <div className="gem-table-container" role="region" aria-label="Skills registry table" tabIndex={0}>
            <table className="min-w-full divide-y divide-gray-700 text-left">
              <thead className="bg-gray-900/60 text-gray-400 text-[11px] uppercase tracking-wider font-semibold">
                <tr>
                  <th scope="col" className="px-3 xl:px-5 py-3.5 whitespace-nowrap">
                    Skill Name &amp; URN
                  </th>
                  <th scope="col" className="gem-col-md px-3 xl:px-5 py-3.5 whitespace-nowrap">
                    Publisher
                  </th>
                  <th scope="col" className="px-3 xl:px-5 py-3.5 whitespace-nowrap">
                    Status
                  </th>
                  <th scope="col" className="gem-col-lg px-3 xl:px-5 py-3.5 whitespace-nowrap">
                    Auto-Scan Policy
                  </th>
                  <th scope="col" className="gem-col-xl px-3 xl:px-5 py-3.5 whitespace-nowrap">
                    Semantic Trigger &amp; Description
                  </th>
                  <th scope="col" className="gem-sticky-action-th px-3 xl:px-5 py-3.5 text-right whitespace-nowrap">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-700/60 bg-gray-800 text-xs">
                {filteredSkills.map((skill) => {
                  const skillId = skill.name.split('/').pop() || '';
                  const publisher = getSkillPublisherKey(skill);
                  const isGoogle = publisher.includes('google');
                  const effScanPolicy = getSkillEffectiveScanPolicy(skill);
                  const isConnectorMcpSkill =
                    skillId.startsWith('private-admin-mcp-') ||
                    skillId.startsWith('private-byomcp-') ||
                    Boolean(skill.description?.includes('byomcp_signature:'));

                  return (
                    <tr key={skill.name} className="hover:bg-gray-750/50 transition-colors">
                      {/* Name & URN */}
                      <td className="px-3 xl:px-5 py-3.5 whitespace-nowrap">
                        <div className="font-semibold text-gray-100 flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setInspectingSkill(skill)}
                            className="text-left hover:text-blue-400 transition-colors max-w-[200px] xl:max-w-[280px] truncate"
                            title={skill.displayName}
                          >
                            {skill.displayName}
                          </button>
                          {isConnectorMcpSkill && (
                            <span
                              className="px-1.5 py-0.5 text-[10px] font-semibold bg-cyan-900/40 text-cyan-300 border border-cyan-700/70 rounded shrink-0"
                              title="Auto-synced from a Custom MCP Data Connector"
                            >
                              Data Connector MCP
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-blue-400 font-mono mt-0.5 truncate max-w-[220px] xl:max-w-[300px]" title={skill.skillId || `/${skillId}`}>
                          {skill.skillId || `/${skillId}`}
                        </div>
                      </td>

                      {/* Publisher */}
                      <td className="gem-col-md px-3 xl:px-5 py-3.5 whitespace-nowrap">
                        <span
                          className={`px-2 py-0.5 text-[11px] font-semibold rounded border ${
                            isGoogle
                              ? 'bg-blue-900/40 text-blue-300 border-blue-700'
                              : 'bg-purple-900/40 text-purple-300 border-purple-700'
                          }`}
                        >
                          {publisher}
                        </span>
                      </td>

                      {/* Status */}
                      <td className="px-3 xl:px-5 py-3.5 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[11px] font-semibold border ${
                            skill.state === 'STATE_ACTIVE'
                              ? 'bg-green-900/40 text-green-300 border-green-700'
                              : skill.state === 'STATE_DRAFT'
                              ? 'bg-yellow-900/40 text-yellow-300 border-yellow-700'
                              : skill.state === 'STATE_DISABLED'
                              ? 'bg-gray-800 text-gray-400 border-gray-600'
                              : skill.state === 'STATE_DEPRECATED' ||
                                skill.state === 'STATE_DECOMMISSIONED'
                              ? 'bg-red-900/40 text-red-300 border-red-700'
                              : 'bg-gray-700 text-gray-300 border-gray-600'
                          }`}
                        >
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${
                              skill.state === 'STATE_ACTIVE'
                                ? 'bg-green-400'
                                : skill.state === 'STATE_DRAFT'
                                ? 'bg-yellow-400'
                                : skill.state === 'STATE_DISABLED'
                                ? 'bg-gray-400'
                                : skill.state === 'STATE_DEPRECATED' ||
                                  skill.state === 'STATE_DECOMMISSIONED'
                                ? 'bg-red-400'
                                : 'bg-gray-400'
                            }`}
                          />
                          {skill.state ? skill.state.replace('STATE_', '') : 'UNKNOWN'}
                        </span>
                      </td>

                      {/* Auto-Scan Policy */}
                      <td className="gem-col-lg px-3 xl:px-5 py-3.5 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold border ${
                            effScanPolicy === 'ENABLED_BLOCKING'
                              ? 'bg-emerald-900/40 text-emerald-300 border-emerald-700'
                              : effScanPolicy === 'ENABLED_NONBLOCKING'
                              ? 'bg-cyan-900/40 text-cyan-300 border-cyan-700'
                              : effScanPolicy === 'GOOGLE_VERIFIED'
                              ? 'bg-blue-900/40 text-blue-300 border-blue-700'
                              : 'bg-gray-800 text-gray-400 border-gray-600'
                          }`}
                        >
                          {effScanPolicy === 'ENABLED_BLOCKING'
                            ? '🛡️ Blocking'
                            : effScanPolicy === 'ENABLED_NONBLOCKING'
                            ? '👁️ Non-Blocking'
                            : effScanPolicy === 'GOOGLE_VERIFIED'
                            ? '✨ Google 1P'
                            : '⚪ Disabled'}
                        </span>
                      </td>

                      {/* Description */}
                      <td className="gem-col-xl px-3 xl:px-5 py-3.5 text-gray-300 max-w-md truncate">
                        {skill.description || 'No description provided.'}
                      </td>

                      {/* Actions */}
                      <td className="gem-sticky-action-td px-3 xl:px-5 py-3.5 whitespace-nowrap text-right font-medium">
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setInspectingSkill(skill)}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-blue-600/20 hover:bg-blue-600/35 border border-blue-500/40 text-blue-300 hover:text-white text-xs font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                            title="Inspect Skill & Revisions"
                          >
                            <svg className="h-3.5 w-3.5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                            </svg>
                            <span>Inspect</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Publish Modal */}
      <PublishSkillModal
        isOpen={isPublishModalOpen}
        onClose={() => setIsPublishModalOpen(false)}
        config={currentConfig}
        onSkillPublished={fetchSkills}
        userProfile={userProfile}
      />

      {/* Export Skills Modal */}
      <ExportSkillsModal
        isOpen={isExportModalOpen}
        onClose={() => setIsExportModalOpen(false)}
        records={exportRecords}
        title="Export Enterprise Skills Registry"
        filenamePrefix={`ge-skills-registry-${selectedLocation}`}
      />

      {/* Detail Inspector Modal */}
      <RegistrySkillDetailModal
        skill={activeInspectingSkill}
        isOpen={!!activeInspectingSkill}
        onClose={() => setInspectingSkill(null)}
        config={currentConfig}
        onSkillUpdated={fetchSkills}
        userProfile={userProfile}
      />

      {/* cURL API Reference Modal */}
      {isCurlModalOpen && (
        <CurlInfoModal
          infoKey={Page.SKILLS_REGISTRY}
          onClose={() => setIsCurlModalOpen(false)}
        />
      )}
    </PageShell>
  );
};

export default SkillsRegistryPage;
