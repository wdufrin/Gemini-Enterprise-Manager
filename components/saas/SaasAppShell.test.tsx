import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import SaasAppShell from './SaasAppShell';
import * as api from '../../services/apiService';
import { ProjectEnrollmentProvider } from '../../context/ProjectEnrollmentContext';

describe('SaasAppShell & SaasOverviewPage', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('renders dedicated GA SaaS UI, loads live workspace state, enables blocking, and switches back to Standard GE UI', async () => {
    vi.spyOn(api, 'getEngine').mockResolvedValue({
      name: 'projects/809593899908/locations/global/collections/default_collection/engines/global-gemini-enterprise',
      displayName: 'Gemini Enterprise',
      features: {
        sobi: 'FEATURE_STATE_ON',
        skills: 'FEATURE_STATE_ON',
        'skill-sharing': 'FEATURE_STATE_ON',
        canvas: 'FEATURE_STATE_ON',
      },
      sessionConfig: { sessionTtl: { days: 30 } },
    } as never);

    vi.spyOn(api, 'getAssistant').mockResolvedValue({
      name: 'projects/809593899908/locations/global/collections/default_collection/engines/global-gemini-enterprise/assistants/default_assistant',
      displayName: 'Default Assistant',
      customerPolicy: {
        modelArmorConfig: {
          userPromptTemplate: 'projects/project-2f5np15b5t35b/locations/us/templates/sobi_default_template',
          failureMode: 'FAIL_CLOSED',
        },
      },
    } as never);

    vi.spyOn(api, 'fetchModelArmorTemplates').mockResolvedValue({
      templates: [
        {
          name: 'projects/project-2f5np15b5t35b/locations/us/templates/sobi_default_template',
          templateMetadata: { enforcementType: 'INSPECT_ONLY', logSanitizeOperations: true },
        },
      ],
    } as never);

    vi.spyOn(api, 'listRegistrySkills').mockResolvedValue([{ name: 'skills/s1' }, { name: 'skills/s2' }] as never);
    vi.spyOn(api, 'listRegistryMcpServers').mockResolvedValue([
      {
        name: 'projects/project-2f5np15b5t35b/locations/global/mcpServers/cal-1',
        displayName: 'Google Calendar',
        description: JSON.stringify({ description: 'Import data from your Google Calendar.', type: 'google-calendar', version: '3.0' }),
      },
    ] as never);
    vi.spyOn(api, 'listRegistryAgents').mockResolvedValue([
      {
        name: 'projects/project-2f5np15b5t35b/locations/global/agents/ws-1',
        displayName: 'Workspace Agent',
        agentId: 'urn:agent:googleapis.com:locations:global:workspaceagent:workspaceagent--a2a',
      },
      {
        name: 'projects/project-2f5np15b5t35b/locations/global/agents/ga-1',
        displayName: 'Gemini',
        agentId: 'urn:agent:projects-809593899908:projects:809593899908:locations:global:aiplatform:agents:agent-7127406035840057772',
      },
    ] as never);
    vi.spyOn(api, 'fetchGeminiAgentOwners').mockResolvedValue({
      'agent-7127406035840057772': 'wdufrin@wdufrin.altostrat.com',
    });
    vi.spyOn(api, 'listRegistryEndpoints').mockResolvedValue([] as never);
    vi.spyOn(api, 'listUserLicenses').mockResolvedValue({
      userLicenses: [{ licenseAssignmentState: 'ASSIGNED' }],
    } as never);
    vi.spyOn(api, 'listLicenseConfigs').mockResolvedValue({
      licenseConfigs: [{ licenseCount: '50' }],
    } as never);

    const enforceSpy = vi.spyOn(api, 'updateModelArmorTemplateEnforcement').mockResolvedValue({
      name: 'projects/project-2f5np15b5t35b/locations/us/templates/sobi_default_template',
      templateMetadata: { enforcementType: 'INSPECT_AND_BLOCK', logSanitizeOperations: true },
    } as never);

    const onSwitchToStandardUi = vi.fn();

    render(
      <ProjectEnrollmentProvider
        projectId="project-2f5np15b5t35b"
        projectNumber="809593899908"
        isGapiReady={false}
        initialEnrollment={{
          projectId: 'project-2f5np15b5t35b',
          checkedAt: new Date().toISOString(),
          googleInternal: false,
          trustedTester: false,
          notebookLmApiUser: false,
          agentRegistryEnabled: true,
          geminiAgentSaas: true,
          categories: [],
        }}
      >
        <SaasAppShell
          projectId="project-2f5np15b5t35b"
          projectNumber="809593899908"
          accessToken="test-token"
          userProfile={{ name: 'Admin', email: 'admin@wdufrin.altostrat.com', picture: '' }}
          onSetProjectNumber={vi.fn()}
          onSetAccessToken={vi.fn()}
          onSignOut={vi.fn()}
          onSwitchToStandardUi={onSwitchToStandardUi}
          onNavigateStandardPage={vi.fn()}
        />
      </ProjectEnrollmentProvider>,
    );

    expect(screen.getByTestId('ga-saas-app-shell')).toBeTruthy();
    expect(await screen.findByText('Gemini Enterprise Workspace')).toBeTruthy();
    expect(screen.getByText('INSPECT ONLY')).toBeTruthy();
    expect(screen.getByText('1 / 50')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Enable Blocking' }));
    await waitFor(() => {
      expect(enforceSpy).toHaveBeenCalledWith(
        'project-2f5np15b5t35b',
        expect.objectContaining({
          name: 'projects/project-2f5np15b5t35b/locations/us/templates/sobi_default_template',
        }),
        'INSPECT_AND_BLOCK',
        { enableLogSanitizeOperations: true },
      );
    });

    fireEvent.click(screen.getByRole('button', { name: /Inspect Registry & Tools/i }));
    expect(await screen.findByTestId('saas-registry-tools-page')).toBeTruthy();
    expect(await screen.findByText('Google Calendar')).toBeTruthy();
    expect(screen.getByText('Import data from your Google Calendar.')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Registry Agents/i }));
    expect(await screen.findByText('Owner: wdufrin@wdufrin.altostrat.com')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Standard GE UI/i }));
    expect(onSwitchToStandardUi).toHaveBeenCalledTimes(1);
  });
});
