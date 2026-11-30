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
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import AgentDetails from './AgentDetails';
import { Agent, AppEngine, Config, WidgetConfig } from '../../types';
import * as api from '../../services/apiService';
import { resolveAvailableAppModels } from '../assistants/engine-details/modelsCatalog';

vi.mock('../../context/ToastContext', () => ({
    useToast: () => ({
        toast: {
            success: vi.fn(),
            error: vi.fn(),
            info: vi.fn(),
            warning: vi.fn(),
        },
    }),
}));

import AgentList from './AgentList';
import AgentForm from './AgentForm';

vi.mock('./AgentDatasourceEditor', () => ({
    default: () => <div data-testid="mock-datasource-editor" />,
}));

vi.mock('../../services/apiService', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../services/apiService')>();
    return {
        ...actual,
        getAgent: vi.fn(),
        getEngine: vi.fn(),
        getWidgetConfig: vi.fn(),
        updateAgent: vi.fn(),
        updateAndPublishNoCodeAgent: vi.fn(),
        getAgentIamPolicy: vi.fn(),
        deleteResource: vi.fn(),
        publishNoCodeAgentOnly: vi.fn(),
        shareAgent: vi.fn(),
        withdrawAgent: vi.fn(),
        suspendAgent: vi.fn(),
        rejectAgent: vi.fn(),
        listAgentIamProposals: vi.fn(),
        approveAgentIamProposal: vi.fn(),
        rejectAgentIamProposal: vi.fn(),
        migrateLegacyAgentAuthorizations: vi.fn(),
        adminPublishAndShareForUser: vi.fn(),
        isCustomNoCodeAgent: vi.fn(() => true),
        extractAgentDatasources: vi.fn(() => ({ connectors: [], dataStores: [] })),
    };
});

const mockConfig: Config = {
    projectId: 'test-proj',
    appLocation: 'global',
    collectionId: 'default_collection',
    appId: 'engine-123',
    assistantId: 'default_assistant',
};

const baseAgent: Agent = {
    name: 'projects/test-proj/locations/global/collections/default_collection/engines/engine-123/assistants/default_assistant/agents/agent-1',
    displayName: 'Support Low-Code Agent',
    state: 'ENABLED',
    lowCodeAgentDefinition: {
        nodes: [
            {
                id: 'root',
                displayName: 'Main Node',
                llmAgentNode: {
                    model: 'gemini-3.8-flash',
                    instruction: 'Help users.',
                },
            },
        ],
    },
};

describe('resolveAvailableAppModels & AgentDetails Low-Code Model Selector', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('includes gemini-4-* and gemini-3.8-flash/3.7-flash/3.5-flash/3.1-pro-preview by default while excluding image-only, allowlist-only, and retired 3.6/2.5/1.5 text models', () => {
        const models = resolveAvailableAppModels(null, null);
        const ids = models.map(m => m.id);

        expect(ids).toContain('gemini-4-neon');
        expect(ids).toContain('gemini-4-argon');
        expect(ids).toContain('gemini-4-carbon');
        expect(ids).toContain('gemini-4-hydrogen');
        expect(ids).toContain('gemini-3.8-flash');
        expect(ids).toContain('gemini-3.7-flash');
        expect(ids).toContain('gemini-3.5-flash');
        expect(ids).toContain('gemini-3.1-pro-preview');

        // Image generation models, allowlist-only cyber model, and retired text models must NOT be in the default LLM agent catalog
        expect(ids).not.toContain('gemini-4-neon-cyber-permissive');
        expect(ids).not.toContain('gemini-3.6-flash');
        expect(ids).not.toContain('gemini-2.5-pro');
        expect(ids).not.toContain('gemini-2.5-flash');
        expect(ids).not.toContain('gemini-2.5-flash-image');
        expect(ids).not.toContain('gemini-3-pro-image');
        expect(ids).not.toContain('gemini-3.1-flash-image');
        expect(ids).not.toContain('gemini-3-pro-image-preview');
        expect(ids).not.toContain('gemini-3.1-flash-image-preview');
        expect(ids).not.toContain('gemini-1.5-pro');
        expect(ids).not.toContain('gemini-1.5-flash');
    });

    it('filters models to match the App/Assistant resolvedModels and excludes MODEL_DISABLED or proto3 omitted adminView.enabledByDefault=false models', () => {
        const engine: AppEngine = {
            name: 'projects/test-proj/locations/global/collections/default_collection/engines/engine-123',
            displayName: 'Enterprise App',
            solutionType: 'SOLUTION_TYPE_GENERATIVE_CHAT',
            modelConfigs: {
                'gemini-3.1-pro-preview': 'MODEL_ENABLED',
                'gemini-2.5-flash': 'MODEL_DISABLED',
            },
        };
        const widgetConfig: WidgetConfig = {
            name: `${engine.name}/widgetConfigs/default_search_widget_config`,
            uiSettings: {
                modelConfigInfo: {
                    resolvedModels: [
                        { displayName: 'Auto' }, // Auto sentinel without modelId
                        // In proto3 JSON (?model_info_view=ADMIN), enabled_by_default == false is omitted from adminView ({})
                        { modelId: 'gemini-3.8-flash', displayName: 'Gemini 3.8 Flash', adminView: {} },
                        { modelId: 'gemini-3.7-flash', displayName: 'Gemini 3.7 Flash', adminView: { enabledByDefault: true } },
                        { modelId: 'gemini-3.1-pro-preview', displayName: 'Gemini 3.1 Pro (Thinking)', isPreview: true, adminView: {} },
                        { modelId: 'gemini-2.5-flash', displayName: 'Gemini 2.5 Flash', adminView: { enabledByDefault: true } },
                        { modelId: 'gemini-3-pro-image-preview', displayName: 'Gemini 3 Pro Image', isPreview: true },
                    ],
                },
            },
        };

        const models = resolveAvailableAppModels(engine, widgetConfig);
        const ids = models.map(m => m.id);

        // gemini-3.8-flash has adminView: {} (enabledByDefault omitted/false) and no MODEL_ENABLED override -> must be excluded!
        expect(ids).toEqual(['gemini-3.7-flash', 'gemini-3.1-pro-preview']);
        expect(ids).not.toContain('gemini-3.8-flash');
        expect(ids).not.toContain('gemini-2.5-flash');
        expect(ids).not.toContain('gemini-3-pro-image-preview');
    });

    it('populates the AgentDetails dropdown with the parent App/Assistant available models and saves updates across workflowAgentDefinition nodes even when model was previously unset', async () => {
        const workflowAgent: Agent = {
            ...baseAgent,
            lowCodeAgentDefinition: undefined,
            workflowAgentDefinition: {
                agentFlow: {
                    nodes: [
                        {
                            id: 'node_1',
                            title: 'Agent Step',
                            agentNode: {
                                instruction: 'Analyze ticket',
                                // model intentionally omitted (Auto)
                            },
                        },
                    ],
                },
            },
        };

        vi.mocked(api.getAgent).mockResolvedValue(workflowAgent);
        vi.mocked(api.getEngine).mockResolvedValue({
            name: 'projects/test-proj/locations/global/collections/default_collection/engines/engine-123',
            displayName: 'Enterprise App',
            solutionType: 'SOLUTION_TYPE_GENERATIVE_CHAT',
            modelConfigs: {
                'gemini-3.8-flash': 'MODEL_ENABLED',
                'claude-sonnet-5': 'MODEL_ENABLED',
                'gemini-2.5-pro': 'MODEL_DISABLED',
            },
        });
        vi.mocked(api.getWidgetConfig).mockResolvedValue({
            name: 'projects/test-proj/locations/global/collections/default_collection/engines/engine-123/widgetConfigs/default_search_widget_config',
            uiSettings: {
                modelConfigInfo: {
                    resolvedModels: [
                        { modelId: 'gemini-3.8-flash', displayName: 'Gemini 3.8 Flash' },
                        { modelId: 'claude-sonnet-5', displayName: 'Claude Sonnet 5' },
                        { modelId: 'gemini-2.5-pro', displayName: 'Gemini 2.5 Pro' },
                    ],
                },
            },
        });
        vi.mocked(api.updateAndPublishNoCodeAgent).mockResolvedValue({
            updatedAgent: workflowAgent,
            deployedOrPublished: true,
            ownershipClaimed: false,
        });

        render(
            <AgentDetails
                agent={workflowAgent}
                config={mockConfig}
                onBack={vi.fn()}
                onEdit={vi.fn()}
                onDeleteSuccess={vi.fn()}
                onToggleStatus={vi.fn()}
                togglingAgentId={null}
                error={null}
            />
        );

        const select = (await screen.findByLabelText('Model')) as HTMLSelectElement;
        await waitFor(() => {
            expect(screen.getByText(/Synced with App \/ Assistant/i)).toBeTruthy();
        });

        const optionValues = Array.from(select.options).map(o => o.value);
        expect(optionValues).toContain('');
        expect(optionValues).toContain('gemini-3.8-flash');
        expect(optionValues).toContain('claude-sonnet-5');
        expect(optionValues).not.toContain('gemini-2.5-pro');
        expect(optionValues).not.toContain('gemini-1.5-pro');

        fireEvent.change(select, { target: { value: 'gemini-3.8-flash' } });
        fireEvent.click(screen.getByRole('button', { name: 'Save Model' }));

        await waitFor(() => {
            expect(api.updateAndPublishNoCodeAgent).toHaveBeenCalledWith(
                expect.objectContaining({
                    workflowAgentDefinition: {
                        agentFlow: {
                            nodes: [
                                expect.objectContaining({
                                    id: 'node_1',
                                    agentNode: expect.objectContaining({
                                        model: 'gemini-3.8-flash',
                                    }),
                                }),
                            ],
                        },
                    },
                }),
                expect.objectContaining({
                    workflowAgentDefinition: expect.any(Object),
                }),
                mockConfig,
                expect.any(Object)
            );
        });
    });

    it('preserves a legacy/disabled model currently set on the agent, shows a warning banner, and allows resetting back to Auto (Engine Default)', async () => {
        const legacyAgent: Agent = {
            ...baseAgent,
            lowCodeAgentDefinition: {
                nodes: [
                    {
                        id: 'root',
                        llmAgentNode: {
                            model: 'gemini-1.5-pro',
                        },
                    },
                ],
            },
        };

        vi.mocked(api.getAgent).mockResolvedValue(legacyAgent);
        vi.mocked(api.getEngine).mockRejectedValue(new Error('403 Forbidden on Engine'));
        vi.mocked(api.getWidgetConfig).mockRejectedValue(new Error('403 Forbidden on WidgetConfig'));
        vi.mocked(api.updateAndPublishNoCodeAgent).mockResolvedValue({
            updatedAgent: {
                ...legacyAgent,
                lowCodeAgentDefinition: {
                    nodes: [{ id: 'root', llmAgentNode: { model: '' } }],
                },
            },
            deployedOrPublished: true,
            ownershipClaimed: false,
        });

        render(
            <AgentDetails
                agent={legacyAgent}
                config={mockConfig}
                onBack={vi.fn()}
                onEdit={vi.fn()}
                onDeleteSuccess={vi.fn()}
                onToggleStatus={vi.fn()}
                togglingAgentId={null}
                error={null}
            />
        );

        const select = (await screen.findByLabelText('Model')) as HTMLSelectElement;
        await waitFor(() => {
            expect(select.value).toBe('gemini-1.5-pro');
        });

        expect(screen.getByText(/Pinned Model Not Enabled on App/i)).toBeTruthy();

        const optionTexts = Array.from(select.options).map(o => o.textContent || '');
        expect(optionTexts.some(t => t.includes('Auto (Engine Default — Recommended)'))).toBe(true);
        expect(optionTexts.some(t => t.includes('gemini-1.5-pro') && t.includes('Current on Agent'))).toBe(true);
        expect(optionTexts.some(t => t.includes('Gemini 3.8 Flash (gemini-3.8-flash)'))).toBe(true);

        // Reset back to Auto ('') and save
        fireEvent.change(select, { target: { value: '' } });
        fireEvent.click(screen.getByRole('button', { name: 'Save Model' }));

        await waitFor(() => {
            expect(api.updateAndPublishNoCodeAgent).toHaveBeenCalledWith(
                expect.objectContaining({
                    lowCodeAgentDefinition: {
                        nodes: [
                            expect.objectContaining({
                                id: 'root',
                                llmAgentNode: expect.objectContaining({
                                    model: '',
                                }),
                            }),
                        ],
                    },
                }),
                expect.any(Object),
                mockConfig,
                expect.any(Object)
            );
        });
    });

    it('renders Publish & Share for User on a PRIVATE agent, rejects invalid principals in modal, and executes adminPublishAndShareForUser on valid submission', async () => {
        const privateAgent: Agent = {
            ...baseAgent,
            displayName: 'User Private Agent',
            state: 'PRIVATE',
        };

        vi.mocked(api.getAgent).mockResolvedValue(privateAgent);
        vi.mocked(api.getEngine).mockResolvedValue(null as unknown as AppEngine);
        vi.mocked(api.getWidgetConfig).mockResolvedValue(null as unknown as WidgetConfig);
        vi.mocked(api.adminPublishAndShareForUser).mockResolvedValue({
            agent: {
                ...privateAgent,
                name: `${privateAgent.name}-published`,
                displayName: 'User Published Agent',
                state: 'ENABLED',
            },
            clonedFrom: privateAgent.name,
            wasCloned: true,
            deletedOriginal: true,
            transferredTo: 'user:alice@company.com',
            stepsCompleted: ['Done'],
        });

        const onBack = vi.fn();

        render(
            <AgentDetails
                agent={privateAgent}
                config={mockConfig}
                onBack={onBack}
                onEdit={vi.fn()}
                onDeleteSuccess={vi.fn()}
                onToggleStatus={vi.fn()}
                togglingAgentId={null}
                error={null}
            />
        );

        const publishBtn = await screen.findByRole('button', { name: /Publish & Share for User/i });
        fireEvent.click(publishBtn);

        expect(screen.getByRole('dialog')).toBeTruthy();

        // Negative test: submit with invalid target owner email
        const ownerInput = screen.getByLabelText(/Target Owner Email or Workforce Principal/i);
        fireEvent.change(ownerInput, { target: { value: 'not-an-email' } });
        fireEvent.click(screen.getByRole('button', { name: 'Publish & Share Agent' }));

        expect(await screen.findByRole('alert')).toBeTruthy();
        expect(screen.getByRole('alert').textContent).toMatch(/Must be a valid email/i);
        expect(api.adminPublishAndShareForUser).not.toHaveBeenCalled();

        // Valid submission with owner email, additional shared group, and delete original checked
        fireEvent.change(ownerInput, { target: { value: 'alice@company.com' } });
        const sharedPrincipalsInput = screen.getByLabelText(/Additional Users or Groups/i);
        fireEvent.change(sharedPrincipalsInput, { target: { value: 'group:sales@company.com' } });
        const deleteCheckbox = screen.getByRole('checkbox', {
            name: /Delete original unshared Private agent/i,
        });
        fireEvent.click(deleteCheckbox);

        fireEvent.click(screen.getByRole('button', { name: 'Publish & Share Agent' }));

        await waitFor(() => {
            expect(api.adminPublishAndShareForUser).toHaveBeenCalledWith(
                expect.objectContaining({ name: privateAgent.name }),
                expect.objectContaining({
                    displayName: 'User Private Agent',
                    keepAdminAsOwner: false,
                    targetOwnerPrincipal: 'user:alice@company.com',
                    previousOwnerDisposition: 'KEEP_AS_AGENT_USER',
                    sharingScope: 'RESTRICTED',
                    sharedPrincipals: ['group:sales@company.com'],
                    deleteOriginalPrivateAgent: true,
                    onProgress: expect.any(Function),
                }),
                mockConfig
            );
            expect(onBack).toHaveBeenCalledTimes(1);
        });
    });

    it('edits and saves System Instructions on a Low-Code agent and surfaces API errors on failure', async () => {
        vi.mocked(api.getAgent).mockResolvedValue(baseAgent);
        vi.mocked(api.getEngine).mockResolvedValue(null as unknown as AppEngine);
        vi.mocked(api.getWidgetConfig).mockResolvedValue(null as unknown as WidgetConfig);

        render(
            <AgentDetails
                agent={baseAgent}
                config={mockConfig}
                onBack={vi.fn()}
                onEdit={vi.fn()}
                onDeleteSuccess={vi.fn()}
                onToggleStatus={vi.fn()}
                togglingAgentId={null}
                error={null}
            />
        );

        const instructionTextarea = (await screen.findByLabelText('System Instruction')) as HTMLTextAreaElement;
        expect(instructionTextarea.value).toBe('Help users.');

        fireEvent.change(instructionTextarea, {
            target: { value: 'You are an enterprise IT support specialist. Always cite KB articles.' },
        });

        // Negative test: API rejects when saving instructions
        vi.mocked(api.updateAndPublishNoCodeAgent).mockRejectedValueOnce(new Error('403 Permission denied on node instruction'));
        fireEvent.click(screen.getByRole('button', { name: 'Save Instructions' }));

        expect(await screen.findByText(/403 Permission denied on node instruction/i)).toBeTruthy();

        // Positive test: API succeeds
        vi.mocked(api.updateAndPublishNoCodeAgent).mockResolvedValueOnce({
            updatedAgent: {
                ...baseAgent,
                lowCodeAgentDefinition: {
                    nodes: [
                        {
                            id: 'root',
                            displayName: 'Main Node',
                            llmAgentNode: {
                                model: 'gemini-3.8-flash',
                                instruction: 'You are an enterprise IT support specialist. Always cite KB articles.',
                            },
                        },
                    ],
                },
            },
            deployedOrPublished: true,
            ownershipClaimed: false,
        });

        fireEvent.click(screen.getByRole('button', { name: 'Save Instructions' }));

        await waitFor(() => {
            expect(api.updateAndPublishNoCodeAgent).toHaveBeenCalledWith(
                expect.objectContaining({
                    lowCodeAgentDefinition: {
                        nodes: [
                            expect.objectContaining({
                                id: 'root',
                                llmAgentNode: expect.objectContaining({
                                    instruction: 'You are an enterprise IT support specialist. Always cite KB articles.',
                                }),
                            }),
                        ],
                    },
                }),
                expect.any(Object),
                mockConfig,
                expect.any(Object)
            );
        });
    });

    it('switches to Sharing & IAM sub-tab, toggles Sharing Scope, and renders the visual IAM policy bindings table', async () => {
        vi.mocked(api.getAgent).mockResolvedValue(baseAgent);
        vi.mocked(api.getEngine).mockResolvedValue(null as unknown as AppEngine);
        vi.mocked(api.getWidgetConfig).mockResolvedValue(null as unknown as WidgetConfig);
        vi.mocked(api.updateAgent).mockResolvedValue({
            ...baseAgent,
            sharingConfig: { scope: 'ALL_USERS' },
        });
        vi.mocked(api.getAgentIamPolicy).mockResolvedValue({
            bindings: [
                {
                    role: 'roles/discoveryengine.agentOwner',
                    members: ['user:owner@company.com'],
                },
                {
                    role: 'roles/discoveryengine.agentUser',
                    members: ['group:eng@company.com'],
                },
            ],
            etag: 'BwW123',
        });

        render(
            <AgentDetails
                agent={baseAgent}
                config={mockConfig}
                onBack={vi.fn()}
                onEdit={vi.fn()}
                onDeleteSuccess={vi.fn()}
                onToggleStatus={vi.fn()}
                togglingAgentId={null}
                error={null}
            />
        );

        fireEvent.click(screen.getByRole('tab', { name: /Sharing & IAM/i }));

        // Toggle scope to All Users in App
        fireEvent.click(screen.getByRole('button', { name: 'All Users in App' }));
        await waitFor(() => {
            expect(api.updateAgent).toHaveBeenCalledWith(
                expect.objectContaining({ name: baseAgent.name }),
                { sharingConfig: { scope: 'ALL_USERS' } },
                mockConfig
            );
        });

        // Fetch IAM policy and verify visual bindings table
        fireEvent.click(screen.getByRole('button', { name: 'Get IAM Policy' }));
        expect(await screen.findByText('roles/discoveryengine.agentOwner')).toBeTruthy();
        expect(screen.getByText('user:owner@company.com')).toBeTruthy();
        expect(screen.getByText('group:eng@company.com')).toBeTruthy();
    });

    it('filters agents by search query, status pill, and sharing scope in AgentList and does not render per-agent Test buttons', () => {
        const agents: Agent[] = [
            {
                ...baseAgent,
                name: 'projects/p/locations/global/collections/default_collection/engines/e/assistants/default_assistant/agents/ag-1',
                displayName: 'Alpha Support Agent',
                state: 'ENABLED',
                agentType: 'LOW_CODE',
                sharingConfig: { scope: 'ALL_USERS' },
            },
            {
                ...baseAgent,
                name: 'projects/p/locations/global/collections/default_collection/engines/e/assistants/default_assistant/agents/ag-2',
                displayName: 'Beta Finance Agent',
                state: 'PRIVATE',
                agentType: 'LOW_CODE',
            },
        ];

        render(
            <AgentList
                agents={agents}
                onSelectAgent={vi.fn()}
                onEditAgent={vi.fn()}
                onDeleteAgent={vi.fn()}
                onRegisterNew={vi.fn()}
                onToggleAgentStatus={vi.fn()}
                deletingAgentIds={new Set()}
                selectedAgents={new Set()}
                onToggleSelect={vi.fn()}
                onToggleSelectAll={vi.fn()}
                onDeleteSelected={vi.fn()}
                onSort={vi.fn()}
                sortConfig={{ key: 'displayName', direction: 'asc' }}
            />
        );

        expect(screen.getByText('Alpha Support Agent')).toBeTruthy();
        expect(screen.getByText('Beta Finance Agent')).toBeTruthy();

        // Filter by Private status pill
        fireEvent.click(screen.getByRole('button', { name: /Private \(1\)/i }));
        expect(screen.queryByText('Alpha Support Agent')).toBeNull();
        expect(screen.getByText('Beta Finance Agent')).toBeTruthy();

        // Reset to All and filter by search query
        fireEvent.click(screen.getByRole('button', { name: /All \(2\)/i }));
        fireEvent.change(screen.getByLabelText('Search agents'), { target: { value: 'Alpha' } });
        expect(screen.getByText('Alpha Support Agent')).toBeTruthy();
        expect(screen.queryByText('Beta Finance Agent')).toBeNull();

        // Verify per-agent Test button is not rendered
        expect(screen.queryByRole('button', { name: 'Test' })).toBeNull();
    });

    it('allows editing a shared Low-Code (no_code) agent in AgentForm, hides authorizationConfig (ADK/A2A only), and syncs lowCodeAgentDefinition.draftDisplayName & draftDescription', async () => {
        vi.mocked(api.getAgent).mockResolvedValue({
            ...baseAgent,
            description: 'Initial description',
        });
        vi.mocked(api.updateAgent).mockResolvedValue(baseAgent);

        const onSuccess = vi.fn();
        render(
            <AgentForm
                config={mockConfig}
                onSuccess={onSuccess}
                onCancel={vi.fn()}
                agentToEdit={{
                    ...baseAgent,
                    description: 'Initial description',
                }}
            />
        );

        // Should show the No-Code / Low-Code / Workflow info card rather than ADK Reasoning Engine required inputs
        expect(screen.getByText(/No-Code \/ Low-Code \/ Workflow Agent/i)).toBeTruthy();
        // Should explain that authorizationConfig only applies to ADK and A2A agents
        expect(screen.getByText(/Tool & Connector Authentication:/i)).toBeTruthy();
        expect(screen.queryByPlaceholderText('Type an Authorization ID')).toBeNull();

        const displayNameInput = screen.getByLabelText('Display Name');
        fireEvent.change(displayNameInput, { target: { value: 'Updated Low-Code Support Agent' } });

        const descriptionInput = screen.getByLabelText('Description');
        fireEvent.change(descriptionInput, { target: { value: 'Updated low-code description' } });

        fireEvent.click(screen.getByRole('button', { name: /Save Agent/i }));

        await waitFor(() => {
            expect(api.updateAgent).toHaveBeenCalledWith(
                expect.objectContaining({ name: baseAgent.name }),
                expect.objectContaining({
                    displayName: 'Updated Low-Code Support Agent',
                    description: 'Updated low-code description',
                    lowCodeAgentDefinition: expect.objectContaining({
                        draftDisplayName: 'Updated Low-Code Support Agent',
                        draftDescription: 'Updated low-code description',
                    }),
                }),
                mockConfig
            );
            // Verify it did NOT inject adkAgentDefinition, a2aAgentDefinition, or authorizationConfig onto the no-code agent
            const patchPayload = vi.mocked(api.updateAgent).mock.calls[0][1];
            expect(patchPayload.adkAgentDefinition).toBeUndefined();
            expect(patchPayload.a2aAgentDefinition).toBeUndefined();
            expect(patchPayload.authorizationConfig).toBeUndefined();
            expect(onSuccess).toHaveBeenCalledTimes(1);
        });
    });

    it('protects Google-managed built-in agents (Deep Research) from deletion in AgentList & AgentDetails and renders the Restore Deep Research banner when missing', async () => {
        const deepResearchAgent: Agent = {
            name: 'projects/test-proj/locations/global/collections/default_collection/engines/engine-123/assistants/default_assistant/agents/deep_research',
            displayName: 'Deep Research',
            state: 'ENABLED',
            agentType: 'MANAGED',
            agentOrigin: 'GOOGLE',
            managedAgentDefinition: {
                researchAssistantAgentConfig: { supportLroQueries: true },
            },
            sharingConfig: { scope: 'ALL_USERS' },
        };

        const onDeleteAgent = vi.fn();
        const onToggleSelectAll = vi.fn();
        const onRestoreDeepResearch = vi.fn();

        const { unmount } = render(
            <AgentList
                agents={[deepResearchAgent, baseAgent]}
                onSelectAgent={vi.fn()}
                onEditAgent={vi.fn()}
                onDeleteAgent={onDeleteAgent}
                onRegisterNew={vi.fn()}
                onToggleAgentStatus={vi.fn()}
                deletingAgentIds={new Set()}
                selectedAgents={new Set()}
                onToggleSelect={vi.fn()}
                onToggleSelectAll={onToggleSelectAll}
                onDeleteSelected={vi.fn()}
                onSort={vi.fn()}
                sortConfig={{ key: 'displayName', direction: 'asc' }}
                canRestoreDeepResearch={true}
                onRestoreDeepResearch={onRestoreDeepResearch}
            />
        );

        // Deep Research row must show "Google Built-in" and "Protected" instead of a Delete button
        expect(screen.getAllByText('Google Built-in').length).toBeGreaterThanOrEqual(1);
        expect(screen.getByText('Protected')).toBeTruthy();

        // Deep Research checkbox must be disabled
        const deepResearchCheckbox = screen.getByLabelText('Select agent Deep Research') as HTMLInputElement;
        expect(deepResearchCheckbox.disabled).toBe(true);

        // Select All should only pass selectable (non-Google) agent names
        fireEvent.click(screen.getByLabelText('Select all agents'));
        expect(onToggleSelectAll).toHaveBeenCalledWith([baseAgent.name]);

        // Restore Deep Research button should trigger callback
        fireEvent.click(screen.getByRole('button', { name: 'Restore Deep Research' }));
        expect(onRestoreDeepResearch).toHaveBeenCalledTimes(1);

        unmount();

        // Now render AgentDetails for Deep Research and verify Delete is replaced by disabled "Protected Built-in"
        vi.mocked(api.getAgent).mockResolvedValue(deepResearchAgent);
        render(
            <AgentDetails
                agent={deepResearchAgent}
                config={mockConfig}
                onBack={vi.fn()}
                onEdit={vi.fn()}
                onDeleteSuccess={vi.fn()}
                onToggleStatus={vi.fn()}
                togglingAgentId={null}
                error={null}
            />
        );

        const protectedBtn = await screen.findByRole('button', { name: 'Protected Built-in' });
        expect((protectedBtn as HTMLButtonElement).disabled).toBe(true);
        expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
        expect(api.deleteResource).not.toHaveBeenCalled();
    });

    it('triggers onTestAgent for conversational agents in AgentList and AgentDetails, and hides Test for SKILL agents', async () => {
        const skillAgent: Agent = {
            ...baseAgent,
            name: 'projects/123/locations/global/collections/default_collection/engines/eng-1/assistants/default_assistant/agents/skill-1',
            displayName: 'BQ Skill',
            agentType: 'SKILL',
        };
        const onTestAgent = vi.fn();

        const { unmount } = render(
            <AgentList
                agents={[baseAgent, skillAgent]}
                onSelectAgent={vi.fn()}
                onEditAgent={vi.fn()}
                onDeleteAgent={vi.fn()}
                onTestAgent={onTestAgent}
                onRegisterNew={vi.fn()}
                onToggleAgentStatus={vi.fn()}
                togglingAgentId={null}
                deletingAgentIds={new Set()}
                selectedAgents={new Set()}
                onToggleSelect={vi.fn()}
                onToggleSelectAll={vi.fn()}
                onDeleteSelected={vi.fn()}
                onSort={vi.fn()}
                sortConfig={{ key: 'displayName', direction: 'asc' }}
            />
        );

        // Only 1 Test button should render (for baseAgent, not skillAgent)
        const testButtons = screen.getAllByRole('button', { name: 'Test' });
        expect(testButtons).toHaveLength(1);
        fireEvent.click(testButtons[0]);
        expect(onTestAgent).toHaveBeenCalledWith(baseAgent);

        unmount();

        // Render AgentDetails for baseAgent -> should show "Test Agent"
        vi.mocked(api.getAgent).mockResolvedValue(baseAgent);
        const { unmount: unmountDetails } = render(
            <AgentDetails
                agent={baseAgent}
                config={mockConfig}
                onBack={vi.fn()}
                onEdit={vi.fn()}
                onDeleteSuccess={vi.fn()}
                onToggleStatus={vi.fn()}
                togglingAgentId={null}
                error={null}
                onTestAgent={onTestAgent}
            />
        );

        const detailsTestBtn = await screen.findByRole('button', { name: 'Test Agent' });
        fireEvent.click(detailsTestBtn);
        expect(onTestAgent).toHaveBeenCalledTimes(2);
        unmountDetails();

        // Render AgentDetails for skillAgent -> should NOT show "Test Agent"
        vi.mocked(api.getAgent).mockResolvedValue(skillAgent);
        render(
            <AgentDetails
                agent={skillAgent}
                config={mockConfig}
                onBack={vi.fn()}
                onEdit={vi.fn()}
                onDeleteSuccess={vi.fn()}
                onToggleStatus={vi.fn()}
                togglingAgentId={null}
                error={null}
                onTestAgent={onTestAgent}
            />
        );

        expect(screen.queryByRole('button', { name: 'Test Agent' })).toBeNull();
    });

    it('renders separate Publish Agent and Share Agent buttons for a PRIVATE draft no-code agent and invokes publishNoCodeAgentOnly without sharing', async () => {
        const privateDraftAgent: Agent = {
            ...baseAgent,
            state: 'PRIVATE',
            lowCodeAgentDefinition: {
                nodes: [
                    {
                        id: 'root',
                        displayName: 'Main Node',
                        llmAgentNode: {
                            model: 'gemini-3.8-flash',
                            instruction: 'Help users.',
                        },
                    },
                ],
                rootAgentId: 'root',
            },
        };

        const publishedPrivateAgent: Agent = {
            ...privateDraftAgent,
            lowCodeAgentDefinition: {
                ...privateDraftAgent.lowCodeAgentDefinition,
                deployedRootAgentId: 'root',
                deployedNodes: privateDraftAgent.lowCodeAgentDefinition?.nodes,
            },
        };

        vi.mocked(api.getAgent).mockResolvedValue(privateDraftAgent);
        vi.mocked(api.publishNoCodeAgentOnly).mockResolvedValue(publishedPrivateAgent);

        render(
            <AgentDetails
                agent={privateDraftAgent}
                config={mockConfig}
                onBack={vi.fn()}
                onEdit={vi.fn()}
                onDeleteSuccess={vi.fn()}
                onToggleStatus={vi.fn()}
                togglingAgentId={null}
                error={null}
            />
        );

        // Both Draft and Private (Unshared) badges should appear
        expect(await screen.findByText('Draft')).toBeTruthy();
        expect(screen.getByText('Private (Unshared)')).toBeTruthy();

        // Separate "Publish Agent" and "Share Agent" buttons should render
        const publishBtn = screen.getByRole('button', { name: 'Publish Agent' });
        const shareBtn = screen.getByRole('button', { name: 'Share Agent' });
        expect(publishBtn).toBeTruthy();
        expect(shareBtn).toBeTruthy();

        fireEvent.click(publishBtn);

        await waitFor(() => {
            expect(api.publishNoCodeAgentOnly).toHaveBeenCalledWith(privateDraftAgent.name, mockConfig);
            expect(api.shareAgent).not.toHaveBeenCalled();
            expect(screen.getByText('Published')).toBeTruthy();
            expect(screen.getByText('Private (Unshared)')).toBeTruthy();
            expect(screen.getByRole('button', { name: 'Republish Agent' })).toBeTruthy();
        });
    });

    it('surfaces 403 error banner when Publish Agent fails on another user PRIVATE agent and opens Admin Publish modal in Keep Private mode', async () => {
        const privateDraftAgent: Agent = {
            ...baseAgent,
            state: 'PRIVATE',
        };

        vi.mocked(api.getAgent).mockResolvedValue(privateDraftAgent);
        vi.mocked(api.publishNoCodeAgentOnly).mockRejectedValue(
            new Error(
                'Only the agent owner can publish a PRIVATE agent in-place (Discovery Engine returns 403 Permission Denied for non-owners, even Project Owners/Admins).'
            )
        );

        render(
            <AgentDetails
                agent={privateDraftAgent}
                config={mockConfig}
                onBack={vi.fn()}
                onEdit={vi.fn()}
                onDeleteSuccess={vi.fn()}
                onToggleStatus={vi.fn()}
                togglingAgentId={null}
                error={null}
            />
        );

        const publishBtn = await screen.findByRole('button', { name: 'Publish Agent' });
        fireEvent.click(publishBtn);

        const adminKeepPrivateBtn = await screen.findByRole('button', {
            name: 'Admin Publish Only (Keep Private)',
        });
        expect(adminKeepPrivateBtn).toBeTruthy();

        fireEvent.click(adminKeepPrivateBtn);

        // Modal should open pre-selected to Keep Private (Publish Only)
        expect(await screen.findByRole('button', { name: 'Publish Agent (Keep Private)' })).toBeTruthy();
        expect(screen.getByText(/Publish Without Sharing:/i)).toBeTruthy();
    });

    it('withdraws a shared low-code agent back to PRIVATE in-place via :withdrawAgent when clicking Private (Unshare)', async () => {
        const sharedLowCodeAgent: Agent = {
            ...baseAgent,
            state: 'ENABLED',
            sharingConfig: { scope: 'ALL_USERS' },
        };

        const withdrawnPrivateAgent: Agent = {
            ...baseAgent,
            state: 'PRIVATE',
            sharingConfig: { scope: 'RESTRICTED' },
        };

        vi.mocked(api.getAgent).mockResolvedValue(sharedLowCodeAgent);
        vi.mocked(api.withdrawAgent).mockResolvedValue(withdrawnPrivateAgent);

        render(
            <AgentDetails
                agent={sharedLowCodeAgent}
                config={mockConfig}
                onBack={vi.fn()}
                onEdit={vi.fn()}
                onDeleteSuccess={vi.fn()}
                onToggleStatus={vi.fn()}
                togglingAgentId={null}
                error={null}
            />
        );

        const sharingTab = await screen.findByRole('tab', { name: /Sharing & IAM/i });
        fireEvent.click(sharingTab);

        const makePrivateBtn = await screen.findByRole('button', { name: 'Private (Unshare)' });
        fireEvent.click(makePrivateBtn);

        await waitFor(() => {
            expect(api.withdrawAgent).toHaveBeenCalledWith(sharedLowCodeAgent.name, mockConfig);
            expect(screen.getByText('Private (Unshared)')).toBeTruthy();
        });
    });

    it('handles the deprecated agent.authorizations error when changing sharing scope and migrates the agent to authorization_config', async () => {
        const legacyAdkAgent: Agent = {
            name: 'projects/test-proj/locations/global/collections/default_collection/engines/engine-123/assistants/default_assistant/agents/legacy-adk-1',
            displayName: 'Legacy OAuth ADK Agent',
            state: 'ENABLED',
            sharingConfig: { scope: 'ALL_USERS' },
            authorizations: ['projects/test-proj/locations/global/authorizations/my-oauth'],
            adkAgentDefinition: {
                provisionedReasoningEngine: {
                    reasoningEngine: 'projects/test-proj/locations/us-central1/reasoningEngines/999',
                },
            },
        };

        const migratedAdkAgent: Agent = {
            ...legacyAdkAgent,
            authorizations: undefined,
            sharingConfig: { scope: 'RESTRICTED' },
            authorizationConfig: {
                toolAuthorizations: ['projects/test-proj/locations/global/authorizations/my-oauth'],
            },
        };

        vi.mocked(api.getAgent).mockResolvedValue(legacyAdkAgent);
        vi.mocked(api.updateAgent).mockRejectedValueOnce(
            new Error(
                `The 'agent.authorizations' field is deprecated. Please use 'agent.authorization_config' instead. ([ORIGINAL ERROR] generic::invalid_argument: The 'agent.authorizations' field is deprecated. Please use 'agent.authorization_config' instead.)`
            )
        );
        vi.mocked(api.migrateLegacyAgentAuthorizations).mockResolvedValueOnce({
            agent: migratedAdkAgent,
            migratedFrom: legacyAdkAgent.name,
            deletedLegacyAgent: true,
            inPlace: false,
        });

        render(
            <AgentDetails
                agent={legacyAdkAgent}
                config={mockConfig}
                onBack={vi.fn()}
                onEdit={vi.fn()}
                onDeleteSuccess={vi.fn()}
                onToggleStatus={vi.fn()}
                togglingAgentId={null}
                error={null}
            />
        );

        // Proactive warning banner should render when agent.authorizations is present
        expect(await screen.findByText(/Deprecated/i)).toBeTruthy();

        const sharingTab = screen.getByRole('tab', { name: /Sharing & IAM/i });
        fireEvent.click(sharingTab);

        const restrictedBtn = await screen.findByRole('button', { name: 'Restricted IAM' });
        fireEvent.click(restrictedBtn);

        // Should surface the deprecation error and offer one-click migration with the requested RESTRICTED scope
        const migrateBtn = await screen.findByRole('button', {
            name: /Migrate to authorization_config & Set RESTRICTED/i,
        });
        expect(migrateBtn).toBeTruthy();

        fireEvent.click(migrateBtn);

        await waitFor(() => {
            expect(api.migrateLegacyAgentAuthorizations).toHaveBeenCalledWith(
                expect.objectContaining({ name: legacyAdkAgent.name }),
                mockConfig,
                {
                    sharingScope: 'RESTRICTED',
                    deleteLegacyAgent: true,
                }
            );
            expect(screen.getByText('Shared: Restricted IAM')).toBeTruthy();
        });
    });

    it('renders Low-Code Draft Validation Warnings and System Instructions editor even when a new draft has empty nodes', async () => {
        const skeletonPrivateDraft: Agent = {
            name: 'projects/test-proj/locations/global/collections/default_collection/engines/engine-123/assistants/default_assistant/agents/skeleton-draft-1',
            displayName: 'test publishing agent',
            description: 'Agent to help interact with enterprise data.',
            state: 'PRIVATE',
            agentType: 'LOW_CODE',
            lowCodeAgentDefinition: {
                nodes: [],
                rootAgentId: '',
                validationErrors: [
                    {
                        field: 'agent.low_code_agent_definition.root_agent_id',
                        message: 'Field cannot be empty.',
                    },
                ],
            },
        };

        vi.mocked(api.getAgent).mockResolvedValue(skeletonPrivateDraft);

        render(
            <AgentDetails
                agent={skeletonPrivateDraft}
                config={mockConfig}
                onBack={vi.fn()}
                onEdit={vi.fn()}
                onDeleteSuccess={vi.fn()}
                onToggleStatus={vi.fn()}
                togglingAgentId={null}
                error={null}
            />
        );

        expect(await screen.findByText(/Low-Code Draft Validation Warnings:/i)).toBeTruthy();
        expect(
            screen.getByText(/agent\.low_code_agent_definition\.root_agent_id: Field cannot be empty\./i)
        ).toBeTruthy();

        // System Instructions / Prompt editor must still render so the user can enter instructions on a new skeleton draft
        const instructionTextarea = screen.getByPlaceholderText(
            'Enter system instructions for this agent...'
        ) as HTMLTextAreaElement;
        expect(instructionTextarea).toBeTruthy();
        expect(instructionTextarea.value).toBe('');
    });

    it('unifies View and Edit for No-Code agents in AgentDetails (inline Display Name, Description, Icon, Starter Prompts) and hides redundant Edit/Update buttons', async () => {
        const draftNoCodeAgent: Agent = {
            ...baseAgent,
            displayName: 'Original No-Code Agent',
            description: 'Original description',
            starterPrompts: [{ text: 'First prompt' }],
        };
        vi.mocked(api.getAgent).mockResolvedValue(draftNoCodeAgent);
        vi.mocked(api.updateAndPublishNoCodeAgent).mockResolvedValue({
            updatedAgent: {
                ...draftNoCodeAgent,
                displayName: 'Renamed Inline Agent',
                description: 'Updated inline description',
                starterPrompts: [{ text: 'Updated prompt 1' }, { text: 'Added prompt 2' }],
            },
            deployedOrPublished: false,
            ownershipClaimed: false,
        });

        const onAgentUpdated = vi.fn();
        render(
            <AgentDetails
                agent={draftNoCodeAgent}
                config={mockConfig}
                onBack={vi.fn()}
                onEdit={vi.fn()}
                onDeleteSuccess={vi.fn()}
                onToggleStatus={vi.fn()}
                togglingAgentId={null}
                error={null}
                onAgentUpdated={onAgentUpdated}
            />
        );

        expect(await screen.findByText('Agent Identity & Starter Prompts')).toBeTruthy();
        // Redundant "Update Agent" button must NOT appear for No-Code agents
        expect(screen.queryByRole('button', { name: 'Update Agent' })).toBeNull();

        // Adversarial check: empty Display Name is rejected before calling API
        const nameInput = screen.getByLabelText('Display Name') as HTMLInputElement;
        fireEvent.change(nameInput, { target: { value: '   ' } });
        fireEvent.click(screen.getByRole('button', { name: 'Save Agent Details' }));
        expect(await screen.findByText('Display Name is required.')).toBeTruthy();
        expect(api.updateAndPublishNoCodeAgent).not.toHaveBeenCalled();

        // Valid inline update of Display Name, Description, and Starter Prompts
        fireEvent.change(nameInput, { target: { value: 'Renamed Inline Agent' } });
        fireEvent.change(screen.getByLabelText('Description'), {
            target: { value: 'Updated inline description' },
        });
        fireEvent.change(screen.getByLabelText('Starter Prompt #1'), {
            target: { value: 'Updated prompt 1' },
        });
        fireEvent.click(screen.getByRole('button', { name: '+ Add Starter Prompt' }));
        fireEvent.change(screen.getByLabelText('Starter Prompt #2'), {
            target: { value: 'Added prompt 2' },
        });

        fireEvent.click(screen.getByRole('button', { name: 'Save Agent Details' }));

        await waitFor(() => {
            expect(api.updateAndPublishNoCodeAgent).toHaveBeenCalledWith(
                expect.objectContaining({ name: draftNoCodeAgent.name }),
                expect.objectContaining({
                    displayName: 'Renamed Inline Agent',
                    description: 'Updated inline description',
                    starterPrompts: [{ text: 'Updated prompt 1' }, { text: 'Added prompt 2' }],
                    lowCodeAgentDefinition: expect.objectContaining({
                        draftDisplayName: 'Renamed Inline Agent',
                        draftDescription: 'Updated inline description',
                    }),
                }),
                mockConfig,
                { autoDeployOrPublish: false, autoClaimOwnershipOn403: false }
            );
            expect(onAgentUpdated).toHaveBeenCalledTimes(1);
        });
    });

    it('renders a single "View / Edit" button in AgentList and embeds AgentForm inside AgentDetails for ADK and A2A agents', async () => {
        const adkAgent: Agent = {
            name: 'projects/test-proj/locations/global/collections/default_collection/engines/engine-123/assistants/default_assistant/agents/adk-1',
            displayName: 'ADK Reasoning Agent',
            description: 'Initial ADK description',
            state: 'ENABLED',
            agentType: 'ADK',
            adkAgentDefinition: {
                provisionedReasoningEngine: {
                    reasoningEngine: 'projects/test-proj/locations/us-central1/reasoningEngines/re-999',
                },
                toolSettings: {
                    toolDescription: '[Agent Metadata]\nCreated By: dev@company.com\nAdditional Info: Prod ADK',
                },
            },
        };

        const { unmount } = render(
            <AgentList
                agents={[adkAgent]}
                onSelectAgent={vi.fn()}
                onEditAgent={vi.fn()}
                onDeleteAgent={vi.fn()}
                onRegisterNew={vi.fn()}
                onToggleAgentStatus={vi.fn()}
                deletingAgentIds={new Set()}
                selectedAgents={new Set()}
                onToggleSelect={vi.fn()}
                onToggleSelectAll={vi.fn()}
                onDeleteSelected={vi.fn()}
                onSort={vi.fn()}
                sortConfig={{ key: 'displayName', direction: 'asc' }}
            />
        );

        expect(screen.getByRole('button', { name: 'View / Edit' })).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
        unmount();

        // Now render AgentDetails for the ADK agent -> should embed Edit Agent & Backend Configuration
        vi.mocked(api.isCustomNoCodeAgent).mockReturnValueOnce(false).mockReturnValue(false);
        vi.mocked(api.getAgent).mockResolvedValue(adkAgent);
        vi.mocked(api.updateAgent).mockResolvedValue({
            ...adkAgent,
            displayName: 'Updated ADK Agent',
        });

        render(
            <AgentDetails
                agent={adkAgent}
                config={mockConfig}
                onBack={vi.fn()}
                onEdit={vi.fn()}
                onDeleteSuccess={vi.fn()}
                onToggleStatus={vi.fn()}
                togglingAgentId={null}
                error={null}
            />
        );

        expect(await screen.findByText('Edit Agent & Backend Configuration')).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Update Agent' })).toBeNull();

        fireEvent.change(screen.getByLabelText('Display Name'), {
            target: { value: 'Updated ADK Agent' },
        });
        fireEvent.click(screen.getByRole('button', { name: 'Save Agent' }));

        await waitFor(() => {
            expect(api.updateAgent).toHaveBeenCalledWith(
                expect.objectContaining({ name: adkAgent.name }),
                expect.objectContaining({
                    displayName: 'Updated ADK Agent',
                    adkAgentDefinition: expect.objectContaining({
                        provisionedReasoningEngine: {
                            reasoningEngine: 'projects/test-proj/locations/us-central1/reasoningEngines/re-999',
                        },
                    }),
                }),
                mockConfig
            );
        });
        vi.mocked(api.isCustomNoCodeAgent).mockReturnValue(true);
    });

    it('renders read-only Agent SPIFFE Identity, Suspend/Reject governance actions (with mandatory reason validation), and AgentIamProposal approve/reject queue', async () => {
        const spiffeEnabledAgent: Agent = {
            ...baseAgent,
            state: 'ENABLED',
            agentIdentityInfo: {
                spiffeId: 'spiffe://gcp.agent.identity.global/projects/123456789/agents/agent-1',
                spiffeIdType: 'SPIFFE_ID_TYPE_AGENT',
            },
        } as Agent;

        vi.mocked(api.getAgent).mockResolvedValue(spiffeEnabledAgent);
        vi.mocked(api.suspendAgent).mockResolvedValue({
            ...spiffeEnabledAgent,
            state: 'SUSPENDED',
            suspensionReason: 'Security audit hold',
        } as Agent);
        vi.mocked(api.listAgentIamProposals).mockResolvedValue([
            {
                name: `${baseAgent.name}/iamProposals/prop-101`,
                state: 'PENDING',
                role: 'roles/discoveryengine.agentUser',
                members: ['group:finance@company.com'],
                justification: 'Need Q4 forecast access',
            } as never,
            {
                name: `${baseAgent.name}/iamProposals/prop-102`,
                state: 'PENDING',
                role: 'roles/discoveryengine.agentUser',
                members: ['user:contractor@external.com'],
            } as never,
        ]);
        vi.mocked(api.approveAgentIamProposal).mockResolvedValue({
            name: `${baseAgent.name}/iamProposals/prop-101`,
            state: 'APPROVED',
        } as never);
        vi.mocked(api.rejectAgentIamProposal).mockResolvedValue({
            name: `${baseAgent.name}/iamProposals/prop-102`,
            state: 'REJECTED',
            rejectionReason: 'External contractors disallowed',
        } as never);

        const { unmount } = render(
            <AgentDetails
                agent={spiffeEnabledAgent}
                config={mockConfig}
                onBack={vi.fn()}
                onEdit={vi.fn()}
                onDeleteSuccess={vi.fn()}
                onToggleStatus={vi.fn()}
                togglingAgentId={null}
                error={null}
            />
        );

        // 1. Verify SPIFFE ID & type rendered
        expect(await screen.findByTestId('agent-spiffe-id-value')).toHaveTextContent(
            'spiffe://gcp.agent.identity.global/projects/123456789/agents/agent-1'
        );
        expect(screen.getByTestId('agent-spiffe-id-type')).toHaveTextContent('SPIFFE_ID_TYPE_AGENT');

        // 2. Suspend Agent (negative empty reason check, then valid submission)
        fireEvent.click(screen.getByTestId('suspend-agent-btn'));
        fireEvent.click(screen.getByTestId('confirm-governance-action-btn'));
        expect(await screen.findByText('Suspension reason is required.')).toBeTruthy();
        expect(api.suspendAgent).not.toHaveBeenCalled();

        fireEvent.change(screen.getByLabelText(/Suspension Reason/i), {
            target: { value: 'Security audit hold' },
        });
        fireEvent.click(screen.getByTestId('confirm-governance-action-btn'));

        await waitFor(() => {
            expect(api.suspendAgent).toHaveBeenCalledWith(
                spiffeEnabledAgent.name,
                'Security audit hold',
                mockConfig
            );
            expect(screen.getByTestId('agent-suspension-reason-banner')).toHaveTextContent(
                'Security audit hold'
            );
        });

        // 3. Access Proposals (AgentIamProposal) queue in Sharing & IAM tab
        fireEvent.click(screen.getByRole('tab', { name: /Sharing & IAM/i }));
        fireEvent.click(screen.getByTestId('load-iam-proposals-btn'));

        expect(await screen.findByTestId('iam-proposal-card-prop-101')).toBeTruthy();
        fireEvent.click(screen.getByTestId('approve-proposal-btn-prop-101'));
        await waitFor(() => {
            expect(api.approveAgentIamProposal).toHaveBeenCalledWith(
                `${baseAgent.name}/iamProposals/prop-101`,
                mockConfig
            );
        });

        // Negative check on proposal rejection: empty reason rejected before API call
        fireEvent.click(screen.getByTestId('reject-proposal-btn-prop-102'));
        fireEvent.click(screen.getByTestId('confirm-reject-proposal-btn-prop-102'));
        expect(
            await screen.findByText('Rejection reason is required to reject an access proposal.')
        ).toBeTruthy();
        expect(api.rejectAgentIamProposal).not.toHaveBeenCalled();

        fireEvent.change(screen.getByLabelText(/Rejection Reason \(Required\)/i), {
            target: { value: 'External contractors disallowed' },
        });
        fireEvent.click(screen.getByTestId('confirm-reject-proposal-btn-prop-102'));

        await waitFor(() => {
            expect(api.rejectAgentIamProposal).toHaveBeenCalledWith(
                `${baseAgent.name}/iamProposals/prop-102`,
                'External contractors disallowed',
                mockConfig
            );
        });

        unmount();

        // 4. Verify Reject Agent on a DISABLED pending-review agent
        const disabledPendingAgent: Agent = {
            ...baseAgent,
            state: 'DISABLED',
        };
        vi.mocked(api.getAgent).mockResolvedValue(disabledPendingAgent);
        vi.mocked(api.rejectAgent).mockResolvedValue({
            ...disabledPendingAgent,
            state: 'PRIVATE',
            rejectionReason: 'Incomplete compliance review',
        } as Agent);

        render(
            <AgentDetails
                agent={disabledPendingAgent}
                config={mockConfig}
                onBack={vi.fn()}
                onEdit={vi.fn()}
                onDeleteSuccess={vi.fn()}
                onToggleStatus={vi.fn()}
                togglingAgentId={null}
                error={null}
            />
        );

        fireEvent.click(await screen.findByTestId('reject-agent-btn'));
        fireEvent.change(screen.getByLabelText(/Rejection Reason/i), {
            target: { value: 'Incomplete compliance review' },
        });
        fireEvent.click(screen.getByTestId('confirm-governance-action-btn'));

        await waitFor(() => {
            expect(api.rejectAgent).toHaveBeenCalledWith(
                disabledPendingAgent.name,
                'Incomplete compliance review',
                mockConfig
            );
            expect(screen.getByTestId('agent-rejection-reason-banner')).toHaveTextContent(
                'Incomplete compliance review'
            );
        });
    });

    it('supports A2A agentAuthorization binding, 3LO Auth Manager Callback copy helper, and A2UI v0.9 extension toggle in AgentForm', async () => {
        Object.assign(navigator, {
            clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
        });
        const a2aAgent: Agent = {
            name: 'projects/test-proj/locations/global/collections/default_collection/engines/engine-123/assistants/default_assistant/agents/a2a-1',
            displayName: 'Partner A2A Bot',
            description: 'External HTTP A2A agent',
            state: 'ENABLED',
            a2aAgentDefinition: {
                jsonAgentCard: JSON.stringify({
                    url: 'https://partner-agent.run.app/invoke',
                    provider: { organization: 'Partner Corp' },
                    capabilities: { streaming: true },
                }),
            },
        };
        vi.mocked(api.updateAgent).mockResolvedValue(a2aAgent);

        render(
            <AgentForm
                config={mockConfig}
                onSuccess={vi.fn()}
                onCancel={vi.fn()}
                agentToEdit={a2aAgent}
            />
        );

        // Verify 3LO Auth Manager callback URL helper & 1-click copy
        const callbackHelper = await screen.findByTestId('a2a-3lo-auth-manager-callback-helper');
        expect(callbackHelper.textContent).toContain(
            'https://vertexaisearch.cloud.google.com/validateUserId'
        );
        fireEvent.click(screen.getByTestId('copy-3lo-callback-url-btn'));
        expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
            'https://vertexaisearch.cloud.google.com/validateUserId'
        );

        // Bind agentAuthorization and enable A2UI v0.9 extension
        fireEvent.change(screen.getByLabelText(/Invocation Authorization/i), {
            target: { value: 'a2a-3lo-oauth' },
        });
        fireEvent.click(screen.getByTestId('a2ui-extension-toggle'));

        fireEvent.click(screen.getByRole('button', { name: /Save Agent/i }));

        await waitFor(() => {
            expect(api.updateAgent).toHaveBeenCalledTimes(1);
        });

        const [, sentPayload] = vi.mocked(api.updateAgent).mock.calls[0] as [
            unknown,
            Partial<Agent>,
            Config,
        ];
        expect(sentPayload.authorizationConfig).toEqual({
            agentAuthorization: 'projects/test-proj/locations/global/authorizations/a2a-3lo-oauth',
        });
        const parsedCard = JSON.parse(sentPayload.a2aAgentDefinition!.jsonAgentCard);
        expect(parsedCard.capabilities.extensions).toEqual([
            { uri: 'https://a2ui.org/specification/v0_9' },
        ]);
    });
});
