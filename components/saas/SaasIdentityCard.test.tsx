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
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import * as api from '../../services/apiService';
import { Config } from '../../types';
import SaasIdentityCard, {
  normalizeWorkforcePool,
  normalizeWorkforceProvider,
  getSaasIdentityHealth,
} from './SaasIdentityCard';

vi.mock('../../services/apiService', () => ({
  getWorkforcePoolProviders: vi.fn(),
  updateAclConfig: vi.fn(),
  getWidgetConfig: vi.fn(),
  updateWidgetConfig: vi.fn(),
}));

const BASE_CONFIG: Config = {
  projectId: 'project-2f5np15b5t35b',
  appLocation: 'global',
  collectionId: 'default_collection',
  appId: 'global-gemini-enterprise',
  assistantId: 'default_assistant',
};

const ENGINE_NAME =
  'projects/project-2f5np15b5t35b/locations/global/collections/default_collection/engines/global-gemini-enterprise';

describe('WIF normalization and health helpers', () => {
  it('expands short pool and provider IDs into full resource names', () => {
    expect(normalizeWorkforcePool('acme-pool')).toBe('locations/global/workforcePools/acme-pool');
    expect(normalizeWorkforceProvider('acme-pool', 'okta-oidc')).toEqual({
      workforcePoolName: 'locations/global/workforcePools/acme-pool',
      workforceIdentityPoolProvider: 'locations/global/workforcePools/acme-pool/providers/okta-oidc',
    });
  });

  it('accepts full resource names with surrounding whitespace or slashes', () => {
    expect(
      normalizeWorkforceProvider(
        ' /locations/global/workforcePools/acme-pool/ ',
        ' locations/global/workforcePools/acme-pool/providers/entra-saml ',
      ),
    ).toEqual({
      workforcePoolName: 'locations/global/workforcePools/acme-pool',
      workforceIdentityPoolProvider: 'locations/global/workforcePools/acme-pool/providers/entra-saml',
    });
  });

  it('rejects empty, malformed, path-traversal, and cross-pool mismatched inputs', () => {
    expect(() => normalizeWorkforcePool('')).toThrow(/required/i);
    expect(() => normalizeWorkforcePool('..')).toThrow(/Invalid Workforce Pool/i);
    expect(() => normalizeWorkforcePool('locations/global/workforcePools/..')).toThrow(/Invalid Workforce Pool/i);
    expect(() => normalizeWorkforcePool('projects/123/workforcePools/my-pool')).toThrow(/Invalid Workforce Pool/i);
    expect(() => normalizeWorkforcePool('bad pool; rm -rf /')).toThrow(/Invalid Workforce Pool/i);

    expect(() => normalizeWorkforceProvider('acme-pool', '')).toThrow(/required/i);
    expect(() => normalizeWorkforceProvider('acme-pool', '..')).toThrow(/Invalid Workforce Pool Provider/i);
    expect(() =>
      normalizeWorkforceProvider('acme-pool', 'locations/global/workforcePools/other-pool/providers/okta'),
    ).toThrow(/does not belong to pool/i);
  });

  it('flags provider mismatch when THIRD_PARTY is active without a matching provider', () => {
    const missingProvider = getSaasIdentityHealth(
      {
        name: 'projects/809593899908/locations/global/aclConfig',
        idpConfig: {
          idpType: 'THIRD_PARTY',
          externalIdpConfig: { workforcePoolName: 'locations/global/workforcePools/acme-pool' },
        },
      },
      {
        name: `${ENGINE_NAME}/widgetConfigs/default_search_widget_config`,
        accessSettings: { enableWebApp: true },
      },
    );
    expect(missingProvider.isWif).toBe(true);
    expect(missingProvider.hasProviderMismatch).toBe(true);

    const mismatchedPool = getSaasIdentityHealth(
      {
        name: 'projects/809593899908/locations/global/aclConfig',
        idpConfig: {
          idpType: 'THIRD_PARTY',
          externalIdpConfig: { workforcePoolName: 'locations/global/workforcePools/acme-pool' },
        },
      },
      {
        name: `${ENGINE_NAME}/widgetConfigs/default_search_widget_config`,
        accessSettings: {
          enableWebApp: true,
          workforceIdentityPoolProvider: 'locations/global/workforcePools/other-pool/providers/okta',
        },
      },
    );
    expect(mismatchedPool.hasProviderMismatch).toBe(true);

    const healthy = getSaasIdentityHealth(
      {
        name: 'projects/809593899908/locations/global/aclConfig',
        idpConfig: {
          idpType: 'THIRD_PARTY',
          externalIdpConfig: { workforcePoolName: 'locations/global/workforcePools/acme-pool' },
        },
      },
      {
        name: `${ENGINE_NAME}/widgetConfigs/default_search_widget_config`,
        accessSettings: {
          enableWebApp: true,
          workforceIdentityPoolProvider: 'locations/global/workforcePools/acme-pool/providers/okta',
        },
      },
    );
    expect(healthy.hasProviderMismatch).toBe(false);
  });
});

describe('SaasIdentityCard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders GSUITE state and completes the 2-step WIF switch after confirmation', async () => {
    const onUpdated = vi.fn().mockResolvedValue(undefined);
    vi.mocked(api.updateAclConfig).mockResolvedValue({
      name: 'projects/809593899908/locations/global/aclConfig',
      idpConfig: {
        idpType: 'THIRD_PARTY',
        externalIdpConfig: { workforcePoolName: 'locations/global/workforcePools/acme-pool' },
      },
    });
    vi.mocked(api.getWidgetConfig).mockResolvedValue({
      name: `${ENGINE_NAME}/widgetConfigs/default_search_widget_config`,
      accessSettings: { enableWebApp: true, preservedField: 'keep-me' },
    });
    vi.mocked(api.updateWidgetConfig).mockResolvedValue({
      name: `${ENGINE_NAME}/widgetConfigs/default_search_widget_config`,
      accessSettings: {
        enableWebApp: true,
        preservedField: 'keep-me',
        workforceIdentityPoolProvider: 'locations/global/workforcePools/acme-pool/providers/okta-oidc',
      },
    });

    render(
      <SaasIdentityCard
        projectId="project-2f5np15b5t35b"
        projectNumber="809593899908"
        engineName={ENGINE_NAME}
        baseConfig={BASE_CONFIG}
        aclConfig={{
          name: 'projects/809593899908/locations/global/aclConfig',
          idpConfig: { idpType: 'GSUITE' },
        }}
        widgetConfig={{
          name: `${ENGINE_NAME}/widgetConfigs/default_search_widget_config`,
          accessSettings: { enableWebApp: true },
        }}
        onUpdated={onUpdated}
      />,
    );

    expect(screen.getByText('Cloud Identity (GSUITE)')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Switch to Workforce Identity/i }));
    expect(screen.getByText(/Before You Switch Identity Providers/i)).toBeInTheDocument();
    expect(screen.getByText(/deleted and recreated/i)).toBeInTheDocument();
    expect(screen.getByText(/Principal Access Boundary \(PAB\)/i)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Workforce Pool ID or Resource Name/i), {
      target: { value: 'acme-pool' },
    });
    fireEvent.change(screen.getByLabelText(/Workforce Pool Provider ID or Resource Name/i), {
      target: { value: 'okta-oidc' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Review & Apply WIF/i }));

    // Confirmation modal must appear before any API mutation occurs
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/Switch GA SaaS to Workforce Identity/i)).toBeInTheDocument();
    expect(within(dialog).getByText(/cannot be reverted back to Cloud Identity/i)).toBeInTheDocument();
    expect(within(dialog).getByText(/deleted and recreated/i)).toBeInTheDocument();
    expect(api.updateAclConfig).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Switch to WIF' }));

    await waitFor(() => {
      expect(api.updateAclConfig).toHaveBeenCalledWith(
        {
          name: 'projects/809593899908/locations/global/aclConfig',
          idpConfig: {
            idpType: 'THIRD_PARTY',
            externalIdpConfig: {
              workforcePoolName: 'locations/global/workforcePools/acme-pool',
            },
          },
        },
        BASE_CONFIG,
      );
      expect(api.updateWidgetConfig).toHaveBeenCalledWith(
        ENGINE_NAME,
        {
          accessSettings: {
            enableWebApp: true,
            preservedField: 'keep-me',
            workforceIdentityPoolProvider: 'locations/global/workforcePools/acme-pool/providers/okta-oidc',
          },
        },
        ['access_settings'],
        BASE_CONFIG,
      );
      expect(onUpdated).toHaveBeenCalledTimes(1);
    });
  });

  it('rejects cross-pool mismatched provider inline without calling APIs', () => {
    render(
      <SaasIdentityCard
        projectId="project-2f5np15b5t35b"
        projectNumber="809593899908"
        engineName={ENGINE_NAME}
        baseConfig={BASE_CONFIG}
        aclConfig={{ name: 'projects/809593899908/locations/global/aclConfig', idpConfig: { idpType: 'GSUITE' } }}
        widgetConfig={{ name: `${ENGINE_NAME}/widgetConfigs/default_search_widget_config`, accessSettings: {} }}
        onUpdated={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Switch to Workforce Identity/i }));
    expect(screen.getByText(/Before You Switch Identity Providers/i)).toBeInTheDocument();
    expect(screen.getByText(/deleted and recreated/i)).toBeInTheDocument();
    expect(screen.getByText(/Principal Access Boundary \(PAB\)/i)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Workforce Pool ID or Resource Name/i), {
      target: { value: 'acme-pool' },
    });
    fireEvent.change(screen.getByLabelText(/Workforce Pool Provider ID or Resource Name/i), {
      target: { value: 'locations/global/workforcePools/other-pool/providers/okta' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Review & Apply WIF/i }));

    expect(screen.getByText(/does not belong to pool/i)).toBeInTheDocument();
    expect(api.updateAclConfig).not.toHaveBeenCalled();
    expect(api.updateWidgetConfig).not.toHaveBeenCalled();
  });

  it('reports partial failure clearly if aclConfig succeeds and widgetConfig fails', async () => {
    const onUpdated = vi.fn().mockResolvedValue(undefined);
    vi.mocked(api.updateAclConfig).mockResolvedValue({
      name: 'projects/809593899908/locations/global/aclConfig',
      idpConfig: {
        idpType: 'THIRD_PARTY',
        externalIdpConfig: { workforcePoolName: 'locations/global/workforcePools/acme-pool' },
      },
    });
    vi.mocked(api.getWidgetConfig).mockResolvedValue({
      name: `${ENGINE_NAME}/widgetConfigs/default_search_widget_config`,
      accessSettings: { enableWebApp: true },
    });
    vi.mocked(api.updateWidgetConfig).mockRejectedValue(new Error('403 Permission denied on widgetConfig'));

    render(
      <SaasIdentityCard
        projectId="project-2f5np15b5t35b"
        projectNumber="809593899908"
        engineName={ENGINE_NAME}
        baseConfig={BASE_CONFIG}
        aclConfig={{ name: 'projects/809593899908/locations/global/aclConfig', idpConfig: { idpType: 'GSUITE' } }}
        widgetConfig={{ name: `${ENGINE_NAME}/widgetConfigs/default_search_widget_config`, accessSettings: {} }}
        onUpdated={onUpdated}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Switch to Workforce Identity/i }));
    expect(screen.getByText(/Before You Switch Identity Providers/i)).toBeInTheDocument();
    expect(screen.getByText(/deleted and recreated/i)).toBeInTheDocument();
    expect(screen.getByText(/Principal Access Boundary \(PAB\)/i)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Workforce Pool ID or Resource Name/i), {
      target: { value: 'acme-pool' },
    });
    fireEvent.change(screen.getByLabelText(/Workforce Pool Provider ID or Resource Name/i), {
      target: { value: 'okta-oidc' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Review & Apply WIF/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Switch to WIF' }));

    await waitFor(() => {
      expect(
        screen.getByText(/Step 1 \(aclConfig\) succeeded, but Step 2 \(widgetConfig\.accessSettings\) failed/i),
      ).toBeInTheDocument();
      expect(onUpdated).toHaveBeenCalledTimes(1);
    });
  });

  it('loads and selects discovered Workforce Pool Providers', async () => {
    vi.mocked(api.getWorkforcePoolProviders).mockResolvedValue({
      workforcePoolProviders: [
        {
          name: 'locations/global/workforcePools/acme-pool/providers/okta-prod',
          displayName: 'Okta Prod',
        },
      ],
    });

    render(
      <SaasIdentityCard
        projectId="project-2f5np15b5t35b"
        projectNumber="809593899908"
        engineName={ENGINE_NAME}
        baseConfig={BASE_CONFIG}
        aclConfig={{ name: 'projects/809593899908/locations/global/aclConfig', idpConfig: { idpType: 'GSUITE' } }}
        widgetConfig={{ name: `${ENGINE_NAME}/widgetConfigs/default_search_widget_config`, accessSettings: {} }}
        onUpdated={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Switch to Workforce Identity/i }));
    expect(screen.getByText(/Before You Switch Identity Providers/i)).toBeInTheDocument();
    expect(screen.getByText(/deleted and recreated/i)).toBeInTheDocument();
    expect(screen.getByText(/Principal Access Boundary \(PAB\)/i)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Workforce Pool ID or Resource Name/i), {
      target: { value: 'acme-pool' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Load Providers/i }));

    await waitFor(() => {
      expect(api.getWorkforcePoolProviders).toHaveBeenCalledWith(
        'locations/global/workforcePools/acme-pool',
        BASE_CONFIG,
        true,
      );
      expect(screen.getByRole('button', { name: /Okta Prod \(okta-prod\)/i })).toBeInTheDocument();
    });
  });

  it('aborts safely before updateAclConfig if widgetConfig preflight fails', async () => {
    vi.mocked(api.getWidgetConfig).mockRejectedValue(new Error('403 widgetConfig denied'));

    render(
      <SaasIdentityCard
        projectId="project-2f5np15b5t35b"
        projectNumber="809593899908"
        engineName={ENGINE_NAME}
        baseConfig={BASE_CONFIG}
        aclConfig={{ name: 'projects/809593899908/locations/global/aclConfig', idpConfig: { idpType: 'GSUITE' } }}
        widgetConfig={{ name: `${ENGINE_NAME}/widgetConfigs/default_search_widget_config`, accessSettings: {} }}
        onUpdated={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Switch to Workforce Identity/i }));
    fireEvent.change(screen.getByLabelText(/Workforce Pool ID or Resource Name/i), {
      target: { value: 'acme-pool' },
    });
    fireEvent.change(screen.getByLabelText(/Workforce Pool Provider ID or Resource Name/i), {
      target: { value: 'okta-oidc' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Review & Apply WIF/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Switch to WIF' }));

    await waitFor(() => {
      expect(screen.getByText(/Preflight failed reading widgetConfig/i)).toBeInTheDocument();
      expect(api.updateAclConfig).not.toHaveBeenCalled();
      expect(api.updateWidgetConfig).not.toHaveBeenCalled();
    });
  });

  it('disables IdP switching and shows STATUS UNAVAILABLE when aclConfig failed to load', () => {
    render(
      <SaasIdentityCard
        projectId="project-2f5np15b5t35b"
        projectNumber="809593899908"
        engineName={ENGINE_NAME}
        baseConfig={BASE_CONFIG}
        aclConfig={null}
        widgetConfig={null}
        loadError="aclConfig: 403 Forbidden"
        onUpdated={vi.fn()}
      />,
    );

    expect(screen.getByText('STATUS UNAVAILABLE')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Switch to Workforce Identity/i })).toBeDisabled();
  });
});
