import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as core from '../core';
import {
  updateAgent,
  bulkEnforceAgentsObservability,
  transferAgentOwner,
  formatTransferTargetPrincipal,
  buildTransferAgentOwnerPayload,
  isCustomNoCodeAgent,
  isNoCodeAgentPublished,
  publishNoCodeAgentOnly,
  shareAgent,
  buildCloneAgentPayloadForCreate,
  formatSharedIamPrincipal,
  extractAgentOwnerHint,
  adminPublishAndShareForUser,
  isGoogleManagedAgent,
  isProtectedGoogleAgentResourceName,
  deleteResource,
  restoreDeepResearchAgent,
  withdrawAgent,
  migrateLegacyAgentAuthorizations,
  hasLegacyAgentAuthorizations,
  isLegacyAuthorizationsDeprecationError,
  normalizeLowCodeAgentDefinitionForDeploy,
  formatLowCodeValidationErrors,
  bulkEditSharePublishAgents,
  parseAgentOwnerRemapCsv,
  generateAgentOwnerRemapTemplateCsv,
  parseAgentBulkFieldsCsv,
  generateAgentBulkFieldsTemplateCsv,
  extractAgentCurrentModelHint,
  setSkillDefaultInstallForAllUsers,
  createSkillAgent,
  isAgentExecutionConsentError,
  hasWorkflowExecutionConsentTriggers,
  formatAgentExecutionConsentError,
  suspendAgent,
  rejectAgent,
  listAgentIamProposals,
  approveAgentIamProposal,
  rejectAgentIamProposal,
} from './agents';
import { Agent, Config } from '../../../types';

vi.mock('../core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../core')>();
  return {
    ...actual,
    gapiRequest: vi.fn(),
  };
});

describe('agents API - Observability policy and bulk enforcer', () => {
  const mockConfig: Config = {
    projectId: 'test-project',
    appLocation: 'global',
    collectionId: 'default_collection',
    appId: 'test-engine',
    assistantId: 'default_assistant',
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('updateAgent appends observabilityConfig to updateMask and sends payload via PATCH', async () => {
    const mockAgent: Agent = {
      name: 'projects/test-project/locations/global/collections/default_collection/engines/test-engine/assistants/default_assistant/agents/agent-123',
      displayName: 'Customer Support Bot',
    };

    vi.mocked(core.gapiRequest).mockResolvedValue({
      ...mockAgent,
      observabilityConfig: {
        observabilityEnabled: true,
        sensitiveLoggingEnabled: true,
      },
    });

    const res = await updateAgent(
      mockAgent,
      {
        observabilityConfig: {
          observabilityEnabled: true,
          sensitiveLoggingEnabled: true,
        },
      },
      mockConfig,
    );

    expect(core.gapiRequest).toHaveBeenCalledTimes(1);
    const [url, method, projectId, , payload] = vi.mocked(core.gapiRequest).mock.calls[0];

    expect(method).toBe('PATCH');
    expect(projectId).toBe('test-project');
    expect(url).toContain('updateMask=observabilityConfig');
    expect(url).toContain('agents/agent-123');
    expect(payload).toEqual({
      observabilityConfig: {
        observabilityEnabled: true,
        sensitiveLoggingEnabled: true,
      },
    });
    expect(res.observabilityConfig?.observabilityEnabled).toBe(true);
  });

  it('bulkEnforceAgentsObservability patches non-compliant agents and skips already compliant ones', async () => {
    const agents: Agent[] = [
      {
        name: 'projects/test-project/.../agents/agent-1',
        displayName: 'Agent 1 (needs update)',
        observabilityConfig: { observabilityEnabled: false },
      },
      {
        name: 'projects/test-project/.../agents/agent-2',
        displayName: 'Agent 2 (already compliant)',
        observabilityConfig: { observabilityEnabled: true, sensitiveLoggingEnabled: false },
      },
      {
        name: 'projects/test-project/.../agents/agent-3',
        displayName: 'Agent 3 (missing config)',
      },
    ];

    vi.mocked(core.gapiRequest).mockResolvedValue({ name: 'updated' });

    const result = await bulkEnforceAgentsObservability(agents, mockConfig, {
      observabilityEnabled: true,
      sensitiveLoggingEnabled: false,
    });

    expect(result.total).toBe(3);
    expect(result.updated).toBe(2);
    expect(result.alreadyCompliant).toBe(1);
    expect(result.failed).toBe(0);
    expect(result.errors).toEqual([]);

    expect(core.gapiRequest).toHaveBeenCalledTimes(2);
  });

  it('bulkEnforceAgentsObservability handles API errors on individual agents without aborting the sweep', async () => {
    const agents: Agent[] = [
      {
        name: 'projects/test-project/.../agents/agent-ok',
        displayName: 'Healthy Agent',
        observabilityConfig: { observabilityEnabled: false },
      },
      {
        name: 'projects/test-project/.../agents/agent-failing',
        displayName: 'Failing Agent',
        observabilityConfig: { observabilityEnabled: false },
      },
    ];

    vi.mocked(core.gapiRequest)
      .mockResolvedValueOnce({ name: 'updated' })
      .mockRejectedValueOnce(new Error('Permission denied on AgentService.UpdateAgent'));

    const result = await bulkEnforceAgentsObservability(agents, mockConfig, {
      observabilityEnabled: true,
      sensitiveLoggingEnabled: true,
    });

    expect(result.total).toBe(2);
    expect(result.updated).toBe(1);
    expect(result.alreadyCompliant).toBe(0);
    expect(result.failed).toBe(1);
    expect(result.errors.length).toBe(1);
    expect(result.errors[0]).toContain('Permission denied on AgentService.UpdateAgent');
  });

  it('bulkEnforceAgentsObservability detects legacy agent.authorizations errors and increments legacyAuthCount', async () => {
    const legacyAgent: Agent = {
      name: 'projects/test-project/.../agents/jira-legacy',
      displayName: 'JIRA',
      observabilityConfig: { observabilityEnabled: false },
    };

    vi.mocked(core.gapiRequest).mockRejectedValueOnce(
      new Error(
        "The 'agent.authorizations' field is deprecated. Please use 'agent.authorization_config' instead. [ORIGINAL ERROR] generic::invalid_argument: ...",
      ),
    );

    const result = await bulkEnforceAgentsObservability([legacyAgent], mockConfig, {
      observabilityEnabled: true,
    });

    expect(result.total).toBe(1);
    expect(result.updated).toBe(0);
    expect(result.failed).toBe(1);
    expect(result.legacyAuthCount).toBe(1);
    expect(result.errors[0]).toContain('Legacy Schema: Created with deprecated \'agent.authorizations\' field');
    expect(result.errors[0]).not.toContain('[ORIGINAL ERROR]');
  });

  it('bulkEnforceAgentsObservability preserves existing artifactGcsBucket and userPrincipalLoggingEnabled while honoring explicit sensitiveLoggingEnabled=false', async () => {
    const existingAgent: Agent = {
      name: 'projects/test-project/locations/global/collections/default_collection/engines/test-engine/assistants/default_assistant/agents/agent-sensitive',
      displayName: 'Sensitive Agent',
      observabilityConfig: {
        observabilityEnabled: true,
        sensitiveLoggingEnabled: true,
        userPrincipalLoggingEnabled: true,
        artifactGcsBucket: 'gs://prod-existing-artifacts',
      },
    };

    vi.mocked(core.gapiRequest).mockResolvedValueOnce({ name: existingAgent.name });

    const result = await bulkEnforceAgentsObservability([existingAgent], mockConfig, {
      observabilityEnabled: true,
      sensitiveLoggingEnabled: false,
    });

    expect(result.total).toBe(1);
    expect(result.updated).toBe(1);
    expect(result.alreadyCompliant).toBe(0);
    expect(result.failed).toBe(0);

    expect(core.gapiRequest).toHaveBeenCalledTimes(1);
    const patchBody = vi.mocked(core.gapiRequest).mock.calls[0][4] as {
      observabilityConfig?: Record<string, unknown>;
    };
    expect(patchBody.observabilityConfig).toEqual({
      observabilityEnabled: true,
      sensitiveLoggingEnabled: false,
      userPrincipalLoggingEnabled: true,
      artifactGcsBucket: 'gs://prod-existing-artifacts',
    });
  });

  it('bulkEnforceAgentsObservability applies explicit userPrincipalLoggingEnabled and artifactGcsBucket overrides', async () => {
    const agent: Agent = {
      name: 'projects/test-project/locations/global/collections/default_collection/engines/test-engine/assistants/default_assistant/agents/agent-new-fields',
      displayName: 'Audit Agent',
      observabilityConfig: {
        observabilityEnabled: true,
        sensitiveLoggingEnabled: false,
      },
    };

    vi.mocked(core.gapiRequest).mockResolvedValueOnce({ name: agent.name });

    const result = await bulkEnforceAgentsObservability([agent], mockConfig, {
      observabilityEnabled: true,
      sensitiveLoggingEnabled: false,
      userPrincipalLoggingEnabled: true,
      artifactGcsBucket: 'gs://audit-artifacts-bucket',
    });

    expect(result.updated).toBe(1);
    expect(result.alreadyCompliant).toBe(0);
    const patchBody = vi.mocked(core.gapiRequest).mock.calls[0][4] as {
      observabilityConfig?: Record<string, unknown>;
    };
    expect(patchBody.observabilityConfig).toEqual({
      observabilityEnabled: true,
      sensitiveLoggingEnabled: false,
      userPrincipalLoggingEnabled: true,
      artifactGcsBucket: 'gs://audit-artifacts-bucket',
    });
  });
});

describe('agents API - Ownership Transfer (transferAgentOwner)', () => {
  const mockConfig: Config = {
    projectId: 'test-project',
    appLocation: 'global',
    collectionId: 'default_collection',
    appId: 'test-engine',
    assistantId: 'default_assistant',
  };

  const agentResourceName =
    'projects/test-project/locations/global/collections/default_collection/engines/test-engine/assistants/default_assistant/agents/nocode-agent-1';

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('isCustomNoCodeAgent identifies low-code, workflow, and no-code agents and excludes ADK/A2A agents', () => {
    expect(isCustomNoCodeAgent({ lowCodeAgentDefinition: { nodes: [] } })).toBe(true);
    expect(isCustomNoCodeAgent({ workflowAgentDefinition: { agentFlow: {} } })).toBe(true);
    expect(isCustomNoCodeAgent({ noCodeAgentDefinition: {} })).toBe(true);
    expect(isCustomNoCodeAgent({ agentType: 'LOW_CODE' })).toBe(true);
    expect(isCustomNoCodeAgent({ agentOrigin: 'AGENT_DESIGNER' })).toBe(true);
    expect(isCustomNoCodeAgent({ adkAgentDefinition: {} })).toBe(false);
    expect(isCustomNoCodeAgent({ a2aAgentDefinition: { jsonAgentCard: '{}' } })).toBe(false);
    expect(isCustomNoCodeAgent(null)).toBe(false);
  });

  it('formatTransferTargetPrincipal normalizes bare emails, user: emails, and WIF principals', () => {
    expect(formatTransferTargetPrincipal('alice@example.com')).toBe('user:alice@example.com');
    expect(formatTransferTargetPrincipal('  user:bob@example.com  ')).toBe('user:bob@example.com');
    expect(
      formatTransferTargetPrincipal(
        '//iam.googleapis.com/locations/global/workforcePools/corp-pool/subject/alice.smith',
      ),
    ).toBe(
      'principal://iam.googleapis.com/locations/global/workforcePools/corp-pool/subject/alice.smith',
    );
    expect(
      formatTransferTargetPrincipal(
        'principal://iam.googleapis.com/locations/global/workforcePools/corp-pool/subject/Bob.Jones',
      ),
    ).toBe(
      'principal://iam.googleapis.com/locations/global/workforcePools/corp-pool/subject/Bob.Jones',
    );
  });

  it('formatTransferTargetPrincipal rejects empty, malformed, public, group, domain, and serviceAccount principals', () => {
    expect(() => formatTransferTargetPrincipal('')).toThrow(/required/i);
    expect(() => formatTransferTargetPrincipal('   ')).toThrow(/required/i);
    expect(() => formatTransferTargetPrincipal('not-an-email')).toThrow(/Must be a valid email/i);
    expect(() => formatTransferTargetPrincipal('allUsers')).toThrow(/single user identity/i);
    expect(() => formatTransferTargetPrincipal('allAuthenticatedUsers')).toThrow(/single user identity/i);
    expect(() => formatTransferTargetPrincipal('group:eng@example.com')).toThrow(/single user identity/i);
    expect(() => formatTransferTargetPrincipal('domain:example.com')).toThrow(/single user identity/i);
    expect(() =>
      formatTransferTargetPrincipal('serviceAccount:bot@test-project.iam.gserviceaccount.com'),
    ).toThrow(/single user identity/i);
    expect(() =>
      formatTransferTargetPrincipal(
        'principalSet://iam.googleapis.com/locations/global/workforcePools/corp-pool/group/admins',
      ),
    ).toThrow(/single user identity/i);
    expect(() =>
      formatTransferTargetPrincipal('principal://iam.googleapis.com/locations/global/workforcePools/corp-pool'),
    ).toThrow(/Workforce Identity principal must match/i);
  });

  it('transferAgentOwner sends currentUser: {} and KEEP_AS_AGENT_USER when transferring to self', async () => {
    vi.mocked(core.gapiRequest).mockResolvedValue({});

    await transferAgentOwner(agentResourceName, { toSelf: true }, mockConfig);

    expect(core.gapiRequest).toHaveBeenCalledTimes(1);
    const [url, method, projectId, , payload] = vi.mocked(core.gapiRequest).mock.calls[0];
    expect(url).toBe(
      `https://discoveryengine.googleapis.com/v1alpha/${agentResourceName}:transferAgentOwner`,
    );
    expect(method).toBe('POST');
    expect(projectId).toBe('test-project');
    expect(payload).toEqual({
      currentUser: {},
      previousOwnerDisposition: 'KEEP_AS_AGENT_USER',
    });
  });

  it('transferAgentOwner sends targetPrincipal with normalized user: email and regional endpoint', async () => {
    vi.mocked(core.gapiRequest).mockResolvedValue({});

    await transferAgentOwner(
      'short-agent-id',
      {
        toSelf: false,
        targetPrincipal: 'newowner@example.com',
        previousOwnerDisposition: 'REMOVE',
      },
      { ...mockConfig, appLocation: 'us' },
    );

    expect(core.gapiRequest).toHaveBeenCalledTimes(1);
    const [url, method, , , payload] = vi.mocked(core.gapiRequest).mock.calls[0];
    expect(url).toBe(
      'https://us-discoveryengine.googleapis.com/v1alpha/projects/test-project/locations/us/collections/default_collection/engines/test-engine/assistants/default_assistant/agents/short-agent-id:transferAgentOwner',
    );
    expect(method).toBe('POST');
    expect(payload).toEqual({
      targetPrincipal: {
        principal: 'user:newowner@example.com',
      },
      previousOwnerDisposition: 'REMOVE',
    });
  });

  it('transferAgentOwner propagates 403 Permission Denied errors without swallowing', async () => {
    vi.mocked(core.gapiRequest).mockRejectedValueOnce(
      new Error('403 PERMISSION_DENIED: Caller lacks discoveryengine.agents.transferOwner'),
    );

    await expect(
      transferAgentOwner(
        agentResourceName,
        { toSelf: false, targetPrincipal: 'alice@example.com' },
        mockConfig,
      ),
    ).rejects.toThrow('403 PERMISSION_DENIED');

    expect( buildTransferAgentOwnerPayload({ toSelf: true }) ).toEqual({
      currentUser: {},
      previousOwnerDisposition: 'KEEP_AS_AGENT_USER',
    });
  });
});

describe('agents API - shareAgent and Admin Publish & Share for User', () => {
  const mockConfig: Config = {
    projectId: 'test-project',
    appLocation: 'global',
    collectionId: 'default_collection',
    appId: 'test-engine',
    assistantId: 'default_assistant',
  };

  const privateAgentName =
    'projects/test-project/locations/global/collections/default_collection/engines/test-engine/assistants/default_assistant/agents/private-agent-1';

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shareAgent executes :deployLowCode -> :initIamPolicy -> :requestAgentReview -> :enableAgent for an undeployed low-code private agent', async () => {
    const mockPrivateAgent: Agent = {
      name: privateAgentName,
      displayName: 'User Draft Agent',
      state: 'PRIVATE',
      lowCodeAgentDefinition: {
        nodes: [{ id: 'root', llmAgentNode: { instruction: 'Help' } }],
        rootAgentId: 'root',
      },
    };

    vi.mocked(core.gapiRequest)
      // 1. getAgent (initial)
      .mockResolvedValueOnce(mockPrivateAgent)
      // 2. deployLowCodeAgent
      .mockResolvedValueOnce({
        ...mockPrivateAgent,
        lowCodeAgentDefinition: {
          ...mockPrivateAgent.lowCodeAgentDefinition,
          deployedRootAgentId: 'root',
        },
      })
      // 3. initIamPolicy
      .mockResolvedValueOnce({ bindings: [] })
      // 4. requestAgentReview
      .mockResolvedValueOnce({ ...mockPrivateAgent, state: 'DISABLED' })
      // 5. getAgent (afterReview check)
      .mockResolvedValueOnce({ ...mockPrivateAgent, state: 'DISABLED' })
      // 6. enableAgent (:enableAgent POST)
      .mockResolvedValueOnce({})
      // 7. enableAgent internal getAgent
      .mockResolvedValueOnce({ ...mockPrivateAgent, state: 'ENABLED' });

    const res = await shareAgent(privateAgentName, mockConfig);

    expect(res.state).toBe('ENABLED');
    expect(core.gapiRequest).toHaveBeenCalledTimes(7);
    const urls = vi.mocked(core.gapiRequest).mock.calls.map((c) => c[0]);
    expect(urls[0]).toBe(`https://discoveryengine.googleapis.com/v1alpha/${privateAgentName}`);
    expect(urls[1]).toBe(
      `https://discoveryengine.googleapis.com/v1alpha/${privateAgentName}:deployLowCode`,
    );
    expect(urls[2]).toBe(
      `https://discoveryengine.googleapis.com/v1alpha/${privateAgentName}:initIamPolicy`,
    );
    expect(urls[3]).toBe(
      `https://discoveryengine.googleapis.com/v1alpha/${privateAgentName}:requestAgentReview`,
    );
    expect(urls[4]).toBe(`https://discoveryengine.googleapis.com/v1alpha/${privateAgentName}`);
    expect(urls[5]).toBe(
      `https://discoveryengine.googleapis.com/v1alpha/${privateAgentName}:enableAgent`,
    );
  });

  it('shareAgent surfaces a clear explanation when a non-owner Admin hits 403 on a PRIVATE agent', async () => {
    const mockPrivateAgent: Agent = {
      name: privateAgentName,
      displayName: 'User Private Agent',
      state: 'PRIVATE',
      lowCodeAgentDefinition: {
        nodes: [{ id: 'root' }],
      },
    };

    vi.mocked(core.gapiRequest)
      .mockResolvedValueOnce(mockPrivateAgent)
      .mockRejectedValueOnce(
        new Error('403 PERMISSION_DENIED: User does not have permission to deploy the agent.'),
      );

    await expect(shareAgent(privateAgentName, mockConfig)).rejects.toThrow(
      /Only the agent owner can directly share a PRIVATE agent in-place.*Admin Publish & Share for User/i,
    );
  });

  it('isNoCodeAgentPublished detects whether a low-code or workflow agent is published out of draft', () => {
    expect(isNoCodeAgentPublished(null)).toBe(false);
    expect(
      isNoCodeAgentPublished({
        lowCodeAgentDefinition: {
          nodes: [{ id: 'root' }],
          rootAgentId: 'root',
        },
      }),
    ).toBe(false);
    expect(
      isNoCodeAgentPublished({
        lowCodeAgentDefinition: {
          nodes: [{ id: 'root' }],
          rootAgentId: 'root',
          deployedRootAgentId: 'root',
        },
      }),
    ).toBe(true);
    expect(
      isNoCodeAgentPublished({
        lowCodeAgentDefinition: {
          deployedNodes: [{ id: 'root' }],
        },
      }),
    ).toBe(true);
    expect(
      isNoCodeAgentPublished({
        workflowAgentDefinition: {
          agentFlow: {},
        },
      }),
    ).toBe(false);
    expect(
      isNoCodeAgentPublished({
        workflowAgentDefinition: {
          agentFlow: {},
          activeRevision: 'rev-1',
        },
      }),
    ).toBe(true);
  });

  it('publishNoCodeAgentOnly calls :deployLowCode without calling :initIamPolicy, :requestAgentReview, or :enableAgent', async () => {
    const mockPrivateAgent: Agent = {
      name: privateAgentName,
      displayName: 'User Draft Agent',
      state: 'PRIVATE',
      lowCodeAgentDefinition: {
        nodes: [{ id: 'root', llmAgentNode: { instruction: 'Help' } }],
        rootAgentId: 'root',
      },
    };

    const deployedPrivateAgent: Agent = {
      ...mockPrivateAgent,
      lowCodeAgentDefinition: {
        ...mockPrivateAgent.lowCodeAgentDefinition,
        deployedRootAgentId: 'root',
        deployedNodes: [{ id: 'root', llmAgentNode: { instruction: 'Help' } }],
      },
    };

    vi.mocked(core.gapiRequest)
      // 1. getAgent (initial)
      .mockResolvedValueOnce(mockPrivateAgent)
      // 2. deployLowCodeAgent (:deployLowCode)
      .mockResolvedValueOnce(deployedPrivateAgent)
      // 3. getAgent (final refresh)
      .mockResolvedValueOnce(deployedPrivateAgent);

    const res = await publishNoCodeAgentOnly(privateAgentName, mockConfig);

    expect(res.state).toBe('PRIVATE');
    expect(res.lowCodeAgentDefinition?.deployedRootAgentId).toBe('root');
    expect(core.gapiRequest).toHaveBeenCalledTimes(3);
    const urls = vi.mocked(core.gapiRequest).mock.calls.map((c) => String(c[0]));
    expect(urls[0]).toBe(`https://discoveryengine.googleapis.com/v1alpha/${privateAgentName}`);
    expect(urls[1]).toBe(
      `https://discoveryengine.googleapis.com/v1alpha/${privateAgentName}:deployLowCode`,
    );
    expect(urls[2]).toBe(`https://discoveryengine.googleapis.com/v1alpha/${privateAgentName}`);
    expect(urls.some((u) => u.includes(':initIamPolicy'))).toBe(false);
    expect(urls.some((u) => u.includes(':requestAgentReview'))).toBe(false);
    expect(urls.some((u) => u.includes(':enableAgent'))).toBe(false);
  });

  it('publishNoCodeAgentOnly calls :publish for workflow agents and rejects non-no-code agents or 403 non-owner errors', async () => {
    const workflowAgent: Agent = {
      name: privateAgentName,
      displayName: 'Workflow Draft',
      state: 'PRIVATE',
      workflowAgentDefinition: {
        agentFlow: { steps: [] },
      },
    };

    vi.mocked(core.gapiRequest)
      .mockResolvedValueOnce(workflowAgent)
      .mockResolvedValueOnce({
        ...workflowAgent,
        workflowAgentDefinition: { agentFlow: { steps: [] }, activeRevision: '1' },
      })
      .mockResolvedValueOnce({
        ...workflowAgent,
        workflowAgentDefinition: { agentFlow: { steps: [] }, activeRevision: '1' },
      });

    const publishedWf = await publishNoCodeAgentOnly(privateAgentName, mockConfig);
    expect(publishedWf.workflowAgentDefinition?.activeRevision).toBe('1');
    expect(vi.mocked(core.gapiRequest).mock.calls[1][0]).toBe(
      `https://discoveryengine.googleapis.com/v1alpha/${privateAgentName}:publish`,
    );

    // Rejects ADK agent (not a low-code / workflow agent)
    vi.clearAllMocks();
    vi.mocked(core.gapiRequest).mockResolvedValueOnce({
      name: privateAgentName,
      displayName: 'ADK Agent',
      adkAgentDefinition: {},
    });
    await expect(publishNoCodeAgentOnly(privateAgentName, mockConfig)).rejects.toThrow(
      /Agent does not contain a publishable Low-Code, Workflow, Agent Designer, or Skill definition/i,
    );

    // Surfaces clear explanation when non-owner Admin hits 403 on a PRIVATE agent
    vi.clearAllMocks();
    vi.mocked(core.gapiRequest)
      .mockResolvedValueOnce(workflowAgent)
      .mockRejectedValueOnce(new Error('403 PERMISSION_DENIED: Caller is not the owner'));
    await expect(publishNoCodeAgentOnly(privateAgentName, mockConfig)).rejects.toThrow(
      /Only the agent owner can directly publish\/deploy a PRIVATE agent in-place/i,
    );
  });

  it('buildCloneAgentPayloadForCreate promotes deployedNodes to nodes, strips server-rejected output-only fields, and migrates legacy authorizations', () => {
    const sourceAgent: Agent = {
      name: privateAgentName,
      displayName: 'Original User Agent',
      description: 'Analyzes tickets',
      state: 'PRIVATE',
      authorizations: ['projects/123/locations/global/authorizations/jira-auth'],
      lowCodeAgentDefinition: {
        deployedNodes: [{ id: 'root_1', llmAgentNode: { instruction: 'Run' } }],
        deployedRootAgentId: 'root_1',
        session: 'projects/test-project/locations/global/.../sessions/user-session-999',
        schedules: [
          {
            name: 'daily',
            cron: '0 9 * * *',
            timeZone: 'America/New_York',
            prompt: 'Summarize',
            disabled: false,
          } as unknown as Record<string, unknown>,
        ],
        deployedSchedules: [{ name: 'daily' }],
      } as Agent['lowCodeAgentDefinition'],
    };

    const payload = buildCloneAgentPayloadForCreate(sourceAgent, {
      displayName: 'Published Ticket Agent',
      sharingScope: 'ALL_USERS',
    });

    expect(payload.displayName).toBe('Published Ticket Agent');
    expect(payload.sharingConfig).toEqual({ scope: 'ALL_USERS' });
    expect(payload.authorizations).toBeUndefined();
    expect(payload.authorizationConfig).toEqual({
      toolAuthorizations: ['projects/123/locations/global/authorizations/jira-auth'],
    });
    expect(payload.lowCodeAgentDefinition?.nodes).toEqual([
      {
        id: 'root_1',
        displayName: 'Published Ticket Agent',
        llmAgentNode: { instruction: 'Run' },
      },
    ]);
    expect(payload.lowCodeAgentDefinition?.rootAgentId).toBe('root_1');
    expect(payload.lowCodeAgentDefinition?.deployedNodes).toBeUndefined();
    expect(payload.lowCodeAgentDefinition?.deployedRootAgentId).toBeUndefined();
    expect(payload.lowCodeAgentDefinition?.session).toBeUndefined();
    expect(
      (payload.lowCodeAgentDefinition as Record<string, unknown>)?.deployedSchedules,
    ).toBeUndefined();
    expect(
      (
        (payload.lowCodeAgentDefinition as Record<string, unknown>)
          ?.schedules as Array<Record<string, unknown>>
      )?.[0]?.disabled,
    ).toBeUndefined();
  });

  it('formatSharedIamPrincipal normalizes valid IAM members and rejects malformed or unsupported inputs', () => {
    expect(formatSharedIamPrincipal('alice@company.com')).toBe('user:alice@company.com');
    expect(formatSharedIamPrincipal('group:eng@company.com')).toBe('group:eng@company.com');
    expect(formatSharedIamPrincipal('domain:company.com')).toBe('domain:company.com');
    expect(formatSharedIamPrincipal('allUsers')).toBe('allUsers');
    expect(
      formatSharedIamPrincipal(
        '//iam.googleapis.com/locations/global/workforcePools/pool-1/group/team-a',
      ),
    ).toBe('principalSet://iam.googleapis.com/locations/global/workforcePools/pool-1/group/team-a');

    expect(() => formatSharedIamPrincipal('')).toThrow(/cannot be empty/i);
    expect(() => formatSharedIamPrincipal('invalid-member-without-at')).toThrow(
      /Invalid IAM principal/i,
    );
    expect(() => formatSharedIamPrincipal('role:admin@company.com')).toThrow(
      /Invalid IAM principal/i,
    );
  });

  it('extractAgentOwnerHint extracts creator/owner email, IAM agentOwner principal, display name, or Google built-in owner and rejects blank/placeholder values', () => {
    expect(
      extractAgentOwnerHint({
        name: privateAgentName,
        displayName: 'Test',
        creatorEmail: 'creator@company.com',
      } as unknown as Agent),
    ).toBe('creator@company.com');

    // Extracts from IAM policy roles/discoveryengine.owner and roles/discoveryengine.agentOwner bindings
    expect(
      extractAgentOwnerHint({
        name: 'projects/180054373655/locations/global/collections/default_collection/engines/cosmere-1756136513915_1756136523768/assistants/default_assistant/agents/acme-sales-advisor',
        displayName: 'ACME Sales Advisor',
        iamPolicy: {
          bindings: [
            {
              role: 'roles/discoveryengine.owner',
              members: ['user:sales-owner@acme.com'],
            },
          ],
        },
      }),
    ).toBe('sales-owner@acme.com');

    expect(
      extractAgentOwnerHint({
        name: privateAgentName,
        displayName: 'Shared IAM Agent',
        iamPolicy: {
          bindings: [
            {
              role: 'roles/discoveryengine.agentOwner',
              members: ['user:iam-owner@company.com'],
            },
          ],
        },
      }),
    ).toBe('iam-owner@company.com');

    // Extracts plain display name from lowCodeAgentDefinition.ownerName
    expect(
      extractAgentOwnerHint({
        name: privateAgentName,
        displayName: 'Low Code Bot',
        lowCodeAgentDefinition: {
          ownerName: 'Alice Developer',
        },
      }),
    ).toBe('Alice Developer');

    // Returns 'Google' for Google-managed 1P agents
    expect(
      extractAgentOwnerHint({
        name: 'projects/p/locations/global/collections/default_collection/engines/e/assistants/default_assistant/agents/deep_research',
        displayName: 'Deep Research',
      }),
    ).toBe('Google');

    // Negative / hostile cases: rejects null, empty strings, and placeholder strings
    expect(extractAgentOwnerHint(null)).toBeNull();
    expect(extractAgentOwnerHint(undefined)).toBeNull();
    expect(
      extractAgentOwnerHint({
        name: privateAgentName,
        displayName: 'Placeholder Owner',
        lowCodeAgentDefinition: {
          ownerName: '   ',
        },
      }),
    ).toBeNull();
    expect(
      extractAgentOwnerHint({
        name: privateAgentName,
        displayName: 'Unknown Placeholder',
        lowCodeAgentDefinition: {
          ownerName: 'UNKNOWN',
        },
      }),
    ).toBeNull();
  });

  it('adminPublishAndShareForUser clones a user PRIVATE agent, deploys, activates sharing, grants IAM access, transfers ownership to user, and deletes the original draft', async () => {
    const sourceAgent: Agent = {
      name: privateAgentName,
      displayName: 'Alice Private Research Bot',
      description: 'Private bot built by Alice',
      state: 'PRIVATE',
      starterPrompts: [{ text: 'Summarize Q3' }],
      lowCodeAgentDefinition: {
        nodes: [{ id: 'root', llmAgentNode: { instruction: 'Research' } }],
        rootAgentId: 'root',
      },
    };

    const clonedAgentName =
      'projects/test-project/locations/global/collections/default_collection/engines/test-engine/assistants/default_assistant/agents/cloned-agent-99';

    const clonedAgent: Agent = {
      ...sourceAgent,
      name: clonedAgentName,
      state: 'PRIVATE',
    };

    vi.mocked(core.gapiRequest)
      // 1. getAgent (source)
      .mockResolvedValueOnce(sourceAgent)
      // 2. createAgent (POST .../agents)
      .mockResolvedValueOnce(clonedAgent)
      // 3. deployLowCodeAgent (:deployLowCode)
      .mockResolvedValueOnce({
        ...clonedAgent,
        lowCodeAgentDefinition: {
          ...clonedAgent.lowCodeAgentDefinition,
          deployedRootAgentId: 'root',
        },
      })
      // 4. initIamPolicy (:initIamPolicy)
      .mockResolvedValueOnce({ bindings: [] })
      // 5. requestAgentReview (:requestAgentReview)
      .mockResolvedValueOnce({ ...clonedAgent, state: 'DISABLED' })
      // 6. getAgent (afterReview)
      .mockResolvedValueOnce({ ...clonedAgent, state: 'DISABLED' })
      // 7. enableAgent (:enableAgent POST)
      .mockResolvedValueOnce({})
      // 8. enableAgent internal getAgent
      .mockResolvedValueOnce({ ...clonedAgent, state: 'ENABLED' })
      // 9. getAgentIamPolicy (:getIamPolicy)
      .mockResolvedValueOnce({
        etag: 'etag-1',
        bindings: [
          {
            role: 'roles/discoveryengine.agentOwner',
            members: ['user:admin@company.com'],
          },
        ],
      })
      // 10. setAgentIamPolicy (:setIamPolicy)
      .mockResolvedValueOnce({
        etag: 'etag-2',
        bindings: [
          {
            role: 'roles/discoveryengine.agentOwner',
            members: ['user:admin@company.com'],
          },
          {
            role: 'roles/discoveryengine.agentUser',
            members: ['group:sales@company.com'],
          },
        ],
      })
      // 11. transferAgentOwner (:transferAgentOwner)
      .mockResolvedValueOnce({})
      // 12. deleteResource (DELETE source private agent)
      .mockResolvedValueOnce({})
      // 13. final getAgent
      .mockResolvedValueOnce({
        ...clonedAgent,
        state: 'ENABLED',
        sharingConfig: { scope: 'RESTRICTED' },
      });

    const progressSteps: string[] = [];
    const result = await adminPublishAndShareForUser(
      sourceAgent,
      {
        displayName: 'Alice Shared Research Bot',
        targetOwnerPrincipal: 'alice@company.com',
        previousOwnerDisposition: 'KEEP_AS_AGENT_USER',
        sharingScope: 'RESTRICTED',
        sharedPrincipals: ['group:sales@company.com'],
        deleteOriginalPrivateAgent: true,
        onProgress: (msg) => progressSteps.push(msg),
      },
      mockConfig,
    );

    expect(result.agent.name).toBe(clonedAgentName);
    expect(result.agent.state).toBe('ENABLED');
    expect(result.transferredTo).toBe('user:alice@company.com');
    expect(result.deletedOriginal).toBe(true);
    expect(result.wasCloned).toBe(true);
    expect(progressSteps.length).toBeGreaterThanOrEqual(5);

    // Verify transferAgentOwner call payload
    const transferCall = vi
      .mocked(core.gapiRequest)
      .mock.calls.find((c) => String(c[0]).endsWith(':transferAgentOwner'));
    expect(transferCall).toBeDefined();
    expect(transferCall?.[4]).toEqual({
      targetPrincipal: { principal: 'user:alice@company.com' },
      previousOwnerDisposition: 'KEEP_AS_AGENT_USER',
    });

    // Verify delete original private agent call
    const deleteCall = vi
      .mocked(core.gapiRequest)
      .mock.calls.find((c) => c[1] === 'DELETE');
    expect(deleteCall?.[0]).toBe(
      `https://discoveryengine.googleapis.com/v1alpha/${privateAgentName}`,
    );
  });

  it('adminPublishAndShareForUser with sharingScope: PRIVATE clones and publishes out of draft while keeping state PRIVATE and skipping IAM sharing', async () => {
    const sourceAgent: Agent = {
      name: privateAgentName,
      displayName: 'Bob Private Draft Bot',
      description: 'Private bot in draft',
      state: 'PRIVATE',
      lowCodeAgentDefinition: {
        nodes: [{ id: 'root', llmAgentNode: { instruction: 'Analyze' } }],
        rootAgentId: 'root',
      },
    };

    const clonedAgentName =
      'projects/test-project/locations/global/collections/default_collection/engines/test-engine/assistants/default_assistant/agents/cloned-private-bot-1';

    const clonedAgent: Agent = {
      ...sourceAgent,
      name: clonedAgentName,
      state: 'PRIVATE',
    };

    vi.mocked(core.gapiRequest)
      // 1. getAgent (source)
      .mockResolvedValueOnce(sourceAgent)
      // 2. createAgent (POST .../agents)
      .mockResolvedValueOnce(clonedAgent)
      // 3. deployLowCodeAgent (:deployLowCode)
      .mockResolvedValueOnce({
        ...clonedAgent,
        lowCodeAgentDefinition: {
          ...clonedAgent.lowCodeAgentDefinition,
          deployedRootAgentId: 'root',
          deployedNodes: [{ id: 'root', llmAgentNode: { instruction: 'Analyze' } }],
        },
      })
      // 4. final getAgent
      .mockResolvedValueOnce({
        ...clonedAgent,
        state: 'PRIVATE',
        lowCodeAgentDefinition: {
          ...clonedAgent.lowCodeAgentDefinition,
          deployedRootAgentId: 'root',
          deployedNodes: [{ id: 'root', llmAgentNode: { instruction: 'Analyze' } }],
        },
      });

    const result = await adminPublishAndShareForUser(
      sourceAgent,
      {
        displayName: 'Bob Published Private Bot',
        sharingScope: 'PRIVATE',
        deleteOriginalPrivateAgent: false,
      },
      mockConfig,
    );

    expect(result.agent.name).toBe(clonedAgentName);
    expect(result.agent.state).toBe('PRIVATE');
    expect(result.agent.lowCodeAgentDefinition?.deployedRootAgentId).toBe('root');
    expect(result.transferredTo).toBeUndefined();
    expect(result.deletedOriginal).toBe(false);
    expect(result.wasCloned).toBe(true);

    const calledUrls = vi.mocked(core.gapiRequest).mock.calls.map((c) => String(c[0]));
    expect(calledUrls.some((u) => u.endsWith(':deployLowCode'))).toBe(true);
    expect(calledUrls.some((u) => u.includes(':initIamPolicy'))).toBe(false);
    expect(calledUrls.some((u) => u.includes(':requestAgentReview'))).toBe(false);
    expect(calledUrls.some((u) => u.includes(':enableAgent'))).toBe(false);
    expect(calledUrls.some((u) => u.includes(':setIamPolicy'))).toBe(false);
    expect(calledUrls.some((u) => u.includes(':transferAgentOwner'))).toBe(false);
  });

  it('adminPublishAndShareForUser rejects invalid targetOwnerPrincipal before making mutating API calls', async () => {
    const sourceAgent: Agent = {
      name: privateAgentName,
      displayName: 'Draft Agent',
      state: 'PRIVATE',
      lowCodeAgentDefinition: { nodes: [{ id: 'root' }] },
    };

    await expect(
      adminPublishAndShareForUser(
        sourceAgent,
        {
          targetOwnerPrincipal: 'group:not-a-single-user@company.com',
        },
        mockConfig,
      ),
    ).rejects.toThrow(/single user identity/i);
    expect(core.gapiRequest).not.toHaveBeenCalled();
  });

  it('identifies Google-managed built-in agents via managedAgentDefinition, agentOrigin, agentType, or deterministic 1P agentId', () => {
    expect(
      isGoogleManagedAgent({
        name: 'projects/test-project/locations/global/collections/default_collection/engines/test-engine/assistants/default_assistant/agents/deep_research',
        displayName: 'Deep Research',
      }),
    ).toBe(true);

    expect(
      isGoogleManagedAgent({
        name: 'projects/test-project/locations/global/collections/default_collection/engines/test-engine/assistants/default_assistant/agents/custom_id',
        displayName: 'Managed Agent',
        managedAgentDefinition: {
          researchAssistantAgentConfig: { supportLroQueries: true },
        },
      }),
    ).toBe(true);

    expect(
      isGoogleManagedAgent({
        name: 'projects/test-project/locations/global/collections/default_collection/engines/test-engine/assistants/default_assistant/agents/custom_id',
        displayName: 'Google Origin Agent',
        agentOrigin: 'GOOGLE',
      }),
    ).toBe(true);

    expect(
      isGoogleManagedAgent({
        name: privateAgentName,
        displayName: 'Custom User Agent',
        lowCodeAgentDefinition: { nodes: [{ id: 'root' }] },
      }),
    ).toBe(false);

    expect(
      isProtectedGoogleAgentResourceName(
        'projects/test-project/locations/global/collections/default_collection/engines/test-engine/assistants/default_assistant/agents/deep_research',
      ),
    ).toBe(true);
    expect(
      isProtectedGoogleAgentResourceName(
        'projects/test-project/locations/global/collections/default_collection/engines/test-engine/assistants/default_assistant/agents/idea_generation',
      ),
    ).toBe(true);
    expect(isProtectedGoogleAgentResourceName(privateAgentName)).toBe(false);
  });

  it('deleteResource blocks deletion of protected Google built-in agents (e.g. deep_research) and never issues a DELETE request', async () => {
    const deepResearchResource =
      'projects/test-project/locations/global/collections/default_collection/engines/test-engine/assistants/default_assistant/agents/deep_research';

    await expect(deleteResource(deepResearchResource, mockConfig)).rejects.toThrow(
      /Deletion blocked: "deep_research" is a Google-managed built-in agent and cannot be deleted/i,
    );
    expect(core.gapiRequest).not.toHaveBeenCalled();
  });

  it('restoreDeepResearchAgent re-provisions deep_research with canonical managedAgentDefinition payload, deploys, and enables the agent', async () => {
    const deepResearchName =
      'projects/test-project/locations/global/collections/default_collection/engines/test-engine/assistants/default_assistant/agents/deep_research';

    vi.mocked(core.gapiRequest)
      // 1. createAgent (?agentId=deep_research)
      .mockResolvedValueOnce({
        name: deepResearchName,
        displayName: 'Deep Research',
        state: 'CONFIGURED',
      })
      // 2. deployAgent (:deploy)
      .mockResolvedValueOnce({})
      // 3. getAgent (check state)
      .mockResolvedValueOnce({
        name: deepResearchName,
        displayName: 'Deep Research',
        state: 'DISABLED',
      })
      // 4. enableAgent (:enableAgent)
      .mockResolvedValueOnce({})
      // 5. enableAgent internal getAgent
      .mockResolvedValueOnce({
        name: deepResearchName,
        displayName: 'Deep Research',
        state: 'ENABLED',
      });

    const restored = await restoreDeepResearchAgent(mockConfig);

    expect(restored.name).toBe(deepResearchName);
    expect(restored.state).toBe('ENABLED');

    const createCall = vi.mocked(core.gapiRequest).mock.calls[0];
    expect(createCall[0]).toBe(
      'https://discoveryengine.googleapis.com/v1alpha/projects/test-project/locations/global/collections/default_collection/engines/test-engine/assistants/default_assistant/agents?agentId=deep_research',
    );
    expect(createCall[1]).toBe('POST');
    expect(createCall[4]).toEqual({
      displayName: 'Deep Research',
      description: expect.stringContaining('gathers, analyzes, and understands information'),
      managedAgentDefinition: {
        toolSettings: {
          toolDescription: expect.stringContaining('gathers, analyzes, and understands information'),
        },
        researchAssistantAgentConfig: {
          supportLroQueries: true,
        },
      },
      sharingConfig: {
        scope: 'ALL_USERS',
      },
      longRunningOperationsEnabled: true,
    });

    const deployCall = vi.mocked(core.gapiRequest).mock.calls[1];
    expect(deployCall[0]).toBe(
      `https://discoveryengine.googleapis.com/v1alpha/${deepResearchName}:deploy`,
    );
    expect(deployCall[1]).toBe('POST');
  });

  it('hasLegacyAgentAuthorizations and isLegacyAuthorizationsDeprecationError detect deprecated agent.authorizations and adk_agent_definition.authorizations', () => {
    expect(
      hasLegacyAgentAuthorizations({
        name: privateAgentName,
        displayName: 'Legacy Top Auth Agent',
        authorizations: ['projects/123/locations/global/authorizations/oauth-1'],
      }),
    ).toBe(true);

    expect(
      hasLegacyAgentAuthorizations({
        name: privateAgentName,
        displayName: 'Legacy ADK Auth Agent',
        adkAgentDefinition: {
          authorizations: ['projects/123/locations/global/authorizations/oauth-2'],
        } as unknown as Agent['adkAgentDefinition'],
      }),
    ).toBe(true);

    expect(
      hasLegacyAgentAuthorizations({
        name: privateAgentName,
        displayName: 'Modern Agent',
        authorizationConfig: {
          toolAuthorizations: ['projects/123/locations/global/authorizations/oauth-1'],
        },
      }),
    ).toBe(false);

    expect(
      isLegacyAuthorizationsDeprecationError(
        new Error(
          `The 'agent.authorizations' field is deprecated. Please use 'agent.authorization_config' instead. ([ORIGINAL ERROR] generic::invalid_argument: The 'agent.authorizations' field is deprecated. Please use 'agent.authorization_config' instead.)`,
        ),
      ),
    ).toBe(true);

    expect(
      isLegacyAuthorizationsDeprecationError(new Error('403 Permission denied')),
    ).toBe(false);
  });

  it('updateAgent never sends deprecated authorizations in updateMask and automatically migrates payload.authorizations and adkAgentDefinition.authorizations to authorizationConfig', async () => {
    const adkAgent: Agent = {
      name: privateAgentName,
      displayName: 'ADK Agent',
      adkAgentDefinition: {
        provisionedReasoningEngine: {
          reasoningEngine: 'projects/test-project/locations/us-central1/reasoningEngines/111',
        },
        authorizations: ['projects/test-project/locations/global/authorizations/legacy-adk-auth'],
      } as unknown as Agent['adkAgentDefinition'],
    };

    vi.mocked(core.gapiRequest).mockResolvedValueOnce({
      ...adkAgent,
      authorizationConfig: {
        toolAuthorizations: ['projects/test-project/locations/global/authorizations/legacy-adk-auth'],
      },
    });

    await updateAgent(
      adkAgent,
      {
        sharingConfig: { scope: 'RESTRICTED' },
      },
      mockConfig,
    );

    const patchCall = vi.mocked(core.gapiRequest).mock.calls[0];
    expect(patchCall[0]).toBe(
      `https://discoveryengine.googleapis.com/v1alpha/${privateAgentName}?updateMask=adk_agent_definition,sharing_config,authorization_config`,
    );
    expect(patchCall[0]).not.toContain('updateMask=authorizations');
    expect(patchCall[4]).toEqual({
      sharingConfig: { scope: 'RESTRICTED' },
      adkAgentDefinition: {
        provisionedReasoningEngine: {
          reasoningEngine: 'projects/test-project/locations/us-central1/reasoningEngines/111',
        },
      },
      authorizationConfig: {
        toolAuthorizations: ['projects/test-project/locations/global/authorizations/legacy-adk-auth'],
      },
    });
  });

  it('withdrawAgent transitions a shared agent to PRIVATE in-place via :withdrawAgent and automatically claims ownership via :transferAgentOwner on 403', async () => {
    const withdrawnAgent: Agent = {
      name: privateAgentName,
      displayName: 'Withdrawn Low-Code Agent',
      state: 'PRIVATE',
      sharingConfig: { scope: 'RESTRICTED' },
      authorizations: ['projects/test-project/locations/global/authorizations/legacy-auth'],
    };

    // 1. First :withdrawAgent returns 403 because Admin is not current agentOwner
    // 2. :transferAgentOwner ({ currentUser: {} }) succeeds
    // 3. Retry :withdrawAgent succeeds
    // 4. getAgent returns PRIVATE agent
    vi.mocked(core.gapiRequest)
      .mockRejectedValueOnce(new Error('403 Permission denied: caller is not the owner of the agent'))
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce(withdrawnAgent)
      .mockResolvedValueOnce(withdrawnAgent);

    const res = await withdrawAgent(privateAgentName, mockConfig);

    expect(res.state).toBe('PRIVATE');
    expect(core.gapiRequest).toHaveBeenCalledTimes(4);
    expect(vi.mocked(core.gapiRequest).mock.calls[0][0]).toBe(
      `https://discoveryengine.googleapis.com/v1alpha/${privateAgentName}:withdrawAgent`,
    );
    expect(vi.mocked(core.gapiRequest).mock.calls[1][0]).toBe(
      `https://discoveryengine.googleapis.com/v1alpha/${privateAgentName}:transferAgentOwner`,
    );
    expect(vi.mocked(core.gapiRequest).mock.calls[1][4]).toEqual({
      currentUser: {},
      previousOwnerDisposition: 'KEEP_AS_AGENT_USER',
    });
    expect(vi.mocked(core.gapiRequest).mock.calls[2][0]).toBe(
      `https://discoveryengine.googleapis.com/v1alpha/${privateAgentName}:withdrawAgent`,
    );

    // Negative test: non-permission error from :withdrawAgent is propagated without calling :transferAgentOwner
    vi.clearAllMocks();
    vi.mocked(core.gapiRequest).mockRejectedValueOnce(
      new Error('400 Bad Request: Agent sharing is not supported for this agent type'),
    );
    await expect(withdrawAgent(privateAgentName, mockConfig)).rejects.toThrow(
      /Agent sharing is not supported/i,
    );
    expect(core.gapiRequest).toHaveBeenCalledTimes(1);
  });

  it('migrateLegacyAgentAuthorizations safely re-creates an ADK agent blocked by top-level agent.authorizations with authorizationConfig and deletes the legacy resource only after creation succeeds', async () => {
    const legacyAdkAgent: Agent = {
      name: privateAgentName,
      displayName: 'Legacy Finance ADK Agent',
      description: 'Answers finance questions',
      state: 'ENABLED',
      sharingConfig: { scope: 'ALL_USERS' },
      authorizations: ['projects/test-project/locations/global/authorizations/fin-oauth'],
      adkAgentDefinition: {
        toolSettings: { toolDescription: 'Finance tool' },
        provisionedReasoningEngine: {
          reasoningEngine: 'projects/test-project/locations/us-central1/reasoningEngines/555',
        },
      },
    };

    const migratedAgentName =
      'projects/test-project/locations/global/collections/default_collection/engines/test-engine/assistants/default_assistant/agents/migrated-adk-777';

    const migratedAgent: Agent = {
      name: migratedAgentName,
      displayName: 'Legacy Finance ADK Agent',
      description: 'Answers finance questions',
      state: 'ENABLED',
      sharingConfig: { scope: 'PRIVATE' },
      authorizationConfig: {
        toolAuthorizations: ['projects/test-project/locations/global/authorizations/fin-oauth'],
      },
      adkAgentDefinition: legacyAdkAgent.adkAgentDefinition,
    };

    vi.mocked(core.gapiRequest)
      // 1. getAgent (source)
      .mockResolvedValueOnce(legacyAdkAgent)
      // 2. createAgent (POST .../agents)
      .mockResolvedValueOnce(migratedAgent)
      // 3. deleteResource (DELETE legacy agent)
      .mockResolvedValueOnce({})
      // 4. getAgent (final)
      .mockResolvedValueOnce(migratedAgent);

    const result = await migrateLegacyAgentAuthorizations(legacyAdkAgent, mockConfig, {
      sharingScope: 'PRIVATE',
      deleteLegacyAgent: true,
    });

    expect(result.inPlace).toBe(false);
    expect(result.deletedLegacyAgent).toBe(true);
    expect(result.agent.name).toBe(migratedAgentName);
    expect(result.agent.authorizationConfig?.toolAuthorizations).toEqual([
      'projects/test-project/locations/global/authorizations/fin-oauth',
    ]);
    expect(result.agent.authorizations).toBeUndefined();

    const createCall = vi.mocked(core.gapiRequest).mock.calls[1];
    expect(createCall[1]).toBe('POST');
    expect(createCall[4]).toEqual({
      displayName: 'Legacy Finance ADK Agent',
      description: 'Answers finance questions',
      sharingConfig: { scope: 'PRIVATE' },
      authorizationConfig: {
        toolAuthorizations: ['projects/test-project/locations/global/authorizations/fin-oauth'],
      },
      adkAgentDefinition: {
        toolSettings: { toolDescription: 'Finance tool' },
        provisionedReasoningEngine: {
          reasoningEngine: 'projects/test-project/locations/us-central1/reasoningEngines/555',
        },
      },
    });

    const deleteCall = vi.mocked(core.gapiRequest).mock.calls[2];
    expect(deleteCall[0]).toBe(
      `https://discoveryengine.googleapis.com/v1alpha/${privateAgentName}`,
    );
    expect(deleteCall[1]).toBe('DELETE');

    // Negative test: if createAgent fails, deleteResource is NEVER called (preventing data loss)
    vi.clearAllMocks();
    vi.mocked(core.gapiRequest)
      .mockResolvedValueOnce(legacyAdkAgent)
      .mockRejectedValueOnce(new Error('500 Internal error creating agent'));

    await expect(
      migrateLegacyAgentAuthorizations(legacyAdkAgent, mockConfig, {
        sharingScope: 'PRIVATE',
        deleteLegacyAgent: true,
      }),
    ).rejects.toThrow(/500 Internal error creating agent/i);
    expect(core.gapiRequest).toHaveBeenCalledTimes(2);
  });

  it('normalizeLowCodeAgentDefinitionForDeploy repairs blank/skeleton Low-Code drafts and formatLowCodeValidationErrors formats validation_errors', () => {
    const skeletonDraft: Agent = {
      name: privateAgentName,
      displayName: 'test publishing agent',
      description: 'Agent to help interact with enterprise data.',
      state: 'PRIVATE',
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

    expect(formatLowCodeValidationErrors(skeletonDraft)).toBe(
      'agent.low_code_agent_definition.root_agent_id: Field cannot be empty.',
    );

    const normalized = normalizeLowCodeAgentDefinitionForDeploy(skeletonDraft);
    expect(normalized.needsPatch).toBe(true);
    expect(normalized.lowCodeAgentDefinition.rootAgentId).toBe('root_agent');
    expect(normalized.lowCodeAgentDefinition.nodes).toEqual([
      {
        id: 'root_agent',
        displayName: 'test publishing agent',
        llmAgentNode: {
          instruction: 'Agent to help interact with enterprise data.',
        },
      },
    ]);
    expect(normalized.lowCodeAgentDefinition.validationErrors).toBeUndefined();
  });

  it('publishNoCodeAgentOnly auto-repairs a Low-Code draft with validationErrors via PATCH before calling :deployLowCode, and surfaces detailed errors if unresolvable graph errors persist', async () => {
    const incompleteDraft: Agent = {
      name: privateAgentName,
      displayName: 'test publishing agent',
      description: 'Agent to help interact with enterprise data.',
      state: 'PRIVATE',
      lowCodeAgentDefinition: {
        nodes: [
          {
            id: 'root_agent',
            displayName: '',
            llmAgentNode: { instruction: '' },
          },
        ],
        rootAgentId: 'root_agent',
        validationErrors: [
          {
            field: 'agent.low_code_agent_definition.nodes[0].display_name',
            message: 'Field cannot be empty.',
          },
          {
            field: 'agent.low_code_agent_definition.nodes[0].llm_agent_node.instruction',
            message: 'Field cannot be empty.',
          },
        ],
      },
    };

    const repairedDraft: Agent = {
      ...incompleteDraft,
      lowCodeAgentDefinition: {
        nodes: [
          {
            id: 'root_agent',
            displayName: 'test publishing agent',
            llmAgentNode: {
              instruction: 'Agent to help interact with enterprise data.',
            },
          },
        ],
        rootAgentId: 'root_agent',
      },
    };

    const deployedDraft: Agent = {
      ...repairedDraft,
      lowCodeAgentDefinition: {
        ...repairedDraft.lowCodeAgentDefinition,
        deployedRootAgentId: 'root_agent',
        deployedNodes: repairedDraft.lowCodeAgentDefinition?.nodes,
      },
    };

    vi.mocked(core.gapiRequest)
      // 1. getAgent (initial)
      .mockResolvedValueOnce(incompleteDraft)
      // 2. updateAgent (PATCH auto-repair)
      .mockResolvedValueOnce(repairedDraft)
      // 3. deployLowCodeAgent (:deployLowCode)
      .mockResolvedValueOnce(deployedDraft)
      // 4. getAgent (final refresh)
      .mockResolvedValueOnce(deployedDraft);

    const published = await publishNoCodeAgentOnly(privateAgentName, mockConfig);

    expect(published.lowCodeAgentDefinition?.deployedRootAgentId).toBe('root_agent');
    expect(core.gapiRequest).toHaveBeenCalledTimes(4);
    const patchCall = vi.mocked(core.gapiRequest).mock.calls[1];
    expect(patchCall[1]).toBe('PATCH');
    expect(String(patchCall[0])).toContain('updateMask=low_code_agent_definition');
    expect(patchCall[4]).toEqual({
      lowCodeAgentDefinition: {
        rootAgentId: 'root_agent',
        nodes: [
          {
            id: 'root_agent',
            displayName: 'test publishing agent',
            llmAgentNode: {
              instruction: 'Agent to help interact with enterprise data.',
            },
          },
        ],
      },
    });
    expect(vi.mocked(core.gapiRequest).mock.calls[2][0]).toBe(
      `https://discoveryengine.googleapis.com/v1alpha/${privateAgentName}:deployLowCode`,
    );

    // Negative / adversarial test: if a structural graph error (e.g. disconnected sub-agent node) persists
    // after PATCH, publishNoCodeAgentOnly surfaces the exact validationErrors field + message
    vi.clearAllMocks();
    const brokenGraphDraft: Agent = {
      ...incompleteDraft,
      lowCodeAgentDefinition: {
        nodes: [
          {
            id: 'root_agent',
            displayName: 'Main',
            llmAgentNode: { instruction: 'Help' },
          },
          {
            id: 'orphan_node',
            displayName: 'Orphan',
            llmAgentNode: { instruction: 'Orphan task' },
          },
        ],
        rootAgentId: 'root_agent',
        validationErrors: [
          {
            field: 'agent.low_code_agent_definition.nodes[1]',
            message: "Agent node with ID 'orphan_node' is disconnected and not reachable from the root agent.",
          },
        ],
      },
    };

    vi.mocked(core.gapiRequest)
      .mockResolvedValueOnce(brokenGraphDraft)
      .mockResolvedValueOnce(brokenGraphDraft)
      .mockRejectedValueOnce(new Error('Agent has validation errors.'));

    await expect(publishNoCodeAgentOnly(privateAgentName, mockConfig)).rejects.toThrow(
      /Agent has validation errors \(agent\.low_code_agent_definition\.nodes\[1\]: Agent node with ID 'orphan_node' is disconnected/i,
    );
  });

  it('bulkEditSharePublishAgents executes bulk metadata edit, deploy/publish, sharingScope, IAM bindings, and lifecycle transition with gapiRequest verification', async () => {
    const lowCodeAgent: Agent = {
      name: 'projects/test-project/locations/global/collections/default_collection/engines/test-engine/assistants/default_assistant/agents/lc-1',
      displayName: 'Sales Low-Code Bot',
      description: 'Drafts sales emails.',
      state: 'DISABLED',
      sharingConfig: { scope: 'RESTRICTED' },
      lowCodeAgentDefinition: {
        rootAgentId: 'root_1',
        nodes: [
          {
            id: 'root_1',
            displayName: 'Sales Node',
            llmAgentNode: {
              instruction: 'Draft sales emails.',
              model: 'gemini-2.5-flash',
            },
          },
        ],
      },
    };

    vi.mocked(core.gapiRequest).mockImplementation(async (url: string, method?: string, _proj?: string, _params?: unknown, body?: unknown) => {
      if (url.endsWith(':getIamPolicy')) {
        return { bindings: [] };
      }
      if (url.endsWith(':setIamPolicy')) {
        return (body as { policy?: unknown })?.policy || { bindings: [] };
      }
      if (url.endsWith(':deployLowCode')) {
        return {};
      }
      if (url.endsWith(':enableAgent')) {
        return { ...lowCodeAgent, state: 'ENABLED' };
      }
      if (method === 'PATCH') {
        return {
          ...lowCodeAgent,
          ...(body as Partial<Agent>),
        };
      }
      return lowCodeAgent;
    });

    const res = await bulkEditSharePublishAgents(
      [lowCodeAgent],
      {
        publishDrafts: true,
        lifecycleAction: 'ENABLE',
        sharingScope: 'ALL_USERS',
        sharedPrincipals: ['alice@example.com', 'group:sales@example.com'],
        sharedPrincipalMode: 'APPEND',
        descriptionMode: 'PREFIX',
        descriptionText: '[Enterprise]',
        observabilityEnabled: 'ENABLE',
        lowCodeModel: 'gemini-3.8-flash',
      },
      mockConfig,
    );

    expect(res.total).toBe(1);
    expect(res.updated).toBe(1);
    expect(res.failed).toBe(0);
    expect(res.outcomes[0].status).toBe('updated');
    expect(res.outcomes[0].actionsApplied).toEqual(
      expect.arrayContaining([
        'Updated description (prefix)',
        'Updated observability (enabled=true, sensitiveLogging=false)',
        'Set Low-Code LLM model to gemini-3.8-flash',
        'Deployed Low-Code draft (:deployLowCode)',
        'Set sharing scope to ALL_USERS',
        'Granted roles/discoveryengine.agentUser (2 principals)',
        'Enabled agent (:enableAgent)',
      ]),
    );

    // Negative / adversarial check: malformed IAM principal throws before any RPC is made
    vi.clearAllMocks();
    await expect(
      bulkEditSharePublishAgents(
        [lowCodeAgent],
        {
          sharingScope: 'RESTRICTED',
          sharedPrincipals: ['bad_principal_without_domain'],
        },
        mockConfig,
      ),
    ).rejects.toThrow(/Invalid IAM principal/i);
    expect(core.gapiRequest).not.toHaveBeenCalled();
  });

  it('parseAgentOwnerRemapCsv and parseAgentBulkFieldsCsv match agents by ID, resource name, or display name and reject invalid owner principals', () => {
    const agentA: Agent = {
      name: 'projects/test-project/locations/global/collections/default_collection/engines/test-engine/assistants/default_assistant/agents/agent-alpha',
      displayName: 'Alpha Support Agent',
      description: 'Original Alpha description',
      state: 'ENABLED',
      lowCodeAgentDefinition: {
        ownerName: 'old-alpha@example.com',
        rootAgentId: 'r1',
        nodes: [{ id: 'r1', displayName: 'Root', llmAgentNode: { instruction: 'Help', model: 'gemini-2.5-flash' } }],
      },
    };
    const agentB: Agent = {
      name: 'projects/test-project/locations/global/collections/default_collection/engines/test-engine/assistants/default_assistant/agents/agent-beta',
      displayName: 'Beta Analytics Bot',
      description: 'Original Beta description',
      state: 'ENABLED',
    };

    expect(extractAgentCurrentModelHint(agentA)).toBe('gemini-2.5-flash');
    expect(extractAgentCurrentModelHint(agentB)).toBe('');

    // Generate template and verify headers
    const ownerTemplate = generateAgentOwnerRemapTemplateCsv([agentA, agentB]);
    expect(ownerTemplate).toContain('agent_id,display_name,current_owner,new_owner');
    expect(ownerTemplate).toContain('agent-alpha,Alpha Support Agent,old-alpha@example.com,old-alpha@example.com');

    // Parse 2-column & 4-column owner CSV with an unmatched agent and an invalid group: owner
    const csvInput = [
      'agent_id,new_owner',
      'agent-alpha,alice-new@example.com',
      '"Beta Analytics Bot",principal://iam.googleapis.com/locations/global/workforcePools/pool-1/subject/bob-subject',
      'nonexistent-agent,nobody@example.com',
      'agent-alpha,group:groups-cannot-own-agents@example.com',
    ].join('\n');

    const parsedOwners = parseAgentOwnerRemapCsv(csvInput, [agentA, agentB]);
    expect(parsedOwners.matchedAgentNames).toHaveLength(2);
    expect(parsedOwners.matchedMap[agentA.name]).toBe('user:alice-new@example.com');
    expect(parsedOwners.matchedMap[agentB.name]).toBe(
      'principal://iam.googleapis.com/locations/global/workforcePools/pool-1/subject/bob-subject',
    );
    expect(parsedOwners.unmatchedRows).toHaveLength(1);
    expect(parsedOwners.unmatchedRows[0]).toContain('nonexistent-agent');
    expect(parsedOwners.validationErrors).toHaveLength(1);
    expect(parsedOwners.validationErrors[0]).toMatch(/Row 5.*Agent ownership can only be transferred to a single user identity/i);

    // Multi-field CSV template and parser
    const bulkTemplate = generateAgentBulkFieldsTemplateCsv([agentA], 'all');
    expect(bulkTemplate).toContain(
      'agent_id,display_name,current_owner,new_owner,new_description,new_display_name,new_model',
    );

    const multiCsv = [
      'agent_id,new_owner,new_display_name,new_description,new_model',
      'agent-alpha,lead-eng@example.com,"Alpha Concierge v2","Updated description from CSV",gemini-3.8-pro',
      'unknown-id,lead@example.com,"Ghost","Desc",gemini-2.5-pro',
    ].join('\n');

    const parsedMulti = parseAgentBulkFieldsCsv(multiCsv, [agentA, agentB]);
    expect(parsedMulti.matchedAgentNames).toEqual([agentA.name]);
    expect(parsedMulti.ownerRemapByAgent[agentA.name]).toBe('user:lead-eng@example.com');
    expect(parsedMulti.displayNameRemapByAgent[agentA.name]).toBe('Alpha Concierge v2');
    expect(parsedMulti.descriptionRemapByAgent[agentA.name]).toBe('Updated description from CSV');
    expect(parsedMulti.lowCodeModelRemapByAgent[agentA.name]).toBe('gemini-3.8-pro');
    expect(parsedMulti.unmatchedRows).toHaveLength(1);
    expect(parsedMulti.unmatchedRows[0]).toContain('unknown-id');
  });

  it('bulkEditSharePublishAgents executes per-agent ownerRemapByAgent, displayNameRemapByAgent, descriptionRemapByAgent, and lowCodeModelRemapByAgent', async () => {
    const lowCodeAgent: Agent = {
      name: 'projects/test-project/locations/global/collections/default_collection/engines/test-engine/assistants/default_assistant/agents/lc-remap-1',
      displayName: 'Original Bot Name',
      description: 'Original Bot Description',
      state: 'ENABLED',
      lowCodeAgentDefinition: {
        rootAgentId: 'root_1',
        nodes: [
          {
            id: 'root_1',
            displayName: 'Root',
            llmAgentNode: {
              instruction: 'Assist users.',
              model: 'gemini-2.5-flash',
            },
          },
        ],
      },
    };

    vi.mocked(core.gapiRequest).mockImplementation(async (url: string, method?: string, _proj?: string, _params?: unknown, body?: unknown) => {
      if (url.endsWith(':transferAgentOwner')) {
        return { name: lowCodeAgent.name };
      }
      if (url.endsWith(':deployLowCode')) {
        return {};
      }
      if (method === 'PATCH') {
        return {
          ...lowCodeAgent,
          ...(body as Partial<Agent>),
        };
      }
      return lowCodeAgent;
    });

    const result = await bulkEditSharePublishAgents(
      [lowCodeAgent],
      {
        ownerRemapByAgent: {
          [lowCodeAgent.name]: 'new-owner@example.com',
        },
        previousOwnerDisposition: 'REMOVE',
        displayNameRemapByAgent: {
          [lowCodeAgent.name]: 'Remapped Bot Name',
        },
        descriptionRemapByAgent: {
          [lowCodeAgent.name]: 'Remapped Bot Description',
        },
        lowCodeModelRemapByAgent: {
          [lowCodeAgent.name]: 'gemini-3.8-pro',
        },
      },
      mockConfig,
    );

    expect(result.updated).toBe(1);
    expect(result.failed).toBe(0);
    expect(result.outcomes[0].actionsApplied).toEqual(
      expect.arrayContaining([
        'Updated display name to "Remapped Bot Name"',
        'Updated description (per-agent override)',
        'Set Low-Code LLM model to gemini-3.8-pro',
        'Transferred ownership to user:new-owner@example.com (:transferAgentOwner)',
      ]),
    );

    // Verify :transferAgentOwner was called with normalized user: principal and REMOVE
    const transferCall = vi
      .mocked(core.gapiRequest)
      .mock.calls.find(([url]) => String(url).endsWith(':transferAgentOwner'));
    expect(transferCall).toBeDefined();
    expect(transferCall?.[4]).toEqual({
      targetPrincipal: {
        principal: 'user:new-owner@example.com',
      },
      previousOwnerDisposition: 'REMOVE',
    });

    // Negative / adversarial test: invalid per-agent owner in ownerRemapByAgent throws before any RPC
    vi.clearAllMocks();
    await expect(
      bulkEditSharePublishAgents(
        [lowCodeAgent],
        {
          ownerRemapByAgent: {
            [lowCodeAgent.name]: 'group:invalid-group-owner@example.com',
          },
        },
        mockConfig,
      ),
    ).rejects.toThrow(/Agent ownership can only be transferred to a single user identity/i);
    expect(core.gapiRequest).not.toHaveBeenCalled();
  });
});

describe('agents API - Skill Pre-install (default_agent_user_data)', () => {
  const mockConfig: Config = {
    projectId: 'test-project',
    appLocation: 'global',
    collectionId: 'default_collection',
    appId: 'test-engine',
    assistantId: 'default_assistant',
  };

  const skillAgent: Agent = {
    name: 'projects/test-project/locations/global/collections/default_collection/engines/test-engine/assistants/default_assistant/agents/fin-skill',
    displayName: 'Finance Helper',
    state: 'ENABLED',
    sharingConfig: { scope: 'ALL_USERS' },
    skillAgentDefinition: {
      instruction: '# Finance Rules',
    },
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('setSkillDefaultInstallForAllUsers sends PATCH with updateMask=default_agent_user_data and installed: true, disabled: false', async () => {
    vi.mocked(core.gapiRequest).mockResolvedValueOnce({
      ...skillAgent,
      defaultAgentUserData: { installed: true, disabled: false },
    });

    const updated = await setSkillDefaultInstallForAllUsers(skillAgent, true, mockConfig);

    expect(core.gapiRequest).toHaveBeenCalledTimes(1);
    const [url, method, projectId, , payload] = vi.mocked(core.gapiRequest).mock.calls[0];
    expect(method).toBe('PATCH');
    expect(projectId).toBe('test-project');
    expect(String(url)).toContain('updateMask=default_agent_user_data');
    expect(payload).toEqual({
      defaultAgentUserData: { installed: true, disabled: false },
    });
    expect(updated.defaultAgentUserData).toEqual({ installed: true, disabled: false });
  });

  it('setSkillDefaultInstallForAllUsers(false) preserves default_agent_user_data in updateMask while omitting field from body to clear defaults', async () => {
    vi.mocked(core.gapiRequest).mockResolvedValueOnce({
      ...skillAgent,
      defaultAgentUserData: undefined,
    });

    await setSkillDefaultInstallForAllUsers(skillAgent, false, mockConfig);

    expect(core.gapiRequest).toHaveBeenCalledTimes(1);
    const [url, method, , , payload] = vi.mocked(core.gapiRequest).mock.calls[0];
    expect(method).toBe('PATCH');
    expect(String(url)).toContain('updateMask=default_agent_user_data');
    expect(payload).toEqual({});
  });

  it('setSkillDefaultInstallForAllUsers rejects missing agent resource name before issuing RPC (negative test)', async () => {
    await expect(
      setSkillDefaultInstallForAllUsers({} as Agent, true, mockConfig),
    ).rejects.toThrow(/missing agent resource name/i);
    expect(core.gapiRequest).not.toHaveBeenCalled();
  });

  it('createSkillAgent strips defaultAgentUserData during CreateAgent and applies it via UpdateAgent after promotion', async () => {
    vi.mocked(core.gapiRequest).mockImplementation(async (url, method, _projectId, _extra, body) => {
      const urlStr = String(url);
      if (method === 'POST' && urlStr.includes('/agents?')) {
        expect((body as Record<string, unknown>).defaultAgentUserData).toBeUndefined();
        return { ...skillAgent, sharingConfig: { scope: 'RESTRICTED' } };
      }
      if (method === 'GET' && urlStr.endsWith('/engines/test-engine')) {
        return {
          name: 'projects/test-project/locations/global/collections/default_collection/engines/test-engine',
          features: {
            skills: 'FEATURE_STATE_ON',
            'skill-sharing': 'FEATURE_STATE_ON',
            'skill-sharing-without-admin-approval': 'FEATURE_STATE_ON',
          },
        };
      }
      if (method === 'GET' && urlStr.endsWith('/agents/fin-skill')) {
        return { ...skillAgent, state: 'ENABLED' };
      }
      if (method === 'PATCH' && urlStr.includes('updateMask=sharing_config')) {
        return { ...skillAgent, sharingConfig: { scope: 'ALL_USERS' } };
      }
      if (method === 'PATCH' && urlStr.includes('updateMask=default_agent_user_data')) {
        return {
          ...skillAgent,
          defaultAgentUserData: { installed: true, disabled: false },
        };
      }
      throw new Error(`Unexpected gapiRequest call: ${method} ${urlStr}`);
    });

    const result = await createSkillAgent(
      {
        displayName: 'Finance Helper',
        state: 'ENABLED',
        defaultAgentUserData: { installed: true, disabled: false },
        skillAgentDefinition: { instruction: '# Finance Rules' },
      },
      mockConfig,
      'fin-skill',
      true,
      true,
    );

    expect(result.defaultAgentUserData).toEqual({ installed: true, disabled: false });
    const patchCalls = vi
      .mocked(core.gapiRequest)
      .mock.calls.filter(([, m]) => m === 'PATCH')
      .map(([u]) => String(u));
    expect(patchCalls.some((u) => u.includes('updateMask=sharing_config'))).toBe(true);
    expect(patchCalls.some((u) => u.includes('updateMask=default_agent_user_data'))).toBe(true);
  });

  it('createSkillAgent surfaces promotionWarning when pre-install PATCH fails after promotion (negative test)', async () => {
    vi.mocked(core.gapiRequest).mockImplementation(async (url, method) => {
      const urlStr = String(url);
      if (method === 'POST' && urlStr.includes('/agents?')) {
        return { ...skillAgent };
      }
      if (method === 'GET' && urlStr.endsWith('/engines/test-engine')) {
        return {
          name: 'projects/test-project/locations/global/collections/default_collection/engines/test-engine',
          features: {
            skills: 'FEATURE_STATE_ON',
            'skill-sharing': 'FEATURE_STATE_ON',
            'skill-sharing-without-admin-approval': 'FEATURE_STATE_ON',
          },
        };
      }
      if (method === 'GET' && urlStr.endsWith('/agents/fin-skill')) {
        return { ...skillAgent, state: 'ENABLED' };
      }
      if (method === 'PATCH' && urlStr.includes('updateMask=sharing_config')) {
        return { ...skillAgent, sharingConfig: { scope: 'ALL_USERS' } };
      }
      if (method === 'PATCH' && urlStr.includes('updateMask=default_agent_user_data')) {
        throw new Error('403 PERMISSION_DENIED on UpdateAgent');
      }
      throw new Error(`Unexpected gapiRequest call: ${method} ${urlStr}`);
    });

    const result = await createSkillAgent(
      {
        displayName: 'Finance Helper',
        state: 'ENABLED',
        skillAgentDefinition: { instruction: '# Finance Rules' },
      },
      mockConfig,
      'fin-skill',
      true,
      true,
    );

    expect((result as Agent & { promotionWarning?: string }).promotionWarning).toMatch(
      /pre-install failed:.*403 PERMISSION_DENIED/i,
    );
  });
});

describe('Workflow execution consent & Entra ID ownership transfer handling', () => {
  const euEntraConfig: Config = {
    projectId: 'eu-project',
    appLocation: 'eu',
    collectionId: 'default_collection',
    appId: 'EntraID-Test',
    assistantId: 'default_assistant',
  };

  const privateWorkflowAgentName =
    'projects/eu-project/locations/eu/collections/default_collection/engines/EntraID-Test/assistants/default_assistant/agents/wf-scheduled-1';

  const consentRpcError = new Error(
    'Agent execution consent not granted. Please grant consent to allow the agent to run on your behalf. ([ORIGINAL ERROR] generic::permission_denied: Agent execution consent not granted. Please grant consent to allow the agent to run on your behalf.)',
  );

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('detects Agent execution consent errors and distinguishes unrelated 403 errors', () => {
    expect(isAgentExecutionConsentError(consentRpcError)).toBe(true);
    expect(
      isAgentExecutionConsentError(
        new Error('403 PermissionDenied: Caller does not own this agent'),
      ),
    ).toBe(false);
    expect(isAgentExecutionConsentError(null)).toBe(false);
  });

  it('detects workflow nodes that require _agent_execution_grant_ credentials', () => {
    expect(
      hasWorkflowExecutionConsentTriggers({
        name: privateWorkflowAgentName,
        displayName: 'Scheduled Bot',
        workflowAgentDefinition: {
          agentFlow: {
            nodes: [{ id: 'trig', scheduleTrigger: { cron: '0 9 * * *' } }],
          },
        },
      }),
    ).toBe(true);

    expect(
      hasWorkflowExecutionConsentTriggers({
        name: privateWorkflowAgentName,
        displayName: 'Event Bot',
        workflowAgentDefinition: {
          agentFlow: {
            nodes: [{ id: 'evt', connectorEventTrigger: { eventSubscription: 'sub-1' } }],
          },
        },
      }),
    ).toBe(true);

    expect(
      hasWorkflowExecutionConsentTriggers({
        name: privateWorkflowAgentName,
        displayName: 'Scheduled Chat Bot',
        workflowAgentDefinition: {
          agentFlow: {
            nodes: [{ id: 'chat', chatTrigger: { schedules: [{ cron: '0 * * * *' }] } }],
          },
        },
      }),
    ).toBe(true);

    expect(
      hasWorkflowExecutionConsentTriggers({
        name: privateWorkflowAgentName,
        displayName: 'Manual Chat Only Bot',
        workflowAgentDefinition: {
          agentFlow: {
            nodes: [
              { id: 'chat', chatTrigger: { schedules: [] } },
              { id: 'agent', agentNode: { model: 'gemini-2.5-flash' } },
            ],
          },
        },
      }),
    ).toBe(false);
  });

  it('formats consent error with engine, region, Entra ID 3P context, and transfer guidance', () => {
    const formatted = formatAgentExecutionConsentError(consentRpcError, {
      appLocation: 'eu',
      appId: 'EntraID-Test',
      isTransferring: true,
      targetOwnerPrincipal:
        'principal://iam.googleapis.com/locations/global/workforcePools/entra-pool/subject/user-123',
    });

    expect(formatted.message).toMatch(/EntraID-Test.*region: eu/);
    expect(formatted.message).toMatch(/_agent_execution_grant_/);
    expect(formatted.message).toMatch(/Workforce Identity \/ Entra ID/i);
    expect(formatted.message).toMatch(/:transferAgentOwner automatically disables/i);
  });

  it('publishNoCodeAgentOnly and shareAgent surface formatted consent error instead of misdiagnosing as owner != caller (negative test)', async () => {
    const scheduledSharedWorkflow: Agent = {
      name: privateWorkflowAgentName,
      displayName: 'EU Scheduled Workflow',
      state: 'PRIVATE',
      workflowAgentDefinition: {
        agentFlow: {
          nodes: [{ id: 't1', scheduleTrigger: { disabled: true } }],
        },
      },
    };

    vi.mocked(core.gapiRequest).mockImplementation(async (url, method) => {
      const urlStr = String(url);
      if (method === 'GET' && urlStr.endsWith('/agents/wf-scheduled-1')) {
        return scheduledSharedWorkflow;
      }
      if (method === 'POST' && urlStr.endsWith(':publish')) {
        throw consentRpcError;
      }
      throw new Error(`Unexpected call: ${method} ${urlStr}`);
    });

    await expect(
      publishNoCodeAgentOnly(privateWorkflowAgentName, euEntraConfig),
    ).rejects.toThrow(/_agent_execution_grant_.*EntraID-Test/);

    await expect(
      shareAgent(privateWorkflowAgentName, euEntraConfig),
    ).rejects.toThrow(/_agent_execution_grant_.*EntraID-Test/);
  });

  it('adminPublishAndShareForUser continues share & transfer to target owner when :publish hits consent error on EU EntraID app', async () => {
    const sourceWorkflow: Agent = {
      name: privateWorkflowAgentName,
      displayName: 'EU Scheduled Workflow',
      description: 'Runs scheduled sync',
      state: 'PRIVATE',
      workflowAgentDefinition: {
        agentFlow: {
          nodes: [{ id: 't1', scheduleTrigger: { cron: '0 8 * * *' } }],
        },
      },
    };
    const clonedName =
      'projects/eu-project/locations/eu/collections/default_collection/engines/EntraID-Test/assistants/default_assistant/agents/wf-cloned-1';
    const targetWifPrincipal =
      'principal://iam.googleapis.com/locations/global/workforcePools/entra-pool/subject/User-ABC';

    const callLog: Array<{ method: string; url: string; body?: unknown }> = [];

    vi.mocked(core.gapiRequest).mockImplementation(
      async (url, method, _project, _params, body) => {
        const urlStr = String(url);
        callLog.push({ method: String(method), url: urlStr, body });

        if (method === 'GET' && urlStr.endsWith('/agents/wf-scheduled-1')) {
          return sourceWorkflow;
        }
        if (method === 'POST' && urlStr.endsWith('/agents')) {
          return { ...sourceWorkflow, name: clonedName, state: 'PRIVATE' };
        }
        if (method === 'POST' && urlStr.endsWith(`${clonedName}:publish`)) {
          throw consentRpcError;
        }
        if (method === 'POST' && urlStr.endsWith(`${clonedName}:initIamPolicy`)) {
          return {};
        }
        if (method === 'POST' && urlStr.endsWith(`${clonedName}:requestAgentReview`)) {
          return { ...sourceWorkflow, name: clonedName, state: 'DISABLED' };
        }
        if (method === 'GET' && urlStr.endsWith('/agents/wf-cloned-1')) {
          const wasEnabled = callLog.some((c) => c.url.endsWith(':enableAgent'));
          return {
            ...sourceWorkflow,
            name: clonedName,
            state: wasEnabled ? 'ENABLED' : 'DISABLED',
            sharingConfig: { scope: 'RESTRICTED' },
          };
        }
        if (method === 'POST' && urlStr.endsWith(`${clonedName}:enableAgent`)) {
          return { ...sourceWorkflow, name: clonedName, state: 'ENABLED' };
        }
        if (method === 'POST' && urlStr.endsWith(`${clonedName}:transferAgentOwner`)) {
          return {};
        }
        if (method === 'DELETE' && urlStr.endsWith('/agents/wf-scheduled-1')) {
          return {};
        }
        throw new Error(`Unexpected call: ${method} ${urlStr}`);
      },
    );

    const result = await adminPublishAndShareForUser(
      sourceWorkflow,
      {
        displayName: 'EU Scheduled Workflow',
        sharingScope: 'RESTRICTED',
        keepAdminAsOwner: false,
        targetOwnerPrincipal: targetWifPrincipal,
        deleteOriginalPrivateAgent: true,
      },
      euEntraConfig,
    );

    expect(result.wasCloned).toBe(true);
    expect(result.transferredTo).toBe(targetWifPrincipal);
    expect(result.publishSkippedDueToConsent).toBe(true);
    expect(result.deletedOriginal).toBe(true);
    expect(result.warning).toMatch(/_agent_execution_grant_/);
    expect(result.warning).toMatch(/EntraID-Test/);
    expect(callLog.some((c) => c.url.endsWith(`${clonedName}:transferAgentOwner`))).toBe(true);
    // Cloned draft was NOT deleted; only original private draft was cleaned up after transfer
    expect(callLog.some((c) => c.method === 'DELETE' && c.url.endsWith('/agents/wf-cloned-1'))).toBe(false);
  });

  it('adminPublishAndShareForUser cleans up orphaned PRIVATE clone and throws actionable error when NOT transferring to another owner (negative test)', async () => {
    const sourceWorkflow: Agent = {
      name: privateWorkflowAgentName,
      displayName: 'EU Scheduled Workflow',
      description: 'Runs scheduled sync',
      state: 'PRIVATE',
      workflowAgentDefinition: {
        agentFlow: {
          nodes: [{ id: 't1', scheduleTrigger: { cron: '0 8 * * *' } }],
        },
      },
    };
    const clonedName =
      'projects/eu-project/locations/eu/collections/default_collection/engines/EntraID-Test/assistants/default_assistant/agents/wf-orphaned-1';
    const deletedUrls: string[] = [];

    vi.mocked(core.gapiRequest).mockImplementation(async (url, method) => {
      const urlStr = String(url);
      if (method === 'GET' && urlStr.endsWith('/agents/wf-scheduled-1')) {
        return sourceWorkflow;
      }
      if (method === 'POST' && urlStr.endsWith('/agents')) {
        return { ...sourceWorkflow, name: clonedName, state: 'PRIVATE' };
      }
      if (method === 'POST' && urlStr.endsWith(`${clonedName}:publish`)) {
        throw consentRpcError;
      }
      if (method === 'DELETE') {
        deletedUrls.push(urlStr);
        return {};
      }
      throw new Error(`Unexpected call: ${method} ${urlStr}`);
    });

    await expect(
      adminPublishAndShareForUser(
        sourceWorkflow,
        {
          displayName: 'EU Scheduled Workflow',
          sharingScope: 'PRIVATE',
          keepAdminAsOwner: true,
        },
        euEntraConfig,
      ),
    ).rejects.toThrow(/_agent_execution_grant_.*EntraID-Test/);

    expect(deletedUrls.some((u) => u.endsWith('/agents/wf-orphaned-1'))).toBe(true);
  });

  it('bulkEditSharePublishAgents does NOT auto-claim ownership on consent error when no target owner is set (negative regression)', async () => {
    const sharedWorkflow: Agent = {
      name: 'projects/eu-project/locations/eu/collections/default_collection/engines/EntraID-Test/assistants/default_assistant/agents/wf-shared-1',
      displayName: 'Shared EU Workflow',
      state: 'ENABLED',
      sharingConfig: { scope: 'RESTRICTED' },
      workflowAgentDefinition: {
        agentFlow: {
          nodes: [{ id: 't1', scheduleTrigger: { disabled: true } }],
        },
      },
    };
    const transferCalls: string[] = [];

    vi.mocked(core.gapiRequest).mockImplementation(async (url, method) => {
      const urlStr = String(url);
      if (method === 'GET' && urlStr.endsWith('/agents/wf-shared-1')) {
        return sharedWorkflow;
      }
      if (method === 'POST' && urlStr.endsWith(':transferAgentOwner')) {
        transferCalls.push(urlStr);
        return {};
      }
      if (method === 'POST' && urlStr.endsWith(':publish')) {
        throw consentRpcError;
      }
      throw new Error(`Unexpected call: ${method} ${urlStr}`);
    });

    const bulkRes = await bulkEditSharePublishAgents(
      [sharedWorkflow],
      {
        publishDrafts: true,
        autoClaimOwnershipOn403: true,
      },
      euEntraConfig,
    );

    expect(transferCalls).toHaveLength(0);
    expect(bulkRes.failed).toBe(1);
    expect(bulkRes.outcomes[0].status).toBe('failed');
    expect(bulkRes.outcomes[0].error).toMatch(/_agent_execution_grant_.*EntraID-Test/);
  });

  it('bulkEditSharePublishAgents skips failed :publish with warning and completes :transferAgentOwner when transferring to an Entra ID WIF owner', async () => {
    const sharedWorkflow: Agent = {
      name: 'projects/eu-project/locations/eu/collections/default_collection/engines/EntraID-Test/assistants/default_assistant/agents/wf-shared-2',
      displayName: 'Shared EU Workflow 2',
      state: 'ENABLED',
      sharingConfig: { scope: 'RESTRICTED' },
      workflowAgentDefinition: {
        agentFlow: {
          nodes: [{ id: 't1', scheduleTrigger: { cron: '0 9 * * *' } }],
        },
      },
    };
    const targetWif =
      'principal://iam.googleapis.com/locations/global/workforcePools/entra-pool/subject/Entra-Owner-1';
    const transferPayloads: unknown[] = [];

    vi.mocked(core.gapiRequest).mockImplementation(
      async (url, method, _project, _params, body) => {
        const urlStr = String(url);
        if (method === 'GET' && urlStr.endsWith('/agents/wf-shared-2')) {
          return sharedWorkflow;
        }
        if (method === 'POST' && urlStr.endsWith(':publish')) {
          throw consentRpcError;
        }
        if (method === 'POST' && urlStr.endsWith(':transferAgentOwner')) {
          transferPayloads.push(body);
          return {};
        }
        throw new Error(`Unexpected call: ${method} ${urlStr}`);
      },
    );

    const bulkRes = await bulkEditSharePublishAgents(
      [sharedWorkflow],
      {
        publishDrafts: true,
        sharingScope: 'UNCHANGED',
        ownerRemapByAgent: {
          [sharedWorkflow.name]: targetWif,
        },
      },
      euEntraConfig,
    );

    expect(bulkRes.failed).toBe(0);
    expect(bulkRes.updated).toBe(1);
    expect(transferPayloads).toEqual([
      {
        targetPrincipal: { principal: targetWif },
        previousOwnerDisposition: 'KEEP_AS_AGENT_USER',
      },
    ]);
    expect(bulkRes.outcomes[0].warning).toMatch(/Skipped :publish.*Agent execution consent not granted/i);
  });
});

describe('agents API - Suspend/Reject Governance & AgentIamProposal Queue', () => {
  const mockConfig: Config = {
    projectId: 'test-project',
    appLocation: 'global',
    collectionId: 'default_collection',
    appId: 'test-engine',
    assistantId: 'default_assistant',
  };

  const fullAgentName =
    'projects/test-project/locations/global/collections/default_collection/engines/test-engine/assistants/default_assistant/agents/gov-agent-1';

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('suspendAgent and rejectAgent validate non-empty reasons and POST to :suspendAgent / :rejectAgent', async () => {
    await expect(suspendAgent('gov-agent-1', '   ', mockConfig)).rejects.toThrow(
      /Suspension reason is required/i,
    );
    await expect(rejectAgent('gov-agent-1', '', mockConfig)).rejects.toThrow(
      /Rejection reason is required/i,
    );
    await expect(suspendAgent('', 'Valid reason', mockConfig)).rejects.toThrow(
      /Agent resource name is required/i,
    );
    expect(core.gapiRequest).not.toHaveBeenCalled();

    vi.mocked(core.gapiRequest).mockResolvedValueOnce({
      name: fullAgentName,
      state: 'SUSPENDED',
      suspensionReason: 'Unapproved external webhook detected',
    });

    const suspended = await suspendAgent(
      'gov-agent-1',
      '  Unapproved external webhook detected  ',
      mockConfig,
    );
    expect(suspended.state).toBe('SUSPENDED');
    expect(core.gapiRequest).toHaveBeenCalledWith(
      `https://discoveryengine.googleapis.com/v1alpha/${fullAgentName}:suspendAgent`,
      'POST',
      'test-project',
      undefined,
      {
        name: fullAgentName,
        suspensionReason: 'Unapproved external webhook detected',
      },
    );

    vi.mocked(core.gapiRequest).mockResolvedValueOnce({
      name: fullAgentName,
      state: 'PRIVATE',
      rejectionReason: 'Missing PII review sign-off',
    });

    const rejected = await rejectAgent(
      fullAgentName,
      'Missing PII review sign-off',
      mockConfig,
    );
    expect((rejected as Agent & { rejectionReason?: string }).rejectionReason).toBe(
      'Missing PII review sign-off',
    );
    expect(core.gapiRequest).toHaveBeenLastCalledWith(
      `https://discoveryengine.googleapis.com/v1alpha/${fullAgentName}:rejectAgent`,
      'POST',
      'test-project',
      undefined,
      {
        name: fullAgentName,
        rejectionReason: 'Missing PII review sign-off',
      },
    );

    // Negative check: rejectAgent must propagate backend 403 error without swallowing into withdrawAgent
    vi.mocked(core.gapiRequest).mockRejectedValueOnce(
      new Error('403 PERMISSION_DENIED: Caller lacks discoveryengine.agents.reject'),
    );
    await expect(rejectAgent(fullAgentName, 'Denied', mockConfig)).rejects.toThrow(
      /403 PERMISSION_DENIED/,
    );
  });

  it('lists, approves, and rejects AgentIamProposal resources and rejects malformed inputs', async () => {
    const proposal1 = `${fullAgentName}/iamProposals/prop-1`;
    const proposal2 = `${fullAgentName}/iamProposals/prop-2`;

    // Negative / hostile input validation
    await expect(listAgentIamProposals('   ', mockConfig)).rejects.toThrow(
      /Valid agent resource name is required/i,
    );
    await expect(approveAgentIamProposal('projects/test-project/bad-path', mockConfig)).rejects.toThrow(
      /Invalid AgentIamProposal resource name/i,
    );
    await expect(rejectAgentIamProposal(proposal1, '   ', mockConfig)).rejects.toThrow(
      /Rejection reason is required/i,
    );
    expect(core.gapiRequest).not.toHaveBeenCalled();

    // Paginated listAgentIamProposals
    vi.mocked(core.gapiRequest)
      .mockResolvedValueOnce({
        iamProposals: [{ name: proposal1, state: 'PENDING' }],
        nextPageToken: 'next-prop-token',
      })
      .mockResolvedValueOnce({
        iamProposals: [{ name: proposal2, state: 'APPROVED' }],
      });

    const listed = await listAgentIamProposals('gov-agent-1', mockConfig);
    expect(listed).toHaveLength(2);
    expect(listed.map((p) => p.name)).toEqual([proposal1, proposal2]);
    expect(vi.mocked(core.gapiRequest).mock.calls[0][0]).toBe(
      `https://discoveryengine.googleapis.com/v1alpha/${fullAgentName}/iamProposals`,
    );
    expect(vi.mocked(core.gapiRequest).mock.calls[1][0]).toBe(
      `https://discoveryengine.googleapis.com/v1alpha/${fullAgentName}/iamProposals?pageToken=next-prop-token`,
    );

    // Approve proposal
    vi.mocked(core.gapiRequest).mockResolvedValueOnce({
      name: proposal1,
      state: 'APPROVED',
    });
    const approved = await approveAgentIamProposal(proposal1, mockConfig);
    expect((approved as { state?: string }).state).toBe('APPROVED');
    expect(core.gapiRequest).toHaveBeenLastCalledWith(
      `https://discoveryengine.googleapis.com/v1alpha/${proposal1}:approve`,
      'POST',
      'test-project',
      undefined,
      {},
    );

    // Reject proposal with reason
    vi.mocked(core.gapiRequest).mockResolvedValueOnce({
      name: proposal1,
      state: 'REJECTED',
      rejectionReason: 'Group exceeds restricted scope policy',
    });
    const rejected = await rejectAgentIamProposal(
      proposal1,
      'Group exceeds restricted scope policy',
      mockConfig,
    );
    expect((rejected as { state?: string }).state).toBe('REJECTED');
    expect(core.gapiRequest).toHaveBeenLastCalledWith(
      `https://discoveryengine.googleapis.com/v1alpha/${proposal1}:reject`,
      'POST',
      'test-project',
      undefined,
      { rejectionReason: 'Group exceeds restricted scope policy' },
    );
  });
});






