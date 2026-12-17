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

import React, { useState, useMemo, useCallback } from 'react';
import { Config, LogEntry, Page } from '../types';
import * as api from '../services/apiService';
import { ModelArmorTemplate } from '../services/api/modelArmor';
import { toErrorMessage } from '../utils/errors';
import PageShell from '../components/layout/PageShell';
import PageHeader from '../components/layout/PageHeader';
import { Tabs } from '../components/common/Tabs';
import { useModelArmorPolicies } from '../hooks/useModelArmorPolicies';
import { useProjectEnrollment } from '../context/ProjectEnrollmentContext';
import { SanitizationAuditTab } from '../components/model-armor/SanitizationAuditTab';
import { ActivePoliciesViewer } from '../components/model-armor/ActivePoliciesViewer';
import { AttachedProtectionPanel } from '../components/model-armor/AttachedProtectionPanel';
import { PolicyGenerator } from '../components/model-armor/PolicyGenerator';
import { CloneTemplateModal } from '../components/model-armor/CloneTemplateModal';
import { EditTemplateModal } from '../components/model-armor/EditTemplateModal';
import { FloorSettingsAndSanitizeTester } from '../components/model-armor/FloorSettingsAndSanitizeTester';
import { SdpTemplatesTab } from '../components/model-armor/SdpTemplatesTab';
import DestructiveConfirmModal from '../components/DestructiveConfirmModal';

const ShieldIcon = () => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    className="h-5 w-5"
    fill="none"
    viewBox="0 0 24 24"
    stroke="currentColor"
    strokeWidth={2}
  >
    <path
      strokeLinecap="round"
      strokeLinejoin="round"
      d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z"
    />
  </svg>
);

export interface ModelArmorPageProps {
  projectNumber: string;
  projectId?: string;
  setProjectNumber: (projectNumber: string) => void;
}

const ModelArmorPage: React.FC<ModelArmorPageProps> = ({ projectNumber, projectId }) => {
  const { isGeminiAgentSaas } = useProjectEnrollment();
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filterText, setFilterText] = useState('');
  const [filterBlockedOnly, setFilterBlockedOnly] = useState(false);
  const [filterExclusionsOnly, setFilterExclusionsOnly] = useState(false);
  const [daysFilter, setDaysFilter] = useState(7);
  const [activeTab, setActiveTab] = useState<'logs' | 'policies' | 'sdp_templates' | 'floor_and_tester'>('logs');
  const [actionBusyTemplate, setActionBusyTemplate] = useState<string | null>(null);
  const [editingTemplate, setEditingTemplate] = useState<ModelArmorTemplate | null>(null);
  const [deletingTemplate, setDeletingTemplate] = useState<ModelArmorTemplate | null>(null);
  const [policyActionMessage, setPolicyActionMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const policyState = useModelArmorPolicies(
    projectNumber,
    activeTab === 'logs' ? 'logs' : 'policies',
  );

  const apiConfig: Omit<Config, 'accessToken'> = useMemo(
    () => ({
      projectId: projectNumber,
      appLocation: 'global',
      collectionId: 'default_collection',
      appId: '',
      assistantId: '',
    }),
    [projectNumber]
  );

  const primaryTargetEngine = useMemo(() => {
    const okEngines = policyState.enginesList.filter((e) => e.status === 'ok' && e.assistants.length > 0);
    return (
      okEngines.find((e) => e.engineId === 'global-gemini-enterprise') ||
      okEngines[0] ||
      null
    );
  }, [policyState.enginesList]);

  const handleToggleEnforcement = useCallback(
    async (template: ModelArmorTemplate, nextEnforcement: 'INSPECT_AND_BLOCK' | 'INSPECT_ONLY') => {
      const targetProject = projectId || projectNumber;
      if (!targetProject || !template?.name) return;
      setActionBusyTemplate(template.name);
      setPolicyActionMessage(null);
      try {
        await api.updateModelArmorTemplateEnforcement(targetProject, template, nextEnforcement, {
          enableLogSanitizeOperations: true,
        });
        const tplId = template.name.split('/').pop();
        setPolicyActionMessage({
          type: 'success',
          text: `Updated ${tplId} to ${nextEnforcement} (Cloud Logging enabled).`,
        });
        await policyState.fetchPoliciesAndAssociations();
      } catch (err: unknown) {
        setPolicyActionMessage({
          type: 'error',
          text: toErrorMessage(err, 'Failed to update template enforcement mode.'),
        });
      } finally {
        setActionBusyTemplate(null);
      }
    },
    [projectId, projectNumber, policyState],
  );

  const handleApplyToAllUsers = useCallback(
    async (template: ModelArmorTemplate) => {
      const targetProject = projectId || projectNumber;
      if (!targetProject || !template?.name || !primaryTargetEngine) return;
      const targetAssistant =
        primaryTargetEngine.assistants.find((a) => a.assistantId === 'default_assistant') ||
        primaryTargetEngine.assistants[0];
      if (!targetAssistant) return;

      setActionBusyTemplate(template.name);
      setPolicyActionMessage(null);
      try {
        const existingArmor = (targetAssistant.customerPolicy.modelArmorConfig as Record<string, unknown>) ?? {};
        const nextArmorConfig = {
          ...existingArmor,
          userPromptTemplate: template.name,
          responseTemplate: template.name,
          failureMode: 'FAIL_CLOSED',
        };
        const updatedAssistant = await api.updateAssistant(
          targetAssistant.name,
          { customerPolicy: { modelArmorConfig: nextArmorConfig } },
          ['customerPolicy.modelArmorConfig'],
          {
            projectId: targetProject,
            appLocation: primaryTargetEngine.location,
            collectionId: 'default_collection',
            appId: primaryTargetEngine.engineId,
            assistantId: targetAssistant.assistantId,
          },
        );
        const tplId = template.name.split('/').pop() || template.name;
        const returnedPromptTpl = (
          updatedAssistant?.customerPolicy as { modelArmorConfig?: { userPromptTemplate?: string } } | undefined
        )?.modelArmorConfig?.userPromptTemplate;
        if (
          updatedAssistant &&
          returnedPromptTpl !== undefined &&
          returnedPromptTpl !== template.name &&
          !returnedPromptTpl.endsWith(`/${tplId}`)
        ) {
          throw new Error(
            `Backend did not persist Model Armor attachment for ${tplId} (returned "${returnedPromptTpl || 'none'}").`,
          );
        }
        const isInspectOnly = template.templateMetadata?.enforcementType === 'INSPECT_ONLY';
        const scopeLabel = isGeminiAgentSaas
          ? 'for all users'
          : `on ${primaryTargetEngine.displayName || primaryTargetEngine.engineId} (${targetAssistant.assistantId})`;
        setPolicyActionMessage({
          type: 'success',
          text: `Applied ${tplId} to ${primaryTargetEngine.displayName || primaryTargetEngine.engineId} (${targetAssistant.assistantId}) ${scopeLabel} (Prompts + Responses, FAIL_CLOSED).${
            isInspectOnly ? ' Note: this template is currently INSPECT_ONLY — click "Enable Blocking" to block violations.' : ''
          }`,
        });
        await policyState.fetchPoliciesAndAssociations();
      } catch (err: unknown) {
        setPolicyActionMessage({
          type: 'error',
          text: toErrorMessage(err, 'Failed to attach template to Gemini Agent SaaS assistant.'),
        });
      } finally {
        setActionBusyTemplate(null);
      }
    },
    [projectId, projectNumber, primaryTargetEngine, policyState, isGeminiAgentSaas],
  );

  const handleConfirmDeleteTemplate = useCallback(async () => {
    const targetProject = projectId || projectNumber;
    if (!targetProject || !deletingTemplate?.name) return;
    const tplName = deletingTemplate.name;
    const tplId = tplName.split('/').pop();
    const tplSuffix = tplName.match(/locations\/[^/]+\/templates\/[^/]+$/)?.[0];
    const attachedApps =
      policyState.associations[tplName] ||
      (tplSuffix ? policyState.associations[tplSuffix] : undefined) ||
      [];
    if (policyState.isPoliciesLoading || !policyState.associationsComplete || attachedApps.length > 0) {
      setPolicyActionMessage({
        type: 'error',
        text:
          attachedApps.length > 0
            ? `Cannot delete "${tplId}" because it is actively attached to: ${attachedApps.join(', ')}.`
            : `Cannot delete "${tplId}" until app association scanning completes.`,
      });
      setDeletingTemplate(null);
      return;
    }
    setActionBusyTemplate(tplName);
    setPolicyActionMessage(null);
    try {
      await api.deleteModelArmorTemplate(targetProject, tplName);
      setDeletingTemplate(null);
      setPolicyActionMessage({
        type: 'success',
        text: `Deleted unused Model Armor template "${tplId}".`,
      });
      await policyState.fetchPoliciesAndAssociations();
    } catch (err: unknown) {
      setPolicyActionMessage({
        type: 'error',
        text: toErrorMessage(err, `Failed to delete template "${tplId}".`),
      });
    } finally {
      setActionBusyTemplate(null);
    }
  }, [projectId, projectNumber, deletingTemplate, policyState]);

  const handleFetchLogs = useCallback(async () => {
    if (!projectNumber) {
      setError('Project ID is required to fetch logs.');
      return;
    }

    setIsLoading(true);
    setError(null);
    setLogs([]);

    const filters: string[] = [];
    if (filterBlockedOnly) {
      filters.push(
        '(jsonPayload.sanitizationResult.sanitizationVerdict="BLOCKED" OR jsonPayload.sanitizationResult.sanitizationVerdict="MODEL_ARMOR_SANITIZATION_VERDICT_BLOCK")'
      );
    }
    if (filterExclusionsOnly) {
      filters.push(
        '(labels."modelarmor.googleapis.com/exclusion_rule_overridden_filters":* OR labels."modelarmor.googleapis.com/exclusion_rule_skipped_filters":*)'
      );
    }
    if (filterText.trim()) {
      filters.push(`(${filterText.trim()})`);
    }

    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - daysFilter);
    filters.push(`timestamp >= "${cutoffDate.toISOString()}"`);

    const combinedCustomFilter = filters.join(' AND ');

    try {
      const response = await api.fetchViolationLogs(apiConfig, combinedCustomFilter);
      setLogs(response.entries || []);
    } catch (err: unknown) {
      setError(toErrorMessage(err, 'Failed to fetch violation logs.'));
    } finally {
      setIsLoading(false);
    }
  }, [apiConfig, filterText, projectNumber, filterBlockedOnly, filterExclusionsOnly, daysFilter]);

  const cloudConsoleUrl = useMemo(() => {
    const filters = [`resource.type="modelarmor.googleapis.com/SanitizeOperation"`];
    if (filterBlockedOnly) {
      filters.push(
        '(jsonPayload.sanitizationResult.sanitizationVerdict="BLOCKED" OR jsonPayload.sanitizationResult.sanitizationVerdict="MODEL_ARMOR_SANITIZATION_VERDICT_BLOCK")'
      );
    }
    if (filterExclusionsOnly) {
      filters.push(
        '(labels."modelarmor.googleapis.com/exclusion_rule_overridden_filters":* OR labels."modelarmor.googleapis.com/exclusion_rule_skipped_filters":*)'
      );
    }
    if (filterText.trim()) {
      filters.push(`(${filterText.trim()})`);
    }

    const combinedQuery = filters.join('\n');
    const encodedQuery = encodeURIComponent(combinedQuery);
    const durationStr = `P${daysFilter}D`;

    return `https://console.cloud.google.com/logs/query;query=${encodedQuery};duration=${durationStr}?referrer=search&project=${projectNumber}`;
  }, [filterBlockedOnly, filterExclusionsOnly, filterText, daysFilter, projectNumber]);

  return (
    <PageShell variant="wide">
      <PageHeader
        title="Model Armor"
        subtitle="Configure prompt-injection shields, PII/SDP guardrails, floor settings, and live sanitization probes."
        icon={<ShieldIcon />}
        consolePage={Page.MODEL_ARMOR}
        projectId={projectId}
        projectNumber={projectNumber}
        secondaryActions={
          activeTab === 'logs' ? (
            <a
              href={cloudConsoleUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 h-9 rounded-lg bg-gray-800 hover:bg-gray-700 border border-gray-700 text-xs sm:text-sm font-medium text-gray-200 hover:text-white transition-colors"
            >
              <span>Logs Explorer</span>
            </a>
          ) : undefined
        }
      />

      <Tabs
        syncSearchParam="tab"
        ariaLabel="Model Armor Sections"
        activeTab={activeTab}
        onChange={setActiveTab}
        items={[
          { id: 'logs', label: 'Activity Logs' },
          { id: 'policies', label: 'Policy Configuration' },
          { id: 'sdp_templates', label: 'SDP Templates (WIP)' },
          { id: 'floor_and_tester', label: isGeminiAgentSaas ? 'Live Sanitize Tester' : 'Floor Settings & Live Tester' },
        ]}
      />

      {/* Activity Logs View */}
      {activeTab === 'logs' && (
        <div
          data-testid="model-armor-logs-panel"
          className="bg-gray-800 p-5 rounded-xl border border-gray-700 shadow-sm space-y-4"
        >
          <SanitizationAuditTab
            projectNumber={projectNumber}
            logs={logs}
            isLoading={isLoading}
            error={error}
            filterText={filterText}
            setFilterText={setFilterText}
            filterBlockedOnly={filterBlockedOnly}
            setFilterBlockedOnly={setFilterBlockedOnly}
            filterExclusionsOnly={filterExclusionsOnly}
            setFilterExclusionsOnly={setFilterExclusionsOnly}
            daysFilter={daysFilter}
            setDaysFilter={setDaysFilter}
            handleFetchLogs={handleFetchLogs}
            templates={policyState.templates}
            enginesList={policyState.enginesList}
            isPoliciesLoading={policyState.isPoliciesLoading}
            onRequestPolicies={policyState.fetchPoliciesAndAssociations}
            onPolicyUpdated={policyState.fetchPoliciesAndAssociations}
          />
        </div>
      )}

      {/* Policies View */}
      {activeTab === 'policies' && (
        <div className="space-y-6 animate-fade-in-up">
          {isGeminiAgentSaas && (
            <div className="p-4 rounded-xl bg-emerald-950/30 border border-emerald-700/50 text-sm text-emerald-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div>
                <span className="font-semibold text-emerald-300">Gemini Agent SaaS (All-User Protection):</span>{' '}
                Templates attached to <code className="text-emerald-200">global-gemini-enterprise / default_assistant</code> apply to all users. Ensure the active template shows{' '}
                <span className="font-bold text-emerald-300">BLOCKING</span> (<code className="text-emerald-200">INSPECT_AND_BLOCK</code>) — the Google-provisioned default (<code className="text-emerald-200">sobi_default_template</code>) starts in <code className="text-amber-300">INSPECT_ONLY</code> mode.
              </div>
            </div>
          )}
          {policyActionMessage && (
            <div
              className={`p-3.5 rounded-lg border text-sm ${
                policyActionMessage.type === 'success'
                  ? 'bg-emerald-950/30 border-emerald-700/60 text-emerald-200'
                  : 'bg-red-950/30 border-red-800/60 text-red-300'
              }`}
            >
              {policyActionMessage.text}
            </div>
          )}
          <ActivePoliciesViewer
            templates={policyState.templates}
            associations={policyState.associations}
            associationsComplete={policyState.associationsComplete}
            scanWarnings={policyState.scanWarnings}
            isLoading={policyState.isPoliciesLoading}
            error={policyState.policiesError}
            onRefresh={policyState.fetchPoliciesAndAssociations}
            onEdit={setEditingTemplate}
            onClone={policyState.setCloningTemplate}
            onToggleEnforcement={handleToggleEnforcement}
            onApplyToAllUsers={handleApplyToAllUsers}
            onDelete={setDeletingTemplate}
            hasTargetEngine={Boolean(primaryTargetEngine)}
            actionBusyTemplate={actionBusyTemplate}
          />
          <AttachedProtectionPanel
            engines={policyState.enginesList}
            isLoading={policyState.isPoliciesLoading}
          />
          <PolicyGenerator
            projectId={projectId || projectNumber || '[YOUR_PROJECT_ID]'}
            engines={policyState.enginesList}
            onRefresh={policyState.fetchPoliciesAndAssociations}
            isGeminiAgentSaas={isGeminiAgentSaas}
          />
          {editingTemplate && (
            <EditTemplateModal
              template={editingTemplate}
              projectId={projectId || projectNumber || ''}
              onClose={() => setEditingTemplate(null)}
              onSuccess={(updated) => {
                const tplId = (updated?.name || editingTemplate.name || '').split('/').pop();
                setEditingTemplate(null);
                setPolicyActionMessage({
                  type: 'success',
                  text: `Updated Model Armor template "${tplId}".`,
                });
                policyState.fetchPoliciesAndAssociations();
              }}
            />
          )}
          {policyState.cloningTemplate && (
            <CloneTemplateModal
              template={policyState.cloningTemplate}
              currentProjectId={projectId || projectNumber || ''}
              onClose={() => policyState.setCloningTemplate(null)}
              onSuccess={() => {
                policyState.setCloningTemplate(null);
                policyState.fetchPoliciesAndAssociations();
              }}
            />
          )}
          {deletingTemplate && (() => {
            const delName = deletingTemplate.name || '';
            const delId = delName.split('/').pop() || delName || 'DELETE';
            return (
              <DestructiveConfirmModal
                isOpen={true}
                onClose={() => {
                  if (!actionBusyTemplate) setDeletingTemplate(null);
                }}
                onConfirm={handleConfirmDeleteTemplate}
                title="Delete Unused Model Armor Template"
                resourceType="Model Armor Template"
                resources={[
                  {
                    name: delId,
                    details: delName,
                  },
                ]}
                confirmKeyword={delId}
                confirmButtonText="Delete Template"
                description={`Permanently delete unused template "${delId}" from Google Cloud Model Armor.`}
                consequences={[
                  'This template will be permanently removed from Model Armor.',
                  'Any external app or script still referencing this template path would fail closed if it tries to invoke it.',
                ]}
                isLoading={actionBusyTemplate === delName}
              />
            );
          })()}
        </div>
      )}

      {/* Custom SDP Templates View */}
      {activeTab === 'sdp_templates' && (
        <SdpTemplatesTab
          projectId={projectId || projectNumber}
          projectNumber={projectNumber}
          isGeminiAgentSaas={isGeminiAgentSaas}
          modelArmorTemplates={policyState.templates}
          onModelArmorUpdated={policyState.fetchPoliciesAndAssociations}
        />
      )}

      {/* Floor Settings & Live Sanitize Tester View */}
      {activeTab === 'floor_and_tester' && (
        <div className="animate-fade-in-up">
          <FloorSettingsAndSanitizeTester
            projectId={projectId || projectNumber}
            templates={policyState.templates}
            onRefreshTemplates={policyState.fetchPoliciesAndAssociations}
            hideFloorSettings={isGeminiAgentSaas}
          />
        </div>
      )}
    </PageShell>
  );
};

export default ModelArmorPage;
