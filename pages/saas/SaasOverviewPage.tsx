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
import { AclConfig, AppEngine, Assistant, Config, LicenseConfig, UserLicense, WidgetConfig } from '../../types';
import { ModelArmorTemplate } from '../../services/api/modelArmor';
import { toErrorMessage } from '../../utils/errors';
import Spinner from '../../components/Spinner';
import SaasIdentityCard from '../../components/saas/SaasIdentityCard';

export type SaasSectionId = 'overview' | 'guardrails' | 'skills' | 'datastores' | 'licenses' | 'observability';

export interface SaasOverviewPageProps {
  projectId: string;
  projectNumber: string;
  onNavigateSection: (section: SaasSectionId) => void;
}

const SAAS_ENGINE_ID = 'global-gemini-enterprise';
const SAAS_ASSISTANT_ID = 'default_assistant';

const FEATURE_LABELS: Record<string, { label: string; description: string; inverted?: boolean }> = {
  skills: { label: 'Skills', description: 'Allow users to discover and invoke Agent Registry skills.' },
  'skill-sharing': { label: 'Skill Sharing', description: 'Allow skills to be shared across the organization.' },
  'skill-security-scan': { label: 'Skill Security Scan', description: 'Automatically scan skill bundles for security findings.' },
  'google-search': { label: 'Google Search Grounding', description: 'Enable web grounding via Google Search.' },
  'google-browse': { label: 'Google Browse', description: 'Allow agents to browse live web pages.' },
  canvas: { label: 'Canvas', description: 'Enable interactive document/code canvas workspace.' },
  'notebook-lm': {
    label: 'Gemini Notebook (NotebookLM)',
    description: 'Enable Gemini Notebook / NotebookLM for business on this workspace.',
  },
  'mcp-apps': {
    label: 'MCP Interactive Apps',
    description: 'Allow interactive MCP server UI apps (SEP-1865) to render inside chat.',
  },
  'model-selector': { label: 'Model Selector', description: 'Let users switch between available Gemini models.' },
  'allow-auto-mode': { label: 'Auto Mode', description: 'Allow Gemini Agent to automatically choose models and tools.' },
  'personalization-memory': { label: 'Personalization Memory', description: 'Enable user-level memory across sessions.' },
  'mobile-app-access': { label: 'Mobile App Access', description: 'Allow sign-in from the Gemini mobile app.' },
  'browser-use': { label: 'Browser Use', description: 'Allow autonomous browser interaction.' },
  plugins: { label: 'Plugins', description: 'Allow first-party and approved plugins.' },
  'disable-image-generation': {
    label: 'Image Generation',
    description: 'Allow image generation (controls disable-image-generation flag).',
    inverted: true,
  },
  'disable-video-generation': {
    label: 'Video Generation',
    description: 'Allow video generation (controls disable-video-generation flag).',
    inverted: true,
  },
  'music-generation': { label: 'Music Generation', description: 'Enable Lyria audio and music generation.' },
  'speech-generation': { label: 'Speech Generation', description: 'Enable text-to-speech audio generation.' },
  feedback: { label: 'User Feedback', description: 'Allow users to submit thumbs up/down feedback.' },
};

const getTemplateSuffix = (name?: string) =>
  (name || '').match(/locations\/[^/]+\/templates\/[^/]+$/)?.[0] || name || '';

export const SaasOverviewPage: React.FC<SaasOverviewPageProps> = ({
  projectId,
  projectNumber,
  onNavigateSection,
}) => {
  const effectiveProject = projectId || projectNumber;
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [engine, setEngine] = useState<AppEngine | null>(null);
  const [assistant, setAssistant] = useState<Assistant | null>(null);
  const [aclConfig, setAclConfig] = useState<AclConfig | null>(null);
  const [widgetConfig, setWidgetConfig] = useState<WidgetConfig | null>(null);
  const [identityLoadError, setIdentityLoadError] = useState<string | null>(null);
  const [templates, setTemplates] = useState<ModelArmorTemplate[]>([]);
  const [templatesLoadError, setTemplatesLoadError] = useState<string | null>(null);
  const [skillsCount, setSkillsCount] = useState<number | null>(null);
  const [agentsCount, setAgentsCount] = useState<number | null>(null);
  const [licenseSummary, setLicenseSummary] = useState<{ assigned: number; total: number } | null>(null);

  const [busyKey, setBusyKey] = useState<string | null>(null);

  const baseConfig: Config = useMemo(
    () => ({
      projectId: effectiveProject,
      appLocation: 'global',
      collectionId: 'default_collection',
      appId: SAAS_ENGINE_ID,
      assistantId: SAAS_ASSISTANT_ID,
    }),
    [effectiveProject],
  );

  const loadWorkspace = useCallback(async () => {
    if (!effectiveProject) return;
    setIsLoading(true);
    setError(null);

    const engineName = `projects/${effectiveProject}/locations/global/collections/default_collection/engines/${SAAS_ENGINE_ID}`;
    const assistantName = `${engineName}/assistants/${SAAS_ASSISTANT_ID}`;

    try {
      const [
        engineRes,
        assistantRes,
        aclRes,
        widgetRes,
        templatesRes,
        skillsRes,
        mcpRes,
        regAgentsRes,
        licensesRes,
        configsRes,
      ] = await Promise.allSettled([
        api.getEngine(engineName, baseConfig),
        api.getAssistant(assistantName, baseConfig),
        api.getAclConfig(baseConfig),
        api.getWidgetConfig(engineName, baseConfig),
        api.fetchModelArmorTemplates(baseConfig),
        api.listRegistrySkills(baseConfig),
        api.listRegistryMcpServers(baseConfig),
        api.listRegistryAgents(baseConfig),
        api.listUserLicenses(baseConfig),
        api.listLicenseConfigs(baseConfig),
      ]);

      if (engineRes.status === 'fulfilled') {
        setEngine(engineRes.value);
      } else {
        setError(toErrorMessage(engineRes.reason, 'Failed to load global-gemini-enterprise engine.'));
      }

      if (assistantRes.status === 'fulfilled') {
        setAssistant(assistantRes.value);
      }
      if (aclRes.status === 'fulfilled') {
        setAclConfig(aclRes.value);
      } else {
        setAclConfig(null);
      }
      if (widgetRes.status === 'fulfilled') {
        setWidgetConfig(widgetRes.value);
      } else {
        setWidgetConfig(null);
      }
      if (aclRes.status === 'rejected' || widgetRes.status === 'rejected') {
        const errs: string[] = [];
        if (aclRes.status === 'rejected') {
          errs.push(`aclConfig: ${toErrorMessage(aclRes.reason, 'load failed')}`);
        }
        if (widgetRes.status === 'rejected') {
          errs.push(`widgetConfig: ${toErrorMessage(widgetRes.reason, 'load failed')}`);
        }
        setIdentityLoadError(errs.join(' · '));
      } else {
        setIdentityLoadError(null);
      }
      if (templatesRes.status === 'fulfilled') {
        setTemplates(templatesRes.value?.templates || []);
        setTemplatesLoadError(null);
      } else {
        setTemplates([]);
        setTemplatesLoadError(toErrorMessage(templatesRes.reason, 'Failed to load Model Armor templates.'));
      }
      if (skillsRes.status === 'fulfilled') {
        setSkillsCount(Array.isArray(skillsRes.value) ? skillsRes.value.length : 0);
      }
      if (mcpRes.status === 'fulfilled' || regAgentsRes.status === 'fulfilled') {
        const mcpCount = mcpRes.status === 'fulfilled' && Array.isArray(mcpRes.value) ? mcpRes.value.length : 0;
        const regAgentCount =
          regAgentsRes.status === 'fulfilled' && Array.isArray(regAgentsRes.value) ? regAgentsRes.value.length : 0;
        setAgentsCount(mcpCount + regAgentCount);
      }
      if (licensesRes.status === 'fulfilled' || configsRes.status === 'fulfilled') {
        const userLicenses: UserLicense[] =
          licensesRes.status === 'fulfilled'
            ? ((licensesRes.value as { userLicenses?: UserLicense[] })?.userLicenses || [])
            : [];
        const assigned = userLicenses.filter((l) => l.licenseAssignmentState === 'ASSIGNED').length;
        const licenseConfigs: LicenseConfig[] =
          configsRes.status === 'fulfilled'
            ? ((configsRes.value as { licenseConfigs?: LicenseConfig[] })?.licenseConfigs || [])
            : [];
        const total = licenseConfigs.reduce((acc, c) => acc + Number(c.licenseCount || 0), 0);
        setLicenseSummary({ assigned, total });
      }
    } finally {
      setIsLoading(false);
    }
  }, [effectiveProject, baseConfig]);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  const customerPolicyObj = assistant?.customerPolicy as Record<string, unknown> | undefined;
  const armorConfig = customerPolicyObj?.modelArmorConfig as
    | { userPromptTemplate?: string; responseTemplate?: string; failureMode?: string }
    | undefined;
  const activePromptTplPath = armorConfig?.userPromptTemplate || '';
  const activePromptTpl = activePromptTplPath
    ? templates.find(
        (t) =>
          t.name === activePromptTplPath ||
          getTemplateSuffix(t.name) === getTemplateSuffix(activePromptTplPath),
      )
    : templates.find((t) => (t.name || '').endsWith('/sobi_default_template'));

  const isBlockingActive =
    Boolean(activePromptTpl) && activePromptTpl?.templateMetadata?.enforcementType === 'INSPECT_AND_BLOCK';

  const handleEnableBlockingOnActive = async () => {
    if (!activePromptTpl?.name || !effectiveProject) return;
    setBusyKey('enable-blocking');
    setActionMessage(null);
    try {
      await api.updateModelArmorTemplateEnforcement(effectiveProject, activePromptTpl, 'INSPECT_AND_BLOCK', {
        enableLogSanitizeOperations: true,
      });
      setActionMessage({
        type: 'success',
        text: `Enabled INSPECT_AND_BLOCK on ${activePromptTpl.name.split('/').pop()} (Cloud Logging enabled).`,
      });
      await loadWorkspace();
    } catch (err: unknown) {
      setActionMessage({
        type: 'error',
        text: toErrorMessage(err, 'Failed to enable blocking on active template.'),
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleFeature = async (featureKey: string) => {
    if (!engine?.name) return;
    const currentFeatures = { ...((engine.features as Record<string, string>) || {}) };
    const nextState = currentFeatures[featureKey] === 'FEATURE_STATE_ON' ? 'FEATURE_STATE_OFF' : 'FEATURE_STATE_ON';
    currentFeatures[featureKey] = nextState;

    setBusyKey(`feature-${featureKey}`);
    setActionMessage(null);
    try {
      const updated = await api.updateEngine(engine.name, { features: currentFeatures }, ['features'], baseConfig);
      setEngine(updated);
      const meta = FEATURE_LABELS[featureKey];
      const effectiveOn = meta?.inverted ? nextState !== 'FEATURE_STATE_ON' : nextState === 'FEATURE_STATE_ON';
      setActionMessage({
        type: 'success',
        text: `Set "${meta?.label || featureKey}" to ${effectiveOn ? 'ON' : 'OFF'} on global-gemini-enterprise.`,
      });
    } catch (err: unknown) {
      setActionMessage({
        type: 'error',
        text: toErrorMessage(err, `Failed to update feature "${featureKey}".`),
      });
    } finally {
      setBusyKey(null);
    }
  };

  if (isLoading && !engine) {
    return (
      <div className="flex flex-col items-center justify-center p-16 text-gray-400 gap-3">
        <Spinner className="h-9 w-9" />
        <span className="text-sm">Loading Gemini Agent SaaS workspace...</span>
      </div>
    );
  }

  const engineFeatures = (engine?.features as Record<string, string>) || {};
  const orderedFeatureKeys = Object.keys(FEATURE_LABELS).filter((k) => k in engineFeatures);

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      {/* Hero Banner */}
      <div className="rounded-2xl bg-gradient-to-r from-emerald-950/70 via-gray-900 to-gray-900 border border-emerald-800/50 p-6 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
              Gemini Agent SaaS · GHP
            </span>
            <span className="text-xs font-mono text-gray-400">{effectiveProject}</span>
          </div>
          <h1 className="text-2xl font-bold text-white tracking-tight">
            {engine?.displayName || 'Gemini Enterprise'} Workspace
          </h1>
          <p className="text-sm text-gray-400">
            Auto-bound to <code className="text-emerald-300">global-gemini-enterprise</code> /{' '}
            <code className="text-emerald-300">default_assistant</code>. Manage Model Armor guardrails, organization
            skills, workspace features, and licenses from one control plane.
          </p>
        </div>
        <div className="flex flex-wrap gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void loadWorkspace()}
            disabled={isLoading}
            className="px-3.5 py-2 rounded-lg bg-gray-800 hover:bg-gray-700 border border-gray-700 text-xs font-semibold text-gray-200 transition-colors disabled:opacity-50"
          >
            {isLoading ? 'Refreshing...' : 'Refresh Live State'}
          </button>
          <button
            type="button"
            onClick={() => onNavigateSection('guardrails')}
            className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white transition-colors"
          >
            Configure Model Armor
          </button>
        </div>
      </div>

      {error && (
        <div className="p-4 rounded-xl bg-red-950/30 border border-red-800/60 text-sm text-red-200">{error}</div>
      )}

      {actionMessage && (
        <div
          className={`p-3.5 rounded-xl border text-sm ${
            actionMessage.type === 'success'
              ? 'bg-emerald-950/30 border-emerald-700/60 text-emerald-200'
              : 'bg-red-950/30 border-red-800/60 text-red-300'
          }`}
        >
          {actionMessage.text}
        </div>
      )}

      {/* Live Status Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
        {/* Model Armor Card */}
        <div className="rounded-xl bg-gray-900/80 border border-gray-800 p-4 flex flex-col justify-between gap-3">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-gray-400">
              Model Armor Guardrails
            </div>
            <div className="mt-2 flex items-center gap-2">
              <span
                className={`px-2 py-0.5 rounded text-xs font-bold border ${
                  !activePromptTpl
                    ? 'bg-red-950/60 text-red-200 border-red-800'
                    : isBlockingActive
                      ? 'bg-emerald-900/60 text-emerald-200 border-emerald-700'
                      : 'bg-amber-900/60 text-amber-200 border-amber-700'
                }`}
              >
                {!activePromptTpl
                  ? templatesLoadError
                    ? 'LOAD ERROR'
                    : 'UNCONFIGURED'
                  : isBlockingActive
                    ? 'BLOCKING'
                    : 'INSPECT ONLY'}
              </span>
              <span className="text-xs font-mono text-gray-300 truncate">
                {activePromptTpl?.name?.split('/').pop() || (activePromptTplPath ? activePromptTplPath.split('/').pop() : 'None')}
              </span>
            </div>
            <p className="mt-1.5 text-xs text-gray-400">
              {templatesLoadError
                ? templatesLoadError
                : !activePromptTpl
                  ? activePromptTplPath
                    ? `Attached template "${activePromptTplPath.split('/').pop()}" was not found in loaded templates.`
                    : 'No Model Armor template found in this project.'
                  : activePromptTplPath
                    ? 'Attached to default_assistant (all users).'
                    : 'Using default sobi_default_template fallback.'}
            </p>
          </div>
          <div className="flex items-center justify-between gap-2 pt-2 border-t border-gray-800">
            {!activePromptTpl ? (
              <span className="text-[11px] text-red-300 font-medium">
                {templatesLoadError ? 'Status unknown' : 'Not protected'}
              </span>
            ) : !isBlockingActive ? (
              <button
                type="button"
                disabled={busyKey === 'enable-blocking'}
                onClick={() => void handleEnableBlockingOnActive()}
                className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white disabled:opacity-50"
              >
                {busyKey === 'enable-blocking' ? 'Enabling...' : 'Enable Blocking'}
              </button>
            ) : (
              <span className="text-[11px] text-emerald-400 font-medium">Active on prompts</span>
            )}
            <button
              type="button"
              onClick={() => onNavigateSection('guardrails')}
              className="text-xs font-semibold text-blue-400 hover:text-blue-300"
            >
              Manage →
            </button>
          </div>
        </div>

        {/* Skills Card */}
        <div className="rounded-xl bg-gray-900/80 border border-gray-800 p-4 flex flex-col justify-between gap-3">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-gray-400">
              Agent Registry Skills
            </div>
            <div className="mt-2 text-2xl font-bold text-white">
              {skillsCount !== null ? skillsCount : '—'}
            </div>
            <p className="mt-1 text-xs text-gray-400">
              Publish &amp; push skills to all organization users via Agent Registry IAM.
            </p>
          </div>
          <div className="pt-2 border-t border-gray-800 flex justify-end">
            <button
              type="button"
              onClick={() => onNavigateSection('skills')}
              className="text-xs font-semibold text-blue-400 hover:text-blue-300"
            >
              Open Skills Registry →
            </button>
          </div>
        </div>

        {/* Registry Tools & Agents Card */}
        <div className="rounded-xl bg-gray-900/80 border border-gray-800 p-4 flex flex-col justify-between gap-3">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-gray-400">
              Registry Tools &amp; Agents
            </div>
            <div className="mt-2 text-2xl font-bold text-white">
              {agentsCount !== null ? agentsCount : '—'}
            </div>
            <p className="mt-1 text-xs text-gray-400">
              Connected MCP servers, connectors, and A2A agents in Agent Registry.
            </p>
          </div>
          <div className="pt-2 border-t border-gray-800 flex justify-end">
            <button
              type="button"
              onClick={() => onNavigateSection('datastores')}
              className="text-xs font-semibold text-blue-400 hover:text-blue-300"
            >
              Inspect Connectors &amp; Agents →
            </button>
          </div>
        </div>

        {/* Licenses Card */}
        <div className="rounded-xl bg-gray-900/80 border border-gray-800 p-4 flex flex-col justify-between gap-3">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-gray-400">
              User Seats &amp; Licenses
            </div>
            <div className="mt-2 text-2xl font-bold text-white">
              {licenseSummary ? `${licenseSummary.assigned} / ${licenseSummary.total}` : '—'}
            </div>
            <p className="mt-1 text-xs text-gray-400">
              Assigned seats across active Gemini Enterprise license configs.
            </p>
          </div>
          <div className="pt-2 border-t border-gray-800 flex justify-end">
            <button
              type="button"
              onClick={() => onNavigateSection('licenses')}
              className="text-xs font-semibold text-blue-400 hover:text-blue-300"
            >
              Manage Licenses →
            </button>
          </div>
        </div>
      </div>

      {/* Identity Provider (IdP & Workforce Identity Federation) */}
      <SaasIdentityCard
        projectId={projectId}
        projectNumber={projectNumber}
        engineName={`projects/${effectiveProject}/locations/global/collections/default_collection/engines/${SAAS_ENGINE_ID}`}
        baseConfig={baseConfig}
        aclConfig={aclConfig}
        widgetConfig={widgetConfig}
        loadError={identityLoadError}
        onUpdated={loadWorkspace}
      />

      {/* Direct Workspace Controls */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Feature Toggles */}
        <div className="lg:col-span-2 rounded-xl bg-gray-900/80 border border-gray-800 p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-gray-800 pb-3">
            <div>
              <h2 className="text-base font-bold text-white">Workspace Feature Controls</h2>
              <p className="text-xs text-gray-400">
                Live feature flags on <code className="text-gray-300">global-gemini-enterprise</code>. Toggles apply
                immediately via <code className="text-gray-300">EngineService.UpdateEngine</code>.
              </p>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {orderedFeatureKeys.map((key) => {
              const meta = FEATURE_LABELS[key];
              const rawOn = engineFeatures[key] === 'FEATURE_STATE_ON';
              const isOn = meta.inverted ? !rawOn : rawOn;
              const isBusy = busyKey === `feature-${key}`;
              return (
                <div
                  key={key}
                  className="p-3 rounded-lg bg-gray-950/60 border border-gray-800 flex items-start justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-gray-100">{meta.label}</div>
                    <div className="text-[11px] text-gray-400 mt-0.5">{meta.description}</div>
                  </div>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleToggleFeature(key)}
                    aria-pressed={isOn}
                    className={`px-2.5 py-1 rounded text-[11px] font-bold border shrink-0 transition-colors disabled:opacity-50 ${
                      isOn
                        ? 'bg-emerald-900/60 text-emerald-200 border-emerald-700 hover:bg-emerald-800/70'
                        : 'bg-gray-800 text-gray-400 border-gray-700 hover:text-white'
                    }`}
                  >
                    {isBusy ? '...' : isOn ? 'ON' : 'OFF'}
                  </button>
                </div>
              );
            })}
          </div>
        </div>

        {/* Session & Policy Quick Settings */}
        <div className="rounded-xl bg-gray-900/80 border border-gray-800 p-5 space-y-5">
          <div className="border-b border-gray-800 pb-3">
            <h2 className="text-base font-bold text-white">Session &amp; Policy Settings</h2>
            <p className="text-xs text-gray-400">Workspace-wide retention and GA SaaS runtime notes.</p>
          </div>

          <div className="p-3.5 rounded-lg bg-amber-950/25 border border-amber-800/50 text-xs text-amber-200/90 space-y-1.5">
            <div className="font-bold text-amber-300">GA SaaS Model Armor Runtime Note</div>
            <p>
              Gemini Agent SaaS evaluates <code className="text-amber-100">userPromptTemplate</code> in{' '}
              <code className="text-amber-100">us</code> on live prompts. Enable all desired filters (PI/Jailbreak,
              SDP, RAI, and Malicious URIs) on your unified input template.
            </p>
          </div>

          <div className="p-3.5 rounded-lg bg-gray-950/70 border border-gray-800 text-xs text-gray-400 space-y-1">
            <div className="font-bold text-gray-300">Task Retention Notice</div>
            <p>
              Gemini Agent SaaS tasks are stored in Google-managed Task Service rather than legacy Discovery Engine
              sessions, so <code className="text-gray-300">sessionConfig.sessionTtl</code> is not yet enforced on
              Gemini Agent chat history.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};

export default SaasOverviewPage;
