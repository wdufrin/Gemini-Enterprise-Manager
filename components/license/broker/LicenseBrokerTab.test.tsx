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
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import axe from 'axe-core';
import { LicenseBrokerTab } from './LicenseBrokerTab';
import { AllocationsTab } from '../AllocationsTab';
import * as brokerApi from '../../../services/api/licenseBroker';
import * as apiService from '../../../services/apiService';

vi.mock('../../../services/api/licenseBroker', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../services/api/licenseBroker')>();
  return {
    ...actual,
    getBrokerOverview: vi.fn(),
    fetchClientSeats: vi.fn(),
    stageBrokerAllocation: vi.fn(),
    getBrokerAllocationHandoff: vi.fn(),
    cancelBrokerAllocation: vi.fn(),
    enqueueBrokerRetraction: vi.fn(),
    processDailyBrokerRetractions: vi.fn(),
  };
});

vi.mock('../../../services/apiService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../services/apiService')>();
  return {
    ...actual,
    listBuckets: vi.fn(),
    listCloudRunServices: vi.fn(),
    checkServiceAccountPermissions: vi.fn(),
    uploadFileToGcs: vi.fn(),
    createCloudBuild: vi.fn(),
  };
});

const mockedGetOverview = vi.mocked(brokerApi.getBrokerOverview);
const mockedFetchClientSeats = vi.mocked(brokerApi.fetchClientSeats);
const mockedStageAllocation = vi.mocked(brokerApi.stageBrokerAllocation);
const mockedGetHandoff = vi.mocked(brokerApi.getBrokerAllocationHandoff);
const mockedCancelAllocation = vi.mocked(brokerApi.cancelBrokerAllocation);
const mockedEnqueueRetraction = vi.mocked(brokerApi.enqueueBrokerRetraction);
const mockedProcessDaily = vi.mocked(brokerApi.processDailyBrokerRetractions);
const mockedListBuckets = vi.mocked(apiService.listBuckets);
const mockedListCloudRunServices = vi.mocked(apiService.listCloudRunServices);
const mockedCheckSaPerms = vi.mocked(apiService.checkServiceAccountPermissions);

async function runAxe(container: HTMLElement) {
  return axe.run(container, {
    rules: {
      // jsdom does not compute CSS layout pixel colors; color-contrast is verified in live browser runs
      'color-contrast': { enabled: false },
    },
  });
}

const MOCK_OVERVIEW: brokerApi.BrokerOverview = {
  demoMode: true,
  recipientSignInRequired: true,
  billingAccountId: '012345-6789AB-CDEF01',
  pools: [
    {
      billingAccountId: '012345-6789AB-CDEF01',
      balcName: 'billingAccounts/012345-6789AB-CDEF01/billingAccountLicenseConfigs/std',
      balcId: 'std',
      displayName: 'Gemini Enterprise Standard',
      totalSeats: 100,
      distributedSeats: 65,
      availableSeats: 35,
      active30dAcrossTargets: 25,
      reclaimableAcrossTargets: 10,
      currentPstDate: '2026-12-14',
      retractionSlotAvailableToday: true,
      retractionOverrideActive: false,
    },
    {
      billingAccountId: '012345-6789AB-CDEF01',
      balcName: 'billingAccounts/012345-6789AB-CDEF01/billingAccountLicenseConfigs/plus',
      balcId: 'plus',
      displayName: 'Gemini Enterprise Plus',
      totalSeats: 50,
      distributedSeats: 15,
      availableSeats: 35,
      active30dAcrossTargets: 12,
      reclaimableAcrossTargets: 3,
      currentPstDate: '2026-12-14',
      retractionSlotAvailableToday: false,
      retractionOverrideActive: false,
    },
  ],
  allocations: [
    {
      id: 'std__200000000101__global',
      balcName: 'billingAccounts/012345-6789AB-CDEF01/billingAccountLicenseConfigs/std',
      balcId: 'std',
      recipientName: 'Northwind Financial',
      projectNumber: '200000000101',
      location: 'global',
      recipientAdminEmail: 'admin@northwind.example',
      licenseConfigName: 'projects/200000000101/locations/global/licenseConfigs/lc-std',
      allocatedSeats: 40,
      pendingSeats: 0,
      assignedSeats: 30,
      active30dSeats: 25,
      reclaimableSeats: 10,
      lastHeartbeatAt: '2026-12-14T07:00:00Z',
      status: 'ACTIVE',
      createdAt: '2026-12-01T10:00:00Z',
    },
    {
      id: 'std__200000000999__us',
      balcName: 'billingAccounts/012345-6789AB-CDEF01/billingAccountLicenseConfigs/std',
      balcId: 'std',
      recipientName: 'Unreported Client',
      projectNumber: '200000000999',
      location: 'us',
      recipientAdminEmail: '',
      licenseConfigName: 'projects/200000000999/locations/us/licenseConfigs/lc-unrep',
      allocatedSeats: 25,
      pendingSeats: 5,
      assignedSeats: null,
      active30dSeats: null,
      reclaimableSeats: null,
      lastHeartbeatAt: '',
      status: 'ACTIVE',
      createdAt: '2026-12-03T10:00:00Z',
    },
  ],
  retractionQueue: [
    {
      id: 'ret_abc123',
      balcName: 'billingAccounts/012345-6789AB-CDEF01/billingAccountLicenseConfigs/std',
      allocationId: 'std__200000000101__global',
      recipientName: 'Northwind Financial',
      projectNumber: '200000000101',
      location: 'global',
      seatsToRetract: 10,
      fullRetract: false,
      reason: 'Return unused seats',
      status: 'QUEUED',
      detail: 'Awaiting daily return run',
      createdAt: '2026-12-14T10:00:00Z',
      executedAt: '',
    },
  ],
};

describe('components/license/broker/LicenseBrokerTab', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
  });

  const renderTab = () =>
    render(
      <LicenseBrokerTab
        projectNumber="123456789012"
        projectId="org1-broker-host"
        billingAccountId="012345-6789AB-CDEF01"
        setBillingAccountId={vi.fn()}
        availableBillingAccounts={[
          { name: 'billingAccounts/012345-6789AB-CDEF01', displayName: 'Primary Buyer Account' },
        ]}
        isBillingAccountsLoading={false}
        onBuildTriggered={vi.fn()}
      />,
    );

  it('defaults to read-only Dashboard mode, hides write controls until Admin Mode is clicked, discovers Broker via Find in Project, and passes axe WCAG 2.1 checks', async () => {
    mockedListCloudRunServices.mockImplementation(async (_cfg, region) => {
      if (region === 'us-central1') {
        return {
          services: [
            {
              name: 'projects/org1-broker-host/locations/us-central1/services/ge-license-broker',
              uri: 'https://ge-license-broker-abc-uc.a.run.app',
              location: 'us-central1',
              createTime: '',
              updateTime: '',
            },
          ],
        };
      }
      return { services: [] };
    });
    mockedGetOverview.mockResolvedValue(MOCK_OVERVIEW);

    const { container } = renderTab();

    expect(screen.getByText(/Share Licenses Across Projects/i)).toBeInTheDocument();
    expect(screen.getByText(/Get Started in 3 Simple Steps/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Find in Project/i }));

    await waitFor(() => {
      expect(
        (screen.getByLabelText(/Broker Service URL/i) as HTMLInputElement).value,
      ).toBe('https://ge-license-broker-abc-uc.a.run.app');
    });
    expect(screen.getByText(/confirm your billing account access/i)).toBeInTheDocument();
    expect(mockedGetOverview).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /^Connect$/i }));

    await waitFor(() => {
      expect(screen.getByTestId('broker-demo-mode-banner')).toBeInTheDocument();
    });

    // Connection form collapses to compact 1-line status bar
    expect(screen.queryByLabelText(/Broker Service URL/i)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Change$/i })).toBeInTheDocument();

    // Defaults to clean Dashboard (viewer) mode: KPIs, table, and scheduled returns visible,
    // while ALL write/mutation controls are hidden.
    expect(screen.getByRole('button', { name: /^Dashboard$/i })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getAllByText('Not reported').length).toBeGreaterThanOrEqual(3);
    expect(screen.getByText(/Scheduled Seat Returns/i)).toBeInTheDocument();
    expect(screen.queryByText(/Send Seats to a Team or Client/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Share Link$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Cleanup Kit$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Return Seats\.\.\./i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Take Back/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Cancel offer/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Process Returns Now/i })).not.toBeInTheDocument();

    const dashboardAxe = await runAxe(container);
    expect(dashboardAxe.violations).toEqual([]);

    // Clicking Admin Mode reveals all write controls cleanly
    fireEvent.click(screen.getByRole('button', { name: /^Admin Mode$/i }));
    expect(screen.getByText(/Send Seats to a Team or Client/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Share Link$/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Cleanup Kit$/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Return Seats\.\.\./i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Process Returns Now/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Take Back \(25\)/i })).not.toBeInTheDocument();

    const adminAxe = await runAxe(container);
    expect(adminAxe.violations).toEqual([]);
  });

  it('surfaces a permission error when Find in Project fails across all regions and hides Scheduled Seat Returns when empty', async () => {
    mockedListCloudRunServices.mockRejectedValue(new Error('403 Forbidden'));
    mockedGetOverview.mockResolvedValue({ ...MOCK_OVERVIEW, retractionQueue: [] });

    renderTab();

    fireEvent.click(screen.getByRole('button', { name: /Find in Project/i }));
    await waitFor(() => {
      expect(screen.getByText(/Permission error: could not list Cloud Run services/i)).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText(/Broker Service URL/i), {
      target: { value: 'https://ge-license-broker-abc-uc.a.run.app' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^Connect$/i }));
    await waitFor(() => expect(screen.getByTestId('broker-demo-mode-banner')).toBeInTheDocument());

    // Scheduled Seat Returns card is hidden when queue is empty
    expect(screen.queryByText(/Scheduled Seat Returns/i)).not.toBeInTheDocument();
  });

  it('leaves the admin email optional when the Broker runs with client sign-in off', async () => {
    mockedGetOverview.mockResolvedValue({ ...MOCK_OVERVIEW, recipientSignInRequired: false });

    renderTab();

    fireEvent.change(screen.getByLabelText(/Broker Service URL/i), {
      target: { value: 'https://ge-license-broker-abc-uc.a.run.app' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^Connect$/i }));
    await waitFor(() => expect(screen.getByTestId('broker-demo-mode-banner')).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: /^Admin Mode$/i }));
    expect(screen.getByLabelText(/Their Admin.s Email \(optional\)/i)).not.toBeRequired();
  });

  it('creates #token= link with required admin email, copies invite email, supports partial Take Back with RETURN and Process with PROCESS', async () => {
    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: writeTextMock },
      configurable: true,
    });

    mockedGetOverview.mockResolvedValue(MOCK_OVERVIEW);
    mockedStageAllocation.mockResolvedValue({
      allocationId: 'std__300000000303__eu',
      balcName: 'billingAccounts/012345-6789AB-CDEF01/billingAccountLicenseConfigs/std',
      status: 'PENDING_APPROVAL',
      pendingSeats: 20,
      approvalToken: 'tok-xyz',
      approvalPath: '/approve?id=std__300000000303__eu#token=tok-xyz',
      approvalUrl:
        'https://ge-license-broker-abc-uc.a.run.app/approve?id=std__300000000303__eu#token=tok-xyz',
      approvalExpiresAt: '2099-12-22T00:00:00Z',
      heartbeatSecret: 'whsec_derived_secret_123456',
    });
    mockedEnqueueRetraction.mockResolvedValue({
      queueId: 'ret_new99',
      allocationId: 'std__200000000101__global',
      balcName: 'billingAccounts/012345-6789AB-CDEF01/billingAccountLicenseConfigs/std',
      status: 'QUEUED',
      seatsToRetract: 4,
    });
    mockedProcessDaily.mockResolvedValue({
      executed: [],
      deferred: [],
      failed: [
        {
          balcName: 'billingAccounts/012345-6789AB-CDEF01/billingAccountLicenseConfigs/std',
          allocationId: 'std__200000000101__global',
          recipientName: 'Northwind Financial',
          coalescedIds: ['ret_abc123'],
          error: 'Seats became assigned prior to drain',
        },
      ],
    });

    renderTab();

    fireEvent.change(screen.getByLabelText(/Broker Service URL/i), {
      target: { value: 'https://ge-license-broker-abc-uc.a.run.app' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^Connect$/i }));
    await waitFor(() => expect(screen.getByTestId('broker-demo-mode-banner')).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: /^Admin Mode$/i }));

    // Create Approval Link (admin email is required: the client signs in with it)
    expect(screen.getByLabelText(/Their Admin.s Email/i)).toBeRequired();
    fireEvent.change(screen.getByLabelText(/Their Admin.s Email/i), {
      target: { value: 'admin@fabrikam.example' },
    });
    fireEvent.change(screen.getByLabelText(/Team or Client Name/i), {
      target: { value: 'Fabrikam EU' },
    });
    fireEvent.change(screen.getByLabelText(/Their GCP Project Number/i), {
      target: { value: '300000000303' },
    });
    fireEvent.change(screen.getByLabelText(/^Region$/i), {
      target: { value: 'eu' },
    });
    fireEvent.change(screen.getByLabelText(/Number of Seats/i), {
      target: { value: '20' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Create Approval Link/i }));

    await waitFor(() => {
      expect(mockedStageAllocation).toHaveBeenCalledWith(
        'https://ge-license-broker-abc-uc.a.run.app',
        expect.objectContaining({
          recipientName: 'Fabrikam EU',
          projectNumber: '300000000303',
          location: 'eu',
          seatCount: 20,
          recipientAdminEmail: 'admin@fabrikam.example',
        }),
      );
    });

    const approveInput = screen.getByLabelText(/^Approval Link$/i) as HTMLInputElement;
    expect(approveInput.value).toContain('/approve?id=std__300000000303__eu#token=tok-xyz');
    expect(screen.getByText(/Link expires on Dec 22, 2099/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Copy Invite Email/i }));
    expect(writeTextMock).toHaveBeenCalledWith(
      expect.stringContaining('/approve?id=std__300000000303__eu#token=tok-xyz'),
    );
    expect(writeTextMock).toHaveBeenCalledWith(
      expect.stringContaining('This approval link expires on Dec 22, 2099'),
    );
    expect(writeTextMock).toHaveBeenCalledWith(
      expect.stringContaining('Sign in with Google when asked'),
    );

    fireEvent.click(screen.getByRole('button', { name: /^Close$/i }));
    expect(screen.queryByLabelText(/^Approval Link$/i)).not.toBeInTheDocument();

    // Take Back allows choosing partial seat count (4 of 10) and requires typing RETURN
    fireEvent.click(screen.getByRole('button', { name: /Take Back \(10\)/i }));
    fireEvent.change(screen.getByLabelText(/Seats to take back/i), {
      target: { value: '4' },
    });
    const retractConfirmBtn = screen.getByRole('button', { name: /Schedule Seat Return/i });
    expect(retractConfirmBtn).toBeDisabled();

    fireEvent.change(screen.getByPlaceholderText(/Type RETURN to confirm/i), {
      target: { value: 'RETURN' },
    });
    expect(retractConfirmBtn).toBeEnabled();
    fireEvent.click(retractConfirmBtn);

    await waitFor(() =>
      expect(mockedEnqueueRetraction).toHaveBeenCalledWith(
        'https://ge-license-broker-abc-uc.a.run.app',
        expect.objectContaining({
          allocationId: 'std__200000000101__global',
          seatsToRetract: 4,
          fullRetract: false,
        }),
      ),
    );

    // Process Returns Now requires typing PROCESS
    fireEvent.click(screen.getByRole('button', { name: /Process Returns Now/i }));
    const dialog = screen.getByRole('dialog');
    const drainConfirmBtn = within(dialog).getByRole('button', { name: /Process Returns Now/i });
    expect(drainConfirmBtn).toBeDisabled();

    fireEvent.change(screen.getByPlaceholderText(/Type PROCESS to confirm/i), {
      target: { value: 'PROCESS' },
    });
    fireEvent.click(drainConfirmBtn);

    await waitFor(() => expect(mockedProcessDaily).toHaveBeenCalledTimes(1));
    expect(screen.getByText(/failed 1/i)).toBeInTheDocument();
  });

  it('keeps Client Project ID blank on Cleanup Kit prefill, auto-opens Advanced Settings on hidden validation failure, and passes axe WCAG checks', async () => {
    mockedGetOverview.mockResolvedValue(MOCK_OVERVIEW);
    mockedGetHandoff.mockResolvedValue({
      allocationId: 'std__200000000101__global',
      balcName: 'billingAccounts/012345-6789AB-CDEF01/billingAccountLicenseConfigs/std',
      projectNumber: '200000000101',
      location: 'global',
      recipientName: 'Northwind Financial',
      licenseConfigName: 'projects/200000000101/locations/global/licenseConfigs/lc-std',
      status: 'ACTIVE',
      pendingSeats: 0,
      approvalToken: '',
      approvalPath: '',
      approvalUrl: '',
      heartbeatSecret: 'whsec_0123456789abcdef0123456789abcdef',
    });
    mockedListBuckets.mockResolvedValue({
      items: [{ id: 'b1', name: 'org1-staging-bucket' }],
    });
    mockedCheckSaPerms.mockResolvedValue({ hasAll: true, missing: [] });

    const { container } = renderTab();

    // Connect and click Cleanup Kit on active row -> opens Setup & Downloads without numeric Project ID
    fireEvent.change(screen.getByLabelText(/Broker Service URL/i), {
      target: { value: 'https://ge-license-broker-abc-uc.a.run.app' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^Connect$/i }));
    await waitFor(() => expect(screen.getByTestId('broker-demo-mode-banner')).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: /^Admin Mode$/i }));
    fireEvent.click(screen.getByRole('button', { name: /^Cleanup Kit$/i }));
    await waitFor(() =>
      expect(
        screen.getByText(/Optional: Client Auto-Cleanup & Usage Sync Kit/i),
      ).toBeInTheDocument(),
    );

    expect((screen.getByLabelText(/Client Project ID/i) as HTMLInputElement).value).toBe('');
    expect((screen.getByLabelText(/Never-Activated Days/i) as HTMLInputElement).value).toBe('7');
    expect(screen.getByText(/Project number 200000000101/i)).toBeInTheDocument();

    // Open Advanced Settings on Card 1, put invalid origin, collapse it, then click Download -> auto-reopens!
    const advancedButtons = screen.getAllByRole('button', { name: /Advanced Settings/i });
    fireEvent.click(advancedButtons[0]);
    fireEvent.change(screen.getByLabelText(/Allowed GEM Origins/i), {
      target: { value: 'http://insecure.example.com' },
    });
    fireEvent.click(advancedButtons[0]);
    expect(screen.queryByLabelText(/Allowed GEM Origins/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Download Broker Setup Kit/i }));
    await waitFor(() => {
      expect(screen.getByLabelText(/Allowed GEM Origins/i)).toBeInTheDocument();
    });

    // Cloud Build preflight without billing.admin + reset on Host Project ID change
    fireEvent.click(
      screen.getByRole('button', { name: /Update Broker Image via Cloud Build/i }),
    );
    fireEvent.click(screen.getByRole('button', { name: /Check Cloud Build Access/i }));
    await waitFor(() => {
      expect(mockedCheckSaPerms).toHaveBeenCalledWith(
        'org1-broker-host',
        '123456789012@cloudbuild.gserviceaccount.com',
        ['roles/run.admin', 'roles/artifactregistry.writer', 'roles/iam.serviceAccountUser'],
      );
    });
    expect(screen.getByText(/no Billing Admin role needed/i)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Host Project ID/i), {
      target: { value: 'org1-other-host' },
    });
    expect(screen.queryByText(/no Billing Admin role needed/i)).not.toBeInTheDocument();

    const axeResults = await runAxe(container);
    expect(axeResults.violations).toEqual([]);
  });

  it('displays simplified License Broker warning banner in AllocationsTab when Broker URL is configured', () => {
    const onOpenBroker = vi.fn();
    const baseProps = {
      projectNumber: '123456789012',
      billingAccountId: '012345-6789AB-CDEF01',
      setBillingAccountId: vi.fn(),
      availableBillingAccounts: [
        { name: 'billingAccounts/012345-6789AB-CDEF01', displayName: 'Primary Buyer Account' },
      ],
      isBillingAccountsLoading: false,
      hasBillingPermission: true,
      setHasBillingPermission: vi.fn(),
      isBillingLoading: false,
      billingConfigs: [],
      setBillingConfigs: vi.fn(),
      projectNames: {},
      fetchBillingConfigs: vi.fn(),
      setDistributeModalProps: vi.fn(),
      setRetractModalProps: vi.fn(),
      onOpenLicenseBroker: onOpenBroker,
    };

    const { rerender } = render(<AllocationsTab {...baseProps} />);
    expect(screen.queryByTestId('broker-pst-conflict-banner')).not.toBeInTheDocument();

    brokerApi.setStoredBrokerUrl(
      '012345-6789AB-CDEF01',
      'https://ge-license-broker-abc-uc.a.run.app',
    );
    rerender(<AllocationsTab {...baseProps} />);

    expect(screen.getByTestId('broker-pst-conflict-banner')).toBeInTheDocument();
    expect(screen.getByText(/Managed by License Broker:/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Go to License Broker/i }));
    expect(onOpenBroker).toHaveBeenCalledTimes(1);
  });

  it('shows Link expired + Create New Link on expired pending rows and supports Cancel offer confirmation', async () => {
    const expiredOverview: brokerApi.BrokerOverview = {
      ...MOCK_OVERVIEW,
      allocations: [
        {
          id: 'std__200000000888__global',
          balcName: 'billingAccounts/012345-6789AB-CDEF01/billingAccountLicenseConfigs/std',
          balcId: 'std',
          recipientName: 'Expired Partner',
          projectNumber: '200000000888',
          location: 'global',
          recipientAdminEmail: 'it@expired.example',
          licenseConfigName: '',
          allocatedSeats: 0,
          pendingSeats: 12,
          assignedSeats: null,
          active30dSeats: null,
          reclaimableSeats: null,
          lastHeartbeatAt: '',
          approvalExpiresAt: '2020-01-01T00:00:00Z',
          status: 'PENDING_APPROVAL',
          createdAt: '2019-12-20T00:00:00Z',
        },
      ],
      retractionQueue: [],
    };
    mockedGetOverview.mockResolvedValue(expiredOverview);
    mockedStageAllocation.mockResolvedValue({
      allocationId: 'std__200000000888__global',
      balcName: 'billingAccounts/012345-6789AB-CDEF01/billingAccountLicenseConfigs/std',
      status: 'PENDING_APPROVAL',
      pendingSeats: 12,
      approvalToken: 'fresh-tok',
      approvalPath: '/approve?id=std__200000000888__global#token=fresh-tok',
      approvalUrl:
        'https://ge-license-broker-abc-uc.a.run.app/approve?id=std__200000000888__global#token=fresh-tok',
      approvalExpiresAt: '2099-12-30T00:00:00Z',
      heartbeatSecret: 'whsec_fresh_secret',
    });
    mockedCancelAllocation.mockResolvedValue({
      allocationId: 'std__200000000888__global',
      status: 'CANCELLED',
      cancelledSeats: 12,
    });

    const { container } = renderTab();
    fireEvent.change(screen.getByLabelText(/Broker Service URL/i), {
      target: { value: 'https://ge-license-broker-abc-uc.a.run.app' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^Connect$/i }));
    await waitFor(() => expect(screen.getByText('Link expired')).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: /^Admin Mode$/i }));

    // Create New Link re-stages a fresh link for the expired offer
    fireEvent.click(screen.getByRole('button', { name: /Create New Link/i }));
    await waitFor(() => {
      expect(mockedStageAllocation).toHaveBeenCalledWith(
        'https://ge-license-broker-abc-uc.a.run.app',
        expect.objectContaining({
          recipientName: 'Expired Partner',
          projectNumber: '200000000888',
          seatCount: 12,
        }),
      );
    });
    expect(screen.getByText(/Link expires on Dec 30, 2099/i)).toBeInTheDocument();

    // Cancel offer opens confirmation modal requiring CANCEL
    fireEvent.click(screen.getByRole('button', { name: /Cancel offer/i }));
    const cancelDialog = screen.getByRole('dialog');
    const confirmCancelBtn = within(cancelDialog).getByRole('button', { name: /Cancel Offer/i });
    expect(confirmCancelBtn).toBeDisabled();

    fireEvent.change(screen.getByPlaceholderText(/Type CANCEL to confirm/i), {
      target: { value: 'CANCEL' },
    });
    expect(confirmCancelBtn).toBeEnabled();
    fireEvent.click(confirmCancelBtn);

    await waitFor(() => {
      expect(mockedCancelAllocation).toHaveBeenCalledWith(
        'https://ge-license-broker-abc-uc.a.run.app',
        'std__200000000888__global',
      );
    });
    expect(screen.getByText(/Cancelled the pending offer of 12 seat\(s\)/i)).toBeInTheDocument();

    const axeResults = await runAxe(container);
    expect(axeResults.violations).toEqual([]);
  });

  it('renders Seats Received client UI from /api/client/seats, handles errors cleanly, and passes axe WCAG 2.1 checks', async () => {
    mockedFetchClientSeats.mockResolvedValueOnce({
      from: 'Acme Platform',
      clientName: 'Northwind Financial',
      projectNumber: '123456789012',
      seatsHeld: 40,
      seatsWaiting: 5,
      seatsReturned: 10,
      holdings: [
        {
          pool: 'Gemini Enterprise Standard',
          region: 'global',
          seats: 40,
          assigned: 30,
          usedLast30Days: 25,
          usageReportedAt: '2026-12-14T07:00:00Z',
        },
        {
          pool: 'Gemini Enterprise Plus',
          region: 'eu',
          seats: 10,
          assigned: null,
          usedLast30Days: null,
          usageReportedAt: '',
        },
      ],
      offers: [
        {
          seats: 5,
          pool: 'Gemini Enterprise Plus',
          expiresAt: '2099-12-22T00:00:00Z',
        },
      ],
      received: [
        {
          seats: 50,
          pool: 'Gemini Enterprise Standard',
          acceptedAt: '2026-12-01T10:00:00Z',
        },
      ],
      returned: [
        {
          seats: 10,
          pool: 'Gemini Enterprise Standard',
          returnedAt: '2026-12-10T07:00:00Z',
        },
      ],
      demoMode: true,
    });

    const { container } = renderTab();

    // Switch to Seats Received sub-view
    fireEvent.click(screen.getByRole('button', { name: /^Seats Received$/i }));
    expect(screen.getByText(/View Seats Shared With Your Project/i)).toBeInTheDocument();
    expect((screen.getByLabelText(/Target Project Number/i) as HTMLInputElement).value).toBe(
      '123456789012',
    );

    fireEvent.change(screen.getByLabelText(/Broker Service URL/i), {
      target: { value: 'https://ge-license-broker-abc-uc.a.run.app' },
    });
    expect(screen.getByText(/confirm your Viewer access to project/i)).toBeInTheDocument();
    expect(mockedFetchClientSeats).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /^View Seats$/i }));

    await waitFor(() => {
      expect(mockedFetchClientSeats).toHaveBeenCalledWith(
        'https://ge-license-broker-abc-uc.a.run.app',
        '123456789012',
      );
    });

    expect(screen.getByTestId('broker-client-demo-mode-banner')).toBeInTheDocument();
    expect(screen.getByText(/5 Seats Waiting for Approval/i)).toBeInTheDocument();
    expect(screen.getByText(/Received Seat Pools/i)).toBeInTheDocument();
    expect(screen.getByText('Reporting')).toBeInTheDocument();
    expect(screen.getByText('Not set up')).toBeInTheDocument();
    expect(screen.getByText(/Seats Received History/i)).toBeInTheDocument();
    expect(screen.getByText(/Seats Returned History/i)).toBeInTheDocument();

    const standaloneLinks = screen.getAllByRole('link', { name: /Open Standalone Page/i });
    expect(standaloneLinks[0]).toHaveAttribute(
      'href',
      'https://ge-license-broker-abc-uc.a.run.app/seats?project=123456789012',
    );

    const axeResults = await runAxe(container);
    expect(axeResults.violations).toEqual([]);

    // Quick action jumps to Setup & Downloads
    fireEvent.click(screen.getByRole('button', { name: /Set Up Auto-Cleanup Job/i }));
    expect(
      screen.getByText(/Optional: Client Auto-Cleanup & Usage Sync Kit/i),
    ).toBeInTheDocument();
  });

  it('surfaces client seats 403 error cleanly with standalone page fallback and zero mock data', async () => {
    mockedFetchClientSeats.mockRejectedValueOnce(
      new brokerApi.LicenseBrokerError(
        'Could not view seats for this project. Make sure your Google account has Viewer access to this project and that this project has seats shared by this Broker.',
        403,
      ),
    );

    renderTab();
    fireEvent.click(screen.getByRole('button', { name: /^Seats Received$/i }));
    fireEvent.change(screen.getByLabelText(/Broker Service URL/i), {
      target: { value: 'https://ge-license-broker-abc-uc.a.run.app' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^View Seats$/i }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/Viewer access/i);
    });
    expect(screen.queryByText(/Received Seat Pools/i)).not.toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: /Open Standalone Page/i }).length).toBeGreaterThan(
      0,
    );
  });
});
