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
import { fireEvent, render, renderHook, screen, waitFor, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useEngineDetailsForm } from './useEngineDetailsForm';
import { AppEngine, Config, WidgetConfig, WorkloadIdentityProvider } from '../types';
import * as api from '../services/apiService';
import { setCachedProjectEnrollment, clearCachedProjectEnrollment } from '../services/api/project';
import { FeatureManagementSection } from '../components/assistants/engine-details/FeatureManagementSection';
import { FEATURE_DEFS } from '../components/assistants/engine-details/featuresCatalog';
import { ModelConfigurationSection } from '../components/assistants/engine-details/ModelConfigurationSection';
import { SearchEngineConfigSection } from '../components/assistants/engine-details/SearchEngineConfigSection';
import { WebAppUiSettingsSection } from '../components/assistants/engine-details/WebAppUiSettingsSection';
import { AdvancedEngineControlsSection } from '../components/assistants/engine-details/AdvancedEngineControlsSection';
import { engineToControlsState } from '../components/assistants/engine-details/engineControls';

vi.mock('../services/apiService', () => ({
  getIdpConfig: vi.fn(),
  updateIdpConfig: vi.fn(),
  getAclConfig: vi.fn(),
  updateAclConfig: vi.fn(),
  getWidgetConfig: vi.fn(),
  updateWidgetConfig: vi.fn(),
  updateEngine: vi.fn(),
  getWorkforcePoolProviders: vi.fn(),
  listLicenseConfigs: vi.fn(),
}));

describe('useEngineDetailsForm hook — IdP and WidgetConfig decoupling', () => {
  const mockEngine: AppEngine = {
    name: 'projects/test-project/locations/global/collections/default_collection/engines/cosmere-123',
    displayName: 'Cosmere Search',
    solutionType: 'SOLUTION_TYPE_SEARCH',
  };

  const mockConfig: Config = {
    projectId: 'test-project',
    appLocation: 'global',
    collectionId: 'default_collection',
    appId: 'cosmere-123',
  };

  const mockWidget: WidgetConfig = {
    name: `${mockEngine.name}/widgetConfigs/default_search_widget_config`,
    displayName: 'default_search_widget_config',
    enableAutocomplete: true,
    enableSummarization: true,
  };

  const onUpdateSuccess = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.listLicenseConfigs).mockResolvedValue({ licenseConfigs: [] });
    vi.mocked(api.getWidgetConfig).mockResolvedValue(mockWidget);
    vi.mocked(api.getAclConfig).mockResolvedValue({
      name: 'projects/test-project/locations/global/aclConfig',
      idpConfig: { idpType: 'GSUITE' },
    });
    vi.mocked(api.getIdpConfig).mockResolvedValue({ idpType: 'GSUITE' });
  });

  /**
   * NEGATIVE CONTROL 1:
   * Under the old unfixed code, `getIdpConfig(engine.name)` threw a network/CORS error
   * because `.../engines/{id}/idpConfig` does not exist on Google Cloud Discovery Engine.
   * Because `getIdpConfig` and `getWidgetConfig` were sequentially awaited inside a single
   * try/catch, when IdP failed, `getWidgetConfig` was completely skipped!
   *
   * The fixed implementation decouples them via `Promise.allSettled` and uses the real
   * `getAclConfig` API.
   */
  it('loads widgetConfig even when IdP/AclConfig discovery fails with a network/CORS error', async () => {
    vi.mocked(api.getAclConfig).mockRejectedValue(
      new Error('A network error occurred and the request could not be completed.'),
    );
    vi.mocked(api.getIdpConfig).mockRejectedValue(
      new Error('A network error occurred and the request could not be completed.'),
    );

    const { result } = renderHook(() =>
      useEngineDetailsForm({
        engine: mockEngine,
        config: mockConfig,
        onUpdateSuccess,
      }),
    );

    await waitFor(() => {
      expect(result.current.isLoadingIdp).toBe(false);
    });

    // The widget configuration MUST still be loaded. In the broken code,
    // widgetConfig remained null because the exception aborted the entire fetch sequence.
    expect(result.current.widgetConfig).not.toBeNull();
    expect(result.current.widgetConfig?.enableAutocomplete).toBe(true);
    expect(api.getWidgetConfig).toHaveBeenCalledWith(mockEngine.name, mockConfig);
  });

  /**
   * NEGATIVE CONTROL 2:
   * Discovery Engine has NO engine-level `idpConfig` endpoint (`.../engines/{id}/idpConfig`).
   * Identity Provider settings are defined on `projects/{project}/locations/{location}/aclConfig`.
   * The hook must query `api.getAclConfig(config)`, NOT `api.getIdpConfig(engine.name)`.
   */
  it('queries getAclConfig at the location level and populates idpData correctly', async () => {
    vi.mocked(api.getAclConfig).mockResolvedValue({
      name: 'projects/test-project/locations/global/aclConfig',
      idpConfig: {
        idpType: 'GSUITE',
      },
    });

    const { result } = renderHook(() =>
      useEngineDetailsForm({
        engine: mockEngine,
        config: mockConfig,
        onUpdateSuccess,
      }),
    );

    await waitFor(() => {
      expect(result.current.isLoadingIdp).toBe(false);
    });

    expect(api.getAclConfig).toHaveBeenCalledWith(mockConfig);
    expect(result.current.idpData.idpType).toBe('GSUITE');
  });

  /**
   * NEGATIVE CONTROL 3:
   * Handles third-party IdP with externalIdpConfig workforcePoolName and fetches providers.
   */
  it('handles third-party IdP workforcePoolName and fetches providers', async () => {
    vi.mocked(api.getAclConfig).mockResolvedValue({
      name: 'projects/test-project/locations/global/aclConfig',
      idpConfig: {
        idpType: 'THIRD_PARTY',
        externalIdpConfig: {
          workforcePoolName: 'locations/global/workforcePools/test-pool',
        },
      },
    });
    const mockProvider: WorkloadIdentityProvider = {
      name: 'locations/global/workforcePools/test-pool/providers/okta-provider',
      displayName: 'Okta',
    };
    vi.mocked(api.getWorkforcePoolProviders).mockResolvedValue({
      workforcePoolProviders: [mockProvider],
    });

    const { result } = renderHook(() =>
      useEngineDetailsForm({
        engine: mockEngine,
        config: mockConfig,
        onUpdateSuccess,
      }),
    );

    await waitFor(() => {
      expect(result.current.isLoadingIdp).toBe(false);
    });

    expect(result.current.idpData.idpType).toBe('THIRD_PARTY');
    expect(result.current.idpData.workforcePoolName).toBe(
      'locations/global/workforcePools/test-pool',
    );
    expect(api.getWorkforcePoolProviders).toHaveBeenCalledWith(
      'locations/global/workforcePools/test-pool',
      mockConfig,
    );
    expect(result.current.idpProviders).toHaveLength(1);
  });

  /**
   * NEGATIVE CONTROL 4:
   * When IdP is changed and form is saved, `updateAclConfig` is called with the
   * location-level payload, NOT a PATCH to the nonexistent `.../engines/{id}/idpConfig`.
   */
  it('saves IdP changes via updateAclConfig instead of the nonexistent engine idpConfig endpoint', async () => {
    vi.mocked(api.getAclConfig).mockResolvedValue({
      name: 'projects/test-project/locations/global/aclConfig',
      idpConfig: { idpType: 'GSUITE' },
    });
    vi.mocked(api.updateAclConfig).mockResolvedValue({
      name: 'projects/test-project/locations/global/aclConfig',
      idpConfig: {
        idpType: 'THIRD_PARTY',
        externalIdpConfig: { workforcePoolName: 'locations/global/workforcePools/new-pool' },
      },
    });

    const { result } = renderHook(() =>
      useEngineDetailsForm({
        engine: mockEngine,
        config: mockConfig,
        onUpdateSuccess,
      }),
    );

    await waitFor(() => {
      expect(result.current.isLoadingIdp).toBe(false);
    });

    // Change IdP settings
    act(() => {
      result.current.handleIdpChange({
        target: { name: 'idpType', value: 'THIRD_PARTY' },
      } as unknown as React.ChangeEvent<HTMLSelectElement>);
      result.current.handleIdpChange({
        target: {
          name: 'workforcePoolName',
          value: 'locations/global/workforcePools/new-pool',
        },
      } as unknown as React.ChangeEvent<HTMLInputElement>);
    });

    // Submit form
    await act(async () => {
      await result.current.handleSubmit({ preventDefault: () => {} } as unknown as React.FormEvent);
    });

    // updateAclConfig must be called with the regional IdP config
    expect(api.updateAclConfig).toHaveBeenCalledWith(
      expect.objectContaining({
        idpConfig: expect.objectContaining({
          idpType: 'THIRD_PARTY',
          externalIdpConfig: {
            workforcePoolName: 'locations/global/workforcePools/new-pool',
          },
        }),
      }),
      mockConfig,
    );

    // updateIdpConfig (the broken engine-level call) must NOT have been called
    expect(api.updateIdpConfig).not.toHaveBeenCalled();
  });
});

describe('useEngineDetailsForm hook — feature flags and custom flag management', () => {
  const mockEngine: AppEngine = {
    name: 'projects/test-project/locations/global/collections/default_collection/engines/cosmere-123',
    displayName: 'Cosmere Search',
    solutionType: 'SOLUTION_TYPE_SEARCH',
    features: {
      'custom-preexisting-flag': 'FEATURE_STATE_ON',
      'speech-to-text': 'FEATURE_STATE_ON',
    },
  };

  const mockConfig: Config = {
    projectId: 'test-project',
    appLocation: 'global',
    collectionId: 'default_collection',
    appId: 'cosmere-123',
  };

  const onUpdateSuccess = vi.fn();

  const mockWidget: WidgetConfig = {
    name: `${mockEngine.name}/widgetConfigs/default_search_widget_config`,
    displayName: 'default_search_widget_config',
    enableAutocomplete: true,
    enableSummarization: true,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.listLicenseConfigs).mockResolvedValue({ licenseConfigs: [] });
    vi.mocked(api.getWidgetConfig).mockResolvedValue(mockWidget);
    vi.mocked(api.getAclConfig).mockResolvedValue({
      name: 'projects/test-project/locations/global/aclConfig',
      idpConfig: { idpType: 'GSUITE' },
    });
    vi.mocked(api.updateEngine).mockResolvedValue(mockEngine);
  });

  it('includes canonical flags and excludes duplicate/dead/invalid legacy keys from allDynamicFeatures', async () => {
    const { result } = renderHook(() =>
      useEngineDetailsForm({
        engine: mockEngine,
        config: mockConfig,
        onUpdateSuccess,
      }),
    );

    await waitFor(() => {
      expect(result.current.isLoadingIdp).toBe(false);
    });

    const featureKeys = result.current.allDynamicFeatures.map(f => f.key);
    expect(featureKeys).toContain('speech-to-text');
    expect(featureKeys).toContain('projects');
    expect(featureKeys).toContain('skill-sharing');
    expect(featureKeys).toContain('skill-sharing-without-admin-approval');
    expect(featureKeys).toContain('skill-security-scan');
    expect(featureKeys).toContain('plugins');
    expect(featureKeys).toContain('canvas-workspace');
    expect(featureKeys).toContain('canvas-app-builder');
    expect(featureKeys).toContain('canvas-app-sharing');
    expect(featureKeys).toContain('single-agent-orchestration');
    expect(featureKeys).toContain('multi-agent-orchestration');
    expect(featureKeys).toContain('code-extraction');
    expect(featureKeys).toContain('remote-vm');
    expect(featureKeys).toContain('license-tier-badge');
    expect(featureKeys).toContain('in-app-notifications');
    expect(featureKeys).toContain('agent-marketplace');
    expect(featureKeys).toContain('agent-scheduling');
    expect(featureKeys).toContain('preview-agents');
    expect(featureKeys).toContain('music-generation');
    expect(featureKeys).toContain('speech-generation');
    expect(featureKeys).toContain('mcp-apps');
    expect(featureKeys).toContain('sobi');

    // Every catalog feature must have an explicit, accurate visibility tier ('GA' | 'PREVIEW' | 'INTERNAL')
    expect(result.current.allDynamicFeatures.find(f => f.key === 'agent-gallery')?.visibility).toBe('GA');
    expect(result.current.allDynamicFeatures.find(f => f.key === 'speech-to-text')?.visibility).toBe('GA');
    expect(result.current.allDynamicFeatures.find(f => f.key === 'license-tier-badge')?.visibility).toBe('GA');
    expect(result.current.allDynamicFeatures.find(f => f.key === 'in-app-notifications')?.visibility).toBe('GA');
    expect(result.current.allDynamicFeatures.find(f => f.key === 'canvas-app-builder')?.visibility).toBe('GA');
    expect(result.current.allDynamicFeatures.find(f => f.key === 'canvas-app-sharing')?.visibility).toBe('PREVIEW');
    expect(result.current.allDynamicFeatures.find(f => f.key === 'preview-agents')?.visibility).toBe('PREVIEW');
    expect(result.current.allDynamicFeatures.find(f => f.key === 'agent-marketplace')?.visibility).toBe('PREVIEW');
    expect(result.current.allDynamicFeatures.find(f => f.key === 'agent-scheduling')?.visibility).toBe('PREVIEW');
    expect(result.current.allDynamicFeatures.find(f => f.key === 'skill-security-scan')?.visibility).toBe('PREVIEW');
    expect(result.current.allDynamicFeatures.find(f => f.key === 'mcp-apps')?.visibility).toBe('INTERNAL');
    expect(result.current.allDynamicFeatures.find(f => f.key === 'canvas-workspace')?.visibility).toBe('INTERNAL');
    expect(result.current.allDynamicFeatures.find(f => f.key === 'personalization-suggested-highlights')?.visibility).toBe('INTERNAL');
    expect(result.current.allDynamicFeatures.find(f => f.key === 'single-agent-orchestration')?.visibility).toBe('INTERNAL');
    expect(result.current.allDynamicFeatures.find(f => f.key === 'multi-agent-orchestration')?.visibility).toBe('INTERNAL');
    expect(result.current.allDynamicFeatures.find(f => f.key === 'sobi')?.visibility).toBe('INTERNAL');

    // Duplicate/dead/invalid keys must NOT appear in Feature Management
    expect(featureKeys).not.toContain('disable-projects');
    expect(featureKeys).not.toContain('disable-skills');
    expect(featureKeys).not.toContain('disable-canvas-workspace');
    expect(featureKeys).not.toContain('cross-domain-documents');
    expect(featureKeys).not.toContain('disable-mobile-app-access');
    expect(featureKeys).not.toContain('enable-qr-code-widget');

    // speech-to-text is initialized as true because it was in mockEngine.features,
    // and defaultOn features default to true
    expect(result.current.features['speech-to-text']).toBe(true);
    expect(result.current.features['code-extraction']).toBe(true);
    expect(result.current.features['license-tier-badge']).toBe(true);
    expect(result.current.features['in-app-notifications']).toBe(true);
    expect(result.current.features['skill-security-scan']).toBe(true);
  });

  it('keeps GA image fallbacks active while isolating superseded -image-preview endpoints in legacyModels', async () => {
    const engineWithLegacyImageKeys: AppEngine = {
      ...mockEngine,
      modelConfigs: {
        'gemini-3-pro-image-preview': 'MODEL_ENABLED',
        'gemini-3.1-flash-image-preview': 'MODEL_ENABLED',
        'gemini-2.5-flash-image': 'MODEL_ENABLED',
        'gemini-4-carbon': 'MODEL_ENABLED',
      },
    };

    const { result } = renderHook(() =>
      useEngineDetailsForm({
        engine: engineWithLegacyImageKeys,
        config: mockConfig,
        onUpdateSuccess,
      }),
    );

    await waitFor(() => {
      expect(result.current.isLoadingIdp).toBe(false);
    });

    const activeIds = result.current.dynamicModels.map(m => m.id);
    const legacyIds = result.current.legacyModels.map(m => m.id);

    expect(activeIds).toContain('gemini-4-carbon');
    expect(activeIds).toContain('claude-opus-5-5');
    expect(activeIds).toContain('claude-sonnet-5-5');
    expect(activeIds).toContain('gemini-3-pro-image');
    expect(activeIds).toContain('gemini-3.1-flash-image');
    expect(activeIds).toContain('gemini-2.5-flash-image');

    expect(activeIds).not.toContain('gemini-3-pro-image-preview');
    expect(activeIds).not.toContain('gemini-3.1-flash-image-preview');
    expect(legacyIds).toContain('gemini-3-pro-image-preview');
    expect(legacyIds).toContain('gemini-3.1-flash-image-preview');
    expect(legacyIds).not.toContain('gemini-2.5-flash-image');

    act(() => {
      result.current.setShowLegacyModels(true);
    });
    expect(result.current.dynamicModels.map(m => m.id)).toContain('gemini-3-pro-image-preview');
    expect(result.current.dynamicModels.map(m => m.id)).toContain('gemini-3.1-flash-image-preview');
  });

  it('initializes canonical features from legacy disable-* keys without creating duplicate custom cards and synchronizes pairs on save', async () => {
    const engineWithLegacyFlags: AppEngine = {
      ...mockEngine,
      features: {
        'disable-projects': 'FEATURE_STATE_OFF',
        'disable-canvas-workspace': 'FEATURE_STATE_OFF',
        'disable-skills': 'FEATURE_STATE_ON',
        'cross-domain-documents': 'FEATURE_STATE_ON',
      },
    };

    const { result } = renderHook(() =>
      useEngineDetailsForm({
        engine: engineWithLegacyFlags,
        config: mockConfig,
        onUpdateSuccess,
      }),
    );

    await waitFor(() => {
      expect(result.current.isLoadingIdp).toBe(false);
    });

    // Legacy disable-projects=OFF initializes projects=true, while obsolete disable-canvas-workspace=OFF
    // must NOT auto-opt an engine into unlaunched Google Workspace Canvas (workspaceagent.googleapis.com)
    expect(result.current.features['projects']).toBe(true);
    expect(result.current.features['canvas-workspace']).toBe(false);
    expect(result.current.formData.includeCrossDomainDocuments).toBe(true);

    // None of the ignored legacy keys should appear as custom cards
    const customKeys = result.current.allDynamicFeatures.filter(f => f.isCustom).map(f => f.key);
    expect(customKeys).toEqual([]);

    // Toggle projects OFF and submit
    act(() => {
      result.current.handleFeatureChange('projects');
    });

    await act(async () => {
      await result.current.handleSubmit({ preventDefault: () => {} } as unknown as React.FormEvent);
    });

    // Both 'projects' and preexisting 'disable-projects' must be synchronized to non-conflicting states,
    // and obsolete keys ('disable-skills', 'disable-canvas-workspace', 'cross-domain-documents') must be removed
    const updateCall = vi.mocked(api.updateEngine).mock.calls[0];
    const submittedFeatures = updateCall[1].features as Record<string, string>;
    expect(submittedFeatures['projects']).toBe('FEATURE_STATE_OFF');
    expect(submittedFeatures['disable-projects']).toBe('FEATURE_STATE_ON');
    expect(submittedFeatures['canvas-workspace']).toBe('FEATURE_STATE_OFF');
    expect(submittedFeatures['disable-canvas-workspace']).toBeUndefined();
    expect(submittedFeatures['disable-skills']).toBeUndefined();
    expect(submittedFeatures['cross-domain-documents']).toBeUndefined();
  });

  it('enforces one-way lock on Project Sobi (sobi) when already enabled on the engine', async () => {
    const sobiEnabledEngine: AppEngine = {
      ...mockEngine,
      features: {
        sobi: 'FEATURE_STATE_ON',
      },
    };

    const { result } = renderHook(() =>
      useEngineDetailsForm({
        engine: sobiEnabledEngine,
        config: mockConfig,
        onUpdateSuccess,
      }),
    );

    await waitFor(() => {
      expect(result.current.isLoadingIdp).toBe(false);
    });

    expect(result.current.isSobiLocked).toBe(true);
    expect(result.current.features['sobi']).toBe(true);

    // Attempting to toggle sobi off must be rejected by the one-way lock guard
    act(() => {
      result.current.handleFeatureChange('sobi');
    });

    expect(result.current.features['sobi']).toBe(true);
  });

  it('persists includeCrossDomainDocuments as a top-level Engine field in updateMask', async () => {
    const { result } = renderHook(() =>
      useEngineDetailsForm({
        engine: mockEngine,
        config: mockConfig,
        onUpdateSuccess,
      }),
    );

    await waitFor(() => {
      expect(result.current.isLoadingIdp).toBe(false);
    });

    expect(result.current.formData.includeCrossDomainDocuments).toBe(false);

    act(() => {
      result.current.handleChange({
        target: { name: 'includeCrossDomainDocuments', type: 'checkbox', checked: true },
      } as unknown as React.ChangeEvent<HTMLInputElement>);
    });

    await act(async () => {
      await result.current.handleSubmit({ preventDefault: () => {} } as unknown as React.FormEvent);
    });

    expect(api.updateEngine).toHaveBeenCalledWith(
      mockEngine.name,
      expect.objectContaining({
        includeCrossDomainDocuments: true,
      }),
      expect.arrayContaining(['includeCrossDomainDocuments']),
      mockConfig,
    );
  });

  it('populates preexisting custom flags from engine.features into allDynamicFeatures and features state', async () => {
    const { result } = renderHook(() =>
      useEngineDetailsForm({
        engine: mockEngine,
        config: mockConfig,
        onUpdateSuccess,
      }),
    );

    await waitFor(() => {
      expect(result.current.isLoadingIdp).toBe(false);
    });

    const customFeature = result.current.allDynamicFeatures.find(f => f.key === 'custom-preexisting-flag');
    expect(customFeature).toBeDefined();
    expect(customFeature?.isCustom).toBe(true);
    expect(result.current.features['custom-preexisting-flag']).toBe(true);
  });

  it('immediately renders a new feature card when handleAddCustomFeature is called and persists it on submit', async () => {
    const { result } = renderHook(() =>
      useEngineDetailsForm({
        engine: mockEngine,
        config: mockConfig,
        onUpdateSuccess,
      }),
    );

    await waitFor(() => {
      expect(result.current.isLoadingIdp).toBe(false);
    });

    // Initially, new custom flag is NOT in allDynamicFeatures
    expect(result.current.allDynamicFeatures.some(f => f.key === 'my-new-preview-flag')).toBe(false);

    // Add custom flag
    act(() => {
      result.current.handleAddCustomFeature('my-new-preview-flag');
    });

    // It MUST immediately appear in allDynamicFeatures so a card is rendered in the UI
    const addedFeature = result.current.allDynamicFeatures.find(f => f.key === 'my-new-preview-flag');
    expect(addedFeature).toBeDefined();
    expect(addedFeature?.isCustom).toBe(true);
    expect(result.current.features['my-new-preview-flag']).toBe(true);

    // When submitted, it MUST be serialized into payload.features and sent to updateEngine
    await act(async () => {
      await result.current.handleSubmit({ preventDefault: () => {} } as unknown as React.FormEvent);
    });

    expect(api.updateEngine).toHaveBeenCalledWith(
      mockEngine.name,
      expect.objectContaining({
        features: expect.objectContaining({
          'my-new-preview-flag': 'FEATURE_STATE_ON',
        }),
      }),
      expect.arrayContaining(['features']),
      mockConfig,
    );
  });

  it('allows removing a custom feature and turns it FEATURE_STATE_OFF in payload on submit', async () => {
    const { result } = renderHook(() =>
      useEngineDetailsForm({
        engine: mockEngine,
        config: mockConfig,
        onUpdateSuccess,
      }),
    );

    await waitFor(() => {
      expect(result.current.isLoadingIdp).toBe(false);
    });

    expect(result.current.allDynamicFeatures.some(f => f.key === 'custom-preexisting-flag')).toBe(true);

    // Remove the custom flag
    act(() => {
      result.current.handleRemoveCustomFeature('custom-preexisting-flag');
    });

    expect(result.current.allDynamicFeatures.some(f => f.key === 'custom-preexisting-flag')).toBe(false);

    // Submit form
    await act(async () => {
      await result.current.handleSubmit({ preventDefault: () => {} } as unknown as React.FormEvent);
    });

    expect(api.updateEngine).toHaveBeenCalledWith(
      mockEngine.name,
      expect.objectContaining({
        features: expect.objectContaining({
          'custom-preexisting-flag': 'FEATURE_STATE_OFF',
        }),
      }),
      expect.arrayContaining(['features']),
      mockConfig,
    );
  });

  it('immediately includes custom models in dynamicModels when handleAddCustomModel is called', async () => {
    const { result } = renderHook(() =>
      useEngineDetailsForm({
        engine: mockEngine,
        config: mockConfig,
        onUpdateSuccess,
      }),
    );

    await waitFor(() => {
      expect(result.current.isLoadingIdp).toBe(false);
    });

    act(() => {
      result.current.handleAddCustomModel('gemini-3.1-flash-lite');
    });

    const model = result.current.dynamicModels.find(m => m.id === 'gemini-3.1-flash-lite');
    expect(model).toBeDefined();
    expect(result.current.modelConfigs['gemini-3.1-flash-lite']).toBe(true);

    // Submit form
    await act(async () => {
      await result.current.handleSubmit({ preventDefault: () => {} } as unknown as React.FormEvent);
    });

    expect(api.updateEngine).toHaveBeenCalledWith(
      mockEngine.name,
      expect.objectContaining({
        modelConfigs: expect.objectContaining({
          'gemini-3.1-flash-lite': 'MODEL_ENABLED',
        }),
      }),
      expect.arrayContaining(['modelConfigs']),
      mockConfig,
    );
  });
});

describe('useEngineDetailsForm hook — advanced GOOGLE_INTERNAL engine controls', () => {
  const mockEngine: AppEngine = {
    name: 'projects/adv-proj/locations/global/collections/default_collection/engines/adv-1',
    displayName: 'Adv',
    solutionType: 'SOLUTION_TYPE_SEARCH',
    globalFeatureToggleState: 'GENERAL',
    agentControlConfig: { personal: { creationEnabled: true }, coworker: { creationEnabled: false } },
  };
  const mockConfig: Config = { projectId: 'adv-proj', appLocation: 'global', collectionId: 'default_collection', appId: 'adv-1' };

  const seedEnrollment = (googleInternal: boolean) =>
    setCachedProjectEnrollment({
      projectId: 'adv-proj',
      checkedAt: new Date().toISOString(),
      googleInternal,
      trustedTester: false,
      notebookLmApiUser: false,
      agentRegistryEnabled: false,
      categories: [],
    });

  beforeEach(() => {
    vi.clearAllMocks();
    clearCachedProjectEnrollment();
    vi.mocked(api.listLicenseConfigs).mockResolvedValue({ licenseConfigs: [] });
    vi.mocked(api.getWidgetConfig).mockResolvedValue({ name: `${mockEngine.name}/widgetConfigs/w` } as WidgetConfig);
    vi.mocked(api.getAclConfig).mockResolvedValue({ name: 'acl', idpConfig: { idpType: 'GSUITE' } });
    vi.mocked(api.updateEngine).mockResolvedValue(mockEngine);
  });

  const render = async () => {
    const hook = renderHook(() => useEngineDetailsForm({ engine: mockEngine, config: mockConfig, onUpdateSuccess: vi.fn() }));
    await waitFor(() => expect(hook.result.current.isLoadingIdp).toBe(false));
    return hook;
  };

  const submit = async (result: { current: ReturnType<typeof useEngineDetailsForm> }) => {
    await act(async () => {
      await result.current.handleSubmit({ preventDefault: () => {} } as unknown as React.FormEvent);
    });
  };

  it('loads existing control values from the engine', async () => {
    const { result } = await render();
    expect(result.current.engineControls.releaseChannel).toBe('GENERAL');
    expect(result.current.engineControls.coworkerCreationEnabled).toBe(false);
    expect(result.current.googleInternalEnrollment).toBeNull();
  });

  it('sends only the changed controls in the updateMask for an enrolled project', async () => {
    seedEnrollment(true);
    const { result } = await render();
    expect(result.current.googleInternalEnrollment).toBe(true);

    act(() => {
      result.current.handleEngineControlChange('releaseChannel', 'EARLY');
      result.current.handleEngineControlChange('digestFrequency', 'WEEKLY');
    });
    await submit(result);

    const [, payload, mask] = vi.mocked(api.updateEngine).mock.calls[0];
    expect(mask).toEqual(expect.arrayContaining(['globalFeatureToggleState', 'adminEmailNotificationsConfig']));
    expect(mask).not.toContain('agentControlConfig');
    expect(mask).not.toContain('agentCreationConfig');
    expect(mask).not.toContain('personalizationConfig');
    expect(payload.globalFeatureToggleState).toBe('EARLY');
    expect(payload.adminEmailNotificationsConfig).toEqual({ digestFrequency: 'WEEKLY' });
    expect(result.current.error).toBeNull();
  });

  it('fails loudly and performs no writes when the project is known NOT to be GOOGLE_INTERNAL', async () => {
    seedEnrollment(false);
    const { result } = await render();

    act(() => {
      result.current.handleEngineControlChange('coworkerCreationEnabled', true);
    });
    await submit(result);

    expect(api.updateEngine).not.toHaveBeenCalled();
    expect(api.updateAclConfig).not.toHaveBeenCalled();
    expect(api.updateWidgetConfig).not.toHaveBeenCalled();
    expect(result.current.error).toContain('not enrolled in GOOGLE_INTERNAL');
    expect(result.current.error).toContain('agentControlConfig');
    expect(result.current.success).toBeNull();
  });

  it('still saves public fields for a non-enrolled project when no GOOGLE_INTERNAL control changed', async () => {
    seedEnrollment(false);
    const { result } = await render();

    act(() => {
      result.current.handleChange({ target: { name: 'displayName', value: 'Renamed', type: 'text' } } as unknown as React.ChangeEvent<HTMLInputElement>);
    });
    await submit(result);

    const [, payload, mask] = vi.mocked(api.updateEngine).mock.calls[0];
    expect(mask).toContain('displayName');
    expect(payload.displayName).toBe('Renamed');
    expect(mask.some(f => ['agentControlConfig', 'globalFeatureToggleState'].includes(f))).toBe(false);
  });

  it('blocks save with a validation error for a malformed coworker principal', async () => {
    seedEnrollment(true);
    const { result } = await render();

    act(() => {
      result.current.handleEngineControlChange('coworkerAllowedPrincipals', 'alice@example.com');
    });
    expect(result.current.engineControlErrors.length).toBeGreaterThan(0);
    await submit(result);

    expect(api.updateEngine).not.toHaveBeenCalled();
    expect(result.current.error).toContain('Invalid coworker principal(s): alice@example.com');
  });

  it('allows non-enrolled projects to save public globalFeatureToggleState and featurePolicies, while rejecting malformed policy members', async () => {
    seedEnrollment(false);
    const { result } = await render();

    // First test negative validation on malformed featurePolicies member
    act(() => {
      result.current.handleFeaturePolicyChange('canvas', {
        defaultAccess: 'DENY',
        allowedMembers: 'not-a-valid-member',
      });
    });
    expect(result.current.engineControlErrors.some(e => e.includes('Invalid allowed member(s) for canvas'))).toBe(true);
    await submit(result);
    expect(api.updateEngine).not.toHaveBeenCalled();
    expect(result.current.error).toContain('Invalid allowed member(s) for canvas');

    // Now fix member syntax and set releaseChannel on non-enrolled project
    act(() => {
      result.current.handleEngineControlChange('releaseChannel', 'SCHEDULED');
      result.current.handleFeaturePolicyChange('canvas', {
        defaultAccess: 'DENY',
        allowedMembers: 'USER:alice@example.com, group:designers@example.com',
        deniedMembers: 'user:contractor@example.com',
      });
    });
    expect(result.current.engineControlErrors).toEqual([]);
    await submit(result);

    expect(api.updateEngine).toHaveBeenCalledTimes(1);
    const [, rawPayload, mask] = vi.mocked(api.updateEngine).mock.calls[0];
    const payload = rawPayload as Partial<AppEngine>;
    expect(mask).toEqual(expect.arrayContaining(['globalFeatureToggleState', 'featurePolicies']));
    expect(payload.globalFeatureToggleState).toBe('SCHEDULED');
    expect(payload.featurePolicies?.canvas).toEqual({
      defaultAccess: 'DENY',
      allowedMembers: [
        { type: 'USER', id: 'alice@example.com' },
        { type: 'GROUP', id: 'designers@example.com' },
      ],
      deniedMembers: [{ type: 'USER', id: 'contractor@example.com' }],
    });
    expect(result.current.error).toBeNull();
  });
});

describe('useEngineDetailsForm hook — P0/P1 bug fixes, mutual exclusivity, gateway/procurement, and UI settings', () => {
  const freshEngine: AppEngine = {
    name: 'projects/test-project/locations/ca/collections/default_collection/engines/fresh-1',
    displayName: 'Fresh Enterprise App',
    solutionType: 'SOLUTION_TYPE_SEARCH',
    features: {},
  };

  const mockConfig: Config = {
    projectId: 'test-project',
    appLocation: 'ca',
    collectionId: 'default_collection',
    appId: 'fresh-1',
  };

  beforeEach(() => {
    vi.clearAllMocks();
    clearCachedProjectEnrollment();
    vi.mocked(api.listLicenseConfigs).mockResolvedValue({ licenseConfigs: [] });
    vi.mocked(api.getWidgetConfig).mockResolvedValue({
      name: `${freshEngine.name}/widgetConfigs/default_search_widget_config`,
      accessSettings: { enableWebApp: true },
      uiSettings: {
        enableAutocomplete: true,
        modelConfigInfo: {
          resolvedModels: [
            {
              modelId: 'gemini-3.5-flash',
              displayName: 'Gemini 3.5 Flash',
              adminView: { enabledByDefault: true, adminOverridable: false, regions: ['ca'] },
            },
          ],
        },
      },
    });
    vi.mocked(api.getAclConfig).mockResolvedValue({
      name: 'projects/test-project/locations/ca/aclConfig',
      idpConfig: { idpType: 'GSUITE' },
    });
    vi.mocked(api.updateEngine).mockResolvedValue(freshEngine);
    vi.mocked(api.updateWidgetConfig).mockImplementation(async (_name, payload) => ({
      name: `${freshEngine.name}/widgetConfigs/default_search_widget_config`,
      ...(payload as Partial<WidgetConfig>),
    }));
  });

  it('Bug 1 & canvas-app-sharing guard: initializes disable-canvas to false via defaultOn on empty engine and does NOT cascade-mutate canvas-app-sharing', async () => {
    const { result } = renderHook(() =>
      useEngineDetailsForm({
        engine: freshEngine,
        config: mockConfig,
        onUpdateSuccess: vi.fn(),
      }),
    );
    await waitFor(() => expect(result.current.isLoadingIdp).toBe(false));

    // Bug 1 fix: disable-canvas has defaultOn: false, while other inverted keys have defaultOn: true
    expect(result.current.features['disable-canvas']).toBe(false);
    expect(result.current.features['disable-agent-sharing']).toBe(true);
    expect(result.current.features['disable-image-generation']).toBe(true);
    expect(result.current.features['disable-video-generation']).toBe(true);
    expect(result.current.features['canvas-app-sharing']).toBe(true);

    // Enable disable-canvas, then toggle it OFF again — canvas-app-sharing must remain untouched (true)
    act(() => {
      result.current.handleFeatureChange('disable-canvas');
    });
    expect(result.current.features['disable-canvas']).toBe(true);
    act(() => {
      result.current.handleFeatureChange('disable-canvas');
    });
    expect(result.current.features['disable-canvas']).toBe(false);
    expect(result.current.features['canvas-app-sharing']).toBe(true);
  });

  it('Bug 2 fix: enabling positive-keyed legacy feature (projects) on a fresh engine ALWAYS writes disable-projects=FEATURE_STATE_OFF', async () => {
    const { result } = renderHook(() =>
      useEngineDetailsForm({
        engine: freshEngine,
        config: mockConfig,
        onUpdateSuccess: vi.fn(),
      }),
    );
    await waitFor(() => expect(result.current.isLoadingIdp).toBe(false));

    expect(result.current.features['projects']).toBe(false);

    act(() => {
      result.current.handleFeatureChange('projects');
    });
    expect(result.current.features['projects']).toBe(true);

    await act(async () => {
      await result.current.handleSubmit({ preventDefault: () => {} } as unknown as React.FormEvent);
    });

    const [, payload, mask] = vi.mocked(api.updateEngine).mock.calls[0];
    expect(mask).toContain('features');
    const submitted = payload.features as Record<string, string>;
    expect(submitted['projects']).toBe('FEATURE_STATE_ON');
    expect(submitted['disable-projects']).toBe('FEATURE_STATE_OFF');
    expect(submitted['single-agent-orchestration']).toBe('FEATURE_STATE_OFF');
    expect(submitted['disable-single-agent-orchestration']).toBe('FEATURE_STATE_ON');
    expect(submitted['multi-agent-orchestration']).toBe('FEATURE_STATE_OFF');
    expect(submitted['disable-multi-agent-orchestration']).toBe('FEATURE_STATE_ON');
  });

  it('enforces single-select mutual exclusivity across Vision & Image models while allowing toggle-off, and blocks adminOverridable=false', async () => {
    const { result } = renderHook(() =>
      useEngineDetailsForm({
        engine: freshEngine,
        config: mockConfig,
        onUpdateSuccess: vi.fn(),
      }),
    );
    await waitFor(() => expect(result.current.isLoadingIdp).toBe(false));

    // Enable gemini-3.1-flash-image
    act(() => {
      result.current.handleModelChange('gemini-3.1-flash-image');
    });
    expect(result.current.modelConfigs['gemini-3.1-flash-image']).toBe(true);
    expect(result.current.modelConfigs['gemini-3-pro-image']).toBe(false);
    expect(result.current.modelConfigs['gemini-2.5-flash-image']).toBe(false);

    // Enable gemini-3-pro-image -> automatically disables gemini-3.1-flash-image
    act(() => {
      result.current.handleModelChange('gemini-3-pro-image');
    });
    expect(result.current.modelConfigs['gemini-3-pro-image']).toBe(true);
    expect(result.current.modelConfigs['gemini-3.1-flash-image']).toBe(false);
    expect(result.current.modelConfigs['gemini-2.5-flash-image']).toBe(false);

    // Toggling the active image model again turns it off cleanly
    act(() => {
      result.current.handleModelChange('gemini-3-pro-image');
    });
    expect(result.current.modelConfigs['gemini-3-pro-image']).toBe(false);

    // Attempting to toggle a model with adminOverridable=false must be a no-op
    expect(result.current.modelConfigs['gemini-3.5-flash']).toBe(true);
    act(() => {
      result.current.handleModelChange('gemini-3.5-flash');
    });
    expect(result.current.modelConfigs['gemini-3.5-flash']).toBe(true);
  });

  it('validates and patches procurementContactEmails, agentGatewaySetting, and WidgetConfig.uiSettings checkboxes', async () => {
    const { result } = renderHook(() =>
      useEngineDetailsForm({
        engine: freshEngine,
        config: mockConfig,
        onUpdateSuccess: vi.fn(),
      }),
    );
    await waitFor(() => expect(result.current.isLoadingIdp).toBe(false));

    // Negative test 1: malformed procurement email blocks save
    act(() => {
      result.current.handleChange({
        target: { name: 'procurementContactEmails', value: 'valid@example.com, not-an-email', type: 'text' },
      } as unknown as React.ChangeEvent<HTMLInputElement>);
    });
    await act(async () => {
      await result.current.handleSubmit({ preventDefault: () => {} } as unknown as React.FormEvent);
    });
    expect(api.updateEngine).not.toHaveBeenCalled();
    expect(result.current.error).toContain('Invalid procurement contact email(s): not-an-email');

    // Negative test 2: malformed Agent Gateway resource blocks save
    act(() => {
      result.current.handleChange({
        target: { name: 'procurementContactEmails', value: 'valid@example.com, ops@example.com', type: 'text' },
      } as unknown as React.ChangeEvent<HTMLInputElement>);
      result.current.handleChange({
        target: { name: 'defaultEgressAgentGateway', value: 'https://invalid-gateway-url', type: 'text' },
      } as unknown as React.ChangeEvent<HTMLInputElement>);
    });
    await act(async () => {
      await result.current.handleSubmit({ preventDefault: () => {} } as unknown as React.FormEvent);
    });
    expect(api.updateEngine).not.toHaveBeenCalled();
    expect(result.current.error).toContain('Invalid Egress Agent Gateway resource name');

    // Positive save with valid procurement emails, valid Agent Gateway, and all 3 new uiSettings checkboxes
    act(() => {
      result.current.handleChange({
        target: {
          name: 'defaultEgressAgentGateway',
          value: 'projects/test-project/locations/us-central1/agentGateways/corp-egress-1',
          type: 'text',
        },
      } as unknown as React.ChangeEvent<HTMLInputElement>);
      result.current.handleChange({
        target: { name: 'sourceAdminDisplayNameEnabled', checked: true, type: 'checkbox' },
      } as unknown as React.ChangeEvent<HTMLInputElement>);
      result.current.handleChange({
        target: { name: 'enablePeopleSearch', checked: true, type: 'checkbox' },
      } as unknown as React.ChangeEvent<HTMLInputElement>);
      result.current.handleChange({
        target: { name: 'disableUserEventsCollection', checked: true, type: 'checkbox' },
      } as unknown as React.ChangeEvent<HTMLInputElement>);
    });

    await act(async () => {
      await result.current.handleSubmit({ preventDefault: () => {} } as unknown as React.FormEvent);
    });

    expect(result.current.error).toBeNull();
    expect(api.updateEngine).toHaveBeenCalledWith(
      freshEngine.name,
      expect.objectContaining({
        procurementContactEmails: ['valid@example.com', 'ops@example.com'],
        agentGatewaySetting: {
          defaultEgressAgentGateway: {
            name: 'projects/test-project/locations/us-central1/agentGateways/corp-egress-1',
          },
        },
      }),
      expect.arrayContaining(['procurementContactEmails', 'agentGatewaySetting']),
      mockConfig,
    );

    expect(api.updateWidgetConfig).toHaveBeenCalledWith(
      freshEngine.name,
      expect.objectContaining({
        uiSettings: expect.objectContaining({
          sourceAdminDisplayNameEnabled: true,
          enablePeopleSearch: true,
          disableUserEventsCollection: true,
        }),
      }),
      expect.arrayContaining(['uiSettings']),
      mockConfig,
    );
  });

  it('evaluates isSubscriptionTierActive accurately for ENTERPRISE_EMERGING and EDU* tiers', async () => {
    vi.mocked(api.listLicenseConfigs).mockResolvedValue({
      licenseConfigs: [
        {
          name: 'projects/test-project/locations/global/licenseConfigs/sku-enterprise-emerging',
          displayName: 'Gemini Enterprise Emerging Markets',
          state: 'ACTIVE',
        },
        {
          name: 'projects/test-project/locations/global/licenseConfigs/sku-edu-pro',
          displayName: 'Gemini Education Plus',
          state: 'ACTIVE',
          subscriptionTier: 'SUBSCRIPTION_TIER_EDU_PRO',
        },
        {
          name: 'projects/test-project/locations/global/licenseConfigs/sku-edu-gov-emerging',
          displayName: 'Gemini Education Gov Emerging',
          state: 'ACTIVE',
        },
      ],
    });

    const { result } = renderHook(() =>
      useEngineDetailsForm({
        engine: freshEngine,
        config: mockConfig,
        onUpdateSuccess: vi.fn(),
      }),
    );
    await waitFor(() => expect(result.current.projectLicenseConfigs).toHaveLength(3));

    expect(result.current.isSubscriptionTierActive('SUBSCRIPTION_TIER_ENTERPRISE_EMERGING')).toBe(true);
    expect(result.current.isSubscriptionTierActive('SUBSCRIPTION_TIER_ENTERPRISE')).toBe(false);
    expect(result.current.isSubscriptionTierActive('SUBSCRIPTION_TIER_EDU_PRO')).toBe(true);
    expect(result.current.isSubscriptionTierActive('SUBSCRIPTION_TIER_EDU_GOV_EMERGING')).toBe(true);
    expect(result.current.isSubscriptionTierActive('SUBSCRIPTION_TIER_EDU')).toBe(false);
  });
});

describe('Engine section UI components — regional gcp.resourceLocations warnings and subscription tier labels', () => {
  it('renders regional gcp.resourceLocations warning badge when model is unsupported in appLocation and disables adminOverridable=false', () => {
    render(
      <ModelConfigurationSection
        modelConfigs={{ 'gemini-4-neon': false, 'gemini-3.8-flash': true }}
        onModelChange={vi.fn()}
        onAddCustomModel={vi.fn()}
        dynamicModels={[
          {
            id: 'gemini-4-neon',
            displayName: 'Gemini 4 Neon',
            description: 'Frontier reasoning model.',
            isPreview: false,
            category: 'Pro / Reasoning',
            visibility: 'GA',
          },
          {
            id: 'gemini-3.8-flash',
            displayName: 'Gemini 3.8 Flash',
            description: 'Fast model.',
            isPreview: false,
            category: 'Flash / Speed',
            visibility: 'GA',
            adminOverridable: false,
          },
        ]}
        legacyModels={[]}
        showLegacyModels={false}
        onToggleShowLegacyModels={vi.fn()}
        appLocation="ca"
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Model Configuration/i }));

    // gemini-4-neon is only in global/us/eu -> must show regional warning in ca
    expect(screen.getByText(/Not in ca \(gcp\.resourceLocations\)/i)).toBeTruthy();
    // gemini-3.8-flash IS supported in ca, and has adminOverridable=false -> Locked badge + disabled checkbox
    expect(screen.getByText('Locked (Not Overridable)')).toBeTruthy();
    const checkboxes = screen.getAllByRole('checkbox') as HTMLInputElement[];
    expect(checkboxes[0].disabled).toBe(false);
    expect(checkboxes[1].disabled).toBe(true);
  });

  it('renders corrected Gemini Enterprise Plus / Standard labels and all GA Emerging/EDU options in SearchEngineConfigSection', () => {
    render(
      <SearchEngineConfigSection
        searchTier="SEARCH_TIER_ENTERPRISE"
        requiredSubscriptionTier="SUBSCRIPTION_TIER_SEARCH_AND_ASSISTANT"
        searchAddOnLlm={true}
        onChange={vi.fn()}
        projectLicenseConfigs={[]}
        isSubscriptionTierActive={() => true}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Search Engine Configuration/i }));

    expect(screen.getByRole('option', { name: 'Gemini Enterprise Plus (Search & Assistant) Tier' })).toBeTruthy();
    expect(screen.getByRole('option', { name: 'Gemini Enterprise Standard Tier' })).toBeTruthy();
    expect(screen.getByRole('option', { name: 'Gemini Enterprise Standard (Emerging Markets) Tier' })).toBeTruthy();
    expect(screen.getByRole('option', { name: 'Gemini Education Standard Tier' })).toBeTruthy();
    expect(screen.getByRole('option', { name: 'Gemini Education Plus (Pro) Tier' })).toBeTruthy();
    expect(screen.getByRole('option', { name: 'Gemini Education Standard (Emerging Markets) Tier' })).toBeTruthy();
    expect(screen.getByRole('option', { name: 'Gemini Education Plus (Emerging Markets) Tier' })).toBeTruthy();
    expect(screen.getByRole('option', { name: 'Gemini Education Gov (Emerging Markets) Tier' })).toBeTruthy();
  });

  it('renders P1 WebAppUiSettingsSection checkboxes, keeps Release Channel editable on Customer Tier, and gates featurePolicies behind EAP/Internal/existing policies', () => {
    const onUiChange = vi.fn();
    render(
      <WebAppUiSettingsSection
        enableWebApp={true}
        enableAutocomplete={true}
        enableQualityFeedback={true}
        sourceAdminDisplayNameEnabled={true}
        enablePeopleSearch={false}
        disableUserEventsCollection={false}
        onChange={onUiChange}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Gemini Web App UI Settings/i }));
    expect(screen.getByLabelText(/Show Admin-Configured Source Display Names/i)).toBeTruthy();
    expect(screen.getByLabelText(/Enable People & Directory Search in Web App/i)).toBeTruthy();
    expect(screen.getByLabelText(/Disable User Events Collection/i)).toBeTruthy();

    const controls = engineToControlsState({
      name: 'projects/p/locations/global/collections/default_collection/engines/e1',
      displayName: 'E1',
    });
    const onFeaturePolicyChange = vi.fn();
    const { rerender, unmount } = render(
      <AdvancedEngineControlsSection
        controls={controls}
        errors={[]}
        googleInternalEnrollment={false}
        trustedTesterEnrollment={false}
        hasExistingFeaturePolicies={false}
        onChange={vi.fn()}
        onFeaturePolicyChange={onFeaturePolicyChange}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Advanced Engine & Governance Controls/i }));

    // Release channel remains enabled on standard Customer Tier
    const releaseSelect = screen.getByLabelText(/Release Channel/i) as HTMLSelectElement;
    expect(releaseSelect.disabled).toBe(false);

    // Internal-only controls AND unconfigured allowlisted featurePolicies are hidden for standard Customer Tier
    expect(screen.queryByLabelText(/Max agents per user/i)).toBeNull();
    expect(screen.queryByText('no-code-agent-builder')).toBeNull();

    // When trustedTesterEnrollment === true (EAP/allowlist), Per-Feature Access Policies appears with Allowlisted Preview warning
    rerender(
      <AdvancedEngineControlsSection
        controls={controls}
        errors={[]}
        googleInternalEnrollment={false}
        trustedTesterEnrollment={true}
        hasExistingFeaturePolicies={false}
        onChange={vi.fn()}
        onFeaturePolicyChange={onFeaturePolicyChange}
      />,
    );
    expect(screen.getByText('Allowlisted Preview (Backend Flag)')).toBeTruthy();
    expect(screen.getByText('no-code-agent-builder')).toBeTruthy();
    expect(screen.getByText('canvas')).toBeTruthy();
    expect(screen.getByText('skills')).toBeTruthy();
    expect(screen.getByText('workflow-agents')).toBeTruthy();
    expect(screen.queryByLabelText(/Max agents per user/i)).toBeNull();

    // When googleInternalEnrollment === true, internal-only controls are also rendered and enabled
    rerender(
      <AdvancedEngineControlsSection
        controls={controls}
        errors={[]}
        googleInternalEnrollment={true}
        trustedTesterEnrollment={true}
        onChange={vi.fn()}
        onFeaturePolicyChange={onFeaturePolicyChange}
      />,
    );
    const maxUserInput = screen.getByLabelText(/Max agents per user/i) as HTMLInputElement;
    expect(maxUserInput.disabled).toBe(false);
    unmount();
  });

  it('gates INTERNAL and PREVIEW features by Customer / EAP (Trusted Tester) / GOOGLE_INTERNAL enrollment tiers', () => {
    const customFlag = {
      key: 'custom-customer-flag',
      displayName: 'Custom Customer Flag (Custom)',
      description: 'Custom flag',
      isInverted: false,
      visibility: 'INTERNAL' as const,
      category: 'Models & Intelligence' as const,
      isCustom: true,
    };

    const { rerender } = render(
      <FeatureManagementSection
        features={{ 'model-selector': true, sobi: false, 'custom-customer-flag': true }}
        onFeatureChange={vi.fn()}
        onAddCustomFeature={vi.fn()}
        allDynamicFeatures={[...FEATURE_DEFS, customFlag]}
        googleInternalEnrollment={false}
        trustedTesterEnrollment={false}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Feature Management/i }));

    // Standard Customer (neither internal nor EAP/whitelist): GA & user-added custom flags remain visible
    expect(screen.getByText('Dynamic Model Selector')).toBeTruthy();
    expect(screen.getByText('Custom Customer Flag (Custom)')).toBeTruthy();

    // Unconfigured PREVIEW and INTERNAL flags and filter pills are hidden for non-EAP Customer Tier
    expect(screen.queryByText('Scheduled & Recurring Agents (Preview)')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Preview / Allowlist' })).toBeNull();
    expect(screen.queryByText('Project Sobi (Long-Running Agents)')).toBeNull();
    expect(screen.queryByText('Plugins Catalog & Install')).toBeNull();
    expect(screen.queryByText('Single-Agent Intent Routing')).toBeNull();
    expect(screen.queryByText('Multi-Agent Coordinator')).toBeNull();
    expect(screen.queryByText('AI Suggested Highlights')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Internal / Unlaunched' })).toBeNull();

    // For EAP / Trusted Tester projects, PREVIEW flags and filter pill appear while INTERNAL stays hidden
    rerender(
      <FeatureManagementSection
        features={{ 'model-selector': true, sobi: false, 'custom-customer-flag': true }}
        onFeatureChange={vi.fn()}
        onAddCustomFeature={vi.fn()}
        allDynamicFeatures={[...FEATURE_DEFS, customFlag]}
        googleInternalEnrollment={false}
        trustedTesterEnrollment={true}
      />,
    );

    expect(screen.getByText('Scheduled & Recurring Agents (Preview)')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Preview / Allowlist' })).toBeTruthy();
    expect(screen.queryByText('Project Sobi (Long-Running Agents)')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Internal / Unlaunched' })).toBeNull();

    // For GOOGLE_INTERNAL projects, internal flags and filter pill also appear
    rerender(
      <FeatureManagementSection
        features={{ 'model-selector': true, sobi: false, 'custom-customer-flag': true }}
        onFeatureChange={vi.fn()}
        onAddCustomFeature={vi.fn()}
        allDynamicFeatures={[...FEATURE_DEFS, customFlag]}
        googleInternalEnrollment={true}
        trustedTesterEnrollment={true}
      />,
    );

    expect(screen.getByText('Project Sobi (Long-Running Agents)')).toBeTruthy();
    expect(screen.getByText('Plugins Catalog & Install')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Internal / Unlaunched' })).toBeTruthy();
  });

  it('hides INTERNAL models for Customer Tier (googleInternal=false) and shows them for GOOGLE_INTERNAL', () => {
    const models = [
      {
        id: 'gemini-4-neon',
        displayName: 'Gemini 4 Neon',
        description: 'GA model',
        isPreview: false,
        category: 'Pro / Reasoning',
        visibility: 'GA' as const,
      },
      {
        id: 'gemini-4-hydrogen-fast',
        displayName: 'Gemini 4 Hydrogen Fast',
        description: 'Internal model',
        isPreview: false,
        category: 'Pro / Reasoning',
        visibility: 'INTERNAL' as const,
      },
    ];

    const { rerender } = render(
      <ModelConfigurationSection
        modelConfigs={{ 'gemini-4-neon': true, 'gemini-4-hydrogen-fast': false }}
        onModelChange={vi.fn()}
        onAddCustomModel={vi.fn()}
        dynamicModels={models}
        legacyModels={[]}
        showLegacyModels={false}
        onToggleShowLegacyModels={vi.fn()}
        googleInternalEnrollment={false}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Model Configuration/i }));
    expect(screen.getByText('Gemini 4 Neon')).toBeTruthy();
    expect(screen.queryByText('Gemini 4 Hydrogen Fast')).toBeNull();
    expect(screen.getByText('1 of 1 Models Enabled')).toBeTruthy();

    rerender(
      <ModelConfigurationSection
        modelConfigs={{ 'gemini-4-neon': true, 'gemini-4-hydrogen-fast': false }}
        onModelChange={vi.fn()}
        onAddCustomModel={vi.fn()}
        dynamicModels={models}
        legacyModels={[]}
        showLegacyModels={false}
        onToggleShowLegacyModels={vi.fn()}
        googleInternalEnrollment={true}
      />,
    );

    expect(screen.getByText('Gemini 4 Hydrogen Fast')).toBeTruthy();
    expect(screen.getByText('1 of 2 Models Enabled')).toBeTruthy();
  });

  it('does not inject INTERNAL feature flags or INTERNAL model keys when saving on a Customer Tier (googleInternal=false) project', async () => {
    clearCachedProjectEnrollment();
    setCachedProjectEnrollment({
      projectId: 'cust-proj',
      checkedAt: new Date().toISOString(),
      googleInternal: false,
      trustedTester: false,
      notebookLmApiUser: false,
      agentRegistryEnabled: false,
      categories: [],
    });

    const customerEngine: AppEngine = {
      name: 'projects/cust-proj/locations/global/collections/default_collection/engines/cust-1',
      displayName: 'Customer Engine',
      solutionType: 'SOLUTION_TYPE_SEARCH',
      features: {
        'model-selector': 'FEATURE_STATE_OFF',
      },
      modelConfigs: {
        'gemini-4-neon': 'MODEL_ENABLED',
      },
    };
    const customerConfig: Config = {
      projectId: 'cust-proj',
      appLocation: 'global',
      collectionId: 'default_collection',
      appId: 'cust-1',
    };

    vi.mocked(api.listLicenseConfigs).mockResolvedValue({ licenseConfigs: [] });
    vi.mocked(api.getWidgetConfig).mockResolvedValue({
      name: `${customerEngine.name}/widgetConfigs/default_search_widget_config`,
      uiSettings: {
        modelConfigInfo: {
          resolvedModels: [
            { modelId: 'gemini-4-neon', displayName: 'Gemini 4 Neon', adminView: { enabledByDefault: true } },
            { modelId: 'gemini-4-hydrogen-fast', displayName: 'Gemini 4 Hydrogen Fast', adminView: { enabledByDefault: false } },
          ],
        },
      },
    } as WidgetConfig);
    vi.mocked(api.getAclConfig).mockResolvedValue({ name: 'acl', idpConfig: { idpType: 'GSUITE' } });
    vi.mocked(api.updateEngine).mockResolvedValue(customerEngine);

    const { result } = renderHook(() =>
      useEngineDetailsForm({ engine: customerEngine, config: customerConfig, onUpdateSuccess: vi.fn() }),
    );
    await waitFor(() => expect(result.current.isLoadingIdp).toBe(false));
    expect(result.current.googleInternalEnrollment).toBe(false);

    act(() => {
      result.current.handleFeatureChange('model-selector');
    });
    await act(async () => {
      await result.current.handleSubmit({ preventDefault: () => {} } as unknown as React.FormEvent);
    });

    expect(api.updateEngine).toHaveBeenCalledTimes(1);
    const [, submittedPayload] = vi.mocked(api.updateEngine).mock.calls[0];
    const submittedFeatures = submittedPayload.features || {};
    expect(submittedFeatures['model-selector']).toBe('FEATURE_STATE_ON');
    expect(submittedFeatures['sobi']).toBeUndefined();
    expect(submittedFeatures['plugins']).toBeUndefined();
    expect(submittedFeatures['single-agent-orchestration']).toBeUndefined();
    expect(submittedFeatures['multi-agent-orchestration']).toBeUndefined();
    expect(submittedFeatures['mcp-apps']).toBeUndefined();
    expect(submittedFeatures['personalization-suggested-highlights']).toBeUndefined();
    expect(submittedPayload.modelConfigs?.['gemini-4-hydrogen-fast']).toBeUndefined();
  });
});

describe('Pre-existing restricted INTERNAL features and models on Customer Tier engines', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearCachedProjectEnrollment();
  });

  it('surfaces and removes pre-existing restricted INTERNAL features (including legacy disable-* pairs) on Customer Tier engines without injecting unconfigured flags', async () => {
    clearCachedProjectEnrollment();
    setCachedProjectEnrollment({
      projectId: 'cust-proj',
      checkedAt: new Date().toISOString(),
      googleInternal: false,
      trustedTester: false,
      notebookLmApiUser: false,
      agentRegistryEnabled: false,
      categories: [],
    });

    const customerEngineWithStrayInternalFlags: AppEngine = {
      name: 'projects/cust-proj/locations/global/collections/default_collection/engines/ge-dev-test',
      displayName: 'GE Dev Test',
      solutionType: 'SOLUTION_TYPE_SEARCH',
      features: {
        'model-selector': 'FEATURE_STATE_ON',
        'skills': 'FEATURE_STATE_ON',
        'disable-single-agent-orchestration': 'FEATURE_STATE_ON',
        'disable-multi-agent-orchestration': 'FEATURE_STATE_ON',
        'personalization-suggested-highlights': 'FEATURE_STATE_ON',
        'people-search-org-chart': 'FEATURE_STATE_ON',
        'bi-directional-audio': 'FEATURE_STATE_OFF',
        'cross-product-intelligence': 'FEATURE_STATE_OFF',
      },
      modelConfigs: {
        'gemini-4-neon': 'MODEL_ENABLED',
      },
    };
    const customerConfig: Config = {
      projectId: 'cust-proj',
      appLocation: 'global',
      collectionId: 'default_collection',
      appId: 'ge-dev-test',
    };

    vi.mocked(api.listLicenseConfigs).mockResolvedValue({ licenseConfigs: [] });
    vi.mocked(api.getWidgetConfig).mockResolvedValue({
      name: `${customerEngineWithStrayInternalFlags.name}/widgetConfigs/default_search_widget_config`,
      uiSettings: {},
    } as WidgetConfig);
    vi.mocked(api.getAclConfig).mockResolvedValue({ name: 'acl', idpConfig: { idpType: 'GSUITE' } });
    vi.mocked(api.updateEngine).mockResolvedValue(customerEngineWithStrayInternalFlags);

    const { result } = renderHook(() =>
      useEngineDetailsForm({
        engine: customerEngineWithStrayInternalFlags,
        config: customerConfig,
        onUpdateSuccess: vi.fn(),
      }),
    );
    await waitFor(() => expect(result.current.isLoadingIdp).toBe(false));

    // All 6 pre-existing INTERNAL flags (including legacy disable-* pairs) are detected
    expect(result.current.configuredFeatureKeys.has('single-agent-orchestration')).toBe(true);
    expect(result.current.configuredFeatureKeys.has('multi-agent-orchestration')).toBe(true);
    expect(result.current.configuredFeatureKeys.has('personalization-suggested-highlights')).toBe(true);
    expect(result.current.configuredFeatureKeys.has('people-search-org-chart')).toBe(true);
    expect(result.current.configuredFeatureKeys.has('bi-directional-audio')).toBe(true);
    expect(result.current.configuredFeatureKeys.has('cross-product-intelligence')).toBe(true);
    expect(result.current.configuredFeatureRawKeys['single-agent-orchestration']).toEqual([
      'disable-single-agent-orchestration',
    ]);

    // Negative check: unconfigured INTERNAL flags are NOT marked as configured
    expect(result.current.configuredFeatureKeys.has('sobi')).toBe(false);
    expect(result.current.configuredFeatureKeys.has('plugins')).toBe(false);
    expect(result.current.configuredFeatureKeys.has('mcp-apps')).toBe(false);

    // Stage removal of all restricted flags and save
    act(() => {
      result.current.handleRemoveAllRestrictedFeatures();
    });
    expect(result.current.removedFeatureKeys.has('single-agent-orchestration')).toBe(true);
    expect(result.current.removedFeatureKeys.has('multi-agent-orchestration')).toBe(true);

    await act(async () => {
      await result.current.handleSubmit({ preventDefault: () => {} } as unknown as React.FormEvent);
    });

    expect(api.updateEngine).toHaveBeenCalledTimes(1);
    const [, submittedPayload, mask] = vi.mocked(api.updateEngine).mock.calls[0];
    expect(mask).toContain('features');
    const submittedFeatures = submittedPayload.features || {};

    // Every restricted key (and both sides of legacy disable-* pairs) must be deleted from payload.features
    expect(submittedFeatures).not.toHaveProperty('disable-single-agent-orchestration');
    expect(submittedFeatures).not.toHaveProperty('single-agent-orchestration');
    expect(submittedFeatures).not.toHaveProperty('disable-multi-agent-orchestration');
    expect(submittedFeatures).not.toHaveProperty('multi-agent-orchestration');
    expect(submittedFeatures).not.toHaveProperty('personalization-suggested-highlights');
    expect(submittedFeatures).not.toHaveProperty('people-search-org-chart');
    expect(submittedFeatures).not.toHaveProperty('bi-directional-audio');
    expect(submittedFeatures).not.toHaveProperty('cross-product-intelligence');

    // Negative check: unconfigured INTERNAL flags were still never injected
    expect(submittedFeatures['sobi']).toBeUndefined();
    expect(submittedFeatures['plugins']).toBeUndefined();
    expect(submittedFeatures['mcp-apps']).toBeUndefined();
    // Customer GA features remain preserved
    expect(submittedFeatures['model-selector']).toBe('FEATURE_STATE_ON');
    expect(submittedFeatures['skills']).toBe('FEATURE_STATE_ON');
  });

  it('enforces uncheck-only for pre-existing INTERNAL and PREVIEW features on non-internal/non-EAP engines, blocks re-enabling, and protects sobi lock', async () => {
    clearCachedProjectEnrollment();
    setCachedProjectEnrollment({
      projectId: 'cust-proj',
      checkedAt: new Date().toISOString(),
      googleInternal: false,
      trustedTester: false,
      notebookLmApiUser: false,
      agentRegistryEnabled: false,
      categories: [],
    });

    const lockedEngine: AppEngine = {
      name: 'projects/cust-proj/locations/global/collections/default_collection/engines/cust-2',
      displayName: 'Cust 2',
      solutionType: 'SOLUTION_TYPE_SEARCH',
      features: {
        'disable-single-agent-orchestration': 'FEATURE_STATE_ON',
        'disable-multi-agent-orchestration': 'FEATURE_STATE_ON',
        'personalization-suggested-highlights': 'FEATURE_STATE_ON',
        'remote-vm': 'FEATURE_STATE_ON',
        sobi: 'FEATURE_STATE_ON',
      },
    };
    const customerConfig: Config = {
      projectId: 'cust-proj',
      appLocation: 'global',
      collectionId: 'default_collection',
      appId: 'cust-2',
    };

    vi.mocked(api.listLicenseConfigs).mockResolvedValue({ licenseConfigs: [] });
    vi.mocked(api.getWidgetConfig).mockResolvedValue({
      name: `${lockedEngine.name}/widgetConfigs/default_search_widget_config`,
      uiSettings: {},
    } as WidgetConfig);
    vi.mocked(api.getAclConfig).mockResolvedValue({ name: 'acl', idpConfig: { idpType: 'GSUITE' } });
    vi.mocked(api.updateEngine).mockResolvedValue(lockedEngine);

    const { result } = renderHook(() =>
      useEngineDetailsForm({ engine: lockedEngine, config: customerConfig, onUpdateSuccess: vi.fn() }),
    );
    await waitFor(() => expect(result.current.isLoadingIdp).toBe(false));

    // Negative safety test: sobi is one-way locked and MUST NOT be removable or unchecked
    expect(result.current.isSobiLocked).toBe(true);
    act(() => {
      result.current.handleRemoveFeature('sobi');
      result.current.handleFeatureChange('sobi');
    });
    expect(result.current.removedFeatureKeys.has('sobi')).toBe(false);
    expect(result.current.features['sobi']).toBe(true);

    // Negative test: trying to enable a currently-OFF restricted feature MUST be blocked (uncheck-only)
    expect(result.current.features['single-agent-orchestration']).toBe(false);
    act(() => {
      result.current.handleFeatureChange('single-agent-orchestration');
    });
    expect(result.current.features['single-agent-orchestration']).toBe(false);

    // Positive test: unchecking a currently-ON INTERNAL feature and a currently-ON PREVIEW feature IS allowed
    expect(result.current.features['personalization-suggested-highlights']).toBe(true);
    expect(result.current.features['remote-vm']).toBe(true);
    act(() => {
      result.current.handleFeatureChange('personalization-suggested-highlights');
      result.current.handleFeatureChange('remote-vm');
    });
    expect(result.current.features['personalization-suggested-highlights']).toBe(false);
    expect(result.current.features['remote-vm']).toBe(false);

    // Negative test: trying to re-check them back ON MUST be blocked
    act(() => {
      result.current.handleFeatureChange('personalization-suggested-highlights');
      result.current.handleFeatureChange('remote-vm');
    });
    expect(result.current.features['personalization-suggested-highlights']).toBe(false);
    expect(result.current.features['remote-vm']).toBe(false);

    // Adversarial defense-in-depth test: even direct setFeatures attempting to enable a restricted key
    // MUST NOT write FEATURE_STATE_ON on submit
    act(() => {
      result.current.setFeatures(prev => ({ ...prev, 'single-agent-orchestration': true }));
    });

    await act(async () => {
      await result.current.handleSubmit({ preventDefault: () => {} } as unknown as React.FormEvent);
    });

    const [, submittedPayload] = vi.mocked(api.updateEngine).mock.calls[0];
    const submittedFeatures = submittedPayload.features || {};
    // Unchecked restricted features saved as FEATURE_STATE_OFF
    expect(submittedFeatures['personalization-suggested-highlights']).toBe('FEATURE_STATE_OFF');
    expect(submittedFeatures['remote-vm']).toBe('FEATURE_STATE_OFF');
    // Enabling single-agent-orchestration was blocked even under direct setFeatures
    expect(submittedFeatures['single-agent-orchestration']).toBeUndefined();
    expect(submittedFeatures['disable-single-agent-orchestration']).toBe('FEATURE_STATE_ON');
    // Untouched restricted legacy pair remains unmodified
    expect(submittedFeatures['multi-agent-orchestration']).toBeUndefined();
    expect(submittedFeatures['disable-multi-agent-orchestration']).toBe('FEATURE_STATE_ON');
    // Unconfigured PREVIEW features were NEVER injected
    expect(submittedFeatures['agent-scheduling']).toBeUndefined();
    expect(submittedFeatures['code-extraction']).toBeUndefined();
    // Locked sobi remains intact
    expect(submittedFeatures['sobi']).toBe('FEATURE_STATE_ON');
  });

  it('allows enabling PREVIEW features on EAP / Trusted Tester projects while still enforcing uncheck-only on INTERNAL features', async () => {
    clearCachedProjectEnrollment();
    setCachedProjectEnrollment({
      projectId: 'eap-proj',
      checkedAt: new Date().toISOString(),
      googleInternal: false,
      trustedTester: true,
      notebookLmApiUser: false,
      agentRegistryEnabled: false,
      categories: [],
    });

    const eapEngine: AppEngine = {
      name: 'projects/eap-proj/locations/global/collections/default_collection/engines/eap-1',
      displayName: 'EAP Engine',
      solutionType: 'SOLUTION_TYPE_SEARCH',
      features: {
        'disable-single-agent-orchestration': 'FEATURE_STATE_ON',
      },
    };
    const eapConfig: Config = {
      projectId: 'eap-proj',
      appLocation: 'global',
      collectionId: 'default_collection',
      appId: 'eap-1',
    };

    vi.mocked(api.listLicenseConfigs).mockResolvedValue({ licenseConfigs: [] });
    vi.mocked(api.getWidgetConfig).mockResolvedValue({
      name: `${eapEngine.name}/widgetConfigs/default_search_widget_config`,
      uiSettings: {},
    } as WidgetConfig);
    vi.mocked(api.getAclConfig).mockResolvedValue({ name: 'acl', idpConfig: { idpType: 'GSUITE' } });
    vi.mocked(api.updateEngine).mockResolvedValue(eapEngine);

    const { result } = renderHook(() =>
      useEngineDetailsForm({ engine: eapEngine, config: eapConfig, onUpdateSuccess: vi.fn() }),
    );
    await waitFor(() => expect(result.current.isLoadingIdp).toBe(false));

    // EAP project CAN enable a PREVIEW feature (remote-vm)
    act(() => {
      result.current.handleFeatureChange('remote-vm');
      // Still CANNOT enable INTERNAL feature (single-agent-orchestration)
      result.current.handleFeatureChange('single-agent-orchestration');
    });
    expect(result.current.features['remote-vm']).toBe(true);
    expect(result.current.features['single-agent-orchestration']).toBe(false);

    await act(async () => {
      await result.current.handleSubmit({ preventDefault: () => {} } as unknown as React.FormEvent);
    });

    const [, submittedPayload] = vi.mocked(api.updateEngine).mock.calls[0];
    expect(submittedPayload.features?.['remote-vm']).toBe('FEATURE_STATE_ON');
    expect(submittedPayload.features?.['single-agent-orchestration']).toBeUndefined();
  });

  it('enforces uncheck-only and removal on pre-existing restricted INTERNAL/PREVIEW models without injecting unconfigured models', async () => {
    clearCachedProjectEnrollment();
    setCachedProjectEnrollment({
      projectId: 'cust-proj',
      checkedAt: new Date().toISOString(),
      googleInternal: false,
      trustedTester: false,
      notebookLmApiUser: false,
      agentRegistryEnabled: false,
      categories: [],
    });

    const engineWithInternalModel: AppEngine = {
      name: 'projects/cust-proj/locations/global/collections/default_collection/engines/cust-3',
      displayName: 'Cust 3',
      solutionType: 'SOLUTION_TYPE_SEARCH',
      modelConfigs: {
        'gemini-4-neon': 'MODEL_ENABLED',
        'gemini-4-hydrogen-fast': 'MODEL_ENABLED',
        'gemini-3.1-pro-preview': 'MODEL_DISABLED',
      },
    };
    const customerConfig: Config = {
      projectId: 'cust-proj',
      appLocation: 'global',
      collectionId: 'default_collection',
      appId: 'cust-3',
    };

    vi.mocked(api.listLicenseConfigs).mockResolvedValue({ licenseConfigs: [] });
    vi.mocked(api.getWidgetConfig).mockResolvedValue({
      name: `${engineWithInternalModel.name}/widgetConfigs/default_search_widget_config`,
      uiSettings: {
        modelConfigs: {
          'gemini-4-neon': 'MODEL_ENABLED',
          'gemini-4-hydrogen-fast': 'MODEL_ENABLED',
          'gemini-3.1-pro-preview': 'MODEL_DISABLED',
        },
        modelConfigInfo: {
          resolvedModels: [
            { modelId: 'gemini-4-neon', displayName: 'Gemini 4 Neon', adminView: { enabledByDefault: true } },
            { modelId: 'gemini-4-hydrogen-fast', displayName: 'Gemini 4 Hydrogen Fast', adminView: { enabledByDefault: false } },
            { modelId: 'claude-fable-5-2', displayName: 'Claude Fable 5.2', adminView: { enabledByDefault: false } },
          ],
        },
      },
    } as WidgetConfig);
    vi.mocked(api.getAclConfig).mockResolvedValue({ name: 'acl', idpConfig: { idpType: 'GSUITE' } });
    vi.mocked(api.updateEngine).mockResolvedValue(engineWithInternalModel);
    vi.mocked(api.updateWidgetConfig).mockImplementation(async (_name, payload) => ({
      name: `${engineWithInternalModel.name}/widgetConfigs/default_search_widget_config`,
      ...(payload as Partial<WidgetConfig>),
    }));

    const { result } = renderHook(() =>
      useEngineDetailsForm({ engine: engineWithInternalModel, config: customerConfig, onUpdateSuccess: vi.fn() }),
    );
    await waitFor(() => expect(result.current.isLoadingIdp).toBe(false));

    expect(result.current.configuredModelKeys.has('gemini-4-hydrogen-fast')).toBe(true);
    expect(result.current.configuredModelKeys.has('claude-fable-5-2')).toBe(false);

    // Negative test: trying to enable a currently-OFF PREVIEW model on non-EAP project MUST be blocked
    expect(result.current.modelConfigs['gemini-3.1-pro-preview']).toBe(false);
    act(() => {
      result.current.handleModelChange('gemini-3.1-pro-preview');
    });
    expect(result.current.modelConfigs['gemini-3.1-pro-preview']).toBe(false);

    // Positive test: unchecking a currently-ON INTERNAL model is allowed, then re-checking is blocked
    expect(result.current.modelConfigs['gemini-4-hydrogen-fast']).toBe(true);
    act(() => {
      result.current.handleModelChange('gemini-4-hydrogen-fast');
    });
    expect(result.current.modelConfigs['gemini-4-hydrogen-fast']).toBe(false);
    act(() => {
      result.current.handleModelChange('gemini-4-hydrogen-fast');
    });
    expect(result.current.modelConfigs['gemini-4-hydrogen-fast']).toBe(false);

    // Removing gemini-4-hydrogen-fast strips it from both engine and widgetConfig on save
    act(() => {
      result.current.handleRemoveModel('gemini-4-hydrogen-fast');
    });
    await act(async () => {
      await result.current.handleSubmit({ preventDefault: () => {} } as unknown as React.FormEvent);
    });

    expect(api.updateEngine).toHaveBeenCalledTimes(1);
    const [, submittedPayload, mask] = vi.mocked(api.updateEngine).mock.calls[0];
    expect(mask).toContain('modelConfigs');
    expect(submittedPayload.modelConfigs).not.toHaveProperty('gemini-4-hydrogen-fast');
    expect(submittedPayload.modelConfigs).not.toHaveProperty('claude-fable-5-2');
    expect(submittedPayload.modelConfigs?.['gemini-3.1-pro-preview']).toBe('MODEL_DISABLED');
    expect(submittedPayload.modelConfigs?.['gemini-4-neon']).toBe('MODEL_ENABLED');

    expect(api.updateWidgetConfig).toHaveBeenCalledTimes(1);
    const [, widgetPayload] = vi.mocked(api.updateWidgetConfig).mock.calls[0];
    const submittedWidgetModels = (widgetPayload.uiSettings as { modelConfigs?: Record<string, string> })?.modelConfigs || {};
    expect(submittedWidgetModels).not.toHaveProperty('gemini-4-hydrogen-fast');
    expect(submittedWidgetModels).not.toHaveProperty('claude-fable-5-2');
  });

  it('renders pre-existing restricted INTERNAL and PREVIEW features/models as uncheck-only with remove/undo controls while keeping unconfigured items hidden', () => {
    const onRemoveFeature = vi.fn();
    const onRestoreFeature = vi.fn();
    const onRemoveAllRestrictedFeatures = vi.fn();

    const { rerender } = render(
      <FeatureManagementSection
        features={{
          'model-selector': true,
          'single-agent-orchestration': false,
          'personalization-suggested-highlights': true,
          'remote-vm': true,
        }}
        onFeatureChange={vi.fn()}
        onAddCustomFeature={vi.fn()}
        onRemoveFeature={onRemoveFeature}
        onRestoreFeature={onRestoreFeature}
        onRemoveAllRestrictedFeatures={onRemoveAllRestrictedFeatures}
        configuredFeatureKeys={new Set(['single-agent-orchestration', 'personalization-suggested-highlights', 'remote-vm'])}
        configuredFeatureRawKeys={{
          'single-agent-orchestration': ['disable-single-agent-orchestration'],
          'personalization-suggested-highlights': ['personalization-suggested-highlights'],
          'remote-vm': ['remote-vm'],
        }}
        removedFeatureKeys={new Set()}
        allDynamicFeatures={FEATURE_DEFS}
        googleInternalEnrollment={false}
        trustedTesterEnrollment={false}
      />,
    );

    // Header badge visible even while collapsed
    expect(screen.getByText('3 restricted set on engine')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Feature Management/i }));

    // Warning banner + all 3 pre-existing restricted items + raw legacy key are visible
    expect(screen.getByText(/3 restricted \/ allowlisted feature settings are currently set on this engine/i)).toBeTruthy();
    expect(screen.getByText('Single-Agent Intent Routing')).toBeTruthy();
    expect(screen.getByText('AI Suggested Highlights')).toBeTruthy();
    expect(screen.getByText('Persistent Agent Environments (Remote VM)')).toBeTruthy();
    expect(screen.getByText(/disable-single-agent-orchestration/i)).toBeTruthy();
    expect(screen.getAllByText('Set on Engine (Uncheck / Remove Only)')).toHaveLength(3);

    // Uncheck-only checkbox verification:
    // - OFF restricted feature checkbox is DISABLED (cannot be checked ON)
    // - ON restricted feature checkboxes ARE enabled (so user can uncheck them)
    const singleAgentCheckbox = screen
      .getByText('Single-Agent Intent Routing')
      .closest('label')!
      .querySelector('input[type="checkbox"]') as HTMLInputElement;
    const highlightsCheckbox = screen
      .getByText('AI Suggested Highlights')
      .closest('label')!
      .querySelector('input[type="checkbox"]') as HTMLInputElement;
    const remoteVmCheckbox = screen
      .getByText('Persistent Agent Environments (Remote VM)')
      .closest('label')!
      .querySelector('input[type="checkbox"]') as HTMLInputElement;
    expect(singleAgentCheckbox.checked).toBe(false);
    expect(singleAgentCheckbox.disabled).toBe(true);
    expect(highlightsCheckbox.checked).toBe(true);
    expect(highlightsCheckbox.disabled).toBe(false);
    expect(remoteVmCheckbox.checked).toBe(true);
    expect(remoteVmCheckbox.disabled).toBe(false);

    // Negative check: unconfigured INTERNAL and PREVIEW features remain hidden
    expect(screen.queryByText('Project Sobi (Long-Running Agents)')).toBeNull();
    expect(screen.queryByText('Plugins Catalog & Install')).toBeNull();
    expect(screen.queryByText('Scheduled & Recurring Agents (Preview)')).toBeNull();

    // Clicking Remove and Remove All triggers callbacks
    fireEvent.click(screen.getByRole('button', { name: 'Remove Single-Agent Intent Routing' }));
    expect(onRemoveFeature).toHaveBeenCalledWith('single-agent-orchestration');

    fireEvent.click(screen.getByRole('button', { name: /Remove All Restricted \(3\)/i }));
    expect(onRemoveAllRestrictedFeatures).toHaveBeenCalledTimes(1);

    // Staged removal shows badge + Undo control
    rerender(
      <FeatureManagementSection
        features={{
          'model-selector': true,
          'single-agent-orchestration': false,
          'personalization-suggested-highlights': true,
          'remote-vm': true,
        }}
        onFeatureChange={vi.fn()}
        onAddCustomFeature={vi.fn()}
        onRemoveFeature={onRemoveFeature}
        onRestoreFeature={onRestoreFeature}
        onRemoveAllRestrictedFeatures={onRemoveAllRestrictedFeatures}
        configuredFeatureKeys={new Set(['single-agent-orchestration', 'personalization-suggested-highlights', 'remote-vm'])}
        configuredFeatureRawKeys={{
          'single-agent-orchestration': ['disable-single-agent-orchestration'],
          'personalization-suggested-highlights': ['personalization-suggested-highlights'],
          'remote-vm': ['remote-vm'],
        }}
        removedFeatureKeys={new Set(['single-agent-orchestration'])}
        allDynamicFeatures={FEATURE_DEFS}
        googleInternalEnrollment={false}
        trustedTesterEnrollment={false}
      />,
    );
    expect(screen.getByText('Will Remove on Save')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Undo removal of Single-Agent Intent Routing' }));
    expect(onRestoreFeature).toHaveBeenCalledWith('single-agent-orchestration');

    // ModelConfigurationSection mirrors the exact same uncheck-only + remove behavior
    const onRemoveModel = vi.fn();
    render(
      <ModelConfigurationSection
        modelConfigs={{
          'gemini-4-neon': true,
          'gemini-4-hydrogen-fast': true,
          'gemini-3.1-pro-preview': false,
          'claude-fable-5-2': false,
        }}
        onModelChange={vi.fn()}
        onAddCustomModel={vi.fn()}
        onRemoveModel={onRemoveModel}
        configuredModelKeys={new Set(['gemini-4-neon', 'gemini-4-hydrogen-fast', 'gemini-3.1-pro-preview'])}
        removedModelKeys={new Set()}
        dynamicModels={[
          {
            id: 'gemini-4-neon',
            displayName: 'Gemini 4 Neon',
            description: 'GA model',
            isPreview: false,
            category: 'Pro / Reasoning',
            visibility: 'GA',
          },
          {
            id: 'gemini-4-hydrogen-fast',
            displayName: 'Gemini 4 Hydrogen Fast',
            description: 'Internal model',
            isPreview: false,
            category: 'Pro / Reasoning',
            visibility: 'INTERNAL',
          },
          {
            id: 'gemini-3.1-pro-preview',
            displayName: 'Gemini 3.1 Pro (Thinking)',
            description: 'Preview model',
            isPreview: true,
            category: 'Pro / Reasoning',
            visibility: 'PREVIEW',
          },
          {
            id: 'claude-fable-5-2',
            displayName: 'Claude Fable 5.2',
            description: 'Internal unconfigured model',
            isPreview: false,
            category: 'Pro / Reasoning',
            visibility: 'INTERNAL',
          },
        ]}
        legacyModels={[]}
        showLegacyModels={false}
        onToggleShowLegacyModels={vi.fn()}
        googleInternalEnrollment={false}
        trustedTesterEnrollment={false}
      />,
    );

    expect(screen.getByText('2 restricted set on engine')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Model Configuration/i }));
    expect(screen.getByText('Gemini 4 Hydrogen Fast')).toBeTruthy();
    expect(screen.getByText('Gemini 3.1 Pro (Thinking)')).toBeTruthy();
    expect(screen.queryByText('Claude Fable 5.2')).toBeNull();

    // ON restricted model checkbox is enabled (can be unchecked); OFF restricted model checkbox is disabled (cannot be checked)
    const hydrogenCheckbox = screen
      .getByText('Gemini 4 Hydrogen Fast')
      .closest('label')!
      .querySelector('input[type="checkbox"]') as HTMLInputElement;
    const previewModelCheckbox = screen
      .getByText('Gemini 3.1 Pro (Thinking)')
      .closest('label')!
      .querySelector('input[type="checkbox"]') as HTMLInputElement;
    expect(hydrogenCheckbox.checked).toBe(true);
    expect(hydrogenCheckbox.disabled).toBe(false);
    expect(previewModelCheckbox.checked).toBe(false);
    expect(previewModelCheckbox.disabled).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Remove Gemini 4 Hydrogen Fast' }));
    expect(onRemoveModel).toHaveBeenCalledWith('gemini-4-hydrogen-fast');
  });

  it('surfaces actionable guidance when backend returns Feature policies management is currently disabled and lets handleResetFeaturePolicies recover the save', async () => {
    const engine: AppEngine = {
      name: 'projects/internal-proj/locations/global/collections/default_collection/engines/e1',
      displayName: 'Internal Engine',
      solutionType: 'SOLUTION_TYPE_SEARCH',
      features: { 'model-selector': 'FEATURE_STATE_OFF' },
    };
    const cfg: Config = {
      projectId: 'internal-proj',
      appLocation: 'global',
      collectionId: 'default_collection',
      appId: 'e1',
    };
    vi.mocked(api.listLicenseConfigs).mockResolvedValue({ licenseConfigs: [] });
    vi.mocked(api.getWidgetConfig).mockResolvedValue({
      name: `${engine.name}/widgetConfigs/default_search_widget_config`,
      uiSettings: {},
    } as WidgetConfig);
    vi.mocked(api.getAclConfig).mockResolvedValue({ name: 'acl', idpConfig: { idpType: 'GSUITE' } });
    vi.mocked(api.updateEngine)
      .mockRejectedValueOnce(new Error('Feature policies management is currently disabled.'))
      .mockResolvedValueOnce(engine);

    const { result } = renderHook(() =>
      useEngineDetailsForm({ engine, config: cfg, onUpdateSuccess: vi.fn() }),
    );
    await waitFor(() => expect(result.current.isLoadingIdp).toBe(false));

    act(() => {
      result.current.handleFeatureChange('model-selector');
      result.current.handleFeaturePolicyChange('canvas', { defaultAccess: 'DENY' });
    });
    expect(result.current.hasFeaturePolicyChanges).toBe(true);

    await act(async () => {
      await result.current.handleSubmit({ preventDefault: () => {} } as unknown as React.FormEvent);
    });
    expect(result.current.error).toContain('Feature policies management is currently disabled');
    expect(result.current.error).toContain('Reset Policy Changes');

    // Resetting policy changes drops featurePolicies from updateMask so the remaining feature change saves cleanly
    act(() => {
      result.current.handleResetFeaturePolicies();
    });
    expect(result.current.hasFeaturePolicyChanges).toBe(false);

    await act(async () => {
      await result.current.handleSubmit({ preventDefault: () => {} } as unknown as React.FormEvent);
    });
    expect(api.updateEngine).toHaveBeenCalledTimes(2);
    const [, , secondMask] = vi.mocked(api.updateEngine).mock.calls[1];
    expect(secondMask).toContain('features');
    expect(secondMask).not.toContain('featurePolicies');
    expect(result.current.error).toBeNull();
  });
});



