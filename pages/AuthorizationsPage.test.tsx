import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import AuthorizationsPage from './AuthorizationsPage';
import WorkforcePoolValidator from '../components/tools/WorkforcePoolValidator';
import * as api from '../services/apiService';

vi.mock('../services/apiService', () => ({
  listAuthorizations: vi.fn(),
  listResources: vi.fn(),
  getAuthorization: vi.fn(),
  deleteAuthorization: vi.fn(),
  createAuthorization: vi.fn(),
  updateAuthorization: vi.fn(),
  validateWorkforcePool: vi.fn(),
}));

describe('AuthorizationsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.listResources).mockResolvedValue({ collections: [] });
  });

  it('renders plain-English onboarding empty state with serverSideOauth2 explanation and Create CTA when 0 authorizations exist', async () => {
    vi.mocked(api.listAuthorizations).mockResolvedValue({ authorizations: [] });

    render(<AuthorizationsPage projectNumber="12345" projectId="test-proj" />);

    const emptyState = await screen.findByTestId('auth-empty-state');
    expect(emptyState).toBeInTheDocument();
    expect(emptyState).toHaveTextContent('No authorizations found for the provided project number.');
    expect(emptyState).toHaveTextContent('serverSideOauth2');

    const ctaBtn = screen.getByTestId('auth-empty-create-cta');
    fireEvent.click(ctaBtn);

    expect(await screen.findByText(/Create New Authorization/i)).toBeInTheDocument();
  });

  it('deduplicates authorizations across regions and opens ViewAuthModal', async () => {
    const sampleAuth = {
      name: 'projects/12345/locations/global/authorizations/jira-oauth',
      displayName: 'Jira OAuth',
      serverSideOauth2: {
        clientId: 'jira-client-id-999',
        authorizationUri: 'https://auth.atlassian.com/authorize',
        tokenUri: 'https://auth.atlassian.com/oauth/token',
      },
    };

    vi.mocked(api.listAuthorizations).mockResolvedValue({
      authorizations: [sampleAuth],
    });
    vi.mocked(api.getAuthorization).mockResolvedValue(sampleAuth);

    render(<AuthorizationsPage projectNumber="12345" projectId="test-proj" />);

    expect(await screen.findByText('jira-oauth')).toBeInTheDocument();
    expect(screen.getAllByText('jira-client-id-999')).toHaveLength(1);

    // Open ViewAuthModal
    fireEvent.click(screen.getByRole('button', { name: /^View$/i }));
    expect(await screen.findByText(/Configuration Details/i)).toBeInTheDocument();
  });

  it('surfaces regional 403 error in PartialResultsBanner when EU region fails while global succeeds', async () => {
    vi.mocked(api.listAuthorizations).mockImplementation(({ appLocation }: { appLocation: string }) => {
      if (appLocation === 'eu') {
        return Promise.reject(new Error('403 Forbidden: EU location policy blocked'));
      }
      return Promise.resolve({
        authorizations:
          appLocation === 'global'
            ? [
                {
                  name: 'projects/12345/locations/global/authorizations/global-auth',
                  serverSideOauth2: {
                    clientId: 'global-client',
                    authorizationUri: 'https://example.com/auth',
                    tokenUri: 'https://example.com/token',
                  },
                },
              ]
            : [],
      });
    });

    render(<AuthorizationsPage projectNumber="12345" projectId="test-proj" />);

    expect(await screen.findByText('global-auth')).toBeInTheDocument();
    const showDetailsBtn = await screen.findByRole('button', { name: /Show details/i });
    fireEvent.click(showDetailsBtn);

    expect(await screen.findByText(/403 Forbidden: EU location policy blocked/i)).toBeInTheDocument();
  });

  it('renders responsive table-fixed layout with truncated long Client IDs and supports column show/hide toggling', async () => {
    const longClientId = '123456789012-abcdefghijklmnopqrstuvwxyz0123456789.apps.googleusercontent.com';
    const sampleAuth = {
      name: 'projects/12345/locations/global/authorizations/long-google-oauth-authorization-id',
      displayName: 'Google Workspace OAuth',
      serverSideOauth2: {
        clientId: longClientId,
        authorizationUri: 'https://accounts.google.com/o/oauth2/v2/auth',
        tokenUri: 'https://oauth2.googleapis.com/token',
      },
    };

    vi.mocked(api.listAuthorizations).mockResolvedValue({
      authorizations: [sampleAuth],
    });

    render(<AuthorizationsPage projectNumber="12345" projectId="test-proj" />);

    const authIdEl = await screen.findByText('long-google-oauth-authorization-id');
    expect(authIdEl).toHaveAttribute('title', 'long-google-oauth-authorization-id');

    const table = screen.getByRole('table');
    expect(table.className).toContain('table-fixed');
    expect(table.className).toContain('w-full');

    const clientIdEl = screen.getByText(longClientId);
    expect(clientIdEl).toHaveAttribute('title', longClientId);
    expect(clientIdEl.className).toContain('truncate');

    // Open column picker and hide Client ID column
    fireEvent.click(screen.getByRole('button', { name: /Toggle authorization table columns/i }));
    const clientIdCheckbox = screen.getByLabelText('Client ID');
    expect(clientIdCheckbox).toBeChecked();

    fireEvent.click(clientIdCheckbox);
    expect(screen.queryByText(longClientId)).not.toBeInTheDocument();

    // Re-enable Client ID column
    fireEvent.click(clientIdCheckbox);
    expect(screen.getByText(longClientId)).toBeInTheDocument();
  });

  it('filters authorizations client-side by ID, Client ID, or URI and switches to Workforce Pool Validator tab', async () => {
    vi.mocked(api.listAuthorizations).mockResolvedValue({
      authorizations: [
        {
          name: 'projects/12345/locations/global/authorizations/jira-oauth',
          displayName: 'Jira OAuth',
          serverSideOauth2: {
            clientId: 'jira-client-id-111',
            authorizationUri: 'https://auth.atlassian.com/authorize',
            tokenUri: 'https://auth.atlassian.com/oauth/token',
          },
        },
        {
          name: 'projects/12345/locations/global/authorizations/servicenow-oauth',
          displayName: 'ServiceNow OAuth',
          serverSideOauth2: {
            clientId: 'snow-client-id-222',
            authorizationUri: 'https://acme.service-now.com/oauth_auth.do',
            tokenUri: 'https://acme.service-now.com/oauth_token.do',
          },
        },
      ],
    });

    render(<AuthorizationsPage projectNumber="12345" projectId="test-proj" />);

    expect(screen.getByRole('heading', { name: 'Authorizations' })).toBeInTheDocument();
    expect(await screen.findByText('jira-oauth')).toBeInTheDocument();
    expect(screen.getByText('servicenow-oauth')).toBeInTheDocument();

    // Filter by URI substring
    const filterInput = screen.getByLabelText('Filter authorizations');
    fireEvent.change(filterInput, { target: { value: 'service-now.com' } });
    expect(screen.getByText('servicenow-oauth')).toBeInTheDocument();
    expect(screen.queryByText('jira-oauth')).not.toBeInTheDocument();

    // Switch to Workforce Pool Validator tab via canonical Tabs
    fireEvent.click(screen.getByRole('tab', { name: /Workforce Pool Validator/i }));
    expect(screen.queryByText('servicenow-oauth')).not.toBeInTheDocument();
  });

  it('re-fetches authorizations when ScopeBar location changes to DRZ regions (ca, sg) even after initial hasLoaded is true', async () => {
    vi.mocked(api.listAuthorizations).mockImplementation(async ({ appLocation }: { appLocation: string }) => {
      if (appLocation === 'ca') {
        return {
          authorizations: [
            {
              name: 'projects/12345/locations/ca/authorizations/canada-oauth',
              displayName: 'Canada OAuth',
              serverSideOauth2: {
                clientId: 'ca-client-id',
                authorizationUri: 'https://ca.example.com/auth',
                tokenUri: 'https://ca.example.com/token',
              },
            },
          ],
        };
      }
      if (appLocation === 'sg') {
        return {
          authorizations: [
            {
              name: 'projects/12345/locations/sg/authorizations/singapore-oauth',
              displayName: 'Singapore OAuth',
              serverSideOauth2: {
                clientId: 'sg-client-id',
                authorizationUri: 'https://sg.example.com/auth',
                tokenUri: 'https://sg.example.com/token',
              },
            },
          ],
        };
      }
      return { authorizations: [] };
    });

    render(<AuthorizationsPage projectNumber="12345" projectId="test-proj" />);

    expect(await screen.findByTestId('auth-empty-state')).toBeInTheDocument();

    const regionSelect = screen.getByLabelText('Region') as HTMLSelectElement;
    fireEvent.change(regionSelect, { target: { value: 'ca' } });

    expect(await screen.findByText('canada-oauth')).toBeInTheDocument();
    expect(api.listAuthorizations).toHaveBeenCalledWith(expect.objectContaining({ appLocation: 'ca' }));

    fireEvent.change(regionSelect, { target: { value: 'sg' } });
    expect(await screen.findByText('singapore-oauth')).toBeInTheDocument();
    expect(api.listAuthorizations).toHaveBeenCalledWith(expect.objectContaining({ appLocation: 'sg' }));

    // Switching back to ca must re-fetch ca rather than showing stale empty list
    fireEvent.change(regionSelect, { target: { value: 'ca' } });
    expect(await screen.findByText('canada-oauth')).toBeInTheDocument();
  });

  it('flags DELETED and disabled Workforce Pools as errors/warnings instead of showing "Pool Found!" (negative test)', async () => {
    const config = {
      projectId: 'test-proj',
      appLocation: 'global',
      collectionId: 'default_collection',
      appId: '',
      assistantId: 'default_assistant',
    };

    vi.mocked(api.validateWorkforcePool).mockResolvedValueOnce({
      name: 'locations/global/workforcePools/deleted-pool',
      state: 'DELETED',
      disabled: false,
    });

    render(<WorkforcePoolValidator config={config} />);

    const input = screen.getByLabelText(/Workforce Pool Name/i);
    const validateBtn = screen.getByRole('button', { name: /Validate/i });

    fireEvent.change(input, { target: { value: 'locations/global/workforcePools/deleted-pool' } });
    fireEvent.click(validateBtn);

    const deletedAlert = await screen.findByTestId('workforce-pool-status-deleted');
    expect(deletedAlert).toHaveTextContent(/Pool Deleted/i);
    expect(screen.queryByText('Pool Found!')).not.toBeInTheDocument();

    vi.mocked(api.validateWorkforcePool).mockResolvedValueOnce({
      name: 'locations/global/workforcePools/disabled-pool',
      state: 'ACTIVE',
      disabled: true,
    });
    fireEvent.change(input, { target: { value: 'locations/global/workforcePools/disabled-pool' } });
    fireEvent.click(validateBtn);

    const disabledAlert = await screen.findByTestId('workforce-pool-status-disabled');
    expect(disabledAlert).toHaveTextContent(/Pool Disabled/i);
    expect(screen.queryByText('Pool Found!')).not.toBeInTheDocument();

    vi.mocked(api.validateWorkforcePool).mockResolvedValueOnce({
      name: 'locations/global/workforcePools/active-pool',
      state: 'ACTIVE',
      disabled: false,
    });
    fireEvent.change(input, { target: { value: 'locations/global/workforcePools/active-pool' } });
    fireEvent.click(validateBtn);

    await waitFor(() => {
      expect(screen.getByTestId('workforce-pool-status-active')).toHaveTextContent('Pool Found!');
    });
  });
});


