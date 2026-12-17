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

import React, { useState, useRef } from 'react';
import * as api from '../../services/apiService';
import { ModelArmorTemplate } from '../../services/api/modelArmor';
import { toErrorMessage } from '../../utils/errors';
import { useModalA11y } from '../../hooks/useModalA11y';

export interface EditTemplateModalProps {
  template: ModelArmorTemplate;
  projectId: string;
  onClose: () => void;
  onSuccess: (updated: ModelArmorTemplate) => void;
}

type ConfidenceOption = 'OFF' | 'HIGH' | 'MEDIUM_AND_ABOVE' | 'LOW_AND_ABOVE';
type SdpMode = 'DISABLED' | 'BASIC' | 'ADVANCED';

const INSPECT_TEMPLATE_REGEX =
  /^projects\/[^/]+\/(?:locations\/[^/]+\/)?inspectTemplates\/[^/]+$/;
const DEIDENTIFY_TEMPLATE_REGEX =
  /^projects\/[^/]+\/(?:locations\/[^/]+\/)?deidentifyTemplates\/[^/]+$/;

const readRaiConfidence = (
  template: ModelArmorTemplate,
  filterTypes: string[],
): ConfidenceOption => {
  const filters = template.filterConfig?.raiSettings?.raiFilters || [];
  const found = filters.find((f) => f.filterType && filterTypes.includes(f.filterType));
  if (!found?.confidenceLevel) return 'OFF';
  if (
    found.confidenceLevel === 'HIGH' ||
    found.confidenceLevel === 'MEDIUM_AND_ABOVE' ||
    found.confidenceLevel === 'LOW_AND_ABOVE'
  ) {
    return found.confidenceLevel;
  }
  return 'HIGH';
};

export const EditTemplateModal: React.FC<EditTemplateModalProps> = ({
  template,
  projectId,
  onClose,
  onSuccess,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const templateName = template.name || '';
  const templateId = templateName.split('/').pop() || templateName;
  const location = templateName.split('/')[3] || 'global';

  const existingSdp = template.filterConfig?.sdpSettings;
  const initialSdpMode: SdpMode =
    existingSdp?.advancedConfig?.inspectTemplate || existingSdp?.advancedConfig?.deidentifyTemplate
      ? 'ADVANCED'
      : existingSdp?.basicConfig?.filterEnforcement === 'ENABLED'
        ? 'BASIC'
        : 'DISABLED';

  const [enforcementType, setEnforcementType] = useState<'INSPECT_AND_BLOCK' | 'INSPECT_ONLY'>(
    template.templateMetadata?.enforcementType === 'INSPECT_ONLY' ? 'INSPECT_ONLY' : 'INSPECT_AND_BLOCK',
  );
  const [logSanitizeOperations, setLogSanitizeOperations] = useState<boolean>(
    template.templateMetadata?.logSanitizeOperations ?? true,
  );

  // RAI Filters
  const [hateSpeech, setHateSpeech] = useState<ConfidenceOption>(() =>
    readRaiConfidence(template, ['HATE_SPEECH']),
  );
  const [harassment, setHarassment] = useState<ConfidenceOption>(() =>
    readRaiConfidence(template, ['HARASSMENT']),
  );
  const [sexuallyExplicit, setSexuallyExplicit] = useState<ConfidenceOption>(() =>
    readRaiConfidence(template, ['SEXUALLY_EXPLICIT']),
  );
  const [dangerous, setDangerous] = useState<ConfidenceOption>(() =>
    readRaiConfidence(template, ['DANGEROUS', 'DANGEROUS_CONTENT']),
  );

  // PI & Jailbreak, Malicious URIs, CSAM
  const existingPi = template.filterConfig?.piAndJailbreakFilterSettings;
  const [piEnabled, setPiEnabled] = useState<boolean>(existingPi?.filterEnforcement === 'ENABLED');
  const [piConfidence, setPiConfidence] = useState<string>(existingPi?.confidenceLevel || 'HIGH');

  const [maliciousUris, setMaliciousUris] = useState<boolean>(
    template.filterConfig?.maliciousUriFilterSettings?.filterEnforcement === 'ENABLED',
  );

  const existingCsam = template.filterConfig?.csamFilterSettings;
  const [csamEnabled, setCsamEnabled] = useState<boolean>(existingCsam?.filterEnforcement === 'ENABLED');
  const [csamConfidence, setCsamConfidence] = useState<string>(existingCsam?.confidenceLevel || 'HIGH');

  // Sensitive Data Protection (SDP)
  const [sdpMode, setSdpMode] = useState<SdpMode>(initialSdpMode);
  const [sdpInspectTemplate, setSdpInspectTemplate] = useState<string>(
    existingSdp?.advancedConfig?.inspectTemplate || '',
  );
  const [sdpDeidentifyTemplate, setSdpDeidentifyTemplate] = useState<string>(
    existingSdp?.advancedConfig?.deidentifyTemplate || '',
  );

  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useModalA11y({
    isOpen: true,
    onClose,
    containerRef,
    preventClose: isSaving,
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (sdpMode === 'ADVANCED') {
      const cleanInspect = sdpInspectTemplate.trim();
      if (!cleanInspect || !INSPECT_TEMPLATE_REGEX.test(cleanInspect)) {
        setError(
          'Advanced SDP requires a valid Inspect Template path: projects/{project}/locations/{location}/inspectTemplates/{id}',
        );
        return;
      }
      const cleanDeid = sdpDeidentifyTemplate.trim();
      if (cleanDeid && !DEIDENTIFY_TEMPLATE_REGEX.test(cleanDeid)) {
        setError(
          'Invalid De-identify Template path. Expected: projects/{project}/locations/{location}/deidentifyTemplates/{id}',
        );
        return;
      }
    }

    const managedRaiTypes = new Set(['HATE_SPEECH', 'HARASSMENT', 'SEXUALLY_EXPLICIT', 'DANGEROUS', 'DANGEROUS_CONTENT']);
    const preservedExtraRaiFilters = (template.filterConfig?.raiSettings?.raiFilters || []).filter(
      (f) => f?.filterType && !managedRaiTypes.has(f.filterType),
    );
    const raiFilters: Array<{ filterType?: string; confidenceLevel?: string }> = [...preservedExtraRaiFilters];
    if (hateSpeech !== 'OFF') raiFilters.push({ filterType: 'HATE_SPEECH', confidenceLevel: hateSpeech });
    if (harassment !== 'OFF') raiFilters.push({ filterType: 'HARASSMENT', confidenceLevel: harassment });
    if (sexuallyExplicit !== 'OFF')
      raiFilters.push({ filterType: 'SEXUALLY_EXPLICIT', confidenceLevel: sexuallyExplicit });
    if (dangerous !== 'OFF') raiFilters.push({ filterType: 'DANGEROUS', confidenceLevel: dangerous });

    const existingAdv = template.filterConfig?.sdpSettings?.advancedConfig || {};
    const { deidentifyTemplate: _removedDeid, ...preservedAdvancedConfig } = existingAdv;
    void _removedDeid;
    const sdpSettings: NonNullable<ModelArmorTemplate['filterConfig']>['sdpSettings'] =
      sdpMode === 'ADVANCED'
        ? {
            advancedConfig: {
              ...preservedAdvancedConfig,
              inspectTemplate: sdpInspectTemplate.trim(),
              ...(sdpDeidentifyTemplate.trim() ? { deidentifyTemplate: sdpDeidentifyTemplate.trim() } : {}),
            },
          }
        : {
            basicConfig: {
              filterEnforcement: sdpMode === 'BASIC' ? 'ENABLED' : 'DISABLED',
            },
          };

    const nextFilterConfig: ModelArmorTemplate['filterConfig'] = {
      ...template.filterConfig,
      raiSettings: { ...template.filterConfig?.raiSettings, raiFilters },
      sdpSettings,
      piAndJailbreakFilterSettings: {
        ...existingPi,
        filterEnforcement: piEnabled ? 'ENABLED' : 'DISABLED',
        ...(piEnabled ? { confidenceLevel: piConfidence } : {}),
      },
      maliciousUriFilterSettings: {
        ...template.filterConfig?.maliciousUriFilterSettings,
        filterEnforcement: maliciousUris ? 'ENABLED' : 'DISABLED',
      },
      csamFilterSettings: {
        ...existingCsam,
        filterEnforcement: csamEnabled ? 'ENABLED' : 'DISABLED',
        ...(csamEnabled ? { confidenceLevel: csamConfidence } : {}),
      },
    };

    const payload: ModelArmorTemplate = {
      filterConfig: nextFilterConfig,
      templateMetadata: {
        ...template.templateMetadata,
        enforcementType,
        logSanitizeOperations,
        dataResidencyCompliant: true,
      },
    };

    setIsSaving(true);
    try {
      const updated = await api.updateModelArmorTemplate(projectId, templateName, payload, [
        'filterConfig',
        'templateMetadata.enforcementType',
        'templateMetadata.logSanitizeOperations',
        'templateMetadata.dataResidencyCompliant',
      ]);
      onSuccess(updated);
    } catch (err: unknown) {
      setError(toErrorMessage(err, 'Failed to update Model Armor template.'));
    } finally {
      setIsSaving(false);
    }
  };

  const raiControls: Array<{
    id: string;
    label: string;
    value: ConfidenceOption;
    onChange: (v: ConfidenceOption) => void;
  }> = [
    { id: 'edit-rai-hate', label: 'Hate Speech', value: hateSpeech, onChange: setHateSpeech },
    { id: 'edit-rai-harassment', label: 'Harassment', value: harassment, onChange: setHarassment },
    { id: 'edit-rai-sexual', label: 'Sexually Explicit', value: sexuallyExplicit, onChange: setSexuallyExplicit },
    { id: 'edit-rai-dangerous', label: 'Dangerous Content', value: dangerous, onChange: setDangerous },
  ];

  return (
    <div
      className="fixed inset-0 z-50 overflow-y-auto bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="edit-template-modal-title"
      onClick={() => {
        if (!isSaving) onClose();
      }}
    >
      <div
        ref={containerRef}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="bg-gray-800 border border-gray-700 rounded-xl max-w-2xl w-full shadow-2xl overflow-hidden max-h-[90vh] flex flex-col"
      >
        <div className="p-5 border-b border-gray-700 flex justify-between items-center bg-gray-900/60 shrink-0">
          <div>
            <h3 id="edit-template-modal-title" className="text-base font-bold text-white">
              Edit Model Armor Template
            </h3>
            <div className="text-xs font-mono text-gray-400 mt-0.5">
              {templateId} · {location}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="text-gray-400 hover:text-white transition-colors"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-5 overflow-y-auto flex-1">
          {error && (
            <div className="p-3 bg-red-950/30 rounded-lg border border-red-800/70 text-red-300 text-xs">{error}</div>
          )}

          {/* Enforcement & Logging */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 p-4 rounded-lg bg-gray-900/50 border border-gray-700/70">
            <div>
              <label htmlFor="edit-enforcement-type" className="block text-xs font-semibold text-gray-300 mb-1.5">
                Enforcement Mode
              </label>
              <select
                id="edit-enforcement-type"
                value={enforcementType}
                onChange={(e) => setEnforcementType(e.target.value as 'INSPECT_AND_BLOCK' | 'INSPECT_ONLY')}
                className="w-full bg-gray-800 border border-gray-600 rounded-md px-3 py-2 text-xs text-white focus:outline-none focus:border-blue-500"
              >
                <option value="INSPECT_AND_BLOCK">Inspect &amp; Block (Enforce Blocking)</option>
                <option value="INSPECT_ONLY">Inspect Only (Log Only)</option>
              </select>
            </div>
            <div className="flex items-end pb-1.5">
              <label className="flex items-center gap-2 text-xs text-gray-200 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={logSanitizeOperations}
                  onChange={(e) => setLogSanitizeOperations(e.target.checked)}
                  className="rounded bg-gray-800 border-gray-600 text-blue-600 focus:ring-blue-500"
                />
                Log sanitize operations to Cloud Logging
              </label>
            </div>
          </div>

          {/* Core Security Filters */}
          <div className="space-y-3 p-4 rounded-lg bg-gray-900/50 border border-gray-700/70">
            <div className="text-xs font-bold uppercase tracking-wider text-gray-400">Threat &amp; Safety Filters</div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="flex items-center gap-2 text-xs font-semibold text-gray-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={piEnabled}
                  onChange={(e) => setPiEnabled(e.target.checked)}
                  className="rounded bg-gray-800 border-gray-600 text-blue-600 focus:ring-blue-500"
                />
                Prompt Injection &amp; Jailbreak Defense
              </label>
              {piEnabled && (
                <select
                  aria-label="Prompt Injection Confidence Level"
                  value={piConfidence}
                  onChange={(e) =>
                    setPiConfidence(e.target.value as 'HIGH' | 'MEDIUM_AND_ABOVE' | 'LOW_AND_ABOVE')
                  }
                  className="bg-gray-800 border border-gray-600 rounded px-2.5 py-1 text-xs text-white"
                >
                  <option value="HIGH">High confidence only</option>
                  <option value="MEDIUM_AND_ABOVE">Medium &amp; Above</option>
                  <option value="LOW_AND_ABOVE">Low &amp; Above (Strictest)</option>
                </select>
              )}
            </div>

            <div className="flex items-center justify-between gap-3">
              <label className="flex items-center gap-2 text-xs font-semibold text-gray-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={maliciousUris}
                  onChange={(e) => setMaliciousUris(e.target.checked)}
                  className="rounded bg-gray-800 border-gray-600 text-blue-600 focus:ring-blue-500"
                />
                Malicious URI Detection
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="flex items-center gap-2 text-xs font-semibold text-gray-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={csamEnabled}
                  onChange={(e) => setCsamEnabled(e.target.checked)}
                  className="rounded bg-gray-800 border-gray-600 text-blue-600 focus:ring-blue-500"
                />
                CSAM Detection
              </label>
              {csamEnabled && (
                <select
                  aria-label="CSAM Confidence Level"
                  value={csamConfidence}
                  onChange={(e) =>
                    setCsamConfidence(e.target.value as 'HIGH' | 'MEDIUM_AND_ABOVE' | 'LOW_AND_ABOVE')
                  }
                  className="bg-gray-800 border border-gray-600 rounded px-2.5 py-1 text-xs text-white"
                >
                  <option value="HIGH">High</option>
                  <option value="MEDIUM_AND_ABOVE">Medium &amp; Above</option>
                  <option value="LOW_AND_ABOVE">Low &amp; Above</option>
                </select>
              )}
            </div>
          </div>

          {/* Sensitive Data Protection (SDP) Customization */}
          <div className="space-y-3 p-4 rounded-lg bg-teal-950/20 border border-teal-800/50">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-xs font-bold uppercase tracking-wider text-teal-300">
                  Sensitive Data Protection (SDP / DLP)
                </div>
                <p className="text-[11px] text-gray-400 mt-0.5">
                  Choose built-in PII detectors or bind a custom Cloud DLP Inspect Template for tailored infoTypes.
                </p>
              </div>
              <select
                aria-label="SDP Configuration Mode"
                data-testid="edit-sdp-mode-select"
                value={sdpMode}
                onChange={(e) => setSdpMode(e.target.value as SdpMode)}
                className="bg-gray-800 border border-teal-700/70 rounded-md px-2.5 py-1.5 text-xs text-white font-semibold"
              >
                <option value="DISABLED">Disabled</option>
                <option value="BASIC">Basic (Built-in PII Detectors)</option>
                <option value="ADVANCED">Advanced (Custom DLP Inspect Template)</option>
              </select>
            </div>

            {sdpMode === 'ADVANCED' && (
              <div className="space-y-3 pt-1">
                <div>
                  <label htmlFor="edit-sdp-inspect" className="block text-xs font-semibold text-gray-300 mb-1">
                    SDP Inspect Template Resource Name <span className="text-red-400">*</span>
                  </label>
                  <input
                    id="edit-sdp-inspect"
                    type="text"
                    value={sdpInspectTemplate}
                    onChange={(e) => setSdpInspectTemplate(e.target.value)}
                    placeholder={`projects/${projectId}/locations/${location}/inspectTemplates/my-pii-template`}
                    className="w-full bg-gray-900 border border-gray-600 rounded-md px-3 py-2 text-xs text-white font-mono focus:outline-none focus:border-teal-500"
                  />
                  <p className="text-[10px] text-gray-400 mt-1">
                    Can reference a Cloud DLP Inspect Template in this project or another GCP project where the Model
                    Armor service agent has <code className="text-gray-300">roles/dlp.reader</code>.
                  </p>
                </div>
                <div>
                  <label htmlFor="edit-sdp-deidentify" className="block text-xs font-semibold text-gray-300 mb-1">
                    De-identify Template Resource Name <span className="text-gray-500">(Optional)</span>
                  </label>
                  <input
                    id="edit-sdp-deidentify"
                    type="text"
                    value={sdpDeidentifyTemplate}
                    onChange={(e) => setSdpDeidentifyTemplate(e.target.value)}
                    placeholder={`projects/${projectId}/locations/${location}/deidentifyTemplates/my-deid-template`}
                    className="w-full bg-gray-900 border border-gray-600 rounded-md px-3 py-2 text-xs text-white font-mono focus:outline-none focus:border-teal-500"
                  />
                  <p className="text-[10px] text-amber-300/80 mt-1">
                    Note: With Gemini Enterprise / GA SaaS, matching SDP infoTypes under <code>INSPECT_AND_BLOCK</code>{' '}
                    blocks the prompt rather than passing de-identified text back to the model.
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* RAI Filters */}
          <div className="space-y-3 p-4 rounded-lg bg-gray-900/50 border border-gray-700/70">
            <div className="text-xs font-bold uppercase tracking-wider text-gray-400">Responsible AI (RAI) Filters</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {raiControls.map((ctrl) => (
                <div key={ctrl.id} className="flex items-center justify-between gap-2 bg-gray-950/50 p-2.5 rounded border border-gray-800">
                  <label htmlFor={ctrl.id} className="text-xs text-gray-200 font-medium">
                    {ctrl.label}
                  </label>
                  <select
                    id={ctrl.id}
                    value={ctrl.value}
                    onChange={(e) => ctrl.onChange(e.target.value as ConfidenceOption)}
                    className="bg-gray-800 border border-gray-600 rounded px-2 py-1 text-xs text-white"
                  >
                    <option value="OFF">Off</option>
                    <option value="HIGH">High</option>
                    <option value="MEDIUM_AND_ABOVE">Medium &amp; Above</option>
                    <option value="LOW_AND_ABOVE">Low &amp; Above</option>
                  </select>
                </div>
              ))}
            </div>
          </div>

          <div className="pt-3 border-t border-gray-700 flex justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              disabled={isSaving}
              className="px-4 py-2 bg-gray-700 hover:bg-gray-600 text-gray-200 text-xs font-semibold rounded-lg disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold rounded-lg flex items-center gap-1.5 disabled:opacity-50"
            >
              {isSaving && (
                <div className="w-3.5 h-3.5 border-2 border-white/50 border-t-white rounded-full animate-spin" />
              )}
              Save Template Changes
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default EditTemplateModal;
