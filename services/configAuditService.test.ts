import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  runConfigAudit,
  generateAuditMarkdown,
  exportProjectTerraformSnapshot,
  promoteAgentsToTarget,
} from './configAuditService';
import * as api from './apiService';
import { Config, AppEngine, Assistant } from '../types';

vi.mock('./apiService', () => ({
  getEngine: vi.fn(),
  getAssistant: vi.fn(),
  listResources: vi.fn(),
  listRegistrySkills: vi.fn(),
  listAuthorizations: vi.fn(),
  listLicenseConfigsUsageStats: vi.fn(),
  createAgent: vi.fn(),
  updateAgent: vi.fn(),
}));

describe('configAuditService', () => {
  const sourceConfig: Config = {
    projectId: 'source-project-100',
    appLocation: 'global',
    collectionId: 'default_collection',
    appId: 'default_engine',
    assistantId: 'default_assistant',
  };

  const targetConfig: Config = {
    projectId: 'target-project-200',
    appLocation: 'global',
    collectionId: 'default_collection',
    appId: 'default_engine',
    assistantId: 'default_assistant',
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('audits matching engines and datastores cleanly', async () => {
    vi.mocked(api.getEngine).mockImplementation(async (appId, cfg) => {
      return {
        name: `projects/${cfg.projectId}/locations/${cfg.appLocation}/collections/default_collection/engines/${appId}`,
        displayName: 'Test Engine',
        solutionType: 'SOLUTION_TYPE_SEARCH_AND_ASSISTANT',
        searchEngineConfig: { searchTier: 'ENTERPRISE' },
      } as unknown as AppEngine;
    });

    vi.mocked(api.listResources).mockImplementation(async (type, cfg) => {
      if (type === 'dataStores') {
        return {
          dataStores: [
            { name: `projects/${cfg.projectId}/locations/global/collections/default_collection/dataStores/ds-kb-1`, displayName: 'Knowledge Base' }
          ]
        };
      }
      return {};
    });

    vi.mocked(api.listRegistrySkills).mockResolvedValue([]);
    vi.mocked(api.listAuthorizations).mockResolvedValue({ authorizations: [] });
    vi.mocked(api.listLicenseConfigsUsageStats).mockResolvedValue({ licenseConfigUsageStats: [] } as unknown as { licenseConfigUsageStats: [] });

    const progressSteps: string[] = [];
    const summary = await runConfigAudit(sourceConfig, targetConfig, (step) => {
      progressSteps.push(step);
    });

    expect(summary).toBeDefined();
    expect(summary.sourceProject).toBe('source-project-100');
    expect(summary.targetProject).toBe('target-project-200');
    expect(summary.overallScore).toBe(100);
    expect(summary.missingCount).toBe(0);
    expect(progressSteps.length).toBeGreaterThan(0);

    const dsItem = summary.items.find(i => i.name === 'DataStore: Knowledge Base');
    expect(dsItem).toBeDefined();
    expect(dsItem?.status).toBe('MATCH');

    const md = generateAuditMarkdown(summary);
    expect(md).toContain('READY FOR CUTOVER');
    expect(md).toContain('source-project-100');
    expect(md).toContain('target-project-200');
  });

  it('detects missing target DataStores and computes readiness score reduction', async () => {
    vi.mocked(api.getEngine).mockResolvedValue({
      name: 'projects/source-project-100/locations/global/collections/default_collection/engines/default_engine',
      displayName: 'Test Engine',
      solutionType: 'SOLUTION_TYPE_SEARCH_AND_ASSISTANT',
    } as unknown as AppEngine);

    vi.mocked(api.listResources).mockImplementation(async (type, cfg) => {
      if (type === 'dataStores') {
        if (cfg.projectId === 'source-project-100') {
          return {
            dataStores: [
              { name: 'projects/src/locations/global/collections/default_collection/dataStores/missing-ds', displayName: 'Missing Docs' }
            ]
          };
        } else {
          return { dataStores: [] };
        }
      }
      return {};
    });

    vi.mocked(api.listRegistrySkills).mockResolvedValue([]);
    vi.mocked(api.listAuthorizations).mockResolvedValue({ authorizations: [] });
    vi.mocked(api.listLicenseConfigsUsageStats).mockResolvedValue({ licenseConfigUsageStats: [] } as unknown as { licenseConfigUsageStats: [] });

    const summary = await runConfigAudit(sourceConfig, targetConfig);

    expect(summary.missingCount).toBe(1);
    expect(summary.overallScore).toBeLessThan(100);

    const missingItem = summary.items.find(i => i.id === 'ds-missing-ds');
    expect(missingItem).toBeDefined();
    expect(missingItem?.status).toBe('MISSING_IN_TARGET');
    expect(missingItem?.severity).toBe('ERROR');

    const md = generateAuditMarkdown(summary);
    expect(md).toContain('MISSING IN TARGET');
    expect(md).toContain('Missing Docs');
  });

  it('does not report success when zero meaningful checks could be executed', async () => {
    vi.mocked(api.getEngine).mockResolvedValue(null as unknown as AppEngine);
    vi.mocked(api.listResources).mockResolvedValue({ dataStores: [] });
    vi.mocked(api.listRegistrySkills).mockRejectedValue(new Error('Auth error'));
    vi.mocked(api.listAuthorizations).mockRejectedValue(new Error('Auth error'));
    vi.mocked(api.listLicenseConfigsUsageStats).mockRejectedValue(new Error('Auth error'));

    const summary = await runConfigAudit(sourceConfig, targetConfig);

    expect(summary.overallScore).toBeNull();
    expect(summary.unknownCount).toBeGreaterThan(0);
    

    const md = generateAuditMarkdown(summary);
    expect(md).toContain('UNABLE TO ASSESS');
    expect(md).not.toContain('All configuration checks passed');
  });

  it('does not treat commonConfig.companyName starting with C as a Google Workspace Customer ID', async () => {
    vi.mocked(api.getEngine).mockImplementation(async (appId, cfg) => ({
      name: `projects/${cfg.projectId}/locations/global/collections/default_collection/engines/${appId}`,
      displayName: 'Test Engine',
      solutionType: 'SOLUTION_TYPE_SEARCH_AND_ASSISTANT',
      commonConfig: { companyName: 'CloudCorp1' },
    } as unknown as AppEngine));
    vi.mocked(api.listResources).mockResolvedValue({ dataStores: [] });
    vi.mocked(api.listRegistrySkills).mockResolvedValue([]);
    vi.mocked(api.listAuthorizations).mockResolvedValue({ authorizations: [] });
    vi.mocked(api.listLicenseConfigsUsageStats).mockResolvedValue({ licenseConfigUsageStats: [] } as unknown as { licenseConfigUsageStats: [] });

    const summary = await runConfigAudit(sourceConfig, targetConfig);
    const idpItem = summary.items.find(i => i.id === 'engine-idp-mode');
    const cidItem = summary.items.find(i => i.id === 'engine-widget-cid');
    expect(idpItem).toBeDefined();
    expect(idpItem?.sourceValue).toBe('Google Workspace / Cloud Identity');
    expect(cidItem).toBeUndefined();
  });

  it('does not report false MISSING_IN_TARGET DataStores when target listResources fails with 403', async () => {
    vi.mocked(api.getEngine).mockResolvedValue({
      name: 'projects/src/locations/global/collections/default_collection/engines/default_engine',
      displayName: 'Test Engine',
      solutionType: 'SOLUTION_TYPE_SEARCH_AND_ASSISTANT',
    } as unknown as AppEngine);

    vi.mocked(api.listResources).mockImplementation(async (type, cfg) => {
      if (type === 'dataStores') {
        if (cfg.projectId === 'source-project-100') {
          return {
            dataStores: [
              { name: 'projects/src/locations/global/collections/default_collection/dataStores/ds-1', displayName: 'Prod KB' }
            ]
          };
        }
        throw new Error('403 PERMISSION_DENIED');
      }
      return {};
    });
    vi.mocked(api.listRegistrySkills).mockResolvedValue([]);
    vi.mocked(api.listAuthorizations).mockResolvedValue({ authorizations: [] });
    vi.mocked(api.listLicenseConfigsUsageStats).mockResolvedValue({ licenseConfigUsageStats: [] } as unknown as { licenseConfigUsageStats: [] });

    const summary = await runConfigAudit(sourceConfig, targetConfig);
    expect(summary.missingCount).toBe(0);
    expect(summary.items.find(i => i.id === 'tgt-datastores-error')?.status).toBe('UNKNOWN');
    expect(summary.items.find(i => i.id === 'ds-ds-1')).toBeUndefined();
  });

  it('caps overallScore at 0 when target engine does not exist even if project-level skills match', async () => {
    vi.mocked(api.getEngine).mockImplementation(async (_appId, cfg) => {
      if (cfg.projectId === 'source-project-100') {
        return {
          name: 'projects/source-project-100/locations/global/collections/default_collection/engines/default_engine',
          displayName: 'Prod Engine',
          solutionType: 'SOLUTION_TYPE_SEARCH_AND_ASSISTANT',
        } as unknown as AppEngine;
      }
      throw new Error('404 NOT_FOUND');
    });
    vi.mocked(api.listResources).mockResolvedValue({ dataStores: [] });
    vi.mocked(api.listRegistrySkills).mockResolvedValue([]);
    vi.mocked(api.listAuthorizations).mockResolvedValue({ authorizations: [] });
    vi.mocked(api.listLicenseConfigsUsageStats).mockResolvedValue({ licenseConfigUsageStats: [] } as unknown as { licenseConfigUsageStats: [] });

    const summary = await runConfigAudit(sourceConfig, targetConfig);
    expect(summary.overallScore).toBe(0);
  });

  it('flags DRIFT when destination Agent Registry skill has scanningConfig.policy DISABLED while source is ENABLED_BLOCKING', async () => {
    vi.mocked(api.getEngine).mockImplementation(async (appId, cfg) => ({
      name: `projects/${cfg.projectId}/locations/global/collections/default_collection/engines/${appId}`,
      displayName: 'Test Engine',
      solutionType: 'SOLUTION_TYPE_SEARCH_AND_ASSISTANT',
    } as unknown as AppEngine));
    vi.mocked(api.listResources).mockResolvedValue({ dataStores: [] });
    vi.mocked(api.listAuthorizations).mockResolvedValue({ authorizations: [] });
    vi.mocked(api.listLicenseConfigsUsageStats).mockResolvedValue({ licenseConfigUsageStats: [] } as unknown as { licenseConfigUsageStats: [] });

    vi.mocked(api.listRegistrySkills).mockImplementation(async (cfg) => {
      if (cfg.projectId === 'source-project-100') {
        return [
          {
            name: 'projects/source-project-100/locations/global/skills/private-sec-playbook',
            displayName: 'SecOps Playbook',
            state: 'STATE_ACTIVE',
            scanningConfig: { policy: 'ENABLED_BLOCKING' },
          },
        ];
      }
      return [
        {
          name: 'projects/target-project-200/locations/global/skills/private-sec-playbook',
          displayName: 'SecOps Playbook',
          state: 'STATE_ACTIVE',
          scanningConfig: { policy: 'DISABLED' },
        },
      ];
    });

    const summary = await runConfigAudit(sourceConfig, targetConfig);
    const skillItem = summary.items.find((i) => i.name === 'Skill: SecOps Playbook');
    expect(skillItem).toBeDefined();
    expect(skillItem?.status).toBe('DRIFT');
    expect(skillItem?.severity).toBe('WARNING');
    expect(skillItem?.details).toContain('security auto-scanning DISABLED');
    expect(summary.driftCount).toBeGreaterThan(0);
  });

  it('flags DRIFT when source and target Model Armor template IDs differ despite both being non-empty', async () => {
    vi.mocked(api.getEngine).mockImplementation(async (appId, cfg) => ({
      name: `projects/${cfg.projectId}/locations/global/collections/default_collection/engines/${appId}`,
      displayName: 'Test Engine',
      solutionType: 'SOLUTION_TYPE_SEARCH_AND_ASSISTANT',
    } as unknown as AppEngine));
    vi.mocked(api.getAssistant).mockImplementation(async (_path, cfg) => {
      if (cfg.projectId === 'source-project-100') {
        return {
          name: 'projects/source-project-100/locations/global/collections/default_collection/engines/default_engine/assistants/default_assistant',
          customerPolicy: {
            modelArmorConfig: {
              userPromptTemplate: 'projects/source-project-100/locations/global/templates/strict-prompt-v2',
              responseTemplate: 'projects/source-project-100/locations/global/templates/strict-resp-v2',
              failureMode: 'FAIL_CLOSED',
            },
          },
        } as Assistant;
      }
      return {
        name: 'projects/target-project-200/locations/global/collections/default_collection/engines/default_engine/assistants/default_assistant',
        customerPolicy: {
          modelArmorConfig: {
            userPromptTemplate: 'projects/target-project-200/locations/global/templates/permissive-prompt-v1',
            responseTemplate: 'projects/target-project-200/locations/global/templates/strict-resp-v2',
            failureMode: 'FAIL_CLOSED',
          },
        },
      } as Assistant;
    });
    vi.mocked(api.listResources).mockResolvedValue({ dataStores: [] });
    vi.mocked(api.listRegistrySkills).mockResolvedValue([]);
    vi.mocked(api.listAuthorizations).mockResolvedValue({ authorizations: [] });
    vi.mocked(api.listLicenseConfigsUsageStats).mockResolvedValue({ licenseConfigUsageStats: [] } as never);

    const summary = await runConfigAudit(sourceConfig, targetConfig);
    const maItem = summary.items.find((i) => i.id === 'assistant-customer-policy');
    expect(maItem).toBeDefined();
    expect(maItem?.status).toBe('DRIFT');
    expect(maItem?.severity).toBe('WARNING');
  });

  it('flags DRIFT when banned phrase sets differ even though both environments have the same count', async () => {
    vi.mocked(api.getEngine).mockImplementation(async (appId, cfg) => ({
      name: `projects/${cfg.projectId}/locations/global/collections/default_collection/engines/${appId}`,
      displayName: 'Test Engine',
      solutionType: 'SOLUTION_TYPE_SEARCH_AND_ASSISTANT',
    } as unknown as AppEngine));
    vi.mocked(api.getAssistant).mockImplementation(async (_path, cfg) => {
      const commonMa = {
        userPromptTemplate: `projects/${cfg.projectId}/locations/global/templates/shared-prompt`,
        responseTemplate: `projects/${cfg.projectId}/locations/global/templates/shared-resp`,
        failureMode: 'FAIL_CLOSED',
      };
      if (cfg.projectId === 'source-project-100') {
        return {
          name: 'projects/source-project-100/.../assistants/default_assistant',
          customerPolicy: {
            modelArmorConfig: commonMa,
            bannedPhrases: [
              { phrase: 'Project Apollo' },
              { phrase: 'Internal Salary Band' },
            ],
          },
        } as Assistant;
      }
      return {
        name: 'projects/target-project-200/.../assistants/default_assistant',
        customerPolicy: {
          modelArmorConfig: commonMa,
          bannedPhrases: [
            { phrase: 'Project Apollo' },
            { phrase: 'Completely Different Term' },
          ],
        },
      } as Assistant;
    });
    vi.mocked(api.listResources).mockResolvedValue({ dataStores: [] });
    vi.mocked(api.listRegistrySkills).mockResolvedValue([]);
    vi.mocked(api.listAuthorizations).mockResolvedValue({ authorizations: [] });
    vi.mocked(api.listLicenseConfigsUsageStats).mockResolvedValue({ licenseConfigUsageStats: [] } as never);

    const summary = await runConfigAudit(sourceConfig, targetConfig);
    const maItem = summary.items.find((i) => i.id === 'assistant-customer-policy');
    expect(maItem).toBeDefined();
    expect(maItem?.status).toBe('DRIFT');
    expect(maItem?.severity).toBe('WARNING');
  });

  it('marks Model Armor and bannedPhrases as MATCH when template IDs and normalized phrase sets align across projects', async () => {
    vi.mocked(api.getEngine).mockImplementation(async (appId, cfg) => ({
      name: `projects/${cfg.projectId}/locations/global/collections/default_collection/engines/${appId}`,
      displayName: 'Test Engine',
      solutionType: 'SOLUTION_TYPE_SEARCH_AND_ASSISTANT',
    } as unknown as AppEngine));
    vi.mocked(api.getAssistant).mockImplementation(async (_path, cfg) => ({
      name: `projects/${cfg.projectId}/.../assistants/default_assistant`,
      customerPolicy: {
        modelArmorConfig: {
          userPromptTemplate: `projects/${cfg.projectId}/locations/global/templates/shared-prompt`,
          responseTemplate: `projects/${cfg.projectId}/locations/global/templates/shared-resp`,
          failureMode: 'FAIL_CLOSED',
        },
        bannedPhrases:
          cfg.projectId === 'source-project-100'
            ? [{ phrase: 'Alpha' }, { phrase: 'Beta' }]
            : [{ phrase: ' beta ' }, { phrase: 'ALPHA' }],
      },
    } as Assistant));
    vi.mocked(api.listResources).mockResolvedValue({ dataStores: [] });
    vi.mocked(api.listRegistrySkills).mockResolvedValue([]);
    vi.mocked(api.listAuthorizations).mockResolvedValue({ authorizations: [] });
    vi.mocked(api.listLicenseConfigsUsageStats).mockResolvedValue({ licenseConfigUsageStats: [] } as never);

    const summary = await runConfigAudit(sourceConfig, targetConfig);
    const maItem = summary.items.find((i) => i.id === 'assistant-customer-policy');
    expect(maItem?.status).toBe('MATCH');
    expect(maItem?.severity).toBe('OK');
  });

  it('throws descriptive error from exportProjectTerraformSnapshot on 403 instead of emitting empty main.tf', async () => {
    vi.mocked(api.listResources).mockImplementation(async (type) => {
      if (type === 'engines') {
        throw new Error('403 PERMISSION_DENIED: discoveryengine.engines.list denied');
      }
      if (type === 'dataStores') {
        throw new Error('403 PERMISSION_DENIED: discoveryengine.dataStores.list denied');
      }
      return {};
    });
    vi.mocked(api.getAssistant).mockRejectedValue(new Error('403 PERMISSION_DENIED'));
    vi.mocked(api.listAuthorizations).mockResolvedValue({ authorizations: [] });

    await expect(exportProjectTerraformSnapshot(sourceConfig)).rejects.toThrow(
      /Failed to discover project resources for Terraform export.*403 PERMISSION_DENIED/i
    );
  });

  it('throws descriptive error from exportProjectTerraformSnapshot when authorizations listing fails', async () => {
    vi.mocked(api.listResources).mockResolvedValue({ engines: [], dataStores: [], agents: [] });
    vi.mocked(api.getAssistant).mockResolvedValue({
      name: 'projects/source-project-100/.../assistants/default_assistant',
    } as Assistant);
    vi.mocked(api.listAuthorizations).mockRejectedValue(
      new Error('403 PERMISSION_DENIED: authorizations denied')
    );

    await expect(exportProjectTerraformSnapshot(sourceConfig)).rejects.toThrow(
      /authorizations.*403 PERMISSION_DENIED/i
    );
  });

  it('aborts promoteAgentsToTarget instead of creating duplicates when target agent listing fails', async () => {
    vi.mocked(api.listResources).mockRejectedValueOnce(
      new Error('403 PERMISSION_DENIED: cannot list target agents')
    );

    await expect(
      promoteAgentsToTarget({
        agents: [
          {
            name: 'projects/source-project-100/locations/global/collections/default_collection/engines/default_engine/assistants/default_assistant/agents/hr-bot',
            displayName: 'HR Bot',
          },
        ],
        targetConfig,
        updateExistingByName: true,
      })
    ).rejects.toThrow(/Failed to list existing agents.*403 PERMISSION_DENIED/i);

    expect(api.createAgent).not.toHaveBeenCalled();
    expect(api.updateAgent).not.toHaveBeenCalled();
  });
});

