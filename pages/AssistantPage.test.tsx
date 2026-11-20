/**
 * Copyright 2026 Google LLC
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
import { render, renderHook, act, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import AssistantPage from './AssistantPage';
import * as api from '../services/apiService';
import { ToastProvider } from '../context/ToastContext';
import { useEngineDetailsForm } from '../hooks/useEngineDetailsForm';
import { useChatHistory } from '../hooks/useChatHistory';
import AssistantDetailsForm from '../components/assistants/AssistantDetailsForm';
import {
  generatePythonScript,
  generateDeploySh,
  generateCloudbuildYaml,
  generateDeployCommand,
} from '../components/assistants/export/autoBackupTemplates';

vi.mock('../services/apiService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/apiService')>();
  return {
    ...actual,
    listResources: vi.fn(),
    getEngine: vi.fn(),
    updateEngine: vi.fn(),
    getAssistant: vi.fn(),
    getAclConfig: vi.fn(),
    checkDataStoreAclSupport: vi.fn(),
    getWidgetConfig: vi.fn(),
    updateWidgetConfig: vi.fn(),
    listLicenseConfigs: vi.fn(),
    listDiscoveryAgents: vi.fn(),
    listDiscoverySessions: vi.fn(),
    getDiscoverySession: vi.fn(),
    listCollections: vi.fn(),
    listAuthorizations: vi.fn(),
  };
});

const sampleEngine = {
  name: 'projects/123456/locations/global/collections/default_collection/engines/enterprise-app-1',
  displayName: 'Enterprise Search & Assistant App',
  solutionType: 'SOLUTION_TYPE_SEARCH' as const,
  appType: 'APP_TYPE_INTRANET',
  dataStoreIds: ['ds-hr-1'],
};

const sampleAssistant = {
  name: 'projects/123456/locations/global/collections/default_collection/engines/enterprise-app-1/assistants/default_assistant',
  displayName: 'Default Assistant',
  webGroundingType: 'WEB_GROUNDING_TYPE_GOOGLE_SEARCH',
  generationConfig: {
    systemInstruction: {
      additionalSystemInstruction: 'Always cite internal HR policy documents.',
    },
  },
};

let storageStore: Record<string, string> = {};
Object.defineProperty(window, 'localStorage', {
  value: {
    getItem: (k: string) => (k in storageStore ? storageStore[k] : null),
    setItem: (k: string, v: string) => {
      storageStore[k] = String(v);
    },
    removeItem: (k: string) => {
      delete storageStore[k];
    },
    clear: () => {
      storageStore = {};
    },
  },
  writable: true,
});

describe('AssistantPage (F4: Playground, Engine/Assistant Management & R2/R3)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    storageStore = {};
    Element.prototype.scrollIntoView = vi.fn();

    vi.mocked(api.listResources).mockImplementation(async (resourceType: string) => {
      if (resourceType === 'engines') {
        return { engines: [sampleEngine] };
      }
      if (resourceType === 'assistants') {
        return { assistants: [sampleAssistant] };
      }
      if (resourceType === 'agents') {
        return { agents: [] };
      }
      if (resourceType === 'dataStores') {
        return { dataStores: [] };
      }
      return {};
    });
    vi.mocked(api.getEngine).mockResolvedValue(sampleEngine);
    vi.mocked(api.getAssistant).mockResolvedValue(sampleAssistant);
    vi.mocked(api.getAclConfig).mockResolvedValue({ name: 'aclConfig' } as never);
    vi.mocked(api.checkDataStoreAclSupport).mockResolvedValue(true);
    vi.mocked(api.getWidgetConfig).mockResolvedValue({ name: 'widgetConfig' } as never);
    vi.mocked(api.listCollections).mockResolvedValue({ collections: [] });
  });

  const renderPage = (props?: Partial<React.ComponentProps<typeof AssistantPage>>) =>
    render(
      <ToastProvider>
        <AssistantPage
          projectNumber="123456"
          setProjectNumber={vi.fn()}
          accessToken="mock-access-token"
          userProfile={null}
          {...props}
        />
      </ToastProvider>
    );

  it('renders engine list and opens detail view when an engine row is selected', async () => {
    renderPage();

    await waitFor(() => {
      expect(screen.getByText('Enterprise Search & Assistant App')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /View \/ Edit/i }));

    await waitFor(() => {
      expect(api.checkDataStoreAclSupport).toHaveBeenCalled();
    });
  });

  it('surfaces non-404 getAclConfig and agent discovery failures in assistant-diagnostics-warning alert banner', async () => {
    vi.mocked(api.checkDataStoreAclSupport).mockRejectedValueOnce(
      new Error('403 PERMISSION_DENIED: missing discoveryengine.aclConfigs.get')
    );
    vi.mocked(api.listResources).mockImplementation(async (resourceType: string) => {
      if (resourceType === 'engines') {
        return { engines: [sampleEngine] };
      }
      if (resourceType === 'assistants') {
        return { assistants: [sampleAssistant] };
      }
      if (resourceType === 'agents') {
        throw new Error('500 Internal error listing agents');
      }
      return {};
    });

    renderPage();

    await waitFor(() => {
      expect(screen.getByText('Enterprise Search & Assistant App')).toBeInTheDocument();
    });

    // Click View / Edit on engine row to trigger handleSelectRow -> checkDataStoreAclSupport + fetchAgentsForAssistant
    fireEvent.click(screen.getByRole('button', { name: /View \/ Edit/i }));

    const warningAlert = await screen.findByTestId('assistant-diagnostics-warning');
    expect(warningAlert.textContent).toMatch(/403 PERMISSION_DENIED/i);
    expect(warningAlert.textContent).toMatch(/500 Internal error listing agents/i);
  });

  it('opens the Assistant Evaluation Modal from the table Evaluate button and allows deploying a recommended skill', async () => {
    renderPage();

    await waitFor(() => {
      expect(screen.getByText('Enterprise Search & Assistant App')).toBeInTheDocument();
    });

    const evalBtn = screen.getByTestId('evaluate-assistant-row-enterprise-app-1');
    fireEvent.click(evalBtn);

    const modal = await screen.findByTestId('assistant-evaluation-modal');
    expect(modal).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByTestId('eval-overall-score')).toBeInTheDocument();
      expect(screen.getByTestId('eval-latency-risk-badge')).toBeInTheDocument();
    });

    // Passing checks must be hidden from the Diagnostic Findings list and severity dropdown
    expect(screen.queryByText('PASS')).not.toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /Passed/i })).not.toBeInTheDocument();

    // Switch to Recommended Query-Routing Skills tab
    fireEvent.click(screen.getByTestId('eval-tab-skills'));
    expect(screen.getByText(/1-Click Query Optimization & DataStore Routing Skills/i)).toBeInTheDocument();
    const deployBtn = screen.getByRole('button', { name: /Create Organizational Skill \(1-Click\)/i });
    expect(deployBtn).toBeInTheDocument();

    // Exercise 1-Click Skill deployment and verify createSkillAgent is invoked with ALL_USERS scope
    const createSkillSpy = vi.spyOn(api, 'createSkillAgent').mockResolvedValueOnce({
      name: 'projects/123456/locations/global/collections/default_collection/engines/enterprise-app-1/assistants/default_assistant/agents/skill-enterprise-datastore-router',
      displayName: 'Enterprise DataStore Query Router and Optimizer',
      state: 'ENABLED',
      sharingConfig: { scope: 'ALL_USERS' },
    } as never);

    fireEvent.click(deployBtn);

    await waitFor(() => {
      expect(createSkillSpy).toHaveBeenCalledTimes(1);
    });
    expect(createSkillSpy.mock.calls[0][0]).toMatchObject({
      displayName: 'Enterprise DataStore Query Router and Optimizer',
      state: 'ENABLED',
    });
    expect(createSkillSpy.mock.calls[0][2]).toBe('enterprise-datastore-query-optimizer');
    expect(createSkillSpy.mock.calls[0][3]).toBe(true);
  });

  it('keeps View / Edit pinned in sticky right Actions column, supports responsive column customization, maintains cell parity for unconfigured assistants, and blocks hiding the final column', async () => {
    const engineWithoutAssistant = {
      name: 'projects/123456/locations/global/collections/default_collection/engines/orphan-search-app',
      displayName: 'Orphan Search Engine',
      solutionType: 'SOLUTION_TYPE_SEARCH' as const,
    };

    vi.mocked(api.listResources).mockImplementation(async (resourceType: string) => {
      if (resourceType === 'engines') {
        return { engines: [sampleEngine, engineWithoutAssistant] };
      }
      if (resourceType === 'assistants') {
        return { assistants: [sampleAssistant] };
      }
      return {};
    });

    renderPage();

    const tableRegion = await screen.findByRole('region', {
      name: /Gemini Enterprise Engines table/i,
    });
    expect(tableRegion).toHaveClass('gem-table-container');

    // Actions header and action cells must carry sticky right positioning classes
    const headerCells = tableRegion.querySelectorAll('thead th');
    expect(headerCells.length).toBe(8);
    expect(headerCells[headerCells.length - 1]).toHaveClass('gem-sticky-action-th');

    // Secondary headers carry container-query responsive classes by default
    const engineIdTh = screen.getByRole('button', { name: /Sort by Engine ID/i }).closest('th')!;
    const vertexAgentsTh = screen.getByRole('button', { name: /Sort by Vertex Agents/i }).closest('th')!;
    expect(engineIdTh).toHaveClass('gem-col-xl');
    expect(vertexAgentsTh).toHaveClass('gem-col-2xl');

    // Both configured and unconfigured assistant rows must have exact column count parity with thead (no broken colSpan)
    const bodyRows = tableRegion.querySelectorAll('tbody tr');
    expect(bodyRows.length).toBe(2);
    bodyRows.forEach((row) => {
      const cells = row.querySelectorAll('td');
      expect(cells.length).toBe(headerCells.length);
      expect(cells[cells.length - 1]).toHaveClass('gem-sticky-action-td');
    });

    // Open Columns customizer and click "Show All" to pin responsive columns open
    fireEvent.click(screen.getByRole('button', { name: /Customize engine table columns/i }));
    fireEvent.click(screen.getByRole('button', { name: /Show All/i }));
    expect(engineIdTh).not.toHaveClass('gem-col-xl');
    expect(vertexAgentsTh).not.toHaveClass('gem-col-2xl');

    // Reset Auto restores container-query responsive classes
    fireEvent.click(screen.getByRole('button', { name: /Reset Auto/i }));
    expect(engineIdTh).toHaveClass('gem-col-xl');
    expect(vertexAgentsTh).toHaveClass('gem-col-2xl');

    // Adversarial check: attempt to uncheck all 7 data columns; the last remaining column must refuse to uncheck
    const checkboxes = tableRegion.parentElement!.querySelectorAll(
      'input[type="checkbox"]',
    ) as NodeListOf<HTMLInputElement>;
    expect(checkboxes.length).toBe(7);
    checkboxes.forEach((cb) => fireEvent.click(cb));

    const remainingHeaders = tableRegion.querySelectorAll('thead th');
    // 1 surviving data column + 1 sticky Actions column = 2 columns
    expect(remainingHeaders.length).toBe(2);
    tableRegion.querySelectorAll('tbody tr').forEach((row) => {
      expect(row.querySelectorAll('td').length).toBe(2);
    });

    // View / Edit remains accessible and clickable for every row even in minimal 2-column layout
    const viewEditBtns = screen.getAllByRole('button', { name: /View \/ Edit/i });
    expect(viewEditBtns.length).toBe(2);
    viewEditBtns.forEach((btn) => {
      expect(btn.closest('td')).toHaveClass('gem-sticky-action-td');
    });
    fireEvent.click(viewEditBtns[0]);
    expect(await screen.findByRole('button', { name: /Evaluate Config/i })).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Enterprise Search & Assistant App' }),
    ).toBeInTheDocument();
  });

  it('renders standardized PageHeader, accessible Back to Engines button, Open Playground action, and boots into Domains & Vanity URLs on ?tab=customize', async () => {
    render(
      <MemoryRouter initialEntries={['/assistant?tab=customize']}>
        <ToastProvider>
          <AssistantPage
            projectNumber="123456"
            projectId="my-corp-project"
            setProjectNumber={vi.fn()}
            accessToken="mock-access-token"
            userProfile={null}
          />
        </ToastProvider>
      </MemoryRouter>
    );

    // Auto-selects the single configured engine and boots directly into Domains & Vanity URLs (?tab=customize)
    const domainsTab = await screen.findByRole('tab', { name: /Domains & Vanity URLs/i });
    expect(domainsTab).toHaveAttribute('aria-selected', 'true');

    // Open Playground directly from the detail view header without returning to the list
    const playgroundBtn = screen.getByRole('button', { name: /Open Playground/i });
    fireEvent.click(playgroundBtn);
    await waitFor(() => {
      expect(document.querySelector(`[data-engine-name="${sampleEngine.name}"]`)).not.toBeNull();
    });

    // Accessible Back to Engines button returns to list mode with standardized PageHeader
    const backBtn = screen.getByRole('button', { name: 'Back to Engines' });
    expect(backBtn).toHaveTextContent(/Back to Engines/i);
    fireEvent.click(backBtn);

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Engines & Assistants' }),
    ).toBeInTheDocument();
  });

  it('never leaks previous global engines or No-Assistant rows into eu when switching Location rapidly while requests are in flight', async () => {
    const globalOktaEngine = {
      name: 'projects/123456/locations/global/collections/default_collection/engines/wdufrin_OKTA',
      displayName: 'wdufrin_OKTA',
      solutionType: 'SOLUTION_TYPE_GENERATIVE_CHAT' as const,
    };
    const euEntraEngine = {
      name: 'projects/123456/locations/eu/collections/default_collection/engines/eu-entra-sso',
      displayName: 'EU Entra Enterprise',
      solutionType: 'SOLUTION_TYPE_SEARCH' as const,
      appType: 'APP_TYPE_INTRANET',
    };
    const euEntraAssistant = {
      name: 'projects/123456/locations/eu/collections/default_collection/engines/eu-entra-sso/assistants/default_assistant',
      displayName: 'Default Assistant',
      webGroundingType: 'WEB_GROUNDING_TYPE_GOOGLE_SEARCH',
    };

    let resolveSlowGlobalAssistant!: (val: typeof sampleAssistant) => void;
    const slowGlobalAssistantPromise = new Promise<typeof sampleAssistant>((resolve) => {
      resolveSlowGlobalAssistant = resolve;
    });

    vi.mocked(api.listResources).mockImplementation(async (resourceType: string, config) => {
      if (resourceType === 'engines') {
        return {
          engines: config.appLocation === 'eu' ? [euEntraEngine] : [globalOktaEngine],
        };
      }
      if (resourceType === 'assistants') {
        return {
          assistants: config.appLocation === 'eu' ? [euEntraAssistant] : [sampleAssistant],
        };
      }
      return {};
    });

    const requestedAssistantPaths: string[] = [];
    vi.mocked(api.getAssistant).mockImplementation((name: string, config) => {
      requestedAssistantPaths.push(`${config.appLocation}:${name}`);
      if (name.includes('/locations/eu/')) {
        return Promise.resolve(euEntraAssistant);
      }
      return slowGlobalAssistantPromise;
    });

    renderPage();

    // Wait for global engine list to populate before its slow getAssistant finishes
    await waitFor(() => {
      expect(api.listResources).toHaveBeenCalledWith(
        'engines',
        expect.objectContaining({ appLocation: 'global' }),
      );
    });

    // Switch Location from global -> eu while global's slow getAssistant is still pending
    const locationSelect = screen.getByLabelText('Location');
    fireEvent.change(locationSelect, { target: { value: 'eu' } });

    // EU Entra engine + configured assistant appear cleanly
    expect(await screen.findByText('EU Entra Enterprise')).toBeInTheDocument();
    expect(screen.queryByText('wdufrin_OKTA')).toBeNull();

    // Now resolve the stale slow global getAssistant RPC
    resolveSlowGlobalAssistant({
      ...sampleAssistant,
      name: 'projects/123456/locations/global/collections/default_collection/engines/wdufrin_OKTA/assistants/default_assistant',
    });

    await waitFor(() => {
      expect(screen.getByText('EU Entra Enterprise')).toBeInTheDocument();
    });
    expect(screen.queryByText('wdufrin_OKTA')).toBeNull();
    expect(screen.queryByText(/No Default Assistant Configured/i)).toBeNull();

    // Critical guard check: must NEVER query eu-discoveryengine with global's wdufrin_OKTA engine
    const mismatchedCalls = requestedAssistantPaths.filter((entry) =>
      entry.startsWith('eu:') && entry.includes('wdufrin_OKTA'),
    );
    expect(mismatchedCalls).toEqual([]);
  });

  it('useEngineDetailsForm refuses to overwrite uiSettings when getWidgetConfig fails and omits searchEngineConfig unless modified', async () => {
    vi.mocked(api.listLicenseConfigs).mockResolvedValue({ licenseConfigs: [] });
    vi.mocked(api.getAclConfig).mockResolvedValue({
      name: 'projects/123456/locations/global/aclConfig',
      idpConfig: { idpType: 'GSUITE' },
    });
    vi.mocked(api.getWidgetConfig).mockRejectedValueOnce(new Error('500 WidgetConfig unavailable'));
    vi.mocked(api.updateEngine).mockResolvedValue({ ...sampleEngine, displayName: 'Renamed App' });

    const config = {
      projectId: '123456',
      appLocation: 'global',
      collectionId: 'default_collection',
      appId: 'enterprise-app-1',
    };

    const { result } = renderHook(() =>
      useEngineDetailsForm({
        engine: sampleEngine,
        config,
        onUpdateSuccess: vi.fn(),
      }),
    );

    await waitFor(() => expect(result.current.isLoadingIdp).toBe(false));
    expect(result.current.widgetConfigUnavailable).toBe(true);

    // 1. Changing displayName + a model must NOT include searchEngineConfig and must NOT call updateWidgetConfig
    act(() => {
      result.current.handleChange({
        target: { name: 'displayName', value: 'Renamed App', type: 'text' },
      } as unknown as React.ChangeEvent<HTMLInputElement>);
      result.current.handleModelChange('gemini-3.8-flash');
    });

    await act(async () => {
      await result.current.handleSubmit({ preventDefault: () => {} } as unknown as React.FormEvent);
    });

    expect(api.updateWidgetConfig).not.toHaveBeenCalled();
    expect(api.updateEngine).toHaveBeenCalledTimes(1);
    const [, enginePayload, engineMask] = vi.mocked(api.updateEngine).mock.calls[0];
    expect(engineMask).toContain('displayName');
    expect(engineMask).toContain('modelConfigs');
    expect(engineMask).not.toContain('searchEngineConfig');
    expect(enginePayload.searchEngineConfig).toBeUndefined();

    // 2. Negative case: attempting to toggle a uiSettings checkbox while getWidgetConfig failed MUST fail loudly
    act(() => {
      result.current.handleChange({
        target: { name: 'enableAutocomplete', checked: true, type: 'checkbox' },
      } as unknown as React.ChangeEvent<HTMLInputElement>);
    });

    await act(async () => {
      await result.current.handleSubmit({ preventDefault: () => {} } as unknown as React.FormEvent);
    });

    expect(api.updateWidgetConfig).not.toHaveBeenCalled();
    expect(result.current.error).toMatch(/Cannot update Widget UI settings/i);

    // 3. Changing searchTier explicitly DOES include searchEngineConfig in updateMask
    act(() => {
      result.current.handleChange({
        target: { name: 'enableAutocomplete', checked: false, type: 'checkbox' },
      } as unknown as React.ChangeEvent<HTMLInputElement>);
      result.current.handleChange({
        target: { name: 'searchTier', value: 'SEARCH_TIER_ENTERPRISE', type: 'select-one' },
      } as unknown as React.ChangeEvent<HTMLSelectElement>);
    });

    await act(async () => {
      await result.current.handleSubmit({ preventDefault: () => {} } as unknown as React.FormEvent);
    });

    const engineCalls = vi.mocked(api.updateEngine).mock.calls;
    const lastCall = engineCalls[engineCalls.length - 1]!;
    expect(lastCall[2]).toContain('searchEngineConfig');
    expect((lastCall[1] as { searchEngineConfig?: { searchTier?: string } }).searchEngineConfig?.searchTier).toBe('SEARCH_TIER_ENTERPRISE');
  });

  it('AssistantDetailsForm shows active GA models in defaultModelId placeholder instead of retired gemini-2.5 models', () => {
    render(
      <AssistantDetailsForm
        assistant={sampleAssistant}
        config={{
          projectId: '123456',
          appLocation: 'global',
          collectionId: 'default_collection',
          appId: 'enterprise-app-1',
          assistantId: 'default_assistant',
        }}
        onUpdateSuccess={vi.fn()}
      />,
    );

    const modelInput = screen.getByLabelText(/Default Model ID/i) as HTMLInputElement;
    expect(modelInput.placeholder).toContain('gemini-3.8-flash');
    expect(modelInput.placeholder).toContain('gemini-3.5-flash');
    expect(modelInput.placeholder).toContain('gemini-4-argon');
    expect(modelInput.placeholder).not.toContain('gemini-2.5');
  });

  it('useChatHistory clears previous session turns and surfaces explicit detailError when getDiscoverySession fails', async () => {
    const sessionA = {
      name: 'projects/123456/locations/global/collections/default_collection/engines/enterprise-app-1/sessions/sess-a',
      userPseudoId: 'alice@example.com',
      turns: [{ query: { text: 'Previous question' }, answer: 'Previous answer' }],
    };
    const sessionB = {
      name: 'projects/123456/locations/global/collections/default_collection/engines/enterprise-app-1/sessions/sess-b',
      userPseudoId: 'bob@example.com',
    };

    vi.mocked(api.listDiscoverySessions).mockResolvedValue({ sessions: [sessionA, sessionB] });
    vi.mocked(api.getDiscoverySession)
      .mockResolvedValueOnce(sessionA as never)
      .mockRejectedValueOnce(new Error('403 PERMISSION_DENIED: session read denied'));

    const wrapper: React.FC<{ children: React.ReactNode }> = ({ children }) => (
      <ToastProvider>{children}</ToastProvider>
    );

    const chatConfig = {
      projectId: '123456',
      appLocation: 'global',
      collectionId: 'default_collection',
      appId: 'enterprise-app-1',
    };

    const { result } = renderHook(() => useChatHistory(chatConfig), { wrapper });

    await waitFor(() => expect(result.current.sessions).toHaveLength(2));

    // Load session A successfully
    await act(async () => {
      await result.current.handleSessionClick(sessionA as never);
    });
    expect(result.current.selectedSessionDetails?.name).toBe(sessionA.name);
    expect(result.current.detailError).toBeNull();

    // Now click session B which fails — previous turns MUST be cleared and detailError MUST be surfaced
    await act(async () => {
      await result.current.handleSessionClick(sessionB as never);
    });
    expect(result.current.selectedSessionDetails).toBeNull();
    expect(result.current.detailError).toContain('403 PERMISSION_DENIED: session read denied');
  });

  it('autoBackupTemplates uses python312, timezone-aware UTC datetime, and OIDC service account in cloudbuild.yaml', () => {
    const pyScript = generatePythonScript(
      {
        projectId: 'proj-1',
        appLocation: 'us',
        collectionId: 'default_collection',
        appId: 'app-1',
      },
      'analytics_ds',
      'metrics_tbl',
    );
    expect(pyScript).toContain('from datetime import datetime, timezone');
    expect(pyScript).toContain('datetime.now(timezone.utc)');
    expect(pyScript).not.toContain('datetime.utcnow()');

    const deploySh = generateDeploySh(15);
    expect(deploySh).toContain('--runtime python312');
    expect(deploySh).not.toContain('python311');

    const cloudbuildYaml = generateCloudbuildYaml('us-central1', 'proj-1', 15);
    expect(cloudbuildYaml).toContain('--runtime=python312');
    expect(cloudbuildYaml).not.toContain('python311');
    expect(cloudbuildYaml).toContain('--oidc-service-account-email=');

    const deployCmd = generateDeployCommand('gcloud', 'us-central1', 'proj-1', 15);
    expect(deployCmd).toContain('--runtime python312');
    expect(deployCmd).not.toContain('python311');
    expect(deployCmd).toContain('--oidc-service-account-email');
  });
});

