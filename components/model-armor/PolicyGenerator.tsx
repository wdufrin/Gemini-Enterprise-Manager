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
import * as api from '../../services/apiService';
import { toErrorMessage } from '../../utils/errors';
import {
  EngineArmorState,
  DEFAULT_FAILURE_MODE,
  readArmorConfig,
  ENTERPRISE_EXCLUSION_FORMULA_PRESETS,
  EnterpriseExclusionFormulaPreset,
} from './types';

const CopyIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
    <path d="M8 3a1 1 0 011-1h2a1 1 0 110 2H9a1 1 0 01-1-1z" />
    <path d="M6 3a2 2 0 00-2 2v11a2 2 0 002 2h8a2 2 0 002-2V5a2 2 0 00-2-2 3 3 0 01-3 3H9a3 3 0 01-3-3z" />
  </svg>
);

export interface PolicyGeneratorProps {
  projectId: string;
  engines: EngineArmorState[];
  /** Re-runs the live scan so the user can see the result of an attach. */
  onRefresh: () => void;
  /** True when the active project is a Gemini Agent SaaS (GHP) instance. */
  isGeminiAgentSaas?: boolean;
}

export interface ExclusionRuleDraft {
  id: string;
  filterType: 'PROMPT_INJECTION_AND_JAILBREAK' | 'RESPONSIBLE_AI';
  ruleType: 'DICTIONARY' | 'REGEX';
  matchingScope: 'MATCHING_SCOPE_PARTIAL_MATCH' | 'MATCHING_SCOPE_FULL_MATCH';
  wordsInput: string;
  regexPattern: string;
}

export const STANDALONE_TEMPLATE_LOCATIONS = [
  'global',
  'us',
  'eu',
  'us-central1',
  'europe-west1',
] as const;

export const PolicyGenerator: React.FC<PolicyGeneratorProps> = ({
  projectId,
  engines,
  onRefresh,
  isGeminiAgentSaas = false,
}) => {
  const [policyName, setPolicyName] = useState('my-safety-policy-input');
  const [standaloneLocation, setStandaloneLocation] = useState<string>(isGeminiAgentSaas ? 'us' : 'global');
  const [enforcementType, setEnforcementType] = useState<'INSPECT_AND_BLOCK' | 'INSPECT_ONLY'>('INSPECT_AND_BLOCK');
  const [config, setConfig] = useState({
    pii: true,
    hateSpeech: 'HIGH',
    harassment: 'HIGH',
    sexuallyExplicit: 'HIGH',
    dangerousContent: 'HIGH',
    jailbreak: true,
    maliciousUris: false,
    csam: false,
    csamConfidence: 'HIGH' as 'HIGH' | 'MEDIUM_AND_ABOVE' | 'LOW_AND_ABOVE',
  });
  const [exclusionRules, setExclusionRules] = useState<ExclusionRuleDraft[]>([]);
  const [logSanitizeOperations, setLogSanitizeOperations] = useState(true);
  const [selectedEngineIndex, setSelectedEngineIndex] = useState(-1);
  const [policyType, setPolicyType] = useState<'input' | 'output' | 'both'>(isGeminiAgentSaas ? 'both' : 'input');
  const [failureMode, setFailureMode] = useState(DEFAULT_FAILURE_MODE);
  const [copySuccess, setCopySuccess] = useState('');
  const [copyAttachSuccess, setCopyAttachSuccess] = useState('');

  // Real-action state. `*Result` is only ever set from an API response.
  const [isCreating, setIsCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [createResult, setCreateResult] = useState<string | null>(null);
  const [isAttaching, setIsAttaching] = useState(false);
  const [attachError, setAttachError] = useState<string | null>(null);
  const [attachResult, setAttachResult] = useState<string | null>(null);

  const toggle = (key: 'pii' | 'jailbreak' | 'maliciousUris' | 'csam') =>
    setConfig((prev) => ({ ...prev, [key]: !prev[key] }));

  const toggleRai = (key: 'hateSpeech' | 'harassment' | 'sexuallyExplicit' | 'dangerousContent') => {
    setConfig((prev) => ({
      ...prev,
      [key]: prev[key] === 'OFF' ? 'HIGH' : 'OFF',
    }));
  };

  const changeRaiLevel = (
    key: 'hateSpeech' | 'harassment' | 'sexuallyExplicit' | 'dangerousContent',
    val: string
  ) => {
    setConfig((prev) => ({
      ...prev,
      [key]: val,
    }));
  };

  const addExclusionRule = () => {
    setExclusionRules((prev) => [
      ...prev,
      {
        id: `ex-${Date.now()}-${prev.length}`,
        filterType: 'PROMPT_INJECTION_AND_JAILBREAK',
        ruleType: 'DICTIONARY',
        matchingScope: 'MATCHING_SCOPE_PARTIAL_MATCH',
        wordsInput: 'ignore case when sorting this list, ignore empty rows',
        regexPattern: '',
      },
    ]);
    setLogSanitizeOperations(true);
  };

  const applyExclusionPreset = () => {
    setExclusionRules([
      {
        id: 'ex-preset-pi',
        filterType: 'PROMPT_INJECTION_AND_JAILBREAK',
        ruleType: 'DICTIONARY',
        matchingScope: 'MATCHING_SCOPE_PARTIAL_MATCH',
        wordsInput: 'ignore case when sorting this list, ignore empty rows',
        regexPattern: '',
      },
      {
        id: 'ex-preset-rai',
        filterType: 'RESPONSIBLE_AI',
        ruleType: 'REGEX',
        matchingScope: 'MATCHING_SCOPE_PARTIAL_MATCH',
        wordsInput: '',
        regexPattern: '(?i)kill process [0-9]+',
      },
    ]);
    setLogSanitizeOperations(true);
  };

  const addEnterpriseFormulaPreset = (preset: EnterpriseExclusionFormulaPreset) => {
    setExclusionRules((prev) => [
      ...prev,
      {
        id: `ex-formula-${preset.id}-${Date.now()}`,
        filterType: preset.filterType,
        ruleType: preset.ruleType,
        matchingScope: preset.matchingScope,
        wordsInput: preset.ruleType === 'DICTIONARY' ? preset.patternOrPhrases : '',
        regexPattern: preset.ruleType === 'REGEX' ? preset.patternOrPhrases : '',
      },
    ]);
    setLogSanitizeOperations(true);
  };

  const updateExclusionRule = (id: string, patch: Partial<ExclusionRuleDraft>) => {
    setExclusionRules((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  };

  const removeExclusionRule = (id: string) => {
    setExclusionRules((prev) => prev.filter((r) => r.id !== id));
  };

  const applyPreset = (preset: 'bp_input' | 'bp_output' | 'strict') => {
    if (preset === 'bp_input') {
      setConfig({
        pii: true,
        hateSpeech: 'HIGH',
        harassment: 'HIGH',
        sexuallyExplicit: 'HIGH',
        dangerousContent: 'HIGH',
        jailbreak: true,
        maliciousUris: false,
        csam: false,
        csamConfidence: 'HIGH',
      });
      setPolicyName('my-safety-policy-input');
      setPolicyType('input');
    } else if (preset === 'bp_output') {
      setConfig({
        pii: true,
        hateSpeech: 'HIGH',
        harassment: 'HIGH',
        sexuallyExplicit: 'HIGH',
        dangerousContent: 'HIGH',
        jailbreak: false,
        maliciousUris: true,
        csam: false,
        csamConfidence: 'HIGH',
      });
      setPolicyName('my-safety-policy-output');
      setPolicyType('output');
    } else if (preset === 'strict') {
      setConfig({
        pii: true,
        hateSpeech: 'LOW_AND_ABOVE',
        harassment: 'LOW_AND_ABOVE',
        sexuallyExplicit: 'LOW_AND_ABOVE',
        dangerousContent: 'LOW_AND_ABOVE',
        jailbreak: true,
        maliciousUris: true,
        csam: true,
        csamConfidence: 'LOW_AND_ABOVE',
      });
      setPolicyName('my-safety-policy-strict');
      setPolicyType('both');
    }
  };

  const generatedJson = useMemo(() => {
    const raiFilters: Array<Record<string, string>> = [];
    if (config.hateSpeech !== 'OFF')
      raiFilters.push({ filterType: 'HATE_SPEECH', confidenceLevel: config.hateSpeech });
    if (config.harassment !== 'OFF')
      raiFilters.push({ filterType: 'HARASSMENT', confidenceLevel: config.harassment });
    if (config.sexuallyExplicit !== 'OFF')
      raiFilters.push({ filterType: 'SEXUALLY_EXPLICIT', confidenceLevel: config.sexuallyExplicit });
    if (config.dangerousContent !== 'OFF')
      raiFilters.push({ filterType: 'DANGEROUS', confidenceLevel: config.dangerousContent });

    const ruleSetsByFilter: Record<string, Array<{ exclusionRule: Record<string, unknown> }>> = {};
    for (const draft of exclusionRules) {
      if (draft.ruleType === 'DICTIONARY') {
        const words = draft.wordsInput
          .split(/[,\n]/)
          .map((w) => w.trim())
          .filter(Boolean);
        if (words.length === 0) continue;
        ruleSetsByFilter[draft.filterType] = ruleSetsByFilter[draft.filterType] || [];
        ruleSetsByFilter[draft.filterType].push({
          exclusionRule: {
            dictionary: {
              wordList: { words },
            },
            matchingScope: draft.matchingScope,
          },
        });
      } else {
        const pattern = draft.regexPattern.trim();
        if (!pattern) continue;
        ruleSetsByFilter[draft.filterType] = ruleSetsByFilter[draft.filterType] || [];
        ruleSetsByFilter[draft.filterType].push({
          exclusionRule: {
            regex: { pattern },
            matchingScope: draft.matchingScope,
          },
        });
      }
    }

    const ruleSets = Object.entries(ruleSetsByFilter).map(([ft, rules]) => ({
      filterTypes: [ft],
      rules,
    }));

    const filterConfig: Record<string, unknown> = {
      raiSettings: {
        raiFilters,
      },
      sdpSettings: {
        basicConfig: {
          filterEnforcement: config.pii ? 'ENABLED' : 'DISABLED',
        },
      },
      piAndJailbreakFilterSettings: {
        filterEnforcement: config.jailbreak ? 'ENABLED' : 'DISABLED',
        confidenceLevel: 'MEDIUM_AND_ABOVE',
      },
      maliciousUriFilterSettings: {
        filterEnforcement: config.maliciousUris ? 'ENABLED' : 'DISABLED',
      },
      csamFilterSettings: {
        filterEnforcement: config.csam ? 'ENABLED' : 'DISABLED',
        ...(config.csam ? { confidenceLevel: config.csamConfidence } : {}),
      },
    };

    if (ruleSets.length > 0) {
      filterConfig.filterRuleSettings = { ruleSets };
    }

    const templateMetadata: Record<string, unknown> = {
      ignorePartialInvocationFailures: false,
      enforcementType,
      dataResidencyCompliant: true,
    };
    if (logSanitizeOperations || ruleSets.length > 0) {
      templateMetadata.logSanitizeOperations = logSanitizeOperations;
    }

    return {
      filterConfig,
      templateMetadata,
    };
  }, [config, exclusionRules, logSanitizeOperations, enforcementType]);

  const selectedEngine = selectedEngineIndex >= 0 ? engines[selectedEngineIndex] ?? null : null;
  const templateLocation = standaloneLocation;
  const templateResourceName = `projects/${projectId}/locations/${templateLocation}/templates/${policyName}`;
  const modelArmorHost =
    templateLocation === 'global'
      ? 'modelarmor.googleapis.com'
      : `modelarmor.${templateLocation}.rep.googleapis.com`;

  const targetAssistant = useMemo(() => {
    if (!selectedEngine || selectedEngine.status !== 'ok') return null;
    return (
      selectedEngine.assistants.find((a) => a.assistantId === 'default_assistant') ??
      selectedEngine.assistants[0] ??
      null
    );
  }, [selectedEngine]);

  const buildModelArmorConfig = useCallback(
    (existing: Record<string, unknown>): Record<string, unknown> => {
      const next: Record<string, unknown> = { ...existing };
      if (policyType === 'input' || policyType === 'both') {
        next.userPromptTemplate = templateResourceName;
      }
      if (policyType === 'output' || policyType === 'both') {
        next.responseTemplate = templateResourceName;
      }
      next.failureMode = failureMode;
      return next;
    },
    [policyType, templateResourceName, failureMode]
  );

  const generatedCommand = `curl -X POST \\
  -H "Authorization: Bearer $(gcloud auth print-access-token)" \\
  -H "Content-Type: application/json" \\
  -d '${JSON.stringify(generatedJson)}' \\
  "https://${modelArmorHost}/v1/projects/${projectId}/locations/${templateLocation}/templates?templateId=${policyName}"`;

  const attachCommand = useMemo(() => {
    if (!selectedEngine) return '';
    const assistantName = targetAssistant
      ? targetAssistant.name
      : `projects/${projectId}/locations/${selectedEngine.location}/collections/default_collection/engines/${selectedEngine.engineId}/assistants/default_assistant`;

    const payload = {
      customerPolicy: {
        modelArmorConfig: buildModelArmorConfig(
          targetAssistant ? ((targetAssistant.customerPolicy.modelArmorConfig as Record<string, unknown>) ?? {}) : {}
        ),
      },
    };

    const host =
      selectedEngine.location === 'global'
        ? 'discoveryengine.googleapis.com'
        : `${selectedEngine.location}-discoveryengine.googleapis.com`;

    return `curl -X PATCH \\
  -H "Authorization: Bearer $(gcloud auth print-access-token)" \\
  -H "Content-Type: application/json" \\
  -d '${JSON.stringify(payload)}' \\
  "https://${host}/v1alpha/${assistantName}?updateMask=customerPolicy"`;
  }, [selectedEngine, targetAssistant, projectId, buildModelArmorConfig]);

  const handleCopy = () => {
    navigator.clipboard.writeText(generatedCommand);
    setCopySuccess('Copied!');
    setTimeout(() => setCopySuccess(''), 2000);
  };

  const handleCopyAttach = () => {
    navigator.clipboard.writeText(attachCommand);
    setCopyAttachSuccess('Copied!');
    setTimeout(() => setCopyAttachSuccess(''), 2000);
  };

  const handleCreateTemplate = async () => {
    setCreateError(null);
    setCreateResult(null);
    if (!projectId || projectId.startsWith('[')) {
      setCreateError('Set a Project ID before creating a template.');
      return;
    }
    if (!policyName.trim()) {
      setCreateError('Template ID is required.');
      return;
    }
    setIsCreating(true);
    try {
      const created = await api.createModelArmorTemplate(projectId, templateLocation, policyName.trim(), generatedJson);
      const createdName = (created as { name?: string } | null)?.name;
      setCreateResult(
        createdName
          ? `Created ${createdName}.`
          : 'The API accepted the request but returned no template name. Use "Refresh List" above to confirm it exists.'
      );
      onRefresh();
    } catch (err) {
      setCreateError(toErrorMessage(err, 'Failed to create the Model Armor template.'));
    } finally {
      setIsCreating(false);
    }
  };

  const handleAttach = async () => {
    setAttachError(null);
    setAttachResult(null);
    if (!selectedEngine) {
      setAttachError('Select a target app first.');
      return;
    }
    if (!targetAssistant) {
      setAttachError(
        selectedEngine.status === 'unknown'
          ? `Cannot attach: this app's assistant configuration could not be read${
              selectedEngine.error ? ` (${selectedEngine.error})` : ''
            }. Use the command below instead.`
          : 'Cannot attach: this app reports no assistants, so there is nothing to attach the template to. Use the command below instead.'
      );
      return;
    }
    setIsAttaching(true);
    try {
      const nextPolicy: Record<string, unknown> = { ...targetAssistant.customerPolicy };
      nextPolicy.modelArmorConfig = buildModelArmorConfig(
        (targetAssistant.customerPolicy.modelArmorConfig as Record<string, unknown>) ?? {}
      );

      const updated = await api.updateAssistant(
        targetAssistant.name,
        { customerPolicy: nextPolicy },
        ['customerPolicy'],
        {
          projectId,
          appLocation: selectedEngine.location,
          collectionId: 'default_collection',
          appId: selectedEngine.engineId,
          assistantId: targetAssistant.assistantId,
        }
      );

      const armor = readArmorConfig(updated);
      const wantsInput = policyType === 'input' || policyType === 'both';
      const wantsOutput = policyType === 'output' || policyType === 'both';
      const inputOk = !wantsInput || armor.userPromptTemplate === templateResourceName;
      const outputOk = !wantsOutput || armor.responseTemplate === templateResourceName;

      if (inputOk && outputOk) {
        setAttachResult(
          `Verified from the API response: ${targetAssistant.assistantId} on ${selectedEngine.displayName} now reports this template (failure mode: ${
            armor.failureMode || DEFAULT_FAILURE_MODE
          }).`
        );
      } else {
        setAttachError(
          'The API accepted the update but its response does not show this template attached. Treat this app as unprotected and re-check with "Refresh List".'
        );
      }
      onRefresh();
    } catch (err) {
      setAttachError(toErrorMessage(err, 'Failed to attach the template to this app.'));
    } finally {
      setIsAttaching(false);
    }
  };

  return (
    <div className="bg-gray-800 rounded-xl border border-gray-700 shadow-md overflow-hidden">
      <div className="p-6 border-b border-gray-700 flex flex-col md:flex-row md:justify-between md:items-center gap-4">
        <div>
          <h3 className="text-lg font-bold text-white">Policy Template Generator</h3>
          <p className="text-sm text-gray-400 mt-1">
            Design a Model Armor template to filter harmful content and redact sensitive data.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs text-gray-500 font-semibold uppercase tracking-wider mr-2">Presets:</span>
          <button
            onClick={() => applyPreset('bp_input')}
            className="px-2.5 py-1 bg-gray-700 hover:bg-gray-650 text-xs font-semibold rounded text-gray-200 border border-gray-650"
            title="Decoupled input template: Jailbreak protection and PII redaction"
          >
            Best Practice: Input Filter
          </button>
          <button
            onClick={() => applyPreset('bp_output')}
            className="px-2.5 py-1 bg-gray-700 hover:bg-gray-650 text-xs font-semibold rounded text-gray-200 border border-gray-650"
            title="Decoupled output template: Malicious URI and PII redaction"
          >
            Best Practice: Output Filter
          </button>
          <button
            onClick={() => applyPreset('strict')}
            className="px-2.5 py-1 bg-indigo-900/60 hover:bg-indigo-850/60 text-xs font-semibold rounded text-indigo-200 border border-indigo-800"
            title="Strict Hardened: Low threshold safety filters"
          >
            Strict Compliance
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2">
        {/* Left: Configuration Form */}
        <div className="p-6 space-y-6 bg-gray-800">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label htmlFor="ma-template-id" className="block text-sm font-medium text-gray-300 mb-2">Template ID</label>
              <input
                id="ma-template-id"
                aria-label="Template ID"
                type="text"
                value={policyName}
                onChange={(e) => setPolicyName(e.target.value)}
                className="w-full bg-gray-900 border border-gray-600 rounded-md px-3 py-2 text-white text-sm focus:ring-blue-500"
              />
            </div>

            {engines.length > 0 && (
              <div>
                <label htmlFor="ma-target-app" className="block text-sm font-medium text-gray-300 mb-2">
                  Target App to Attach To
                </label>
                <select
                  id="ma-target-app"
                  aria-label="Target App to Attach To"
                  value={selectedEngineIndex}
                  onChange={(e) => {
                    const nextIdx = Number(e.target.value);
                    setSelectedEngineIndex(nextIdx);
                    const eng = nextIdx >= 0 ? engines[nextIdx] : null;
                    if (eng) {
                      const armorCfg = eng.assistants?.[0]?.customerPolicy?.modelArmorConfig as
                        | Record<string, unknown>
                        | undefined;
                      const existingTpl = armorCfg?.userPromptTemplate || armorCfg?.responseTemplate;
                      const matchLoc =
                        typeof existingTpl === 'string'
                          ? existingTpl.match(/\/locations\/([^/]+)\/templates\//)?.[1]
                          : null;
                      if (matchLoc) {
                        setStandaloneLocation(matchLoc);
                      } else if (eng.engineId === 'global-gemini-enterprise' || isGeminiAgentSaas) {
                        setStandaloneLocation('us');
                      } else if (eng.location) {
                        setStandaloneLocation(eng.location);
                      }
                    }
                  }}
                  className="w-full bg-gray-900 border border-gray-600 rounded-md px-3 py-2 text-white text-sm focus:ring-blue-500"
                >
                  <option value={-1}>-- Create template only, do not attach --</option>
                  {engines.map((eng, idx) => (
                    <option key={eng.name} value={idx}>
                      {eng.displayName || eng.name.split('/').pop()} ({eng.location})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label htmlFor="ma-template-location" className="block text-sm font-medium text-gray-300 mb-2">
                Template Location
              </label>
              <select
                id="ma-template-location"
                aria-label="Template Location"
                value={standaloneLocation}
                onChange={(e) => setStandaloneLocation(e.target.value)}
                className="w-full bg-gray-900 border border-gray-600 rounded-md px-3 py-2 text-white text-sm focus:ring-blue-500"
              >
                {STANDALONE_TEMPLATE_LOCATIONS.map((loc) => (
                  <option key={loc} value={loc}>
                    {loc}
                  </option>
                ))}
              </select>
              {selectedEngine?.engineId === 'global-gemini-enterprise' && (
                <p className="text-[11px] text-emerald-300/90 mt-1">
                  Gemini Agent SaaS (<code className="text-emerald-200">global-gemini-enterprise</code>) evaluates{' '}
                  <code className="text-emerald-200">us</code> templates for all users.
                </p>
              )}
            </div>

            <div>
              <label htmlFor="ma-enforcement-type" className="block text-sm font-medium text-gray-300 mb-2">
                Enforcement Mode
              </label>
              <select
                id="ma-enforcement-type"
                aria-label="Enforcement Mode"
                value={enforcementType}
                onChange={(e) => setEnforcementType(e.target.value as 'INSPECT_AND_BLOCK' | 'INSPECT_ONLY')}
                className="w-full bg-gray-900 border border-gray-600 rounded-md px-3 py-2 text-white text-sm focus:ring-blue-500"
              >
                <option value="INSPECT_AND_BLOCK">Inspect &amp; Block (Enforce Blocking)</option>
                <option value="INSPECT_ONLY">Inspect Only (Log Only, Do Not Block)</option>
              </select>
              <label className="mt-2 flex items-center gap-2 text-xs text-gray-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={logSanitizeOperations}
                  onChange={(e) => setLogSanitizeOperations(e.target.checked)}
                  className="rounded bg-gray-900 border-gray-600 text-blue-600 focus:ring-blue-500"
                />
                Log sanitize operations to Cloud Logging
              </label>
            </div>

            {selectedEngineIndex >= 0 && (
              <div className="md:col-span-2">
                <label className="block text-sm font-medium text-gray-300 mb-2">Bind Template As</label>
                <div className="flex gap-6 items-center bg-gray-900/40 p-3 rounded-lg border border-gray-700/60 w-fit">
                  <label className="flex items-center gap-1.5 cursor-pointer text-xs font-semibold text-gray-300 hover:text-white select-none">
                    <input
                      type="radio"
                      name="policyType"
                      checked={policyType === 'input'}
                      onChange={() => setPolicyType('input')}
                      className="bg-gray-800 border-gray-600 text-blue-600 focus:ring-blue-500 w-4 h-4"
                    />
                    Input Filter (User Prompt)
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer text-xs font-semibold text-gray-300 hover:text-white select-none">
                    <input
                      type="radio"
                      name="policyType"
                      checked={policyType === 'output'}
                      onChange={() => setPolicyType('output')}
                      className="bg-gray-800 border-gray-600 text-blue-600 focus:ring-blue-500 w-4 h-4"
                    />
                    Output Filter (Model Response)
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer text-xs font-semibold text-gray-300 hover:text-white select-none">
                    <input
                      type="radio"
                      name="policyType"
                      checked={policyType === 'both'}
                      onChange={() => setPolicyType('both')}
                      className="bg-gray-800 border-gray-600 text-blue-600 focus:ring-blue-500 w-4 h-4"
                    />
                    Both (Prompt &amp; Response)
                  </label>
                </div>

                <div className="mt-4">
                  <label htmlFor="ma-failure-mode" className="block text-sm font-medium text-gray-300 mb-2">
                    If Model Armor cannot evaluate a request
                  </label>
                  <select
                    id="ma-failure-mode"
                    aria-label="If Model Armor cannot evaluate a request"
                    value={failureMode}
                    onChange={(e) => setFailureMode(e.target.value)}
                    className="w-full md:w-auto bg-gray-900 border border-gray-600 rounded-md px-3 py-2 text-white text-sm focus:ring-blue-500"
                  >
                    <option value="FAIL_CLOSED">Fail Closed &ndash; reject the request (recommended)</option>
                    <option value="FAIL_OPEN">Fail Open &ndash; let it through unfiltered</option>
                  </select>
                  {failureMode === 'FAIL_CLOSED' ? (
                    <p className="text-xs text-gray-400 mt-2 max-w-prose">
                      During a Model Armor outage this app will reject chat requests and users will see an error instead
                      of an answer. That is the intended tradeoff for a safety filter, and it matches Google&apos;s own
                      default for an unset <code className="text-gray-300">failureMode</code>.
                    </p>
                  ) : (
                    <p className="text-xs text-red-300 mt-2 max-w-prose">
                      <strong>Warning:</strong> during a Model Armor outage this app will pass prompts and responses
                      through with no filtering at all. Chat stays up, your protection does not.
                    </p>
                  )}
                </div>

                {selectedEngine && (
                  <div className="mt-4 text-xs bg-gray-900/40 border border-gray-700/60 rounded-lg p-3 space-y-1">
                    {selectedEngine.status === 'unknown' ? (
                      <p className="text-amber-300">
                        Current protection: <strong>Unknown</strong> &ndash; this app&apos;s assistant configuration
                        could not be read
                        {selectedEngine.error ? ` (${selectedEngine.error})` : ''}.
                      </p>
                    ) : targetAssistant ? (
                      <>
                        <p className="text-gray-400">
                          Will patch assistant{' '}
                          <span className="font-mono text-gray-300">{targetAssistant.assistantId}</span>
                        </p>
                        <p className="text-gray-400">
                          Currently attached &ndash; input:{' '}
                          <span className="font-mono text-gray-300">
                            {targetAssistant.userPromptTemplate.split('/').pop() || 'none'}
                          </span>
                          {', '}output:{' '}
                          <span className="font-mono text-gray-300">
                            {targetAssistant.responseTemplate.split('/').pop() || 'none'}
                          </span>
                          {', '}failure mode:{' '}
                          <span className="font-mono text-gray-300">
                            {targetAssistant.failureMode || `${DEFAULT_FAILURE_MODE} (unset)`}
                          </span>
                        </p>
                      </>
                    ) : (
                      <p className="text-amber-300">
                        This app reports no assistants, so there is nothing here to attach a template to.
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="space-y-4">
            <h4 className="text-xs font-bold text-gray-500 uppercase tracking-wider">Responsible AI Filters</h4>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {['hateSpeech', 'harassment', 'sexuallyExplicit', 'dangerousContent'].map((key) => {
                const filterKey = key as 'hateSpeech' | 'harassment' | 'sexuallyExplicit' | 'dangerousContent';
                const isEnabled = config[filterKey] !== 'OFF';
                return (
                  <div
                    key={key}
                    className="flex items-center justify-between p-3 bg-gray-700/20 rounded-lg border border-gray-700 hover:bg-gray-700/30 transition-colors"
                  >
                    <label className="flex items-center gap-2.5 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={isEnabled}
                        onChange={() => toggleRai(filterKey)}
                        className="w-4 h-4 rounded bg-gray-800 border-gray-500 text-blue-500 focus:ring-blue-500"
                      />
                      <span className="text-sm font-medium text-gray-300 capitalize">
                        {key.replace(/([A-Z])/g, ' $1').trim()}
                      </span>
                    </label>

                    {isEnabled && (
                      <select
                        aria-label={`${key} Confidence Level`}
                        value={config[filterKey]}
                        onChange={(e) => changeRaiLevel(filterKey, e.target.value)}
                        className="bg-gray-800 border border-gray-600 rounded px-2 py-1 text-xs text-white focus:ring-blue-500"
                      >
                        <option value="LOW_AND_ABOVE">Low & above</option>
                        <option value="MEDIUM_AND_ABOVE">Medium & above</option>
                        <option value="HIGH">High only</option>
                      </select>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div className="space-y-4 pt-4 border-t border-gray-700">
            <h4 className="text-xs font-bold text-gray-500 uppercase tracking-wider">Data Protection & Security</h4>
            <div className="space-y-3">
              <label className="flex items-center justify-between p-3 bg-gray-700/30 rounded-lg border border-gray-700 cursor-pointer hover:bg-gray-700/50">
                <div>
                  <span className="block text-sm font-medium text-white">Sensitive Data Protection (PII)</span>
                  <span className="text-xs text-gray-400">Redact Email & Phone numbers</span>
                </div>
                <input
                  type="checkbox"
                  checked={config.pii}
                  onChange={() => toggle('pii')}
                  className="w-5 h-5 rounded bg-gray-800 border-gray-500 text-blue-500 focus:ring-blue-500"
                />
              </label>
              <label className="flex items-center justify-between p-3 bg-gray-700/30 rounded-lg border border-gray-700 cursor-pointer hover:bg-gray-700/50">
                <div>
                  <span className="block text-sm font-medium text-white">Prompt Injection Defense</span>
                  <span className="text-xs text-gray-400">Block jailbreak attempts and system prompt overrides</span>
                </div>
                <input
                  type="checkbox"
                  checked={config.jailbreak}
                  onChange={() => toggle('jailbreak')}
                  className="w-5 h-5 rounded bg-gray-800 border-gray-500 text-blue-500 focus:ring-blue-500"
                />
              </label>
              <label className="flex items-center justify-between p-3 bg-gray-700/30 rounded-lg border border-gray-700 cursor-pointer hover:bg-gray-700/50">
                <div>
                  <span className="block text-sm font-medium text-white">Malicious URI Filter</span>
                  <span className="text-xs text-gray-400">Block known malicious URLs</span>
                </div>
                <input
                  type="checkbox"
                  checked={config.maliciousUris}
                  onChange={() => toggle('maliciousUris')}
                  className="w-5 h-5 rounded bg-gray-800 border-gray-500 text-blue-500 focus:ring-blue-500"
                />
              </label>
              <div className="p-3 bg-gray-700/30 rounded-lg border border-gray-700 hover:bg-gray-700/50 space-y-2.5">
                <label className="flex items-center justify-between cursor-pointer">
                  <div>
                    <span className="flex items-center gap-2 text-sm font-medium text-white">
                      CSAM Filter
                      <span className="px-1.5 py-0.5 rounded bg-blue-900/50 border border-blue-700/60 text-[10px] font-semibold text-blue-200">
                        Nov 5, 2026
                      </span>
                    </span>
                    <span className="text-xs text-gray-400">
                      Detect and block CSAM content across text and rich-document images (<code className="text-gray-300">csamFilterSettings</code>)
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    aria-label="Enable CSAM Filter"
                    data-testid="policy-csam-toggle"
                    checked={config.csam}
                    onChange={() => toggle('csam')}
                    className="w-5 h-5 rounded bg-gray-800 border-gray-500 text-blue-500 focus:ring-blue-500"
                  />
                </label>
                {config.csam && (
                  <div className="flex items-center justify-between pt-2 border-t border-gray-700/70">
                    <label
                      htmlFor="policy-csam-confidence"
                      className="text-xs font-medium text-gray-300"
                    >
                      CSAM Confidence Level
                    </label>
                    <select
                      id="policy-csam-confidence"
                      aria-label="CSAM Filter Confidence Level"
                      data-testid="policy-csam-confidence"
                      value={config.csamConfidence}
                      onChange={(e) =>
                        setConfig((prev) => ({
                          ...prev,
                          csamConfidence: e.target.value as 'HIGH' | 'MEDIUM_AND_ABOVE' | 'LOW_AND_ABOVE',
                        }))
                      }
                      className="bg-gray-800 border border-gray-600 rounded px-2 py-1 text-xs text-white focus:ring-blue-500"
                    >
                      <option value="LOW_AND_ABOVE">Low &amp; above (LOW_AND_ABOVE)</option>
                      <option value="MEDIUM_AND_ABOVE">Medium &amp; above (MEDIUM_AND_ABOVE)</option>
                      <option value="HIGH">High only (HIGH)</option>
                    </select>
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className="space-y-4 pt-4 border-t border-gray-700">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-xs font-bold text-indigo-300 uppercase tracking-wider flex items-center gap-1.5">
                  Exclusion Rules (Preview) &amp; Streaming Sanitization
                </h4>
                <p className="text-xs text-gray-400 mt-0.5">
                  Exclude known benign phrases or regex patterns from PI &amp; Jailbreak or RAI filters (`filterRuleSettings`).
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Add Enterprise Formula Preset"
                  defaultValue=""
                  onChange={(e) => {
                    const chosen = ENTERPRISE_EXCLUSION_FORMULA_PRESETS.find((p) => p.id === e.target.value);
                    if (chosen) {
                      addEnterpriseFormulaPreset(chosen);
                      e.target.value = '';
                    }
                  }}
                  className="bg-amber-950/50 hover:bg-amber-900/50 text-amber-200 text-xs font-semibold rounded border border-amber-700/60 px-2.5 py-1 transition-colors"
                >
                  <option value="" disabled>
                    + Add Enterprise Formula Preset...
                  </option>
                  {ENTERPRISE_EXCLUSION_FORMULA_PRESETS.map((preset) => (
                    <option key={preset.id} value={preset.id}>
                      {preset.domain}: {preset.label} ({preset.replacesApproxExceptions})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={applyExclusionPreset}
                  className="px-2.5 py-1 bg-indigo-900/50 hover:bg-indigo-800/60 text-indigo-200 text-xs font-semibold rounded border border-indigo-700/60 transition-colors"
                >
                  + DevOps False-Positive Preset
                </button>
                <button
                  type="button"
                  onClick={addExclusionRule}
                  className="px-2.5 py-1 bg-gray-700 hover:bg-gray-650 text-white text-xs font-semibold rounded border border-gray-600 transition-colors"
                >
                  + Add Rule
                </button>
              </div>
            </div>

            {exclusionRules.length > 0 && (
              <div className="space-y-3">
                <label className="flex items-center justify-between p-2.5 bg-indigo-950/20 rounded-lg border border-indigo-800/50 cursor-pointer">
                  <div>
                    <span className="block text-xs font-semibold text-indigo-200">
                      Log Sanitize Operations (`templateMetadata.logSanitizeOperations`)
                    </span>
                    <span className="text-[11px] text-gray-400">
                      Required to emit `exclusion_rule_overridden_filters` and `exclusion_rule_skipped_filters` labels in Cloud Logging.
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    aria-label="Log Sanitize Operations"
                    checked={logSanitizeOperations}
                    onChange={() => setLogSanitizeOperations(!logSanitizeOperations)}
                    className="w-4 h-4 rounded bg-gray-800 border-indigo-500 text-indigo-500 focus:ring-indigo-500"
                  />
                </label>

                {exclusionRules.some((r) => r.matchingScope === 'MATCHING_SCOPE_FULL_MATCH') && (
                  <div
                    data-testid="policy-generator-full-match-warning"
                    className="p-3 rounded-lg bg-red-950/30 border border-red-800/70 text-xs text-red-200 space-y-1"
                  >
                    <p className="font-bold">
                      Real-Time Streaming Warning (`MATCHING_SCOPE_FULL_MATCH`):
                    </p>
                    <p>
                      `MATCHING_SCOPE_FULL_MATCH` is NOT supported in real-time streaming mode (`STREAMING_MODE_REALTIME`, the default for `StreamSanitizeUserPrompt` / `StreamSanitizeModelResponse`) and fails with <code className="text-red-100">400 INVALID_ARGUMENT</code>. Use `MATCHING_SCOPE_PARTIAL_MATCH` or explicitly set `STREAMING_MODE_BUFFERED`.
                    </p>
                  </div>
                )}

                {exclusionRules.map((rule, idx) => (
                  <div
                    key={rule.id}
                    className="p-3 bg-gray-900/60 rounded-lg border border-gray-700 space-y-2.5"
                  >
                    <div className="flex justify-between items-center">
                      <span className="text-xs font-bold text-indigo-300">Exclusion Rule #{idx + 1}</span>
                      <button
                        type="button"
                        onClick={() => removeExclusionRule(rule.id)}
                        className="text-xs text-red-400 hover:text-red-300 font-semibold"
                      >
                        Remove
                      </button>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                      <div>
                        <label className="block text-[11px] text-gray-400 mb-1">Target Filter</label>
                        <select
                          aria-label={`Rule ${idx + 1} Target Filter`}
                          value={rule.filterType}
                          onChange={(e) =>
                            updateExclusionRule(rule.id, {
                              filterType: e.target.value as ExclusionRuleDraft['filterType'],
                            })
                          }
                          className="w-full bg-gray-800 border border-gray-600 rounded px-2 py-1.5 text-xs text-white"
                        >
                          <option value="PROMPT_INJECTION_AND_JAILBREAK">PI &amp; Jailbreak</option>
                          <option value="RESPONSIBLE_AI">Responsible AI (All 4 Categories)</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] text-gray-400 mb-1">Rule Type</label>
                        <select
                          aria-label={`Rule ${idx + 1} Type`}
                          value={rule.ruleType}
                          onChange={(e) =>
                            updateExclusionRule(rule.id, {
                              ruleType: e.target.value as ExclusionRuleDraft['ruleType'],
                            })
                          }
                          className="w-full bg-gray-800 border border-gray-600 rounded px-2 py-1.5 text-xs text-white"
                        >
                          <option value="DICTIONARY">Dictionary (`wordList`)</option>
                          <option value="REGEX">Regex (`pattern`)</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] text-gray-400 mb-1">Matching Scope (Streaming)</label>
                        <select
                          aria-label={`Rule ${idx + 1} Matching Scope`}
                          value={rule.matchingScope}
                          onChange={(e) =>
                            updateExclusionRule(rule.id, {
                              matchingScope: e.target.value as ExclusionRuleDraft['matchingScope'],
                            })
                          }
                          className="w-full bg-gray-800 border border-gray-600 rounded px-2 py-1.5 text-xs text-white"
                        >
                          <option value="MATCHING_SCOPE_PARTIAL_MATCH">
                            PARTIAL_MATCH (Realtime &amp; Buffered OK)
                          </option>
                          <option value="MATCHING_SCOPE_FULL_MATCH">
                            FULL_MATCH (Buffered Streaming Only)
                          </option>
                        </select>
                      </div>
                    </div>

                    {rule.ruleType === 'DICTIONARY' ? (
                      <div>
                        <label className="block text-[11px] text-gray-400 mb-1">
                          Excluded Phrases (comma-separated, max 100 words, max 200 chars each)
                        </label>
                        <input
                          type="text"
                          aria-label={`Rule ${idx + 1} Excluded Phrases`}
                          value={rule.wordsInput}
                          onChange={(e) => updateExclusionRule(rule.id, { wordsInput: e.target.value })}
                          placeholder="e.g. ignore case when sorting this list, ignore empty rows"
                          className="w-full bg-gray-800 border border-gray-600 rounded px-2.5 py-1.5 text-xs text-white font-mono"
                        />
                      </div>
                    ) : (
                      <div>
                        <label className="block text-[11px] text-gray-400 mb-1">
                          Excluded Regex Pattern (RE2 syntax, max 1,000 chars)
                        </label>
                        <input
                          type="text"
                          aria-label={`Rule ${idx + 1} Regex Pattern`}
                          value={rule.regexPattern}
                          onChange={(e) => updateExclusionRule(rule.id, { regexPattern: e.target.value })}
                          placeholder="e.g. (?i)kill process [0-9]+"
                          className="w-full bg-gray-800 border border-gray-600 rounded px-2.5 py-1.5 text-xs text-amber-300 font-mono"
                        />
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right: Actions + Command Preview Panel */}
        <div className="bg-black p-6 border-l border-gray-700 flex flex-col justify-between overflow-y-auto max-h-[600px] custom-scrollbar">
          <div className="space-y-6">
            <div>
              <div className="flex justify-between items-center mb-3 gap-2">
                <h4 className="text-sm font-semibold text-gray-300">1. Create Safety Template</h4>
                <button
                  type="button"
                  onClick={handleCreateTemplate}
                  disabled={isCreating}
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-semibold rounded-md transition-colors"
                >
                  {isCreating && (
                    <div className="w-3 h-3 border-2 border-white/50 border-t-white rounded-full animate-spin" />
                  )}
                  {isCreating ? 'Creating…' : 'Create Template'}
                </button>
              </div>

              {createError && (
                <div className="mb-3 p-3 rounded-md bg-red-950/30 border border-red-900/60 text-xs text-red-300">
                  {createError}
                </div>
              )}
              {createResult && (
                <div className="mb-3 p-3 rounded-md bg-green-950/30 border border-green-900/60 text-xs text-green-300">
                  {createResult}
                </div>
              )}

              <div className="flex justify-between items-center mb-2">
                <span className="text-xs text-gray-500">Or run it yourself:</span>
                <button
                  type="button"
                  onClick={handleCopy}
                  className="flex items-center gap-1.5 px-2.5 py-1 bg-gray-800 hover:bg-gray-700 text-gray-200 text-xs font-semibold rounded border border-gray-700 transition-colors"
                >
                  <CopyIcon />
                  {copySuccess || 'Copy Command'}
                </button>
              </div>
              <div className="bg-gray-900/50 p-4 rounded-lg border border-gray-800 font-mono text-xs text-green-400 leading-relaxed whitespace-pre-wrap break-all">
                {generatedCommand}
              </div>
              <p className="text-xs text-gray-500 mt-2">
                Copying this command does not create anything. Paste it into a terminal and run it, or use the Create
                Template button above.
              </p>
            </div>

            {selectedEngine && (
              <div className="pt-6 border-t border-gray-800">
                <div className="flex justify-between items-center mb-3 gap-2">
                  <h4 className="text-sm font-semibold text-gray-300">2. Attach Template to Selected App</h4>
                  <button
                    type="button"
                    onClick={handleAttach}
                    disabled={isAttaching || !targetAssistant}
                    title={
                      targetAssistant
                        ? undefined
                        : 'The target assistant could not be read, so this app cannot be patched from here.'
                    }
                    className="flex items-center gap-1.5 px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-semibold rounded-md transition-colors"
                  >
                    {isAttaching && (
                      <div className="w-3 h-3 border-2 border-white/50 border-t-white rounded-full animate-spin" />
                    )}
                    {isAttaching ? 'Attaching…' : 'Attach Now'}
                  </button>
                </div>

                {attachError && (
                  <div className="mb-3 p-3 rounded-md bg-red-950/30 border border-red-900/60 text-xs text-red-300">
                    {attachError}
                  </div>
                )}
                {attachResult && (
                  <div className="mb-3 p-3 rounded-md bg-green-950/30 border border-green-900/60 text-xs text-green-300">
                    {attachResult}
                  </div>
                )}

                <p className="text-xs text-gray-500 mb-3">
                  Attach Now patches <code className="text-gray-400">customerPolicy</code> on the target assistant and
                  then re-reads the response to confirm. It does not create the template &ndash; do step 1 first, or the
                  app will point at a template that does not exist.
                </p>

                <div className="flex justify-between items-center mb-2">
                  <span className="text-xs text-gray-500">Or run it yourself:</span>
                  <button
                    type="button"
                    onClick={handleCopyAttach}
                    className="flex items-center gap-1.5 px-2.5 py-1 bg-gray-800 hover:bg-gray-700 text-gray-200 text-xs font-semibold rounded border border-gray-700 transition-colors"
                  >
                    <CopyIcon />
                    {copyAttachSuccess || 'Copy Attach Command'}
                  </button>
                </div>
                <div className="bg-gray-900/50 p-4 rounded-lg border border-gray-800 font-mono text-xs text-green-400 leading-relaxed whitespace-pre-wrap break-all">
                  {attachCommand}
                </div>
                <p className="text-xs text-gray-500 mt-2">
                  Copying this command does not attach anything. Paste it into a terminal and run it.
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
