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
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import AgentPermissionsPage from './AgentPermissionsPage';
import * as api from '../services/apiService';
import { ToastProvider } from '../context/ToastContext';
import { GEMINI_ENTERPRISE_LOCATION_IDS } from '../utils/locations';

vi.mock('../services/apiService', () => ({
  getProjectIamPolicy: vi.fn(),
  listResources: vi.fn(),
  getAgentIamPolicy: vi.fn(),
}));

describe('AgentPermissionsPage (Systemic Honesty)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
    vi.mocked(api.getProjectIamPolicy).mockResolvedValue({ bindings: [] });
    vi.mocked(api.listResources).mockResolvedValue({ engines: [] });
    vi.mocked(api.getAgentIamPolicy).mockResolvedValue({ bindings: [] });
  });

  const renderComponent = (projectNumber = '123456789') => {
    return render(
      <ToastProvider>
        <AgentPermissionsPage
          projectNumber={projectNumber}
          setProjectNumber={vi.fn()}
        />
      </ToastProvider>
    );
  };

  it('renders initial state when no scan has run and auto-fetches when projectNumber is set', async () => {
    const { unmount } = renderComponent('');
    expect(screen.getByRole('heading', { name: 'Agent Permissions' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Scan All Locations/i })).toBeInTheDocument();
    expect(screen.getByText('No agent permissions found.')).toBeInTheDocument();
    unmount();

    renderComponent('123456789');
    expect(screen.getByText(/Fetching IAM policies/i)).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Scan All Locations/i })).toBeInTheDocument();
      expect(screen.getByText('No agent permissions found.')).toBeInTheDocument();
    });
  });

  it('surfaces PartialResultsBanner when project IAM fetch fails (e.g. 403 Forbidden)', async () => {
    const error403 = new Error('Permission denied: Caller lacks resourcemanager.projects.getIamPolicy');
    (error403 as any).status = 403;
    vi.mocked(api.getProjectIamPolicy).mockRejectedValue(error403);
    vi.mocked(api.listResources).mockResolvedValue({ engines: [] });

    renderComponent();

    const refetchBtn = await screen.findByRole('button', { name: /Scan All Locations/i });
    fireEvent.click(refetchBtn);

    await waitFor(() => {
      expect(screen.getByText(/could not be loaded/i)).toBeInTheDocument();
    });

    // Verify banner explains the failure honestly
    expect(screen.getByText(/403/)).toBeInTheDocument();
    expect(screen.getByText(/Permissions Could Not Be Fully Retrieved/i)).toBeInTheDocument();
    expect(screen.queryByText(/Select a project and click refetch to globally scan all agent permissions/i)).toBeNull();
  });

  it('surfaces PartialResultsBanner when listing engines or agents fails with authorization error', async () => {
    vi.mocked(api.getProjectIamPolicy).mockResolvedValue({ bindings: [] });
    vi.mocked(api.listResources).mockImplementation((resourceType: string) => {
      if (resourceType === 'engines') {
        const error403 = new Error('403 Forbidden: Discovery Engine API not enabled or access denied');
        (error403 as any).status = 403;
        return Promise.reject(error403);
      }
      return Promise.resolve({});
    });

    renderComponent();

    const refetchBtn = await screen.findByRole('button', { name: /Scan All Locations/i });
    fireEvent.click(refetchBtn);

    await waitFor(() => {
      expect(screen.getByText(/could not be loaded/i)).toBeInTheDocument();
    });

    expect(screen.getByText(/Permissions Could Not Be Fully Retrieved/i)).toBeInTheDocument();
  });

  it('correctly displays agent permissions table and inherited project roles on successful scan', async () => {
    vi.mocked(api.getProjectIamPolicy).mockResolvedValue({
      bindings: [
        { role: 'roles/owner', members: ['user:admin@example.com'] }
      ]
    });

    vi.mocked(api.listResources).mockImplementation((resourceType: string) => {
      if (resourceType === 'engines') {
        return Promise.resolve({
          engines: [{ name: 'projects/123/locations/global/collections/default_collection/engines/engine-1', displayName: 'Support App' }]
        });
      }
      if (resourceType === 'assistants') {
        return Promise.resolve({
          assistants: [{ name: 'projects/123/locations/global/collections/default_collection/engines/engine-1/assistants/default_assistant', displayName: 'Default Assistant' }]
        });
      }
      if (resourceType === 'agents') {
        return Promise.resolve({
          agents: [{
            name: 'projects/123/locations/global/collections/default_collection/engines/engine-1/assistants/default_assistant/agents/billing-agent',
            displayName: 'Billing Agent',
            agentType: 'ADK'
          }]
        });
      }
      return Promise.resolve({});
    });

    vi.mocked(api.getAgentIamPolicy).mockResolvedValue({
      bindings: [
        { role: 'roles/discoveryengine.editor', members: ['user:agent-dev@example.com'] }
      ]
    });

    renderComponent();

    const refetchBtn = await screen.findByRole('button', { name: /Scan All Locations/i });
    fireEvent.click(refetchBtn);

    await waitFor(() => {
      expect(screen.getAllByText('Support App').length).toBeGreaterThan(0);
      expect(screen.getAllByText('Billing Agent').length).toBeGreaterThan(0);
      expect(screen.getAllByText('agent-dev@example.com').length).toBeGreaterThan(0);
      expect(screen.getAllByText('admin@example.com (Inherited)').length).toBeGreaterThan(0);
    });

    // Ensure no error banner is displayed on fully successful scan
    expect(screen.queryByText(/could not be loaded/i)).toBeNull();

    // Verify global quick search + Clear Filters + Copy Script inside Python Script modal
    const quickSearch = screen.getByLabelText('Quick search agent permissions');
    fireEvent.change(quickSearch, { target: { value: 'agent-dev@example.com' } });
    expect(screen.getAllByText('agent-dev@example.com').length).toBeGreaterThan(0);
    expect(screen.queryByText('admin@example.com (Inherited)')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Clear Filters' }));
    expect(screen.getAllByText('admin@example.com (Inherited)').length).toBeGreaterThan(0);

    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText: writeTextMock } });

    fireEvent.click(screen.getByRole('button', { name: 'View Python Script' }));
    const copyBtn = await screen.findByTestId('copy-python-script-btn');
    fireEvent.click(copyBtn);
    await waitFor(() => {
      expect(writeTextMock).toHaveBeenCalledTimes(1);
    });
    const copiedScript = writeTextMock.mock.calls[0][0] as string;
    expect(copiedScript).toContain('PROJECT_ID = "123456789"');
    expect(copiedScript).toContain('raise_for_status()');
    expect(copiedScript).toContain('timeout=REQUEST_TIMEOUT_SECONDS');
    expect(copiedScript).toContain('REQUEST_TIMEOUT_SECONDS = 30');
    expect(copiedScript).toContain('nextPageToken');
    for (const loc of GEMINI_ENTERPRISE_LOCATION_IDS) {
      expect(copiedScript).toContain(`"${loc}"`);
    }
  });

  it('scans all 10 GEMINI_ENTERPRISE_LOCATION_IDS including DRZ regions like europe-west2 and ca', async () => {
    vi.mocked(api.getProjectIamPolicy).mockResolvedValue({ bindings: [] });
    vi.mocked(api.listResources).mockImplementation(async (resourceType: string, cfg: { appLocation: string }) => {
      if (resourceType === 'engines' && cfg.appLocation === 'europe-west2') {
        return {
          engines: [
            {
              name: 'projects/123456789/locations/europe-west2/collections/default_collection/engines/uk-app',
              displayName: 'UK DRZ App',
            },
          ],
        };
      }
      if (resourceType === 'assistants') {
        return {
          assistants: [
            {
              name: 'projects/123456789/locations/europe-west2/collections/default_collection/engines/uk-app/assistants/default_assistant',
              displayName: 'Default Assistant',
            },
          ],
        };
      }
      if (resourceType === 'agents') {
        return {
          agents: [
            {
              name: 'projects/123456789/locations/europe-west2/collections/default_collection/engines/uk-app/assistants/default_assistant/agents/uk-agent',
              displayName: 'UK Compliance Agent',
              agentType: 'ADK',
            },
          ],
        };
      }
      return { engines: [] };
    });
    vi.mocked(api.getAgentIamPolicy).mockResolvedValue({
      bindings: [{ role: 'roles/discoveryengine.viewer', members: ['user:uk-user@example.com'] }],
    });

    renderComponent('123456789');

    expect(await screen.findByText('UK DRZ App')).toBeInTheDocument();
    expect(screen.getByText('UK Compliance Agent')).toBeInTheDocument();
    expect(screen.getByText('uk-user@example.com')).toBeInTheDocument();

    const scannedLocations = vi.mocked(api.listResources).mock.calls
      .filter(([type]) => type === 'engines')
      .map(([, cfg]) => (cfg as { appLocation: string }).appLocation);
    expect(new Set(scannedLocations)).toEqual(new Set(GEMINI_ENTERPRISE_LOCATION_IDS));
  });
});

