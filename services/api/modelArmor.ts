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

import { Config } from "../../types";
import { gapiRequest } from "./core";

export type ModelArmorMatchingScope =
  | "MATCHING_SCOPE_PARTIAL_MATCH"
  | "MATCHING_SCOPE_FULL_MATCH"
  | "MATCHING_SCOPE_UNSPECIFIED"
  | string;

export type ModelArmorExclusionFilterType =
  | "PROMPT_INJECTION_AND_JAILBREAK"
  | "RESPONSIBLE_AI"
  | string;

export interface ModelArmorExclusionRule {
  dictionary?: {
    wordList?: {
      words?: string[];
    };
  };
  regex?: {
    pattern?: string;
  };
  matchingScope?: ModelArmorMatchingScope;
}

export interface ModelArmorFilterRule {
  exclusionRule?: ModelArmorExclusionRule;
}

export interface ModelArmorFilterRuleSet {
  filterTypes?: ModelArmorExclusionFilterType[];
  rules?: ModelArmorFilterRule[];
}

export interface ModelArmorFilterRuleSettings {
  ruleSets?: ModelArmorFilterRuleSet[];
}

export interface ModelArmorCsamFilterSettings {
  filterEnforcement?: "ENABLED" | "DISABLED" | string;
  confidenceLevel?: "HIGH" | "MEDIUM_AND_ABOVE" | "LOW_AND_ABOVE" | string;
}

export interface ModelArmorPiAndJailbreakFilterSettings {
  filterEnforcement?: "ENABLED" | "DISABLED" | string;
  confidenceLevel?: "HIGH" | "MEDIUM_AND_ABOVE" | "LOW_AND_ABOVE" | string;
  filterVersion?: string;
}

export interface ModelArmorTemplate {
  name?: string;
  metadata?: Record<string, unknown>;
  templateMetadata?: {
    ignorePartialInvocationFailures?: boolean;
    enforcementType?: string;
    logSanitizeOperations?: boolean;
    dataResidencyCompliant?: boolean;
    [key: string]: unknown;
  };
  filterConfig?: {
    raiSettings?: {
      raiFilters?: Array<{ filterType?: string; confidenceLevel?: string }>;
    };
    sdpSettings?: {
      basicConfig?: { filterEnforcement?: string };
      advancedConfig?: { inspectTemplate?: string; deidentifyTemplate?: string };
    };
    piAndJailbreakFilterSettings?: ModelArmorPiAndJailbreakFilterSettings;
    maliciousUriFilterSettings?: {
      filterEnforcement?: "ENABLED" | "DISABLED" | string;
    };
    csamFilterSettings?: ModelArmorCsamFilterSettings;
    filterRuleSettings?: ModelArmorFilterRuleSettings;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface ModelArmorFloorSetting {
  name?: string;
  filterConfig?: {
    raiSettings?: {
      raiFilters?: Array<{ filterType?: string; confidenceLevel?: string }>;
    };
    sdpSettings?: {
      basicConfig?: { filterEnforcement?: string };
      advancedConfig?: { inspectTemplate?: string; deidentifyTemplate?: string };
    };
    piAndJailbreakFilterSettings?: ModelArmorPiAndJailbreakFilterSettings;
    maliciousUriFilterSettings?: {
      filterEnforcement?: "ENABLED" | "DISABLED" | string;
    };
    csamFilterSettings?: ModelArmorCsamFilterSettings;
    [key: string]: unknown;
  };
  enableFloorSettingEnforcement?: boolean;
  integratedServices?: string[];
  aiPlatformFloorSetting?: {
    inspectOnly?: boolean;
    inspectAndBlock?: boolean;
    enableCloudLogging?: boolean;
    [key: string]: unknown;
  };
  floorSettingMetadata?: {
    multiLanguageDetection?: { enableMultiLanguageDetection?: boolean };
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface SanitizeFilterSubResult {
  executionState?: string;
  matchState?: string;
  confidenceLevel?: string;
  [key: string]: unknown;
}

export interface SanitizeOperationResponse {
  sanitizationResult?: {
    filterMatchState?: "MATCH_FOUND" | "NO_MATCH_FOUND" | string;
    filterResults?: Record<string, Record<string, SanitizeFilterSubResult>>;
    invocationResult?: string;
    sanitizationMetadata?: Record<string, unknown>;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

/**
 * Resolves the regional Model Armor REST API hostname (`modelarmor.{loc}.rep.googleapis.com` vs `modelarmor.googleapis.com`).
 */
export const getModelArmorHost = (location?: string): string => {
  const normalized = (location || "global").trim().toLowerCase();
  if (!normalized || normalized === "global") {
    return "modelarmor.googleapis.com";
  }
  if (!/^[a-z0-9-]+$/.test(normalized)) {
    throw new Error(`Invalid Model Armor location: "${location}"`);
  }
  return `modelarmor.${normalized}.rep.googleapis.com`;
};

export const extractModelArmorLocation = (resourceName?: string): string => {
  if (!resourceName) return "global";
  const parts = resourceName.trim().split("/");
  const locIdx = parts.indexOf("locations");
  if (locIdx >= 0 && locIdx + 1 < parts.length && parts[locIdx + 1]) {
    return parts[locIdx + 1];
  }
  return "global";
};

const DRZ_TO_VERTEX_AI_REGION: Record<string, string> = {
  global: "us-central1",
  us: "us-central1",
  eu: "europe-west4",
  ca: "northamerica-northeast1",
  br: "southamerica-east1",
  "europe-west2": "europe-west2",
  "asia-northeast1": "asia-northeast1",
  sg: "asia-southeast1",
  in: "asia-south1",
  au: "australia-southeast1",
};

/**
 * Maps a Model Armor / Discovery Engine location (all 10 Gemini Enterprise DRZ / multi-region
 * locations or concrete GCP regions) to an in-boundary regional Vertex AI endpoint region so
 * customer prompts never cross regional data-residency boundaries.
 */
export const resolveVertexAiRegion = (location?: string): string => {
  const normalized = (location || "global").trim().toLowerCase();
  if (!normalized) {
    return "us-central1";
  }
  if (DRZ_TO_VERTEX_AI_REGION[normalized]) {
    return DRZ_TO_VERTEX_AI_REGION[normalized];
  }
  if (/^(?:us|europe|asia|northamerica|southamerica|australia|me)-[a-z0-9-]+$/.test(normalized)) {
    return normalized;
  }
  if (normalized.startsWith("eu-")) {
    return "europe-west4";
  }
  return "us-central1";
};

export interface DlpInfoType {
  name: string;
}

export interface DlpCustomInfoType {
  infoType: { name: string };
  likelihood?: "VERY_UNLIKELY" | "UNLIKELY" | "POSSIBLE" | "LIKELY" | "VERY_LIKELY" | string;
  regex?: { pattern: string };
  dictionary?: { wordList?: { words: string[] } };
}

export interface DlpInspectTemplate {
  name?: string;
  displayName?: string;
  description?: string;
  createTime?: string;
  updateTime?: string;
  inspectConfig?: {
    infoTypes?: DlpInfoType[];
    customInfoTypes?: DlpCustomInfoType[];
    minLikelihood?: "POSSIBLE" | "LIKELY" | "VERY_LIKELY" | "UNLIKELY" | "VERY_UNLIKELY" | string;
    includeQuote?: boolean;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export const listDlpInspectTemplates = async (
  hostProjectId: string,
  location: string = "us",
): Promise<{ inspectTemplates?: DlpInspectTemplate[] }> => {
  const cleanProject = (hostProjectId || "").trim();
  if (!cleanProject) {
    throw new Error("A GCP Project ID is required to list SDP Inspect Templates.");
  }
  const loc = (location || "us").trim().toLowerCase();
  const url = `https://dlp.googleapis.com/v2/projects/${encodeURIComponent(cleanProject)}/locations/${encodeURIComponent(loc)}/inspectTemplates`;
  return gapiRequest<{ inspectTemplates?: DlpInspectTemplate[] }>(url, "GET", cleanProject);
};

export const createDlpInspectTemplate = async (
  hostProjectId: string,
  location: string,
  templateId: string,
  inspectTemplate: DlpInspectTemplate,
): Promise<DlpInspectTemplate> => {
  const cleanProject = (hostProjectId || "").trim();
  const cleanId = (templateId || "").trim();
  if (!cleanProject) {
    throw new Error("A GCP Project ID is required to create an SDP Inspect Template.");
  }
  if (!cleanId) {
    throw new Error("Template ID is required.");
  }
  const loc = (location || "us").trim().toLowerCase();
  const url = `https://dlp.googleapis.com/v2/projects/${encodeURIComponent(cleanProject)}/locations/${encodeURIComponent(loc)}/inspectTemplates`;
  return gapiRequest<DlpInspectTemplate>(url, "POST", cleanProject, undefined, {
    templateId: cleanId,
    inspectTemplate,
  });
};

export const deleteDlpInspectTemplate = async (
  hostProjectId: string,
  templateName: string,
): Promise<Record<string, unknown>> => {
  const cleanProject = (hostProjectId || "").trim();
  const cleanName = (templateName || "").trim().replace(/^\/+/, "");
  if (!cleanProject || !cleanName) {
    throw new Error("Host Project ID and Inspect Template resource name are required.");
  }
  const url = `https://dlp.googleapis.com/v2/${cleanName}`;
  return gapiRequest<Record<string, unknown>>(url, "DELETE", cleanProject);
};

export const fetchModelArmorTemplates = async (
  config: Omit<Config, "accessToken">,
): Promise<{ templates?: ModelArmorTemplate[] }> => {
  const { projectId } = config;
  const url = `https://modelarmor.googleapis.com/v1/projects/${projectId}/locations/-/templates`;
  return gapiRequest<{ templates?: ModelArmorTemplate[] }>(url, "GET", projectId);
};

export const createModelArmorTemplate = async (
  projectId: string,
  location: string,
  templateId: string,
  payload: ModelArmorTemplate,
): Promise<ModelArmorTemplate> => {
  const host = getModelArmorHost(location);
  const loc = (location || "global").trim().toLowerCase();
  const url = `https://${host}/v1/projects/${projectId}/locations/${loc}/templates?templateId=${templateId}`;
  return gapiRequest<ModelArmorTemplate>(url, "POST", projectId, undefined, payload);
};

export const deleteModelArmorTemplate = async (
  projectId: string,
  templateName: string,
): Promise<Record<string, unknown>> => {
  const cleanTemplate = (templateName || "").trim().replace(/^\/+/, "");
  if (!TEMPLATE_RESOURCE_REGEX.test(cleanTemplate)) {
    throw new Error(
      `Invalid Model Armor template resource name: "${templateName}". Expected projects/{project}/locations/{location}/templates/{template}.`,
    );
  }
  const location = extractModelArmorLocation(cleanTemplate);
  const host = getModelArmorHost(location);
  const url = `https://${host}/v1/${cleanTemplate}`;
  return gapiRequest<Record<string, unknown>>(url, "DELETE", projectId);
};

export const getFloorSetting = async (
  projectId: string,
  location: string = "global",
): Promise<ModelArmorFloorSetting> => {
  const cleanProject = (projectId || "").trim();
  if (!cleanProject) {
    throw new Error("Project ID is required to fetch Model Armor floor settings.");
  }
  const loc = (location || "global").trim().toLowerCase();
  const host = getModelArmorHost(loc);
  const url = `https://${host}/v1/projects/${encodeURIComponent(cleanProject)}/locations/${encodeURIComponent(loc)}/floorSetting`;
  return gapiRequest<ModelArmorFloorSetting>(url, "GET", cleanProject);
};

export const updateFloorSetting = async (
  projectId: string,
  location: string,
  floorSetting: ModelArmorFloorSetting,
  updateMask?: string | string[],
): Promise<ModelArmorFloorSetting> => {
  const cleanProject = (projectId || "").trim();
  if (!cleanProject) {
    throw new Error("Project ID is required to update Model Armor floor settings.");
  }
  const loc = (location || "global").trim().toLowerCase();
  const host = getModelArmorHost(loc);
  const maskStr = Array.isArray(updateMask)
    ? updateMask.filter(Boolean).join(",")
    : (updateMask || "").trim();
  const maskParam = maskStr ? `?updateMask=${encodeURIComponent(maskStr)}` : "";
  const url = `https://${host}/v1/projects/${encodeURIComponent(cleanProject)}/locations/${encodeURIComponent(loc)}/floorSetting${maskParam}`;
  return gapiRequest<ModelArmorFloorSetting>(url, "PATCH", cleanProject, undefined, floorSetting);
};

const TEMPLATE_RESOURCE_REGEX =
  /^projects\/[^/]+\/locations\/[a-zA-Z0-9-]+\/templates\/[^/]+$/;

export const sanitizeUserPrompt = async (
  templateName: string,
  text: string,
  projectId: string,
): Promise<SanitizeOperationResponse> => {
  const cleanTemplate = (templateName || "").trim().replace(/^\/+/, "");
  const cleanProject = (projectId || "").trim();
  if (!cleanProject) {
    throw new Error("Project ID is required to sanitize a user prompt.");
  }
  if (!TEMPLATE_RESOURCE_REGEX.test(cleanTemplate)) {
    throw new Error(
      `Invalid Model Armor template resource name: "${templateName}". Expected projects/{project}/locations/{location}/templates/{template}.`,
    );
  }
  if (!text || !text.trim()) {
    throw new Error("Prompt text cannot be empty when calling sanitizeUserPrompt.");
  }
  const location = extractModelArmorLocation(cleanTemplate);
  const host = getModelArmorHost(location);
  const url = `https://${host}/v1/${cleanTemplate}:sanitizeUserPrompt`;
  return gapiRequest<SanitizeOperationResponse>(url, "POST", cleanProject, undefined, {
    userPromptData: { text },
  });
};

export const sanitizeModelResponse = async (
  templateName: string,
  text: string,
  projectId: string,
): Promise<SanitizeOperationResponse> => {
  const cleanTemplate = (templateName || "").trim().replace(/^\/+/, "");
  const cleanProject = (projectId || "").trim();
  if (!cleanProject) {
    throw new Error("Project ID is required to sanitize a model response.");
  }
  if (!TEMPLATE_RESOURCE_REGEX.test(cleanTemplate)) {
    throw new Error(
      `Invalid Model Armor template resource name: "${templateName}". Expected projects/{project}/locations/{location}/templates/{template}.`,
    );
  }
  if (!text || !text.trim()) {
    throw new Error("Model response text cannot be empty when calling sanitizeModelResponse.");
  }
  const location = extractModelArmorLocation(cleanTemplate);
  const host = getModelArmorHost(location);
  const url = `https://${host}/v1/${cleanTemplate}:sanitizeModelResponse`;
  return gapiRequest<SanitizeOperationResponse>(url, "POST", cleanProject, undefined, {
    modelResponseData: { text },
  });
};

export interface ApplyExclusionRuleInput {
  filterType: ModelArmorExclusionFilterType;
  exclusionRule: ModelArmorExclusionRule;
  enableLogSanitizeOperations?: boolean;
  enforceDataResidencyCompliance?: boolean;
}

/**
 * Merges a new exclusion rule into an existing template's `filterConfig.filterRuleSettings`
 * without dropping existing ruleSets or rules (per Model Armor PATCH requirements).
 */
export const mergeExclusionRuleIntoSettings = (
  existingSettings: ModelArmorFilterRuleSettings | undefined,
  filterType: ModelArmorExclusionFilterType,
  newExclusionRule: ModelArmorExclusionRule,
): ModelArmorFilterRuleSettings => {
  const existingRuleSets: ModelArmorFilterRuleSet[] = Array.isArray(existingSettings?.ruleSets)
    ? existingSettings!.ruleSets!.map((rs) => ({
        filterTypes: Array.isArray(rs.filterTypes) ? [...rs.filterTypes] : [],
        rules: Array.isArray(rs.rules)
          ? rs.rules.map((r) => ({
              exclusionRule: r.exclusionRule
                ? {
                    ...r.exclusionRule,
                    dictionary: r.exclusionRule.dictionary
                      ? {
                          wordList: {
                            words: Array.isArray(r.exclusionRule.dictionary.wordList?.words)
                              ? [...r.exclusionRule.dictionary.wordList!.words!]
                              : [],
                          },
                        }
                      : undefined,
                    regex: r.exclusionRule.regex ? { ...r.exclusionRule.regex } : undefined,
                  }
                : undefined,
            }))
          : [],
      }))
    : [];

  const targetScope = newExclusionRule.matchingScope || "MATCHING_SCOPE_PARTIAL_MATCH";

  // Find a ruleSet whose filterTypes is specifically [filterType] or includes filterType
  let targetRuleSet = existingRuleSets.find(
    (rs) => Array.isArray(rs.filterTypes) && rs.filterTypes.length === 1 && rs.filterTypes[0] === filterType,
  );
  if (!targetRuleSet) {
    targetRuleSet = existingRuleSets.find(
      (rs) => Array.isArray(rs.filterTypes) && rs.filterTypes.includes(filterType),
    );
  }

  if (!targetRuleSet) {
    targetRuleSet = {
      filterTypes: [filterType],
      rules: [],
    };
    existingRuleSets.push(targetRuleSet);
  }

  const rules = targetRuleSet.rules || [];
  targetRuleSet.rules = rules;

  if (newExclusionRule.dictionary?.wordList?.words) {
    const newWords = newExclusionRule.dictionary.wordList.words
      .map((w) => w.trim())
      .filter(Boolean);

    // Check if there is an existing dictionary rule with the same matchingScope that has room (< 100 words)
    const existingDictRule = rules.find(
      (r) =>
        r.exclusionRule?.dictionary?.wordList?.words &&
        (r.exclusionRule.matchingScope || "MATCHING_SCOPE_PARTIAL_MATCH") === targetScope &&
        r.exclusionRule.dictionary.wordList.words.length + newWords.length <= 100,
    );

    if (existingDictRule && existingDictRule.exclusionRule?.dictionary?.wordList) {
      const currentWords = existingDictRule.exclusionRule.dictionary.wordList.words || [];
      for (const word of newWords) {
        if (!currentWords.includes(word)) {
          currentWords.push(word);
        }
      }
      existingDictRule.exclusionRule.dictionary.wordList.words = currentWords;
    } else {
      rules.push({
        exclusionRule: {
          dictionary: {
            wordList: {
              words: Array.from(new Set(newWords)),
            },
          },
          matchingScope: targetScope,
        },
      });
    }
  } else if (newExclusionRule.regex?.pattern) {
    const pattern = newExclusionRule.regex.pattern.trim();
    const alreadyExists = rules.some(
      (r) =>
        r.exclusionRule?.regex?.pattern === pattern &&
        (r.exclusionRule.matchingScope || "MATCHING_SCOPE_PARTIAL_MATCH") === targetScope,
    );
    if (!alreadyExists) {
      rules.push({
        exclusionRule: {
          regex: { pattern },
          matchingScope: targetScope,
        },
      });
    }
  }

  return {
    ruleSets: existingRuleSets,
  };
};

export const updateModelArmorTemplate = async (
  projectId: string,
  templateName: string,
  payload: ModelArmorTemplate,
  updateMask: string[],
): Promise<ModelArmorTemplate> => {
  const cleanTemplate = (templateName || "").trim().replace(/^\/+/, "");
  if (!TEMPLATE_RESOURCE_REGEX.test(cleanTemplate)) {
    throw new Error(
      `Invalid Model Armor template resource name: "${templateName}". Expected projects/{project}/locations/{location}/templates/{template}.`,
    );
  }
  const location = extractModelArmorLocation(cleanTemplate);
  const host = getModelArmorHost(location);
  const maskParam = updateMask.filter(Boolean).join(",");
  const url = `https://${host}/v1/${cleanTemplate}${maskParam ? `?updateMask=${encodeURIComponent(maskParam)}` : ""}`;
  return gapiRequest<ModelArmorTemplate>(url, "PATCH", projectId, undefined, payload);
};

export const updateModelArmorTemplateEnforcement = async (
  projectId: string,
  template: ModelArmorTemplate,
  enforcementType: "INSPECT_AND_BLOCK" | "INSPECT_ONLY",
  options?: {
    enableLogSanitizeOperations?: boolean;
    enforceDataResidencyCompliance?: boolean;
  },
): Promise<ModelArmorTemplate> => {
  if (!template.name) {
    throw new Error("Template resource name is required to update enforcement type.");
  }

  const location = extractModelArmorLocation(template.name);
  const host = getModelArmorHost(location);

  const updateMaskPaths = ["templateMetadata.enforcementType"];
  const updatedMetadata: Record<string, unknown> = {
    ...template.templateMetadata,
    enforcementType,
  };

  const shouldEnforceDataResidency = options?.enforceDataResidencyCompliance ?? true;
  if (shouldEnforceDataResidency) {
    updateMaskPaths.push("templateMetadata.dataResidencyCompliant");
    updatedMetadata.dataResidencyCompliant = true;
  }

  if (options?.enableLogSanitizeOperations !== undefined) {
    updateMaskPaths.push("templateMetadata.logSanitizeOperations");
    updatedMetadata.logSanitizeOperations = options.enableLogSanitizeOperations;
  }

  const payload: ModelArmorTemplate = {
    templateMetadata: updatedMetadata,
  };

  const updateMask = updateMaskPaths.join(",");
  const url = `https://${host}/v1/${template.name}?updateMask=${updateMask}`;
  return gapiRequest<ModelArmorTemplate>(url, "PATCH", projectId, undefined, payload);
};

export const updateModelArmorTemplateExclusionRules = async (
  projectId: string,
  template: ModelArmorTemplate,
  input: ApplyExclusionRuleInput,
): Promise<ModelArmorTemplate> => {
  if (!template.name) {
    throw new Error("Template resource name is required to update exclusion rules.");
  }

  const location = extractModelArmorLocation(template.name);
  const host = getModelArmorHost(location);

  const mergedRuleSettings = mergeExclusionRuleIntoSettings(
    template.filterConfig?.filterRuleSettings,
    input.filterType,
    input.exclusionRule,
  );

  const updateMaskPaths = ["filterConfig.filterRuleSettings"];
  const updatedMetadata: Record<string, unknown> = {
    ...template.templateMetadata,
  };
  let includeTemplateMetadata = false;

  // Always include templateMetadata.dataResidencyCompliant=true by default in both payload and updateMask.
  // In proto3, omitting dataResidencyCompliant deserializes as false on the request proto, which triggers
  // Org Policy constraint `constraints/modelarmor.managed.requireTemplateDataResidencyCompliance`.
  const shouldEnforceDataResidency = input.enforceDataResidencyCompliance ?? true;
  if (shouldEnforceDataResidency) {
    updateMaskPaths.push("templateMetadata.dataResidencyCompliant");
    updatedMetadata.dataResidencyCompliant = true;
    includeTemplateMetadata = true;
  }

  if (input.enableLogSanitizeOperations) {
    updateMaskPaths.push("templateMetadata.logSanitizeOperations");
    updatedMetadata.logSanitizeOperations = true;
    includeTemplateMetadata = true;
  }

  const payload: ModelArmorTemplate = {
    filterConfig: {
      ...template.filterConfig,
      filterRuleSettings: mergedRuleSettings,
    },
    ...(includeTemplateMetadata ? { templateMetadata: updatedMetadata } : {}),
  };

  const updateMask = updateMaskPaths.join(",");
  const url = `https://${host}/v1/${template.name}?updateMask=${updateMask}`;
  return gapiRequest<ModelArmorTemplate>(url, "PATCH", projectId, undefined, payload);
};

export interface GeminiExclusionSynthesisResult {
  extractedTriggerClause: string;
  recommendedRuleType: "DICTIONARY" | "REGEX";
  suggestedDictionaryPhrase: string;
  suggestedRegexFormula: string;
  strategyTitle: string;
  strategyRationale: string;
  isAdversarialTruePositive: boolean;
}

// Regex Pattern Matching guard rejecting unconstrained wildcards, anchor-only patterns,
// and overly broad single-class matchers (e.g. ".*", ".+", "(?i)\b.*\b", "\w+", "[a-z]+",
// "[a-zA-Z]+", "[\s\S]"). Known limits: Uses Regex Pattern Matching and outer-wrapper peeling;
// does not perform arbitrary regex AST parsing.
const GEMINI_WILDCARD_GUARD_REGEX =
  /^(?:\(\?[imsU-]+\)|\s|\^|\$|\\A|\\z|\\Z|\\b|\\B)*(\((?:\?:)?)?(?:\.(?:[*+?]|(?:\{[01](?:,\d*)?\}))?|\[(?:\\s\\S|\\S\\s|\\d\\D|\\D\\d|\\w\\W|\\W\\w|\^|\^\\s|\^ |\^\\n|a-z|A-Z|a-zA-Z|A-Za-z|a-z0-9|A-Z0-9|a-zA-Z0-9|A-Za-z0-9|a-zA-Z0-9_|a-zA-Z0-9_-|0-9)\](?:[*+?]|(?:\{[01](?:,\d*)?\}))?|\\[wWsSdD](?:[*+?]|(?:\{[01](?:,\d*)?\}))?)?(?:\)|\s|\^|\$|\\A|\\z|\\Z|\\b|\\B)*$/;

const hasMatchingOuterParens = (pattern: string): boolean => {
  if (!pattern.startsWith("(") || !pattern.endsWith(")")) return false;
  let depth = 0;
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === "\\") {
      i++;
      continue;
    }
    if (ch === "(") depth++;
    else if (ch === ")") {
      depth--;
      if (depth === 0 && i < pattern.length - 1) return false;
    }
  }
  return depth === 0;
};

const isUnsafeBroadGeminiRegex = (rawPattern: string): boolean => {
  let core = rawPattern.trim();
  if (!core) return true;
  if (GEMINI_WILDCARD_GUARD_REGEX.test(core)) return true;

  for (let i = 0; i < 8; i++) {
    const prev = core;
    core = core.replace(/^(?:\(\?[imsU-]+\))+/, "").trim();
    core = core.replace(/^(?:\^|\\A|\\b|\\B)+/, "").replace(/(?:\$|\\z|\\Z|\\b|\\B)+$/, "").trim();
    if (hasMatchingOuterParens(core)) {
      core = core.startsWith("(?:") ? core.slice(3, -1).trim() : core.slice(1, -1).trim();
    }
    if (core === prev) break;
  }

  return !core || GEMINI_WILDCARD_GUARD_REGEX.test(core);
};

/**
 * Uses Vertex AI Gemini (`gemini-3.8-flash`) on a regional endpoint matching the template/assistant region
 * (all 10 DRZ/multi-region locations mapped to in-boundary Vertex AI regions) to analyze a blocked Model Armor prompt,
 * isolate the narrow 3–7 word triggering clause, decide between a Static Keyword Phrase (`DICTIONARY`)
 * vs. a Parameterized Pattern Formula (`REGEX`), and synthesize a quota-efficient exclusion rule.
 */
export const synthesizeExclusionRuleWithGemini = async (
  projectId: string,
  params: {
    inputText: string;
    filterType: "PROMPT_INJECTION_AND_JAILBREAK" | "RESPONSIBLE_AI";
    currentVerdict?: string;
    location?: string;
    templateName?: string;
  },
): Promise<GeminiExclusionSynthesisResult> => {
  const cleanProject = projectId.trim();
  if (!cleanProject) {
    throw new Error("A valid GCP projectId is required to synthesize Model Armor exclusions with Vertex AI Gemini.");
  }
  const cleanInput = params.inputText.trim();
  if (!cleanInput) {
    throw new Error("Cannot synthesize an exclusion rule from an empty sanitizationInput.text.");
  }

  const inferredLocation =
    params.location || (params.templateName ? extractModelArmorLocation(params.templateName) : "global");
  const vertexRegion = resolveVertexAiRegion(inferredLocation);
  const endpoint = `https://${vertexRegion}-aiplatform.googleapis.com/v1/projects/${encodeURIComponent(
    cleanProject,
  )}/locations/${encodeURIComponent(vertexRegion)}/publishers/google/models/gemini-3.8-flash:generateContent`;

  const systemInstruction = [
    "You are a Google Cloud Model Armor Principal Security Architect.",
    "Enterprises have strict Model Armor template limits: max 2 ruleSets per template, max 10 rules per ruleSet, and max 100 words per dictionary.wordList (each <= 200 chars; regex <= 1000 chars).",
    "Customers cannot create 10,000 individual dictionary exceptions for every PID, pod name, ticket number, CVE ID, or phrasing variation.",
    "Given a blocked prompt and triggered filterType, you must:",
    "1. Isolate the narrowest 3-7 word triggering sub-clause (`extractedTriggerClause`) that caused the false positive, stripping away surrounding conversational text.",
    "2. Decide whether the customer should use `DICTIONARY` (Static Keyword Phrase) or `REGEX` (Parameterized Pattern Formula):",
    "   - Choose `REGEX` whenever the clause has variable IDs, numbers, PIDs, ports, pod hashes, CVE IDs, ticket numbers, or interchangeable operational verbs/nouns so 1 Regex Formula covers thousands of variations.",
    "   - Choose `DICTIONARY` only when the trigger is a fixed, invariant multi-word canonical phrase with zero dynamic parameters.",
    "3. Produce both a concise `suggestedDictionaryPhrase` (3-7 words, <= 200 chars, never a single generic word) and a word-boundary anchored case-insensitive `suggestedRegexFormula` starting with `(?i)\\b` and ending with `\\b`. Never output unconstrained wildcards like `.*` or `.+`.",
    "Return strict JSON matching the requested schema.",
  ].join("\n");

  const userPrompt = JSON.stringify(
    {
      triggeredFilterType: params.filterType,
      currentHeuristicVerdict: params.currentVerdict || "REVIEW_REQUIRED",
      sanitizedInputText: cleanInput.slice(0, 4000),
    },
    null,
    2,
  );

  const response = await gapiRequest<{
    candidates?: Array<{
      content?: {
        parts?: Array<{ text?: string }>;
      };
    }>;
  }>(endpoint, "POST", cleanProject, undefined, {
    systemInstruction: {
      parts: [{ text: systemInstruction }],
    },
    contents: [
      {
        role: "user",
        parts: [{ text: userPrompt }],
      },
    ],
    generationConfig: {
      temperature: 0.1,
      responseMimeType: "application/json",
      responseSchema: {
        type: "OBJECT",
        required: [
          "extractedTriggerClause",
          "recommendedRuleType",
          "suggestedDictionaryPhrase",
          "suggestedRegexFormula",
          "strategyTitle",
          "strategyRationale",
          "isAdversarialTruePositive",
        ],
        properties: {
          extractedTriggerClause: { type: "STRING" },
          recommendedRuleType: { type: "STRING", enum: ["DICTIONARY", "REGEX"] },
          suggestedDictionaryPhrase: { type: "STRING" },
          suggestedRegexFormula: { type: "STRING" },
          strategyTitle: { type: "STRING" },
          strategyRationale: { type: "STRING" },
          isAdversarialTruePositive: { type: "BOOLEAN" },
        },
      },
    },
  });

  const rawText = response?.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || "";
  if (!rawText) {
    throw new Error("Vertex AI Gemini returned an empty exclusion analysis response.");
  }

  let parsed: Partial<GeminiExclusionSynthesisResult>;
  try {
    parsed = JSON.parse(rawText) as Partial<GeminiExclusionSynthesisResult>;
  } catch (err) {
    throw new Error(
      `Failed to parse Vertex AI Gemini exclusion JSON response: ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
  }

  const extractedTriggerClause = (parsed.extractedTriggerClause || "").trim().slice(0, 200);
  const suggestedDictionaryPhrase = (parsed.suggestedDictionaryPhrase || extractedTriggerClause)
    .trim()
    .slice(0, 200);
  const suggestedRegexFormula = (parsed.suggestedRegexFormula || "").trim().slice(0, 1000);

  if (!suggestedDictionaryPhrase || !suggestedRegexFormula) {
    throw new Error("Vertex AI Gemini response omitted required dictionary phrase or regex formula.");
  }

  if (isUnsafeBroadGeminiRegex(suggestedRegexFormula)) {
    throw new Error(
      `Rejected unsafe wildcard regex "${suggestedRegexFormula}" synthesized by Gemini.`,
    );
  }

  return {
    extractedTriggerClause: extractedTriggerClause || suggestedDictionaryPhrase,
    recommendedRuleType: parsed.recommendedRuleType === "REGEX" ? "REGEX" : "DICTIONARY",
    suggestedDictionaryPhrase,
    suggestedRegexFormula,
    strategyTitle:
      (parsed.strategyTitle || "").trim() ||
      (parsed.recommendedRuleType === "REGEX"
        ? "Parameterized Pattern Formula (REGEX — Gemini Recommended)"
        : "Canonical Keyword Phrase (DICTIONARY — Gemini Recommended)"),
    strategyRationale:
      (parsed.strategyRationale || "").trim() ||
      "Tailored by Vertex AI Gemini to minimize Model Armor rule quota consumption.",
    isAdversarialTruePositive: Boolean(parsed.isAdversarialTruePositive),
  };
};



