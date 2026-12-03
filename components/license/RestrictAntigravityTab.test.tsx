// @vitest-environment jsdom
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
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { ToastProvider } from '../../context/ToastContext';
import { RestrictAntigravityTab } from './RestrictAntigravityTab';
import {
  ANTIGRAVITY_ORG_PERMISSIONS,
  ANTIGRAVITY_PROJECT_PERMISSIONS,
  BUSINESS_AI_CODE_WILDCARD_PERMISSION,
  extractBroadBypassBindings,
  extractSuggestedAdminExceptions,
  formatDeniedPrincipal,
  formatExceptionPrincipal,
  validateAntigravityDenyConfig,
} from './antigravityRestrictionUtils';

vi.mock('../../services/apiService', () => ({
  testProjectIamPermissions: vi.fn(),
  getProjectOrganizationId: vi.fn(),
  testOrganizationIamPermissions: vi.fn(),
  getOrganizationMetadata: vi.fn(),
  getOrganizationIamPolicy: vi.fn(),
  setOrganizationIamPolicy: vi.fn(),
  listWorkforcePools: vi.fn(),
  getAclConfig: vi.fn(),
  getDevToolsConfig: vi.fn(),
  validateEnabledApis: vi.fn(),
  batchEnableApis: vi.fn(),
  getDiscoveryProjectConfig: vi.fn(),
  updateDataStoreAccessControlConfig: vi.fn(),
  getProjectIamPolicy: vi.fn(),
  setProjectIamPolicy: vi.fn(),
  listProjectDenyPolicies: vi.fn(),
  createProjectDenyPolicy: vi.fn(),
  updateProjectDenyPolicy: vi.fn(),
  deleteProjectDenyPolicy: vi.fn(),
  extractDenyPolicyId: (name?: string) => (name ? name.split('/').pop() || '' : ''),
  getCustomRole: vi.fn(),
  createCustomRole: vi.fn(),
  updateCustomRole: vi.fn(),
  undeleteCustomRole: vi.fn(),
}));

import * as api from '../../services/apiService';

const renderTab = (props?: Partial<React.ComponentProps<typeof RestrictAntigravityTab>>) =>
  render(
    <ToastProvider>
      <RestrictAntigravityTab
        projectNumber="999888777"
        projectId="ent-prod-999"
        appLocation="global"
        userProfile={{ email: 'admin@example.com', name: 'Admin', picture: '' }}
        {...props}
      />
    </ToastProvider>,
  );

describe('antigravityRestrictionUtils', () => {
  it('blocks principalSet://goog/public:all to protect GCP service accounts and rejects malformed IDs', () => {
    const res = validateAntigravityDenyConfig({
      policyId: 'INVALID_ID',
      displayName: 'Test',
      scopeMode: 'custom',
      scopeValue: 'principalSet://goog/public:all',
      deniedPrincipals: ['principalSet://goog/public:all'],
      exceptionPrincipals: ['not-a-principal'],
      deniedPermissions: [],
    });

    expect(res.valid).toBe(false);
    expect(res.errors.some((e) => /Policy ID must be/i.test(e))).toBe(true);
    expect(res.errors.some((e) => /public:all.*service accounts/i.test(e))).toBe(true);
    expect(res.errors.some((e) => /Invalid exception principal/i.test(e))).toBe(true);
    expect(res.errors.some((e) => /At least one businessaicode/i.test(e))).toBe(true);
  });

  it('formats Cloud Identity, WIF pool, and exception principals cleanly without double-prefixing', () => {
    expect(formatDeniedPrincipal('cloud_identity', 'C01Abc35')).toBe(
      'principalSet://goog/cloudIdentityCustomerId/C01Abc35',
    );
    expect(
      formatDeniedPrincipal(
        'workforce_pool',
        'locations/global/workforcePools/corp-wif-pool',
      ),
    ).toBe('principalSet://iam.googleapis.com/locations/global/workforcePools/corp-wif-pool/*');
    expect(formatExceptionPrincipal('google_group', 'group:devs@example.com')).toBe(
      'principalSet://goog/group/devs@example.com',
    );
    expect(formatExceptionPrincipal('wif_group', 'eng-devs', 'corp-wif-pool')).toBe(
      'principalSet://iam.googleapis.com/locations/global/workforcePools/corp-wif-pool/group/eng-devs',
    );
    expect(
      formatExceptionPrincipal('google_group', 'principalSet://goog/group/already@example.com'),
    ).toBe('principalSet://goog/group/already@example.com');
  });

  it('extracts suggested admin groups and human broad bypass bindings while ignoring service accounts', () => {
    const policy = {
      bindings: [
        {
          role: 'roles/discoveryengine.agentspaceAdmin',
          members: ['group:ge-admins@example.com', 'user:alice@example.com'],
        },
        {
          role: 'roles/discoveryengine.agentspaceUser',
          members: [
            'group:all-employees@example.com',
            'serviceAccount:bot@ent-prod-999.iam.gserviceaccount.com',
          ],
        },
      ],
    };

    expect(extractSuggestedAdminExceptions(policy)).toEqual([
      'principalSet://goog/group/ge-admins@example.com',
    ]);
    expect(extractBroadBypassBindings(policy)).toEqual([
      {
        role: 'roles/discoveryengine.agentspaceUser',
        members: ['group:all-employees@example.com'],
      },
    ]);
  });
});

describe('RestrictAntigravityTab UI & Permission Gating', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.getProjectOrganizationId).mockResolvedValue('1122334455');
    vi.mocked(api.getOrganizationMetadata).mockResolvedValue({
      organizationId: '1122334455',
      displayName: 'example.com',
      directoryCustomerId: 'C01Abc35',
    });
    vi.mocked(api.listWorkforcePools).mockResolvedValue([]);
    vi.mocked(api.getAclConfig).mockResolvedValue({
      name: 'projects/ent-prod-999/locations/global/aclConfig',
      idpConfig: { idpType: 'GSUITE' },
    });
    vi.mocked(api.getDevToolsConfig).mockResolvedValue({
      name: 'projects/ent-prod-999/locations/global/devToolsConfig',
      devToolsEnabled: true,
    });
    vi.mocked(api.validateEnabledApis).mockResolvedValue({
      enabled: ['iam.googleapis.com'],
      disabled: [],
    });
    vi.mocked(api.getDiscoveryProjectConfig).mockResolvedValue({
      customerProvidedConfig: {
        resourceAccessControlConfig: { dataStoreAccessControlEnabled: false },
      },
    });
    vi.mocked(api.getProjectIamPolicy).mockResolvedValue({
      etag: 'proj-etag-1',
      bindings: [
        {
          role: 'roles/discoveryengine.agentspaceAdmin',
          members: ['group:ge-admins@example.com'],
        },
        {
          role: 'roles/discoveryengine.agentspaceUser',
          members: ['group:all-staff@example.com'],
        },
      ],
    });
    vi.mocked(api.listProjectDenyPolicies).mockResolvedValue([]);
  });

  it('auto-detects Customer ID, suggests admin group, and deploys IAM Deny Policy when permissions are granted', async () => {
    vi.mocked(api.testProjectIamPermissions).mockResolvedValue([...ANTIGRAVITY_PROJECT_PERMISSIONS]);
    vi.mocked(api.testOrganizationIamPermissions).mockResolvedValue([...ANTIGRAVITY_ORG_PERMISSIONS]);
    vi.mocked(api.createProjectDenyPolicy).mockResolvedValue({
      name: 'policies/cloudresourcemanager.googleapis.com%2Fprojects%2F999888777/denypolicies/deny-antigravity-non-developers',
      displayName: 'Deny Antigravity outside approved developer groups',
      etag: 'deny-etag-1',
      rules: [
        {
          denyRule: {
            deniedPrincipals: ['principalSet://goog/cloudIdentityCustomerId/C01Abc35'],
            exceptionPrincipals: [
              'principalSet://goog/group/ge-admins@example.com',
              'principalSet://goog/group/devs@example.com',
            ],
            deniedPermissions: [BUSINESS_AI_CODE_WILDCARD_PERMISSION],
          },
        },
      ],
    });

    renderTab();

    // Auto-detected Customer ID populated
    await waitFor(() => {
      expect(screen.getByLabelText('Cloud Identity Customer ID')).toHaveValue('C01Abc35');
    });
    expect(screen.getByText(/All permissions verified/i)).toBeInTheDocument();

    // Click suggested admin group chip
    fireEvent.click(screen.getByRole('button', { name: /\+ ge-admins@example\.com/i }));

    // Add developer group exception
    fireEvent.change(screen.getByLabelText('Exception Principal Value'), {
      target: { value: 'devs@example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Add Exception/i }));

    const deployBtn = screen.getByRole('button', { name: /Deploy Deny Policy to Project/i });
    expect(deployBtn).not.toBeDisabled();
    fireEvent.click(deployBtn);

    // Confirmation modal must appear before calling createProjectDenyPolicy
    expect(api.createProjectDenyPolicy).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /Confirm & Deploy Policy/i }));

    await waitFor(() => {
      expect(api.createProjectDenyPolicy).toHaveBeenCalledWith(
        '999888777',
        'deny-antigravity-non-developers',
        expect.objectContaining({
          rules: [
            expect.objectContaining({
              denyRule: expect.objectContaining({
                deniedPrincipals: ['principalSet://goog/cloudIdentityCustomerId/C01Abc35'],
                exceptionPrincipals: [
                  'principalSet://goog/group/ge-admins@example.com',
                  'principalSet://goog/group/devs@example.com',
                ],
                deniedPermissions: [BUSINESS_AI_CODE_WILDCARD_PERMISSION],
              }),
            }),
          ],
        }),
      );
    });
  });

  it('greys out Deploy button and shows missing roles/iam.denyAdmin notification without Auto-Fix when org setIamPolicy is missing', async () => {
    // Missing iam.denypolicies.* AND missing org setIamPolicy
    vi.mocked(api.testProjectIamPermissions).mockResolvedValue([
      'resourcemanager.projects.getIamPolicy',
      'resourcemanager.projects.setIamPolicy',
      'iam.roles.get',
      'iam.roles.create',
      'discoveryengine.projects.update',
      'discoveryengine.engines.setIamPolicy',
      'discoveryengine.dataStores.setIamPolicy',
    ]);
    vi.mocked(api.testOrganizationIamPermissions).mockResolvedValue([
      'resourcemanager.organizations.get',
    ]);

    renderTab();

    await waitFor(() => {
      expect(
        screen.getByText(/Missing IAM Deny Admin \(roles\/iam\.denyAdmin\)/i),
      ).toBeInTheDocument();
    });

    // Deploy button MUST be disabled (greyed out)
    const deployBtn = screen.getByRole('button', { name: /Deploy Deny Policy to Project/i });
    expect(deployBtn).toBeDisabled();

    // Auto-Fix for org denyAdmin must NOT be shown because caller lacks org setIamPolicy
    expect(screen.queryByRole('button', { name: /Auto-Fix: Grant roles\/iam\.denyAdmin/i })).toBeNull();

    // Fix CLI command should still be rendered
    expect(screen.getByText(/gcloud organizations add-iam-policy-binding/i)).toBeInTheDocument();
  });

  it('shows Org Auto-Fix button when caller has org setIamPolicy and grants roles/iam.denyAdmin on confirmation', async () => {
    vi.mocked(api.testProjectIamPermissions)
      .mockResolvedValueOnce([
        'resourcemanager.projects.getIamPolicy',
        'resourcemanager.projects.setIamPolicy',
        'iam.roles.get',
        'iam.roles.create',
        'discoveryengine.projects.update',
        'discoveryengine.engines.setIamPolicy',
        'discoveryengine.dataStores.setIamPolicy',
      ])
      .mockResolvedValueOnce([...ANTIGRAVITY_PROJECT_PERMISSIONS]);

    vi.mocked(api.testOrganizationIamPermissions)
      .mockResolvedValueOnce([
        'resourcemanager.organizations.get',
        'resourcemanager.organizations.getIamPolicy',
        'resourcemanager.organizations.setIamPolicy',
      ])
      .mockResolvedValueOnce([...ANTIGRAVITY_ORG_PERMISSIONS]);
    vi.mocked(api.getOrganizationIamPolicy).mockResolvedValue({
      etag: 'org-etag-1',
      bindings: [],
    });
    vi.mocked(api.setOrganizationIamPolicy).mockImplementation(async (_org, policy) => policy);

    renderTab();

    const autoFixBtn = await screen.findByRole('button', {
      name: /Auto-Fix: Grant roles\/iam\.denyAdmin on org 1122334455/i,
    });
    fireEvent.click(autoFixBtn);

    // Confirmation dialog opens with prefilled email
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByLabelText(/Your Google Account Email/i)).toHaveValue('admin@example.com');

    fireEvent.click(screen.getByRole('button', { name: /Confirm & Grant Role/i }));

    await waitFor(() => {
      expect(api.setOrganizationIamPolicy).toHaveBeenCalledWith(
        '1122334455',
        expect.objectContaining({
          bindings: [
            {
              role: 'roles/iam.denyAdmin',
              members: ['user:admin@example.com'],
            },
          ],
        }),
        'ent-prod-999',
      );
    });

    // After re-check, permissions verified banner appears
    await waitFor(() => {
      expect(screen.getByText(/All permissions verified/i)).toBeInTheDocument();
    });
  });

  it('enables Deny Policy deployment when iam.denypolicies.* are returned from organization testIamPermissions', async () => {
    // Project testIamPermissions only returns project-level perms (simulating org-scoped deny permissions)
    vi.mocked(api.testProjectIamPermissions).mockResolvedValue([
      'resourcemanager.projects.getIamPolicy',
      'resourcemanager.projects.setIamPolicy',
      'iam.roles.get',
      'iam.roles.create',
      'discoveryengine.projects.update',
      'discoveryengine.engines.setIamPolicy',
      'discoveryengine.dataStores.setIamPolicy',
    ]);
    vi.mocked(api.testOrganizationIamPermissions).mockResolvedValue([...ANTIGRAVITY_ORG_PERMISSIONS]);

    renderTab();

    await waitFor(() => {
      expect(screen.getByText(/All permissions verified/i)).toBeInTheDocument();
    });
    expect(
      screen.getByRole('button', { name: /Deploy Deny Policy to Project/i }),
    ).not.toBeDisabled();
  });

  it('auto-selects Workforce Identity Pool when aclConfig reports THIRD_PARTY IdP', async () => {
    vi.mocked(api.testProjectIamPermissions).mockResolvedValue([...ANTIGRAVITY_PROJECT_PERMISSIONS]);
    vi.mocked(api.testOrganizationIamPermissions).mockResolvedValue([...ANTIGRAVITY_ORG_PERMISSIONS]);
    vi.mocked(api.getAclConfig).mockResolvedValue({
      name: 'projects/ent-prod-999/locations/global/aclConfig',
      idpConfig: {
        idpType: 'THIRD_PARTY',
        externalIdpConfig: {
          workforcePoolName: 'locations/global/workforcePools/okta-corp-pool',
        },
      },
    });
    vi.mocked(api.listWorkforcePools).mockResolvedValue([
      {
        name: 'locations/global/workforcePools/okta-corp-pool',
        displayName: 'Okta Corp Pool',
        state: 'ACTIVE',
      },
    ]);

    renderTab();

    await waitFor(() => {
      expect(screen.getByLabelText('Workforce Identity Pool')).toHaveValue('okta-corp-pool');
    });
    expect(
      screen.getByText(
        /principalSet:\/\/iam\.googleapis\.com\/locations\/global\/workforcePools\/okta-corp-pool\/\*/i,
      ),
    ).toBeInTheDocument();
  });

  it('supports Option 2 granular audit and additive role application without removing broad roles', async () => {
    vi.mocked(api.testProjectIamPermissions).mockResolvedValue([...ANTIGRAVITY_PROJECT_PERMISSIONS]);
    vi.mocked(api.testOrganizationIamPermissions).mockResolvedValue([...ANTIGRAVITY_ORG_PERMISSIONS]);
    vi.mocked(api.setProjectIamPolicy).mockImplementation(async (_proj, policy) => policy);

    renderTab();

    await waitFor(() => {
      expect(screen.getByText(/All permissions verified/i)).toBeInTheDocument();
    });

    // Switch to Option 2
    fireEvent.click(screen.getByRole('button', { name: /Option 2: Granular Restricted User/i }));

    // Broad bypass audit should flag group:all-staff@example.com
    expect(screen.getByText(/group:all-staff@example\.com/i)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/All Licensed Users Group/i), {
      target: { value: 'all-staff@example.com' },
    });
    fireEvent.change(screen.getByLabelText(/Approved Developer Group/i), {
      target: { value: 'devs@example.com' },
    });

    fireEvent.click(screen.getByRole('button', { name: /Apply Additive Project Roles/i }));
    fireEvent.click(screen.getByRole('button', { name: /Apply Additive Roles/i }));

    await waitFor(() => {
      expect(api.setProjectIamPolicy).toHaveBeenCalledWith(
        'ent-prod-999',
        expect.objectContaining({
          bindings: expect.arrayContaining([
            // Existing broad role is preserved (safe additive step)
            expect.objectContaining({
              role: 'roles/discoveryengine.agentspaceUser',
              members: ['group:all-staff@example.com'],
            }),
            // New restricted role added
            expect.objectContaining({
              role: 'roles/discoveryengine.agentspaceRestrictedUser',
              members: ['group:all-staff@example.com'],
            }),
            // Business AI Code role added ONLY for developers
            expect.objectContaining({
              role: 'roles/businessaicode.user',
              members: ['group:devs@example.com'],
            }),
            expect.objectContaining({
              role: 'roles/cloudaicompanion.user',
              members: ['group:devs@example.com'],
            }),
          ]),
        }),
      );
    });
  });
});
