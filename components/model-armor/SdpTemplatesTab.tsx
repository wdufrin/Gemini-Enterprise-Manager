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

import React, { useState, useEffect, useCallback } from 'react';
import * as api from '../../services/apiService';
import {
  DlpCustomInfoType,
  DlpInspectTemplate,
  ModelArmorTemplate,
} from '../../services/api/modelArmor';
import { toErrorMessage } from '../../utils/errors';
import Spinner from '../Spinner';
import ConfirmationModal from '../ConfirmationModal';

export interface SdpTemplatesTabProps {
  projectId: string;
  projectNumber: string;
  isGeminiAgentSaas?: boolean;
  modelArmorTemplates: ModelArmorTemplate[];
  onModelArmorUpdated: () => void;
}

const BUILTIN_INFO_TYPES: Array<{ id: string; label: string }> = [
  { id: 'US_SOCIAL_SECURITY_NUMBER', label: 'US SSN' },
  { id: 'CREDIT_CARD_NUMBER', label: 'Credit Card' },
  { id: 'EMAIL_ADDRESS', label: 'Email Address' },
  { id: 'PHONE_NUMBER', label: 'Phone Number' },
  { id: 'GCP_API_KEY', label: 'GCP API Key' },
  { id: 'AUTH_TOKEN', label: 'Auth Token / Secret' },
  { id: 'PASSPORT', label: 'Passport' },
  { id: 'IBAN_CODE', label: 'IBAN Bank Account' },
  { id: 'IP_ADDRESS', label: 'IP Address' },
  { id: 'PERSON_NAME', label: 'Person Name' },
  { id: 'MEDICAL_RECORD_NUMBER', label: 'Medical Record #' },
  { id: 'US_DRIVERS_LICENSE_NUMBER', label: 'US Driver License' },
];

const SDP_LOCATIONS = ['us', 'global', 'eu', 'us-central1', 'europe-west1'] as const;

export const SdpTemplatesTab: React.FC<SdpTemplatesTabProps> = ({
  projectId,
  projectNumber,
  isGeminiAgentSaas = false,
  modelArmorTemplates,
  onModelArmorUpdated,
}) => {
  const storageKey = `gem-sdp-host-project:${projectId || projectNumber}`;
  const [hostProjectId, setHostProjectId] = useState<string>(() => {
    try {
      const saved = sessionStorage.getItem(storageKey);
      if (saved) return saved;
    } catch {
      // sessionStorage unavailable
    }
    return isGeminiAgentSaas ? '' : projectId || projectNumber;
  });
  const [location, setLocation] = useState<string>(isGeminiAgentSaas ? 'us' : 'global');

  const [templates, setTemplates] = useState<DlpInspectTemplate[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [copiedIam, setCopiedIam] = useState(false);
  const [copiedOrgPolicy, setCopiedOrgPolicy] = useState(false);

  // Bind-to-Model-Armor state
  const [bindTargetBySdp, setBindTargetBySdp] = useState<Record<string, string>>({});
  const [busySdpName, setBusySdpName] = useState<string | null>(null);
  const [pendingDeleteSdpName, setPendingDeleteSdpName] = useState<string | null>(null);

  // Create / Import mode
  const [editorMode, setEditorMode] = useState<'create' | 'import_project' | 'import_json'>('create');
  const [newTemplateId, setNewTemplateId] = useState('enterprise-pii-policy');
  const [newDisplayName, setNewDisplayName] = useState('Enterprise PII & Secrets Policy');
  const [newDescription, setNewDescription] = useState(
    'Custom Sensitive Data Protection inspect template for Model Armor screening.',
  );
  const [minLikelihood, setMinLikelihood] = useState<'POSSIBLE' | 'LIKELY' | 'VERY_LIKELY'>('LIKELY');
  const [selectedInfoTypes, setSelectedInfoTypes] = useState<string[]>([
    'US_SOCIAL_SECURITY_NUMBER',
    'CREDIT_CARD_NUMBER',
    'GCP_API_KEY',
  ]);
  const [customRegexName, setCustomRegexName] = useState('');
  const [customRegexPattern, setCustomRegexPattern] = useState('');
  const [customDictName, setCustomDictName] = useState('');
  const [customDictWords, setCustomDictWords] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Import from another internal GCP project
  const [sourceProjectId, setSourceProjectId] = useState('');
  const [sourceLocation, setSourceLocation] = useState('us');
  const [sourceTemplates, setSourceTemplates] = useState<DlpInspectTemplate[]>([]);
  const [isLoadingSource, setIsLoadingSource] = useState(false);
  const [sourceError, setSourceError] = useState<string | null>(null);

  // Import from JSON
  const [importJsonText, setImportJsonText] = useState('');

  const persistHostProject = (val: string) => {
    setHostProjectId(val);
    try {
      sessionStorage.setItem(storageKey, val);
    } catch {
      // ignore storage errors
    }
  };

  const loadTemplates = useCallback(async () => {
    const cleanHost = hostProjectId.trim();
    if (!cleanHost) {
      setTemplates([]);
      setListError(null);
      return;
    }
    setIsLoading(true);
    setListError(null);
    try {
      const res = await api.listDlpInspectTemplates(cleanHost, location);
      setTemplates(res.inspectTemplates || []);
    } catch (err: unknown) {
      setTemplates([]);
      setListError(toErrorMessage(err, `Failed to list SDP Inspect Templates in ${cleanHost} (${location}).`));
    } finally {
      setIsLoading(false);
    }
  }, [hostProjectId, location]);

  useEffect(() => {
    if (hostProjectId.trim()) {
      void loadTemplates();
    }
  }, [hostProjectId, location, loadTemplates]);

  const toggleInfoType = (id: string) => {
    setSelectedInfoTypes((prev) => (prev.includes(id) ? prev.filter((t) => t !== id) : [...prev, id]));
  };

  const handleCreateTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanHost = hostProjectId.trim();
    if (!cleanHost) {
      setActionMessage({ type: 'error', text: 'Enter a DLP Host GCP Project ID first.' });
      return;
    }

    const customInfoTypes: DlpCustomInfoType[] = [];
    if (customRegexName.trim() && customRegexPattern.trim()) {
      customInfoTypes.push({
        infoType: { name: customRegexName.trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_') },
        likelihood: minLikelihood,
        regex: { pattern: customRegexPattern.trim() },
      });
    }
    if (customDictName.trim() && customDictWords.trim()) {
      const words = customDictWords
        .split(/[,\n]/)
        .map((w) => w.trim())
        .filter(Boolean);
      if (words.length > 0) {
        customInfoTypes.push({
          infoType: { name: customDictName.trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_') },
          likelihood: minLikelihood,
          dictionary: { wordList: { words } },
        });
      }
    }

    if (selectedInfoTypes.length === 0 && customInfoTypes.length === 0) {
      setActionMessage({ type: 'error', text: 'Select at least one built-in infoType or add a custom detector.' });
      return;
    }

    setIsSubmitting(true);
    setActionMessage(null);
    try {
      const created = await api.createDlpInspectTemplate(cleanHost, location, newTemplateId.trim(), {
        displayName: newDisplayName.trim() || newTemplateId.trim(),
        description: newDescription.trim() || undefined,
        inspectConfig: {
          infoTypes: selectedInfoTypes.map((name) => ({ name })),
          ...(customInfoTypes.length > 0 ? { customInfoTypes } : {}),
          minLikelihood,
          includeQuote: false,
        },
      });
      setActionMessage({
        type: 'success',
        text: `Created SDP Inspect Template: ${created.name || newTemplateId.trim()}`,
      });
      await loadTemplates();
    } catch (err: unknown) {
      setActionMessage({ type: 'error', text: toErrorMessage(err, 'Failed to create SDP Inspect Template.') });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleLoadSourceProject = async () => {
    const cleanSource = sourceProjectId.trim();
    if (!cleanSource) {
      setSourceError('Enter a source GCP Project ID to scan.');
      return;
    }
    setIsLoadingSource(true);
    setSourceError(null);
    try {
      const res = await api.listDlpInspectTemplates(cleanSource, sourceLocation);
      setSourceTemplates(res.inspectTemplates || []);
    } catch (err: unknown) {
      setSourceTemplates([]);
      setSourceError(toErrorMessage(err, `Failed to list templates in ${cleanSource} (${sourceLocation}).`));
    } finally {
      setIsLoadingSource(false);
    }
  };

  const handleImportFromSource = async (src: DlpInspectTemplate) => {
    const cleanHost = hostProjectId.trim();
    if (!cleanHost) {
      setActionMessage({ type: 'error', text: 'Set your target DLP Host Project ID above before importing.' });
      return;
    }
    const baseId = (src.name || 'imported-sdp').split('/').pop() || 'imported-sdp';
    const importedId = `${baseId}-imported`;
    setIsSubmitting(true);
    setActionMessage(null);
    try {
      const created = await api.createDlpInspectTemplate(cleanHost, location, importedId, {
        displayName: src.displayName || importedId,
        description: src.description,
        inspectConfig: src.inspectConfig,
      });
      setActionMessage({
        type: 'success',
        text: `Imported "${src.displayName || baseId}" into ${cleanHost} (${location}) as ${created.name?.split('/').pop() || importedId}.`,
      });
      await loadTemplates();
    } catch (err: unknown) {
      setActionMessage({ type: 'error', text: toErrorMessage(err, 'Failed to import SDP Inspect Template.') });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleImportFromJson = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanHost = hostProjectId.trim();
    if (!cleanHost) {
      setActionMessage({ type: 'error', text: 'Set your target DLP Host Project ID above before importing.' });
      return;
    }
    let parsed: DlpInspectTemplate;
    try {
      const raw = JSON.parse(importJsonText) as Record<string, unknown>;
      parsed = (raw.inspectTemplate as DlpInspectTemplate) || (raw as DlpInspectTemplate);
      if (!parsed.inspectConfig) {
        setActionMessage({
          type: 'error',
          text: 'JSON must include an "inspectConfig" object (from a Cloud DLP InspectTemplate export).',
        });
        return;
      }
    } catch (parseErr: unknown) {
      setActionMessage({
        type: 'error',
        text: `Invalid JSON: ${parseErr instanceof Error ? parseErr.message : String(parseErr)}`,
      });
      return;
    }

    setIsSubmitting(true);
    setActionMessage(null);
    try {
      const created = await api.createDlpInspectTemplate(cleanHost, location, newTemplateId.trim(), {
        displayName: parsed.displayName || newDisplayName.trim() || newTemplateId.trim(),
        description: parsed.description,
        inspectConfig: parsed.inspectConfig,
      });
      setActionMessage({
        type: 'success',
        text: `Imported JSON template as ${created.name || newTemplateId.trim()}.`,
      });
      await loadTemplates();
    } catch (err: unknown) {
      setActionMessage({ type: 'error', text: toErrorMessage(err, 'Failed to import SDP template JSON.') });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleBindToModelArmor = async (sdpTemplateName: string) => {
    const targetMaName =
      bindTargetBySdp[sdpTemplateName] || modelArmorTemplates[0]?.name || '';
    const maTemplate = modelArmorTemplates.find((t) => t.name === targetMaName);
    if (!maTemplate?.name) {
      setActionMessage({ type: 'error', text: 'Select a target Model Armor template to bind to.' });
      return;
    }
    const maProject = projectId || projectNumber;
    setBusySdpName(sdpTemplateName);
    setActionMessage(null);
    try {
      const existingDeidentify = maTemplate.filterConfig?.sdpSettings?.advancedConfig?.deidentifyTemplate;
      const nextFilterConfig = {
        ...maTemplate.filterConfig,
        sdpSettings: {
          advancedConfig: {
            inspectTemplate: sdpTemplateName,
            ...(existingDeidentify ? { deidentifyTemplate: existingDeidentify } : {}),
          },
        },
      };
      await api.updateModelArmorTemplate(
        maProject,
        maTemplate.name,
        {
          filterConfig: nextFilterConfig,
          templateMetadata: {
            ...maTemplate.templateMetadata,
            dataResidencyCompliant: true,
          },
        },
        ['filterConfig.sdpSettings', 'templateMetadata.dataResidencyCompliant'],
      );
      setActionMessage({
        type: 'success',
        text: `Bound ${sdpTemplateName.split('/').pop()} to Model Armor template "${maTemplate.name.split('/').pop()}".`,
      });
      onModelArmorUpdated();
    } catch (err: unknown) {
      setActionMessage({
        type: 'error',
        text: toErrorMessage(err, 'Failed to bind SDP Inspect Template to Model Armor template.'),
      });
    } finally {
      setBusySdpName(null);
    }
  };

  const getBoundModelArmorTemplates = useCallback(
    (sdpTemplateName: string): string[] =>
      modelArmorTemplates
        .filter((ma) => {
          const adv = ma.filterConfig?.sdpSettings?.advancedConfig;
          return adv?.inspectTemplate === sdpTemplateName || adv?.deidentifyTemplate === sdpTemplateName;
        })
        .map((ma) => (ma.name || '').split('/').pop() || ma.name || 'unknown'),
    [modelArmorTemplates],
  );

  const handleDeleteSdp = async (sdpTemplateName: string) => {
    const cleanHost = hostProjectId.trim();
    if (!cleanHost) return;
    const boundTo = getBoundModelArmorTemplates(sdpTemplateName);
    if (boundTo.length > 0) {
      setActionMessage({
        type: 'error',
        text: `Cannot delete "${sdpTemplateName.split('/').pop()}": actively bound to Model Armor template(s): ${boundTo.join(', ')}. Unbind it first to prevent FAIL_CLOSED chat outages.`,
      });
      setPendingDeleteSdpName(null);
      return;
    }
    setBusySdpName(sdpTemplateName);
    setActionMessage(null);
    try {
      await api.deleteDlpInspectTemplate(cleanHost, sdpTemplateName);
      setActionMessage({
        type: 'success',
        text: `Deleted SDP Inspect Template "${sdpTemplateName.split('/').pop()}".`,
      });
      setPendingDeleteSdpName(null);
      await loadTemplates();
    } catch (err: unknown) {
      setActionMessage({ type: 'error', text: toErrorMessage(err, 'Failed to delete SDP Inspect Template.') });
    } finally {
      setBusySdpName(null);
    }
  };

  const cleanHostProject = hostProjectId.trim();
  const isValidHostProjectId = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(cleanHostProject);
  const isValidProjectNumber = /^\d+$/.test((projectNumber || '').trim());
  const isCrossProject =
    Boolean(cleanHostProject) &&
    cleanHostProject !== projectId &&
    cleanHostProject !== projectNumber;
  const maServiceAgent = isValidProjectNumber
    ? `service-${projectNumber.trim()}@gcp-sa-modelarmor.iam.gserviceaccount.com`
    : 'service-<PROJECT_NUMBER>@gcp-sa-modelarmor.iam.gserviceaccount.com';
  const crossProjectIamCmd = isValidHostProjectId
    ? `gcloud projects add-iam-policy-binding '${cleanHostProject}' \\\n  --member='serviceAccount:${maServiceAgent}' \\\n  --role='roles/dlp.reader'\n\ngcloud projects add-iam-policy-binding '${cleanHostProject}' \\\n  --member='serviceAccount:${maServiceAgent}' \\\n  --role='roles/dlp.user'`
    : '';
  const crossProjectOrgPolicyCmd =
    isValidHostProjectId && isValidProjectNumber
      ? `# Run as Org Policy Admin (roles/orgpolicy.policyAdmin) on ONLY the DLP host project.\ngcloud org-policies describe iam.managed.allowedPolicyMembers \\\n  --project='${cleanHostProject}' --effective --format=json \\\n| python3 -c '\nimport sys, json\np = json.load(sys.stdin)\nsa = "serviceAccount:${maServiceAgent}"\nsubjects = p["spec"]["rules"][0]["parameters"].setdefault("allowedMemberSubjects", [])\nif sa not in subjects:\n    subjects.append(sa)\nprint(json.dumps(p, indent=2))\n' > /tmp/allowed-policy-members.json\n\ngcloud org-policies set-policy /tmp/allowed-policy-members.json`
      : '';

  return (
    <div data-testid="sdp-templates-tab" className="space-y-6 animate-fade-in-up">
      <div
        data-testid="sdp-templates-wip-banner"
        className="px-4 py-2.5 rounded-xl bg-amber-950/35 border border-amber-700/60 text-xs text-amber-200 flex items-center gap-2"
      >
        <span className="px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider bg-amber-900/70 text-amber-200 border border-amber-700/70 shrink-0">
          WIP
        </span>
        <span>
          <strong>Work in Progress:</strong> Custom SDP Inspect Template authoring and cross-project binding are still
          being validated end-to-end for Gemini Agent SaaS.
        </span>
      </div>

      {/* Host Project Selector & GHP Explanation */}
      <div className="bg-gray-800 rounded-xl border border-gray-700 p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div className="space-y-1 max-w-2xl">
            <h3 className="text-lg font-bold text-white">Custom Sensitive Data Protection (SDP) Templates</h3>
            <p className="text-xs text-gray-400">
              Create, import, and manage Cloud DLP Inspect Templates (<code className="text-teal-300">dlp.googleapis.com/v2</code>)
              with custom infoTypes, regex patterns, and wordlists, then bind them to your Model Armor templates.
            </p>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <div>
              <label htmlFor="sdp-host-project" className="block text-[11px] font-semibold text-gray-300 mb-1">
                DLP Host GCP Project ID
              </label>
              <input
                id="sdp-host-project"
                type="text"
                value={hostProjectId}
                onChange={(e) => persistHostProject(e.target.value)}
                placeholder={isGeminiAgentSaas ? 'your-internal-gcp-project' : projectId}
                className="w-60 bg-gray-900 border border-gray-600 rounded-lg px-3 py-1.5 text-xs text-white font-mono focus:outline-none focus:border-teal-500"
              />
            </div>
            <div>
              <label htmlFor="sdp-location" className="block text-[11px] font-semibold text-gray-300 mb-1">
                Location
              </label>
              <select
                id="sdp-location"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                className="bg-gray-900 border border-gray-600 rounded-lg px-2.5 py-1.5 text-xs text-white font-mono focus:outline-none focus:border-teal-500"
              >
                {SDP_LOCATIONS.map((loc) => (
                  <option key={loc} value={loc}>
                    {loc}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              onClick={() => void loadTemplates()}
              disabled={isLoading || !hostProjectId.trim()}
              className="px-3.5 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-500 text-xs font-bold text-white disabled:opacity-50"
            >
              {isLoading ? 'Loading...' : 'Load Templates'}
            </button>
          </div>
        </div>

        {isGeminiAgentSaas && (
          <div className="p-3.5 rounded-lg bg-amber-950/30 border border-amber-700/60 text-xs text-amber-100 space-y-1">
            <div className="font-bold text-amber-300">GA SaaS (GHP) Cross-Project SDP Hosting</div>
            <p className="text-amber-200/90">
              Google Hosted Projects (<code className="text-amber-100">{projectId}</code>) restrict direct{' '}
              <code className="text-amber-100">dlp.inspectTemplates.*</code> writes. Enter one of your own customer-hosted
              GCP projects above (where you have <code className="text-amber-100">roles/dlp.admin</code>), then bind any
              template directly into your GA SaaS Model Armor policy.
            </p>
          </div>
        )}

        {isCrossProject && (
          <div className="p-3.5 rounded-lg bg-gray-900/80 border border-teal-800/60 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-teal-300">
                Required Cross-Project IAM Grant (so Model Armor on {projectId} can read templates in {cleanHostProject})
              </span>
              {crossProjectIamCmd && (
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(crossProjectIamCmd);
                    setCopiedIam(true);
                    setTimeout(() => setCopiedIam(false), 2000);
                  }}
                  className="px-2.5 py-1 rounded bg-gray-800 hover:bg-gray-700 text-[11px] font-semibold text-gray-200 border border-gray-700"
                >
                  {copiedIam ? 'Copied!' : 'Copy gcloud command'}
                </button>
              )}
            </div>
            {crossProjectIamCmd ? (
              <>
                <pre className="text-[11px] font-mono text-gray-300 bg-gray-950 p-2.5 rounded border border-gray-800 overflow-x-auto">
                  {crossProjectIamCmd}
                </pre>
                {crossProjectOrgPolicyCmd && (
                  <details className="rounded-lg bg-amber-950/25 border border-amber-800/50 p-2.5">
                    <summary className="cursor-pointer text-[11px] font-semibold text-amber-200 select-none">
                      Enterprise Org Policy Prerequisite: Hit{' '}
                      <code className="text-amber-100">constraints/iam.managed.allowedPolicyMembers</code> (Domain Restricted Sharing)?
                    </summary>
                    <div className="mt-2 space-y-2 text-[11px] text-amber-100/90">
                      <p>
                        Because Gemini Agent SaaS runs in a Google-Hosted Project (GHP) outside your GCP organization,
                        orgs enforcing <code className="text-amber-100">constraints/iam.managed.allowedPolicyMembers</code>{' '}
                        block cross-org IAM grants by default. Have your Org Policy Admin allowlist{' '}
                        <strong>only this single service agent</strong> on{' '}
                        <code className="text-amber-100">projects/{cleanHostProject}</code> (not org-wide), then re-run
                        the <code className="text-amber-100">roles/dlp.reader</code> command above:
                      </p>
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard.writeText(crossProjectOrgPolicyCmd);
                            setCopiedOrgPolicy(true);
                            setTimeout(() => setCopiedOrgPolicy(false), 2000);
                          }}
                          className="px-2 py-1 rounded bg-gray-800 hover:bg-gray-700 text-[10px] font-semibold text-gray-200 border border-gray-700"
                        >
                          {copiedOrgPolicy ? 'Copied!' : 'Copy Org Policy steps'}
                        </button>
                      </div>
                      <pre className="text-[11px] font-mono text-gray-300 bg-gray-950 p-2.5 rounded border border-gray-800 overflow-x-auto">
                        {crossProjectOrgPolicyCmd}
                      </pre>
                    </div>
                  </details>
                )}
              </>
            ) : (
              <div className="text-[11px] text-amber-300">
                Enter a valid GCP Project ID (6–30 lowercase letters, digits, and hyphens) to generate the copyable{' '}
                <code>gcloud</code> IAM command.
              </div>
            )}
          </div>
        )}
      </div>

      {actionMessage && (
        <div
          className={`p-3.5 rounded-lg border text-xs ${
            actionMessage.type === 'success'
              ? 'bg-emerald-950/30 border-emerald-700/60 text-emerald-200'
              : 'bg-red-950/30 border-red-800/60 text-red-300'
          }`}
        >
          {actionMessage.text}
        </div>
      )}

      {/* Existing SDP Inspect Templates */}
      <div className="bg-gray-800 rounded-xl border border-gray-700 p-5 space-y-4">
        <div className="flex items-center justify-between border-b border-gray-700 pb-3">
          <h4 className="text-sm font-bold text-white">
            Inspect Templates in{' '}
            <span className="font-mono text-teal-300">{hostProjectId.trim() || '(select host project)'}</span> (
            {location})
          </h4>
          <span className="text-xs text-gray-400">{templates.length} template{templates.length === 1 ? '' : 's'}</span>
        </div>

        {listError && (
          <div className="p-3 rounded-lg bg-red-950/30 border border-red-800/60 text-xs text-red-300">{listError}</div>
        )}

        {isLoading ? (
          <div className="flex justify-center p-10">
            <Spinner />
          </div>
        ) : !hostProjectId.trim() ? (
          <div className="text-center p-8 text-xs text-gray-400 bg-gray-900/40 rounded-lg border border-gray-800">
            Enter a DLP Host GCP Project ID above and click <strong>Load Templates</strong> to view or create custom SDP
            Inspect Templates.
          </div>
        ) : templates.length === 0 ? (
          <div className="text-center p-8 text-xs text-gray-400 bg-gray-900/40 rounded-lg border border-gray-800">
            No Cloud DLP Inspect Templates found in <code className="text-gray-300">{hostProjectId}</code> ({location}).
            Create or import one below.
          </div>
        ) : (
          <div className="space-y-3">
            {templates.map((tpl) => {
              const tplName = tpl.name || '';
              const tplId = tplName.split('/').pop() || tplName;
              const infoTypes = tpl.inspectConfig?.infoTypes || [];
              const customTypes = tpl.inspectConfig?.customInfoTypes || [];
              const isBusy = busySdpName === tplName;
              const selectedMa = bindTargetBySdp[tplName] || modelArmorTemplates[0]?.name || '';

              return (
                <div
                  key={tplName}
                  className="p-4 rounded-xl bg-gray-900/70 border border-gray-700/80 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                >
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-white">{tpl.displayName || tplId}</span>
                      <span className="text-[11px] font-mono text-gray-400">{tplId}</span>
                      {tpl.inspectConfig?.minLikelihood && (
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-gray-800 text-gray-300 border border-gray-700">
                          ≥ {tpl.inspectConfig.minLikelihood}
                        </span>
                      )}
                    </div>
                    {tpl.description && <p className="text-xs text-gray-400">{tpl.description}</p>}
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {infoTypes.slice(0, 8).map((it) => (
                        <span
                          key={it.name}
                          className="px-2 py-0.5 rounded text-[10px] font-mono bg-teal-950/60 text-teal-200 border border-teal-800/60"
                        >
                          {it.name}
                        </span>
                      ))}
                      {infoTypes.length > 8 && (
                        <span className="text-[10px] text-gray-400">+{infoTypes.length - 8} more</span>
                      )}
                      {customTypes.map((ct) => (
                        <span
                          key={ct.infoType.name}
                          className="px-2 py-0.5 rounded text-[10px] font-mono bg-indigo-950/60 text-indigo-200 border border-indigo-800/60"
                        >
                          Custom: {ct.infoType.name}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {modelArmorTemplates.length > 0 && (
                      <>
                        <select
                          aria-label={`Target Model Armor template for ${tplId}`}
                          value={selectedMa}
                          onChange={(e) =>
                            setBindTargetBySdp((prev) => ({ ...prev, [tplName]: e.target.value }))
                          }
                          className="bg-gray-800 border border-gray-600 rounded-md px-2 py-1 text-xs text-white max-w-[190px]"
                        >
                          {modelArmorTemplates.map((ma) => {
                            const maName = ma.name || '';
                            return (
                              <option key={maName} value={maName}>
                                {maName.split('/').pop()}
                              </option>
                            );
                          })}
                        </select>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleBindToModelArmor(tplName)}
                          className="px-3 py-1 rounded-md bg-blue-600 hover:bg-blue-500 text-xs font-bold text-white disabled:opacity-50"
                        >
                          {isBusy ? 'Binding...' : 'Bind to Model Armor'}
                        </button>
                      </>
                    )}
                    {(() => {
                      const boundTo = getBoundModelArmorTemplates(tplName);
                      const isBound = boundTo.length > 0;
                      return (
                        <button
                          type="button"
                          disabled={isBusy || isBound}
                          onClick={() => setPendingDeleteSdpName(tplName)}
                          title={
                            isBound
                              ? `Cannot delete while bound to Model Armor template(s): ${boundTo.join(', ')}`
                              : `Delete ${tplId}`
                          }
                          className="px-2.5 py-1 rounded-md bg-red-950/60 hover:bg-red-800/80 text-xs font-semibold text-red-200 border border-red-800/70 disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                          {isBound ? `Bound (${boundTo.length})` : 'Delete'}
                        </button>
                      );
                    })()}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Create or Import Custom SDP Inspect Template */}
      <div className="bg-gray-800 rounded-xl border border-gray-700 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-700 pb-3">
          <h4 className="text-sm font-bold text-white">Create or Import SDP Inspect Template</h4>
          <div className="inline-flex bg-gray-900 p-1 rounded-lg border border-gray-700">
            <button
              type="button"
              onClick={() => setEditorMode('create')}
              className={`px-3 py-1 rounded text-xs font-semibold ${
                editorMode === 'create' ? 'bg-teal-600 text-white' : 'text-gray-400 hover:text-white'
              }`}
            >
              Build Custom Policy
            </button>
            <button
              type="button"
              onClick={() => setEditorMode('import_project')}
              className={`px-3 py-1 rounded text-xs font-semibold ${
                editorMode === 'import_project' ? 'bg-teal-600 text-white' : 'text-gray-400 hover:text-white'
              }`}
            >
              Import from Internal Project
            </button>
            <button
              type="button"
              onClick={() => setEditorMode('import_json')}
              className={`px-3 py-1 rounded text-xs font-semibold ${
                editorMode === 'import_json' ? 'bg-teal-600 text-white' : 'text-gray-400 hover:text-white'
              }`}
            >
              Import JSON
            </button>
          </div>
        </div>

        {editorMode === 'create' ? (
          <form onSubmit={handleCreateTemplate} className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label htmlFor="new-sdp-id" className="block text-xs font-semibold text-gray-300 mb-1">
                  Template ID
                </label>
                <input
                  id="new-sdp-id"
                  type="text"
                  value={newTemplateId}
                  onChange={(e) => setNewTemplateId(e.target.value)}
                  className="w-full bg-gray-900 border border-gray-600 rounded-md px-3 py-2 text-xs text-white font-mono"
                  required
                />
              </div>
              <div>
                <label htmlFor="new-sdp-name" className="block text-xs font-semibold text-gray-300 mb-1">
                  Display Name
                </label>
                <input
                  id="new-sdp-name"
                  type="text"
                  value={newDisplayName}
                  onChange={(e) => setNewDisplayName(e.target.value)}
                  className="w-full bg-gray-900 border border-gray-600 rounded-md px-3 py-2 text-xs text-white"
                />
              </div>
              <div>
                <label htmlFor="new-sdp-likelihood" className="block text-xs font-semibold text-gray-300 mb-1">
                  Minimum Likelihood
                </label>
                <select
                  id="new-sdp-likelihood"
                  value={minLikelihood}
                  onChange={(e) => setMinLikelihood(e.target.value as 'POSSIBLE' | 'LIKELY' | 'VERY_LIKELY')}
                  className="w-full bg-gray-900 border border-gray-600 rounded-md px-3 py-2 text-xs text-white"
                >
                  <option value="POSSIBLE">POSSIBLE (Broadest)</option>
                  <option value="LIKELY">LIKELY (Recommended)</option>
                  <option value="VERY_LIKELY">VERY_LIKELY (Strictest)</option>
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="new-sdp-desc" className="block text-xs font-semibold text-gray-300 mb-1">
                Description
              </label>
              <input
                id="new-sdp-desc"
                type="text"
                value={newDescription}
                onChange={(e) => setNewDescription(e.target.value)}
                className="w-full bg-gray-900 border border-gray-600 rounded-md px-3 py-2 text-xs text-white"
              />
            </div>

            <div className="space-y-2">
              <div className="text-xs font-semibold text-gray-300">Built-in Cloud DLP InfoTypes</div>
              <div className="flex flex-wrap gap-2">
                {BUILTIN_INFO_TYPES.map((it) => {
                  const active = selectedInfoTypes.includes(it.id);
                  return (
                    <button
                      key={it.id}
                      type="button"
                      onClick={() => toggleInfoType(it.id)}
                      className={`px-2.5 py-1 rounded-md text-xs font-semibold border transition-colors ${
                        active
                          ? 'bg-teal-600/30 text-teal-100 border-teal-500'
                          : 'bg-gray-900 text-gray-400 border-gray-700 hover:text-white'
                      }`}
                    >
                      {active ? '✓ ' : '+ '}
                      {it.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-gray-700/70">
              <div className="space-y-2">
                <div className="text-xs font-semibold text-indigo-300">Optional Custom Regex Detector</div>
                <input
                  type="text"
                  value={customRegexName}
                  onChange={(e) => setCustomRegexName(e.target.value)}
                  placeholder="Detector name (e.g. INTERNAL_PROJECT_CODE)"
                  className="w-full bg-gray-900 border border-gray-600 rounded-md px-3 py-1.5 text-xs text-white font-mono"
                />
                <input
                  type="text"
                  value={customRegexPattern}
                  onChange={(e) => setCustomRegexPattern(e.target.value)}
                  placeholder="Regex pattern (e.g. PROJ-[0-9]{6})"
                  className="w-full bg-gray-900 border border-gray-600 rounded-md px-3 py-1.5 text-xs text-white font-mono"
                />
              </div>
              <div className="space-y-2">
                <div className="text-xs font-semibold text-indigo-300">Optional Custom Keyword Dictionary</div>
                <input
                  type="text"
                  value={customDictName}
                  onChange={(e) => setCustomDictName(e.target.value)}
                  placeholder="Detector name (e.g. CONFIDENTIAL_CODENAMES)"
                  className="w-full bg-gray-900 border border-gray-600 rounded-md px-3 py-1.5 text-xs text-white font-mono"
                />
                <input
                  type="text"
                  value={customDictWords}
                  onChange={(e) => setCustomDictWords(e.target.value)}
                  placeholder="Comma-separated keywords (e.g. Project Phoenix, Project Titan)"
                  className="w-full bg-gray-900 border border-gray-600 rounded-md px-3 py-1.5 text-xs text-white"
                />
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={isSubmitting || !hostProjectId.trim()}
                className="px-4 py-2 rounded-lg bg-teal-600 hover:bg-teal-500 text-xs font-bold text-white disabled:opacity-50"
              >
                {isSubmitting ? 'Creating...' : 'Create SDP Inspect Template'}
              </button>
            </div>
          </form>
        ) : editorMode === 'import_project' ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-end gap-2">
              <div className="flex-1 min-w-[220px]">
                <label htmlFor="sdp-import-source-project" className="block text-xs font-semibold text-gray-300 mb-1">
                  Source Internal GCP Project ID
                </label>
                <input
                  id="sdp-import-source-project"
                  type="text"
                  value={sourceProjectId}
                  onChange={(e) => setSourceProjectId(e.target.value)}
                  placeholder="my-existing-internal-project"
                  className="w-full bg-gray-900 border border-gray-600 rounded-md px-3 py-2 text-xs text-white font-mono"
                />
              </div>
              <div>
                <label htmlFor="sdp-import-source-loc" className="block text-xs font-semibold text-gray-300 mb-1">
                  Source Location
                </label>
                <select
                  id="sdp-import-source-loc"
                  value={sourceLocation}
                  onChange={(e) => setSourceLocation(e.target.value)}
                  className="bg-gray-900 border border-gray-600 rounded-md px-3 py-2 text-xs text-white font-mono"
                >
                  {SDP_LOCATIONS.map((loc) => (
                    <option key={loc} value={loc}>
                      {loc}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                onClick={() => void handleLoadSourceProject()}
                disabled={isLoadingSource}
                className="px-4 py-2 rounded-md bg-blue-600 hover:bg-blue-500 text-xs font-bold text-white disabled:opacity-50"
              >
                {isLoadingSource ? 'Scanning...' : 'Discover Templates'}
              </button>
            </div>

            {sourceError && (
              <div className="p-3 rounded-lg bg-red-950/30 border border-red-800/60 text-xs text-red-300">
                {sourceError}
              </div>
            )}

            {sourceTemplates.length > 0 && (
              <div className="space-y-2">
                {sourceTemplates.map((src) => {
                  const srcName = src.name || '';
                  return (
                    <div
                      key={srcName}
                      className="p-3 rounded-lg bg-gray-900/70 border border-gray-700 flex flex-wrap items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-white">
                          {src.displayName || srcName.split('/').pop()}
                        </div>
                        <div className="text-[11px] font-mono text-gray-400 truncate">{srcName}</div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {modelArmorTemplates.length > 0 && (
                          <button
                            type="button"
                            disabled={busySdpName === srcName}
                            onClick={() => void handleBindToModelArmor(srcName)}
                            className="px-3 py-1 rounded bg-blue-600 hover:bg-blue-500 text-xs font-bold text-white disabled:opacity-50"
                            title="Bind directly to your Model Armor template without cloning"
                          >
                            Bind Directly
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isSubmitting || !hostProjectId.trim()}
                          onClick={() => void handleImportFromSource(src)}
                          className="px-3 py-1 rounded bg-teal-600 hover:bg-teal-500 text-xs font-bold text-white disabled:opacity-50"
                        >
                          Clone into {hostProjectId.trim() || 'Host Project'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          <form onSubmit={handleImportFromJson} className="space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label htmlFor="import-json-id" className="block text-xs font-semibold text-gray-300 mb-1">
                  Target Template ID
                </label>
                <input
                  id="import-json-id"
                  type="text"
                  value={newTemplateId}
                  onChange={(e) => setNewTemplateId(e.target.value)}
                  className="w-full bg-gray-900 border border-gray-600 rounded-md px-3 py-2 text-xs text-white font-mono"
                  required
                />
              </div>
              <div>
                <label htmlFor="import-json-name" className="block text-xs font-semibold text-gray-300 mb-1">
                  Display Name (Fallback)
                </label>
                <input
                  id="import-json-name"
                  type="text"
                  value={newDisplayName}
                  onChange={(e) => setNewDisplayName(e.target.value)}
                  className="w-full bg-gray-900 border border-gray-600 rounded-md px-3 py-2 text-xs text-white"
                />
              </div>
            </div>
            <div>
              <label htmlFor="import-json-body" className="block text-xs font-semibold text-gray-300 mb-1">
                Cloud DLP InspectTemplate JSON
              </label>
              <textarea
                id="import-json-body"
                rows={7}
                value={importJsonText}
                onChange={(e) => setImportJsonText(e.target.value)}
                placeholder={'{\n  "displayName": "Corp PII",\n  "inspectConfig": {\n    "infoTypes": [{"name": "US_SOCIAL_SECURITY_NUMBER"}],\n    "minLikelihood": "LIKELY"\n  }\n}'}
                className="w-full bg-gray-900 border border-gray-600 rounded-md px-3 py-2 text-xs font-mono text-white"
                required
              />
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={isSubmitting || !hostProjectId.trim()}
                className="px-4 py-2 rounded-lg bg-teal-600 hover:bg-teal-500 text-xs font-bold text-white disabled:opacity-50"
              >
                {isSubmitting ? 'Importing...' : 'Import JSON Template'}
              </button>
            </div>
          </form>
        )}
      </div>
      <ConfirmationModal
        isOpen={Boolean(pendingDeleteSdpName)}
        onClose={() => setPendingDeleteSdpName(null)}
        onConfirm={() => {
          if (pendingDeleteSdpName) {
            void handleDeleteSdp(pendingDeleteSdpName);
          }
        }}
        title="Delete SDP Inspect Template?"
        confirmText="Delete Template"
        isConfirming={Boolean(pendingDeleteSdpName && busySdpName === pendingDeleteSdpName)}
      >
        <div className="space-y-2 text-xs">
          <p>
            Permanently delete Cloud DLP Inspect Template{' '}
            <code className="text-white">{pendingDeleteSdpName?.split('/').pop()}</code> from project{' '}
            <code className="text-white">{hostProjectId.trim()}</code>?
          </p>
          <p className="text-amber-300">
            Verify no external or cross-project Model Armor policies reference this template; deleting an actively
            referenced template causes FAIL_CLOSED chat outages.
          </p>
        </div>
      </ConfirmationModal>
    </div>
  );
};

export default SdpTemplatesTab;
