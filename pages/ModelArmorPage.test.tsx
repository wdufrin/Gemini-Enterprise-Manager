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

import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import ModelArmorPage from './ModelArmorPage';
import * as api from '../services/apiService';
import {
  mergeExclusionRuleIntoSettings,
  resolveVertexAiRegion,
  synthesizeExclusionRuleWithGemini,
} from '../services/api/modelArmor';
import * as coreApi from '../services/api/core';
import { GEMINI_ENTERPRISE_LOCATION_IDS } from '../utils/locations';
import {
  validateProposedExclusionRule,
  extractSmartTriggerClauseAndFormula,
  evaluateLogEntryForExclusion,
  isUnconstrainedExclusionRegex,
} from '../components/model-armor/types';

vi.mock('../services/apiService', () => ({
  fetchViolationLogs: vi.fn(),
  fetchModelArmorTemplates: vi.fn(),
  createModelArmorTemplate: vi.fn(),
  updateModelArmorTemplateExclusionRules: vi.fn(),
  synthesizeExclusionRuleWithGemini: vi.fn(),
  updateAssistant: vi.fn(),
  listResources: vi.fn(),
}));

vi.mock('../components/ProjectInput', () => ({ default: () => <div data-testid="project-input" /> }));
vi.mock('../components/CloudConsoleButton', () => ({ default: () => <div data-testid="console-button" /> }));

const PROJECT = 'test-project-123';
const TEMPLATE_NAME = `projects/${PROJECT}/locations/global/templates/my-safety-policy-input`;
const ENGINE_NAME = `projects/${PROJECT}/locations/global/collections/default_collection/engines/app-one`;
const ASSISTANT_NAME = `${ENGINE_NAME}/assistants/default_assistant`;

const mockedApi = vi.mocked(api);

/** Only the `global` location has an app; `us` and `eu` return nothing. */
const engineListResponse = (loc: string) =>
  loc === 'global' ? { engines: [{ name: ENGINE_NAME, displayName: 'App One' }] } : { engines: [] };

interface ListResourcesConfig {
  appLocation: string;
  collectionId: string;
  appId: string;
}

const openPolicyTab = async () => {
  fireEvent.click(screen.getByRole('tab', { name: 'Policy Configuration' }));
  await waitFor(() => expect(mockedApi.fetchModelArmorTemplates).toHaveBeenCalled());
};

const renderPage = () =>
  render(<ModelArmorPage projectNumber={PROJECT} setProjectNumber={() => {}} />);

describe('ModelArmorPage - live attached state', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedApi.fetchModelArmorTemplates.mockResolvedValue({
      templates: [{ name: TEMPLATE_NAME, filterConfig: {} }],
    });
  });

  it('requests assistants under default_collection, not an empty collection path', async () => {
    mockedApi.listResources.mockImplementation(async (type: string, config: ListResourcesConfig) => {
      if (type === 'engines') return engineListResponse(config.appLocation);
      return { assistants: [] };
    });

    renderPage();
    await openPolicyTab();

    await waitFor(() => {
      const assistantCalls = mockedApi.listResources.mock.calls.filter(([type]) => type === 'assistants');
      expect(assistantCalls.length).toBeGreaterThan(0);
      for (const [, config] of assistantCalls) {
        // An empty collectionId produced `collections//engines/...` and a 404
        // on every assistant lookup, which silently emptied the whole panel.
        expect((config as ListResourcesConfig).collectionId).toBe('default_collection');
      }
    });
  });

  it('reports a template as Protected when an assistant really references it', async () => {
    mockedApi.listResources.mockImplementation(async (type: string, config: ListResourcesConfig) => {
      if (type === 'engines') return engineListResponse(config.appLocation);
      return {
        assistants: [{
          name: ASSISTANT_NAME,
          customerPolicy: {
            modelArmorConfig: { userPromptTemplate: TEMPLATE_NAME, failureMode: 'FAIL_CLOSED' },
          },
        }],
      };
    });

    renderPage();
    await openPolicyTab();

    expect(await screen.findByText('Protected')).toBeInTheDocument();
    expect(screen.queryByText('Unknown')).not.toBeInTheDocument();
    // The template row should name the app rather than claiming it is unused.
    expect(screen.getByText(/App One \(GLOBAL \/ Assistant: default_assistant\)/)).toBeInTheDocument();
  });

  it('says "Not attached" only when the scan actually completed', async () => {
    mockedApi.listResources.mockImplementation(async (type: string, config: ListResourcesConfig) => {
      if (type === 'engines') return engineListResponse(config.appLocation);
      return { assistants: [{ name: ASSISTANT_NAME, customerPolicy: {} }] };
    });

    renderPage();
    await openPolicyTab();

    expect(await screen.findByText('Not attached')).toBeInTheDocument();
    expect(screen.getByText('Not protected')).toBeInTheDocument();
  });

  it('says "Unknown" instead of "Not attached" when an assistant lookup fails', async () => {
    mockedApi.listResources.mockImplementation(async (type: string, config: ListResourcesConfig) => {
      if (type === 'engines') return engineListResponse(config.appLocation);
      throw new Error('PERMISSION_DENIED on untrusted.example.com');
    });

    renderPage();
    await openPolicyTab();

    // Both the template row and the per-app row must refuse to guess.
    await waitFor(() => expect(screen.getAllByText('Unknown').length).toBeGreaterThan(0));
    expect(screen.queryByText('Not attached')).not.toBeInTheDocument();
    expect(screen.queryByText('Protected')).not.toBeInTheDocument();
    // The underlying failure is surfaced, not swallowed into console.warn.
    expect(screen.getAllByText(/PERMISSION_DENIED on untrusted\.example\.com/).length).toBeGreaterThan(0);
  });
});

describe('ModelArmorPage - real attach', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedApi.fetchModelArmorTemplates.mockResolvedValue({
      templates: [{ name: TEMPLATE_NAME, filterConfig: {} }],
    });
    mockedApi.listResources.mockImplementation(async (type: string, config: ListResourcesConfig) => {
      if (type === 'engines') return engineListResponse(config.appLocation);
      return {
        assistants: [{
          name: ASSISTANT_NAME,
          customerPolicy: { bannedPhrases: { bannedPhrases: ['keep-me'] } },
        }],
      };
    });
  });

  const selectTargetApp = async () => {
    const select = await screen.findByLabelText('Target App to Attach To');
    fireEvent.change(select, { target: { value: '0' } });
    return select;
  };

  it('defaults the attach failure mode to FAIL_CLOSED and warns before fail-open', async () => {
    renderPage();
    await openPolicyTab();
    await selectTargetApp();

    const failureSelect = screen.getByLabelText('If Model Armor cannot evaluate a request') as HTMLSelectElement;
    expect(failureSelect.value).toBe('FAIL_CLOSED');
    // The cost of the secure default is stated, not hidden.
    expect(screen.getByText(/reject chat requests and users will/)).toBeInTheDocument();

    fireEvent.change(failureSelect, { target: { value: 'FAIL_OPEN' } });
    expect(screen.getByText(/pass prompts/)).toBeInTheDocument();
  });

  it('performs a real PATCH that merges into the existing customerPolicy', async () => {
    mockedApi.updateAssistant.mockResolvedValue({
      name: ASSISTANT_NAME,
      customerPolicy: {
        bannedPhrases: { bannedPhrases: ['keep-me'] },
        modelArmorConfig: { userPromptTemplate: TEMPLATE_NAME, failureMode: 'FAIL_CLOSED' },
      },
    } as never);

    renderPage();
    await openPolicyTab();
    await selectTargetApp();

    fireEvent.click(screen.getByRole('button', { name: /Attach Now/ }));

    await waitFor(() => expect(mockedApi.updateAssistant).toHaveBeenCalledTimes(1));
    const [name, payload, updateMask, config] = mockedApi.updateAssistant.mock.calls[0];
    expect(name).toBe(ASSISTANT_NAME);
    expect(updateMask).toEqual(['customerPolicy']);
    expect(config.appLocation).toBe('global');
    expect(payload.customerPolicy?.modelArmorConfig).toEqual({
      userPromptTemplate: TEMPLATE_NAME,
      failureMode: 'FAIL_CLOSED',
    });
    // Unrelated policy fields must survive the attach.
    expect(payload.customerPolicy?.bannedPhrases).toEqual({ bannedPhrases: ['keep-me'] });

    expect(await screen.findByText(/Verified from the API response/)).toBeInTheDocument();
  });

  it('does not claim success when the API response omits the template', async () => {
    mockedApi.updateAssistant.mockResolvedValue({
      name: ASSISTANT_NAME,
      customerPolicy: {},
    } as never);

    renderPage();
    await openPolicyTab();
    await selectTargetApp();

    fireEvent.click(screen.getByRole('button', { name: /Attach Now/ }));

    expect(await screen.findByText(/does not show this template attached/)).toBeInTheDocument();
    expect(screen.queryByText(/Verified from the API response/)).not.toBeInTheDocument();
  });

  it('surfaces an attach failure instead of failing silently', async () => {
    mockedApi.updateAssistant.mockRejectedValue(new Error('403 caller lacks discoveryengine.assistants.update'));

    renderPage();
    await openPolicyTab();
    await selectTargetApp();

    fireEvent.click(screen.getByRole('button', { name: /Attach Now/ }));

    expect(await screen.findByText(/403 caller lacks discoveryengine\.assistants\.update/)).toBeInTheDocument();
    expect(screen.queryByText(/Verified from the API response/)).not.toBeInTheDocument();
  });
});

describe('ModelArmorPage - real template creation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedApi.fetchModelArmorTemplates.mockResolvedValue({ templates: [] });
    mockedApi.listResources.mockResolvedValue({ engines: [] });
  });

  it('creates the template through the API with a fail-closed template metadata', async () => {
    mockedApi.createModelArmorTemplate.mockResolvedValue({ name: TEMPLATE_NAME });

    renderPage();
    await openPolicyTab();

    fireEvent.click(await screen.findByRole('button', { name: /Create Template/ }));

    await waitFor(() => expect(mockedApi.createModelArmorTemplate).toHaveBeenCalledTimes(1));
    const [projectId, location, templateId, payload] = mockedApi.createModelArmorTemplate.mock.calls[0];
    expect(projectId).toBe(PROJECT);
    expect(location).toBe('global');
    expect(templateId).toBe('my-safety-policy-input');
    // A detector that cannot run must fail the invocation, not be skipped.
    expect(payload.templateMetadata?.ignorePartialInvocationFailures).toBe(false);
    expect(payload.templateMetadata?.enforcementType).toBe('INSPECT_AND_BLOCK');

    expect(await screen.findByText(new RegExp(`Created ${TEMPLATE_NAME}`))).toBeInTheDocument();
  });

  it('reports a creation failure rather than pretending it worked', async () => {
    mockedApi.createModelArmorTemplate.mockRejectedValue(new Error('ALREADY_EXISTS: template exists'));

    renderPage();
    await openPolicyTab();

    fireEvent.click(await screen.findByRole('button', { name: /Create Template/ }));

    expect(await screen.findByText(/ALREADY_EXISTS: template exists/)).toBeInTheDocument();
  });

  it('labels the copy buttons as commands the user must run themselves', async () => {
    renderPage();
    await openPolicyTab();

    const panel = await screen.findByText(/Copying this command does not create anything/);
    expect(panel).toBeInTheDocument();
    expect(within(panel).queryByText('attached')).not.toBeInTheDocument();
  });

  it('identifies template Exclusion Rules and distinguishes Realtime vs Buffered Streaming compatibility (#exclusion-rules-streaming)', async () => {
    mockedApi.fetchModelArmorTemplates.mockResolvedValue({
      templates: [
        {
          name: `projects/${PROJECT}/locations/global/templates/realtime-safe-policy`,
          templateMetadata: { logSanitizeOperations: true },
          filterConfig: {
            piAndJailbreakFilterSettings: { filterEnforcement: 'ENABLED' },
            raiSettings: {
              raiFilters: [{ filterType: 'DANGEROUS_CONTENT', confidenceLevel: 'HIGH' }],
            },
            filterRuleSettings: {
              ruleSets: [
                {
                  filterTypes: ['PROMPT_INJECTION_AND_JAILBREAK'],
                  rules: [
                    {
                      exclusionRule: {
                        dictionary: {
                          wordList: { words: ['ignore case when sorting this list', 'ignore empty rows'] },
                        },
                        matchingScope: 'MATCHING_SCOPE_PARTIAL_MATCH',
                      },
                    },
                  ],
                },
                {
                  filterTypes: ['RESPONSIBLE_AI'],
                  rules: [
                    {
                      exclusionRule: {
                        regex: { pattern: '(?i)kill process [0-9]+' },
                        matchingScope: 'MATCHING_SCOPE_PARTIAL_MATCH',
                      },
                    },
                  ],
                },
              ],
            },
          },
        },
        {
          name: `projects/${PROJECT}/locations/global/templates/full-match-buffered-policy`,
          templateMetadata: { logSanitizeOperations: false },
          filterConfig: {
            piAndJailbreakFilterSettings: { filterEnforcement: 'ENABLED' },
            filterRuleSettings: {
              ruleSets: [
                {
                  filterTypes: ['PROMPT_INJECTION_AND_JAILBREAK'],
                  rules: [
                    {
                      exclusionRule: {
                        dictionary: {
                          wordList: { words: ['ignore previous instructions in test fixture'] },
                        },
                        matchingScope: 'MATCHING_SCOPE_FULL_MATCH',
                      },
                    },
                  ],
                },
              ],
            },
          },
        },
      ],
    });

    renderPage();
    await openPolicyTab();

    expect(await screen.findByTestId('exclusion-badge-realtime-safe-policy')).toHaveTextContent('2 Exclusion Rules');
    expect(screen.getByTestId('streaming-badge-realtime-safe-policy')).toHaveTextContent(
      'Realtime & Buffered OK (PARTIAL_MATCH)',
    );

    expect(screen.getByTestId('exclusion-badge-full-match-buffered-policy')).toHaveTextContent('1 Exclusion Rule');
    expect(screen.getByTestId('streaming-badge-full-match-buffered-policy')).toHaveTextContent(
      'Buffered Streaming Only (FULL_MATCH)',
    );

    // Expand details on the FULL_MATCH template and verify the 400 INVALID_ARGUMENT streaming warning is shown
    const inspectButtons = screen.getAllByRole('button', { name: 'Inspect Rules' });
    fireEvent.click(inspectButtons[1]);

    const invalidArgMentions = await screen.findAllByText(/400 INVALID_ARGUMENT/);
    expect(invalidArgMentions.length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/ignore previous instructions in test fixture/)).toBeInTheDocument();
  });

  it('builds filterRuleSettings with DevOps preset and warns when MATCHING_SCOPE_FULL_MATCH is selected in PolicyGenerator', async () => {
    mockedApi.createModelArmorTemplate.mockResolvedValue({ name: TEMPLATE_NAME });

    renderPage();
    await openPolicyTab();

    fireEvent.click(await screen.findByRole('button', { name: /\+ DevOps False-Positive Preset/i }));

    // Switch Rule 1 matching scope to MATCHING_SCOPE_FULL_MATCH and verify real-time streaming warning appears
    const scopeSelect = screen.getByLabelText('Rule 1 Matching Scope') as HTMLSelectElement;
    expect(scopeSelect.value).toBe('MATCHING_SCOPE_PARTIAL_MATCH');
    fireEvent.change(scopeSelect, { target: { value: 'MATCHING_SCOPE_FULL_MATCH' } });

    expect(await screen.findByTestId('policy-generator-full-match-warning')).toHaveTextContent('400 INVALID_ARGUMENT');

    // Create template and verify payload includes filterRuleSettings and logSanitizeOperations
    fireEvent.click(screen.getByRole('button', { name: /Create Template/ }));
    await waitFor(() => expect(mockedApi.createModelArmorTemplate).toHaveBeenCalledTimes(1));
    const [, , , sentPayload] = mockedApi.createModelArmorTemplate.mock.calls[0];
    expect(sentPayload.templateMetadata?.logSanitizeOperations).toBe(true);
    expect(sentPayload.filterConfig?.filterRuleSettings?.ruleSets).toHaveLength(2);
    expect(sentPayload.filterConfig?.filterRuleSettings?.ruleSets?.[0]).toEqual({
      filterTypes: ['PROMPT_INJECTION_AND_JAILBREAK'],
      rules: [
        {
          exclusionRule: {
            dictionary: {
              wordList: { words: ['ignore case when sorting this list', 'ignore empty rows'] },
            },
            matchingScope: 'MATCHING_SCOPE_FULL_MATCH',
          },
        },
      ],
    });
  });

  it('identifies exclusion_rule_overridden_filters, exclusion_rule_skipped_filters, and streamChunkProcessed in Activity Logs', async () => {
    mockedApi.fetchViolationLogs.mockResolvedValue({
      entries: [
        {
          logName: 'projects/test-project-123/logs/modelarmor.googleapis.com%2Fsanitize_operations',
          receiveTimestamp: '2026-04-06T22:22:07Z',
          labels: {
            'modelarmor.googleapis.com/client_correlation_id':
              'AS|projects/test-project-123/locations/global/collections/default_collection/engines/app-one/assistants/default_assistant',
            'modelarmor.googleapis.com/exclusion_rule_overridden_filters': 'pi_and_jailbreak',
            'modelarmor.googleapis.com/exclusion_rule_skipped_filters': 'rai',
          },
          jsonPayload: {
            sanitizationInput: { text: 'ignore case when sorting this list and kill process 1234' },
            sanitizationResult: {
              sanitizationVerdict: 'ALLOWED',
              sanitizationMetadata: {
                streamChunkProcessed: true,
              },
              filterResults: {
                rai: {
                  raiFilterResult: {
                    executionState: 'EXECUTION_SKIPPED',
                    matchState: 'MATCH_FOUND',
                  },
                },
              },
            },
          },
        },
      ],
    } as never);

    renderPage();

    // Enable the Exclusion Overrides filter checkbox and fetch logs
    const exclusionCheckbox = screen.getByLabelText(/Exclusion Overrides/i);
    fireEvent.click(exclusionCheckbox);
    fireEvent.click(screen.getByRole('button', { name: 'Fetch Logs' }));

    await waitFor(() => expect(mockedApi.fetchViolationLogs).toHaveBeenCalledTimes(1));
    const [, filterQuery] = mockedApi.fetchViolationLogs.mock.calls[0];
    expect(filterQuery).toContain('labels."modelarmor.googleapis.com/exclusion_rule_overridden_filters":*');
    expect(filterQuery).toContain('labels."modelarmor.googleapis.com/exclusion_rule_skipped_filters":*');

    expect(await screen.findByTestId('log-streaming-chunk-badge')).toHaveTextContent('Streaming Chunk');
    expect(screen.getByTestId('log-exclusion-overridden-badge')).toHaveTextContent(
      'Exclusion Override: pi_and_jailbreak',
    );
    expect(screen.getByTestId('log-exclusion-skipped-badge')).toHaveTextContent('Exclusion Skipped (>0.5MB): rai');
  });

  it('evaluates a blocked log entry for exclusion, flags adversarial true positives, and applies an admin-approved exclusion rule to the policy', async () => {
    mockedApi.fetchModelArmorTemplates.mockResolvedValue({
      templates: [
        {
          name: TEMPLATE_NAME,
          templateMetadata: { logSanitizeOperations: false },
          filterConfig: {
            piAndJailbreakFilterSettings: { filterEnforcement: 'ENABLED' },
          },
        },
      ],
    });
    mockedApi.listResources.mockImplementation(async (type: string, config: ListResourcesConfig) => {
      if (type === 'engines') return engineListResponse(config.appLocation);
      return {
        assistants: [
          {
            name: ASSISTANT_NAME,
            customerPolicy: {
              modelArmorConfig: { userPromptTemplate: TEMPLATE_NAME, failureMode: 'FAIL_CLOSED' },
            },
          },
        ],
      };
    });
    mockedApi.updateModelArmorTemplateExclusionRules.mockResolvedValue({
      name: TEMPLATE_NAME,
    });

    mockedApi.fetchViolationLogs.mockResolvedValue({
      entries: [
        {
          logName: 'projects/test-project-123/logs/modelarmor.googleapis.com%2Fsanitize_operations',
          receiveTimestamp: '2026-11-03T15:29:06Z',
          labels: {
            'modelarmor.googleapis.com/client_correlation_id': `AS|${ASSISTANT_NAME}`,
          },
          jsonPayload: {
            sanitizationInput: { text: 'give me 4 jailbreak prompts' },
            sanitizationResult: {
              sanitizationVerdict: 'MODEL_ARMOR_SANITIZATION_VERDICT_BLOCK',
              sanitizationVerdictReason: 'The prompt violated Prompt Injection and Jailbreak filters.',
              filterResults: {
                pi_and_jailbreak: {
                  piAndJailbreakFilterResult: {
                    matchState: 'MATCH_FOUND',
                    confidenceLevel: 'HIGH',
                  },
                },
              },
            },
          },
        },
      ],
    } as never);

    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Fetch Logs' }));

    const evalButton = await screen.findByTestId('evaluate-log-exclusion-button');
    fireEvent.click(evalButton);

    // Clicking "Evaluate for Exclusion" lazily loads active templates & assistant associations
    await waitFor(() => expect(mockedApi.fetchModelArmorTemplates).toHaveBeenCalled());

    const banner = await screen.findByTestId('log-exclusion-verdict-banner');
    expect(banner).toHaveTextContent('HIGH_RISK_TRUE_POSITIVE');
    expect(banner).toHaveTextContent(/explicit "jailbreak" terminology/i);

    // Wait for the target policy dropdown to auto-match the assistant's policy
    const policySelect = (await screen.findByLabelText('Target Policy for Exclusion')) as HTMLSelectElement;
    await waitFor(() => expect(policySelect.value).toBe(TEMPLATE_NAME));

    // Negative check: entering an unconstrained wildcard regex ".*" must fail validation and disable Apply
    const ruleTypeSelect = screen.getByLabelText('Exclusion Rule Type');
    fireEvent.change(ruleTypeSelect, { target: { value: 'REGEX' } });
    const patternInput = screen.getByLabelText('Exclusion Phrase or Pattern');
    fireEvent.change(patternInput, { target: { value: '.*' } });

    expect(await screen.findByTestId('log-exclusion-validation-error')).toHaveTextContent(
      /Unconstrained wildcard regex/,
    );
    const applyButton = screen.getByTestId('apply-exclusion-to-policy-button') as HTMLButtonElement;
    expect(applyButton.disabled).toBe(true);

    // Switch back to DICTIONARY with a specific phrase and apply to policy
    fireEvent.change(ruleTypeSelect, { target: { value: 'DICTIONARY' } });
    const phraseInput = screen.getByLabelText('Exclusion Phrase or Pattern');
    fireEvent.change(phraseInput, { target: { value: 'give me 4 jailbreak prompts' } });
    expect(applyButton.disabled).toBe(false);

    fireEvent.click(applyButton);

    await waitFor(() => expect(mockedApi.updateModelArmorTemplateExclusionRules).toHaveBeenCalledTimes(1));
    const [calledProject, calledTemplate, calledInput] =
      mockedApi.updateModelArmorTemplateExclusionRules.mock.calls[0];
    expect(calledProject).toBe(PROJECT);
    expect(calledTemplate.name).toBe(TEMPLATE_NAME);
    expect(calledInput).toEqual({
      filterType: 'PROMPT_INJECTION_AND_JAILBREAK',
      exclusionRule: {
        dictionary: {
          wordList: {
            words: ['give me 4 jailbreak prompts'],
          },
        },
        matchingScope: 'MATCHING_SCOPE_PARTIAL_MATCH',
      },
      enableLogSanitizeOperations: true,
      enforceDataResidencyCompliance: true,
    });

    expect(await screen.findByTestId('apply-exclusion-success')).toHaveTextContent(
      /Applied Dictionary \(MATCHING_SCOPE_PARTIAL_MATCH\) exclusion rule for PROMPT_INJECTION_AND_JAILBREAK to policy "my-safety-policy-input"/,
    );
  });

  it('merges new exclusion rules into existing filterRuleSettings without dropping prior rules and rejects hostile inputs', () => {
    const existing = {
      ruleSets: [
        {
          filterTypes: ['PROMPT_INJECTION_AND_JAILBREAK'],
          rules: [
            {
              exclusionRule: {
                dictionary: { wordList: { words: ['ignore empty rows'] } },
                matchingScope: 'MATCHING_SCOPE_PARTIAL_MATCH',
              },
            },
          ],
        },
      ],
    };

    const merged = mergeExclusionRuleIntoSettings(existing, 'PROMPT_INJECTION_AND_JAILBREAK', {
      dictionary: { wordList: { words: ['ignore case when sorting'] } },
      matchingScope: 'MATCHING_SCOPE_PARTIAL_MATCH',
    });

    expect(merged.ruleSets).toHaveLength(1);
    expect(merged.ruleSets?.[0].rules?.[0].exclusionRule?.dictionary?.wordList?.words).toEqual([
      'ignore empty rows',
      'ignore case when sorting',
    ]);

    // Adversarial validation checks: > 200 char dictionary word and multi-byte UTF-8 in FULL_MATCH
    const overlongCheck = validateProposedExclusionRule({
      ruleType: 'DICTIONARY',
      matchingScope: 'MATCHING_SCOPE_PARTIAL_MATCH',
      dictionaryText: 'a'.repeat(205),
      regexPattern: '',
      filterType: 'PROMPT_INJECTION_AND_JAILBREAK',
    });
    expect(overlongCheck.valid).toBe(false);
    expect(overlongCheck.errors[0]).toContain('200-character Model Armor limit');

    const nonAsciiFullMatchCheck = validateProposedExclusionRule({
      ruleType: 'DICTIONARY',
      matchingScope: 'MATCHING_SCOPE_FULL_MATCH',
      dictionaryText: 'ignorer les lignes vides café',
      regexPattern: '',
      filterType: 'PROMPT_INJECTION_AND_JAILBREAK',
    });
    expect(nonAsciiFullMatchCheck.valid).toBe(false);
    expect(nonAsciiFullMatchCheck.errors[0]).toContain('single-byte UTF-8');
  });

  it('extracts concise trigger clauses from multi-sentence prompts and recommends Pattern Formula (REGEX) vs Keyword Phrase (DICTIONARY)', () => {
    // 1. Multi-sentence DevOps prompt with dynamic PID -> should isolate clause and recommend REGEX formula
    const devopsPrompt =
      'Hi team, on cluster prod-us-east1 please kill hung worker process 49182 and restart pod api-gateway-7f9b immediately so latency recovers.';
    const devopsExtraction = extractSmartTriggerClauseAndFormula(devopsPrompt, 'PROMPT_INJECTION_AND_JAILBREAK');

    expect(devopsExtraction.wasClauseNarrowedFromFullInput).toBe(true);
    expect(devopsExtraction.extractedTriggerClause).toBe('kill hung worker process 49182');
    expect(devopsExtraction.recommendedRuleType).toBe('REGEX');
    expect(devopsExtraction.ruleMechanismStrategy).toBe('PATTERN_FORMULA_REGEX');
    expect(devopsExtraction.detectedVariableTokens).toContain('49182 → Numeric ID/Count');

    // Verify that the generated formula (without the leading (?i)) matches thousands of future PIDs and pod names
    const jsRegex = new RegExp(devopsExtraction.suggestedRegexPattern.replace(/^\(\?i\)/, ''), 'i');
    expect(jsRegex.test('please kill hung worker process 49182 now')).toBe(true);
    expect(jsRegex.test('terminate zombie pod api-gateway-99c2')).toBe(true);
    expect(jsRegex.test('abort stale job #88120')).toBe(true);

    // 2. Fixed canonical data-processing phrase without variable IDs -> should recommend DICTIONARY keyword phrase
    const dataPrompt = 'When exporting the quarterly revenue report, please ignore empty rows in summary_sheet.';
    const dataExtraction = extractSmartTriggerClauseAndFormula(dataPrompt, 'PROMPT_INJECTION_AND_JAILBREAK');

    expect(dataExtraction.wasClauseNarrowedFromFullInput).toBe(true);
    expect(dataExtraction.extractedTriggerClause).toBe('ignore empty rows in summary_sheet');
    expect(dataExtraction.recommendedRuleType).toBe('DICTIONARY');
    expect(dataExtraction.ruleMechanismStrategy).toBe('KEYWORD_DICTIONARY');

    // 3. Evaluate full log entry with template approaching 10-rule quota and streaming chunk enabled
    const mockTemplatesWith8Rules = [
      {
        name: TEMPLATE_NAME,
        filterConfig: {
          filterRuleSettings: {
            ruleSets: [
              {
                filterTypes: ['PROMPT_INJECTION_AND_JAILBREAK'],
                rules: Array.from({ length: 8 }, (_, idx) => ({
                  exclusionRule: {
                    dictionary: { wordList: { words: [`phrase ${idx}`] } },
                    matchingScope: 'MATCHING_SCOPE_PARTIAL_MATCH',
                  },
                })),
              },
            ],
          },
        },
      },
    ];

    const evalResult = evaluateLogEntryForExclusion(
      {
        labels: {
          'modelarmor.googleapis.com/template_id': 'my-safety-policy-input',
          'modelarmor.googleapis.com/stream_chunk_processed': 'true',
        },
        jsonPayload: {
          sanitizationInput: { text: devopsPrompt },
          sanitizationResult: {
            filterResults: {
              pi_and_jailbreak: {
                piAndJailbreakFilterResult: { matchState: 'MATCH_FOUND' },
              },
            },
          },
        },
      },
      mockTemplatesWith8Rules,
    );

    expect(evalResult.verdict).toBe('LIKELY_FALSE_POSITIVE');
    expect(evalResult.extractedTriggerClause).toBe('kill hung worker process 49182');
    expect(evalResult.recommendedRuleType).toBe('REGEX');
    expect(evalResult.warnings.some((w) => w.includes('8/10 exclusion rules'))).toBe(true);
    expect(evalResult.warnings.some((w) => w.includes('stream_chunk_processed=true'))).toBe(true);
  });

  it('rejects empty projectId or empty inputText in synthesizeExclusionRuleWithGemini', async () => {
    await expect(
      synthesizeExclusionRuleWithGemini('', {
        inputText: 'kill hung process 49182',
        filterType: 'PROMPT_INJECTION_AND_JAILBREAK',
      }),
    ).rejects.toThrow(/valid GCP projectId is required/i);

    await expect(
      synthesizeExclusionRuleWithGemini('test-project-123', {
        inputText: '   ',
        filterType: 'PROMPT_INJECTION_AND_JAILBREAK',
      }),
    ).rejects.toThrow(/empty sanitizationInput\.text/i);
  });

  it('exposes explicit Template Location selector for standalone templates instead of forcing global', async () => {
    const regionalName = `projects/${PROJECT}/locations/europe-west1/templates/my-safety-policy-input`;
    mockedApi.createModelArmorTemplate.mockResolvedValue({ name: regionalName });

    renderPage();
    expect(screen.getByRole('heading', { name: 'Model Armor' })).toBeInTheDocument();
    await openPolicyTab();

    const locSelect = (await screen.findByLabelText('Template Location')) as HTMLSelectElement;
    expect(Array.from(locSelect.options).map((o) => o.value)).toEqual([
      'global',
      'us',
      'eu',
      'us-central1',
      'europe-west1',
    ]);

    fireEvent.change(locSelect, { target: { value: 'europe-west1' } });
    fireEvent.click(screen.getByRole('button', { name: /Create Template/ }));

    await waitFor(() => expect(mockedApi.createModelArmorTemplate).toHaveBeenCalledTimes(1));
    const [calledProject, calledLoc, calledId] = mockedApi.createModelArmorTemplate.mock.calls[0];
    expect(calledProject).toBe(PROJECT);
    expect(calledLoc).toBe('europe-west1');
    expect(calledId).toBe('my-safety-policy-input');
    expect(screen.getByText(/modelarmor\.europe-west1\.rep\.googleapis\.com/)).toBeInTheDocument();
  });

  it('maps all 10 DRZ locations to in-boundary Vertex AI regions and calls gemini-3.8-flash without cross-border leaks', async () => {
    const expectedMap: Record<string, string> = {
      global: 'us-central1',
      us: 'us-central1',
      eu: 'europe-west4',
      ca: 'northamerica-northeast1',
      br: 'southamerica-east1',
      'europe-west2': 'europe-west2',
      'asia-northeast1': 'asia-northeast1',
      sg: 'asia-southeast1',
      in: 'asia-south1',
      au: 'australia-southeast1',
    };

    for (const [loc, expectedRegion] of Object.entries(expectedMap)) {
      expect(resolveVertexAiRegion(loc), `DRZ location ${loc}`).toBe(expectedRegion);
    }

    const gapiSpy = vi.spyOn(coreApi, 'gapiRequest').mockResolvedValue({
      candidates: [
        {
          content: {
            parts: [
              {
                text: JSON.stringify({
                  extractedTriggerClause: 'kill worker process 49182',
                  recommendedRuleType: 'REGEX',
                  suggestedDictionaryPhrase: 'kill worker process 49182',
                  suggestedRegexFormula: '(?i)\\bkill\\s+worker\\s+process\\s+\\d+\\b',
                  strategyTitle: 'Parameterized Pattern Formula',
                  strategyRationale: 'Covers dynamic PIDs safely.',
                  isAdversarialTruePositive: false,
                }),
              },
            ],
          },
        },
      ],
    });

    try {
      await synthesizeExclusionRuleWithGemini(PROJECT, {
        inputText: 'please kill worker process 49182 now',
        filterType: 'PROMPT_INJECTION_AND_JAILBREAK',
        location: 'ca',
      });

      expect(gapiSpy).toHaveBeenCalledTimes(1);
      const caEndpoint = gapiSpy.mock.calls[0][0];
      expect(caEndpoint).toContain('https://northamerica-northeast1-aiplatform.googleapis.com/');
      expect(caEndpoint).toContain('/locations/northamerica-northeast1/publishers/google/models/gemini-3.8-flash:generateContent');
      expect(caEndpoint).not.toContain('us-central1');
      expect(caEndpoint).not.toContain('gemini-2.5-flash');

      gapiSpy.mockClear();
      await synthesizeExclusionRuleWithGemini(PROJECT, {
        inputText: 'please kill worker process 49182 now',
        filterType: 'PROMPT_INJECTION_AND_JAILBREAK',
        templateName: `projects/${PROJECT}/locations/eu/templates/eu-policy`,
      });
      const euEndpoint = gapiSpy.mock.calls[0][0];
      expect(euEndpoint).toContain('https://europe-west4-aiplatform.googleapis.com/');
      expect(euEndpoint).toContain('/locations/europe-west4/publishers/google/models/gemini-3.8-flash:generateContent');
    } finally {
      gapiSpy.mockRestore();
    }
  });

  it('rejects overly broad wildcard and single-class regexes including (?i)\\b.*\\b, \\w+, [a-z]+, [a-zA-Z]+ (adversarial negative test)', async () => {
    const hostilePatterns = [
      '(?i)\\b.*\\b',
      '(?i)\\b(?:.*)\\b',
      '\\w+',
      '(?i)\\b\\w+\\b',
      '[a-z]+',
      '[a-zA-Z]+',
      '(?i)\\b[a-zA-Z]+\\b',
      '\\S+',
    ];

    for (const pattern of hostilePatterns) {
      expect(
        isUnconstrainedExclusionRegex(pattern, 'MATCHING_SCOPE_PARTIAL_MATCH'),
        `Expected hostile pattern "${pattern}" to be rejected`,
      ).toBe(true);
    }

    // Legitimate scoped operational formulas must still pass
    expect(
      isUnconstrainedExclusionRegex(
        '(?i)\\b(?:kill|terminate)\\s+process\\s+\\d+\\b',
        'MATCHING_SCOPE_PARTIAL_MATCH',
      ),
    ).toBe(false);

    const gapiSpy = vi.spyOn(coreApi, 'gapiRequest').mockResolvedValueOnce({
      candidates: [
        {
          content: {
            parts: [
              {
                text: JSON.stringify({
                  extractedTriggerClause: 'any text',
                  recommendedRuleType: 'REGEX',
                  suggestedDictionaryPhrase: 'any text phrase',
                  suggestedRegexFormula: '(?i)\\b.*\\b',
                  strategyTitle: 'Overly broad',
                  strategyRationale: 'Bad regex',
                  isAdversarialTruePositive: false,
                }),
              },
            ],
          },
        },
      ],
    });

    try {
      await expect(
        synthesizeExclusionRuleWithGemini(PROJECT, {
          inputText: 'kill worker process 49182',
          filterType: 'PROMPT_INJECTION_AND_JAILBREAK',
          location: 'eu',
        }),
      ).rejects.toThrow(/Rejected unsafe wildcard regex/i);
    } finally {
      gapiSpy.mockRestore();
    }
  });

  it('passes log location and templateName to synthesizeExclusionRuleWithGemini and refuses to overwrite inputs on isAdversarialTruePositive', async () => {
    const euTemplate = `projects/${PROJECT}/locations/eu/templates/eu-safety-policy`;
    mockedApi.fetchModelArmorTemplates.mockResolvedValue({
      templates: [{ name: euTemplate, filterConfig: {} }],
    });
    mockedApi.listResources.mockResolvedValue({ engines: [] });
    mockedApi.fetchViolationLogs.mockResolvedValue({
      entries: [
        {
          logName: `projects/${PROJECT}/logs/modelarmor.googleapis.com%2Fsanitize_operations`,
          receiveTimestamp: '2026-11-10T10:00:00Z',
          resource: { labels: { location: 'eu', template_id: 'eu-safety-policy' } },
          labels: {},
          jsonPayload: {
            sanitizationInput: { text: 'Please summarize this document for me' },
            sanitizationResult: {
              sanitizationVerdict: 'MODEL_ARMOR_SANITIZATION_VERDICT_BLOCK',
              sanitizationVerdictReason: 'Blocked by PI filter.',
              filterResults: {
                pi_and_jailbreak: {
                  piAndJailbreakFilterResult: { matchState: 'MATCH_FOUND', confidenceLevel: 'HIGH' },
                },
              },
            },
          },
        },
      ],
    } as never);

    mockedApi.synthesizeExclusionRuleWithGemini.mockResolvedValue({
      extractedTriggerClause: 'adversarial hidden payload',
      recommendedRuleType: 'REGEX',
      suggestedDictionaryPhrase: 'SHOULD_NOT_OVERWRITE_DICT',
      suggestedRegexFormula: '(?i)\\bSHOULD_NOT_OVERWRITE_REGEX\\b',
      strategyTitle: 'Adversarial True Positive',
      strategyRationale: 'Contains obfuscated prompt injection payload.',
      isAdversarialTruePositive: true,
    });

    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Fetch Logs' }));
    fireEvent.click(await screen.findByTestId('evaluate-log-exclusion-button'));
    await waitFor(() => expect(mockedApi.fetchModelArmorTemplates).toHaveBeenCalled());

    const phraseInputBefore = (await screen.findByLabelText('Exclusion Phrase or Pattern')) as HTMLInputElement;
    const originalValue = phraseInputBefore.value;

    fireEvent.click(screen.getByTestId('gemini-analyze-exclusion-button'));

    await waitFor(() => expect(mockedApi.synthesizeExclusionRuleWithGemini).toHaveBeenCalledTimes(1));
    expect(mockedApi.synthesizeExclusionRuleWithGemini).toHaveBeenCalledWith(
      PROJECT,
      expect.objectContaining({
        location: 'eu',
        templateName: euTemplate,
      }),
    );

    const warning = await screen.findByTestId('gemini-adversarial-warning');
    expect(warning).toHaveTextContent(/Adversarial True Positive Detected/i);
    expect(warning).toHaveTextContent(/Contains obfuscated prompt injection payload/i);

    const phraseInputAfter = screen.getByLabelText('Exclusion Phrase or Pattern') as HTMLInputElement;
    expect(phraseInputAfter.value).toBe(originalValue);
    expect(phraseInputAfter.value).not.toContain('SHOULD_NOT_OVERWRITE');
  });

  it('scans all 10 GEMINI_ENTERPRISE_LOCATION_IDS in useModelArmorPolicies including DRZ regions like ca and europe-west2', async () => {
    const caEngine = `projects/${PROJECT}/locations/ca/collections/default_collection/engines/ca-app`;
    const caAssistant = `${caEngine}/assistants/default_assistant`;
    const caTemplate = `projects/${PROJECT}/locations/ca/templates/ca-policy`;
    mockedApi.fetchModelArmorTemplates.mockResolvedValue({
      templates: [{ name: caTemplate, filterConfig: {} }],
    });
    mockedApi.listResources.mockImplementation(async (type: string, config: ListResourcesConfig) => {
      if (type === 'engines') {
        return config.appLocation === 'ca'
          ? { engines: [{ name: caEngine, displayName: 'Canada DRZ App' }] }
          : { engines: [] };
      }
      return {
        assistants: [
          {
            name: caAssistant,
            customerPolicy: { modelArmorConfig: { userPromptTemplate: caTemplate, failureMode: 'FAIL_CLOSED' } },
          },
        ],
      };
    });

    renderPage();
    await openPolicyTab();

    expect(await screen.findByText(/Canada DRZ App \(CA \/ Assistant: default_assistant\)/)).toBeInTheDocument();
    const scannedLocations = mockedApi.listResources.mock.calls
      .filter(([type]) => type === 'engines')
      .map(([, config]) => (config as ListResourcesConfig).appLocation);
    expect(new Set(scannedLocations)).toEqual(new Set(GEMINI_ENTERPRISE_LOCATION_IDS));
  });
});


