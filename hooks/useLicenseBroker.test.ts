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

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useLicenseBroker } from './useLicenseBroker';
import * as brokerApi from '../services/api/licenseBroker';

vi.mock('../services/api/licenseBroker', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/api/licenseBroker')>();
  return {
    ...actual,
    getBrokerOverview: vi.fn(),
    stageBrokerAllocation: vi.fn(),
    getBrokerAllocationHandoff: vi.fn(),
    cancelBrokerAllocation: vi.fn(),
    enqueueBrokerRetraction: vi.fn(),
    processDailyBrokerRetractions: vi.fn(),
  };
});

const mockedGetOverview = vi.mocked(brokerApi.getBrokerOverview);
const mockedStageAllocation = vi.mocked(brokerApi.stageBrokerAllocation);
const mockedCancelAllocation = vi.mocked(brokerApi.cancelBrokerAllocation);

const MOCK_OVERVIEW: brokerApi.BrokerOverview = {
  demoMode: true,
  billingAccountId: '012345-ABCDEF-678901',
  pools: [
    {
      billingAccountId: '012345-ABCDEF-678901',
      balcName: 'billingAccounts/012345-ABCDEF-678901/billingAccountLicenseConfigs/std',
      balcId: 'std',
      displayName: 'Gemini Enterprise Standard',
      totalSeats: 100,
      distributedSeats: 40,
      availableSeats: 60,
      active30dAcrossTargets: 25,
      reclaimableAcrossTargets: 10,
      currentPstDate: '2026-12-14',
      retractionSlotAvailableToday: true,
      retractionOverrideActive: false,
    },
    {
      billingAccountId: '012345-ABCDEF-678901',
      balcName: 'billingAccounts/012345-ABCDEF-678901/billingAccountLicenseConfigs/plus',
      balcId: 'plus',
      displayName: 'Gemini Enterprise Plus',
      totalSeats: 50,
      distributedSeats: 10,
      availableSeats: 40,
      active30dAcrossTargets: 8,
      reclaimableAcrossTargets: 2,
      currentPstDate: '2026-12-14',
      retractionSlotAvailableToday: false,
      retractionOverrideActive: false,
    },
  ],
  allocations: [
    {
      id: 'std__200000000101__global',
      balcName: 'billingAccounts/012345-ABCDEF-678901/billingAccountLicenseConfigs/std',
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
      id: 'plus__200000000202__us',
      balcName: 'billingAccounts/012345-ABCDEF-678901/billingAccountLicenseConfigs/plus',
      balcId: 'plus',
      recipientName: 'Contoso Labs',
      projectNumber: '200000000202',
      location: 'us',
      recipientAdminEmail: '',
      licenseConfigName: 'projects/200000000202/locations/us/licenseConfigs/lc-plus',
      allocatedSeats: 10,
      pendingSeats: 0,
      assignedSeats: null,
      active30dSeats: null,
      reclaimableSeats: null,
      lastHeartbeatAt: '',
      status: 'ACTIVE',
      createdAt: '2026-12-02T10:00:00Z',
    },
  ],
  retractionQueue: [],
};

describe('hooks/useLicenseBroker', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
  });

  it('pre-fills saved Broker URL without auto-connecting until explicit connect()', async () => {
    brokerApi.setStoredBrokerUrl('012345-ABCDEF-678901', 'https://broker-prod.a.run.app');
    mockedGetOverview.mockResolvedValue(MOCK_OVERVIEW);

    const { result } = renderHook(() => useLicenseBroker('012345-ABCDEF-678901'));

    expect(result.current.brokerUrlInput).toBe('https://broker-prod.a.run.app');
    expect(result.current.isConnected).toBe(false);
    expect(mockedGetOverview).not.toHaveBeenCalled();

    await act(async () => {
      await result.current.connect();
    });

    expect(mockedGetOverview).toHaveBeenCalledWith('https://broker-prod.a.run.app');
    expect(result.current.isConnected).toBe(true);
    expect(result.current.overview?.demoMode).toBe(true);
    expect(result.current.filteredPools).toHaveLength(2);
  });

  it('preserves active connection when billingAccountId auto-selects after load and resolves empty BA from overview', async () => {
    mockedGetOverview.mockResolvedValue(MOCK_OVERVIEW);
    const onResolved = vi.fn();

    const { result, rerender } = renderHook(
      ({ ba }) => useLicenseBroker(ba, onResolved),
      { initialProps: { ba: '' } },
    );

    await act(async () => {
      await result.current.connect('https://broker-prod.a.run.app');
    });

    expect(onResolved).toHaveBeenCalledWith('012345-ABCDEF-678901');
    expect(result.current.isConnected).toBe(true);

    // Billing account auto-populates from "" -> "012345-ABCDEF-678901"
    rerender({ ba: '012345-ABCDEF-678901' });
    expect(result.current.isConnected).toBe(true);
    expect(result.current.connectedBrokerUrl).toBe('https://broker-prod.a.run.app');
    expect(result.current.overview?.billingAccountId).toBe('012345-ABCDEF-678901');

    // Switching to a genuinely different billing account disconnects cleanly
    rerender({ ba: '999999-DIFFER-000000' });
    expect(result.current.isConnected).toBe(false);
  });

  it('auto-refreshes on window focus when an allocation has pending seats', async () => {
    const pendingOverview: brokerApi.BrokerOverview = {
      ...MOCK_OVERVIEW,
      allocations: [
        {
          ...MOCK_OVERVIEW.allocations[0],
          pendingSeats: 15,
          status: 'PENDING_APPROVAL',
        },
      ],
    };
    mockedGetOverview.mockResolvedValue(pendingOverview);

    const { result } = renderHook(() => useLicenseBroker('012345-ABCDEF-678901'));
    await act(async () => {
      await result.current.connect('https://broker-prod.a.run.app');
    });
    expect(mockedGetOverview).toHaveBeenCalledTimes(1);

    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });
    expect(mockedGetOverview).toHaveBeenCalledTimes(2);
  });

  it('filters pools and allocations when selecting a specific pool', async () => {
    mockedGetOverview.mockResolvedValue(MOCK_OVERVIEW);

    const { result } = renderHook(() => useLicenseBroker('012345-ABCDEF-678901'));
    await act(async () => {
      await result.current.connect('https://broker-prod.a.run.app');
    });

    act(() => {
      result.current.setSelectedPoolName(
        'billingAccounts/012345-ABCDEF-678901/billingAccountLicenseConfigs/plus',
      );
    });

    expect(result.current.filteredPools).toHaveLength(1);
    expect(result.current.filteredPools[0].balcId).toBe('plus');
    expect(result.current.filteredAllocations).toHaveLength(1);
    expect(result.current.filteredAllocations[0].recipientName).toBe('Contoso Labs');
  });

  it('surfaces errors without falling back to mock data and clears stored URL on clearSavedUrl()', async () => {
    mockedGetOverview.mockRejectedValue(
      new brokerApi.LicenseBrokerError('Forbidden: billing permission required', 403),
    );

    const { result } = renderHook(() => useLicenseBroker('012345-ABCDEF-678901'));
    await act(async () => {
      await result.current.connect('https://broker-prod.a.run.app');
    });

    expect(result.current.isConnected).toBe(false);
    expect(result.current.overview).toBeNull();
    expect(result.current.error).toContain('billing permission');

    act(() => {
      result.current.clearSavedUrl();
    });
    expect(brokerApi.getStoredBrokerUrl('012345-ABCDEF-678901')).toBe('');
    expect(result.current.brokerUrlInput).toBe('');
  });

  it('stages allocation with #token= link, stores latestStaged in memory only, and refreshes overview', async () => {
    mockedGetOverview.mockResolvedValue(MOCK_OVERVIEW);
    mockedStageAllocation.mockResolvedValue({
      allocationId: 'std__300000000303__eu',
      balcName: 'billingAccounts/012345-ABCDEF-678901/billingAccountLicenseConfigs/std',
      status: 'PENDING_APPROVAL',
      pendingSeats: 15,
      approvalToken: 'tok123',
      approvalPath: '/approve?id=std__300000000303__eu#token=tok123',
      approvalUrl: 'https://broker-prod.a.run.app/approve?id=std__300000000303__eu#token=tok123',
      heartbeatSecret: 'whsec_secret123',
    });

    const { result } = renderHook(() => useLicenseBroker('012345-ABCDEF-678901'));
    await act(async () => {
      await result.current.connect('https://broker-prod.a.run.app');
    });

    await act(async () => {
      await result.current.stageAllocation({
        balcName: 'billingAccounts/012345-ABCDEF-678901/billingAccountLicenseConfigs/std',
        recipientName: 'EU Branch',
        projectNumber: '300000000303',
        location: 'eu',
        seatCount: 15,
      });
    });

    expect(mockedStageAllocation).toHaveBeenCalledTimes(1);
    expect(mockedGetOverview).toHaveBeenCalledTimes(2);
    expect(result.current.latestStaged?.approvalUrl).toContain('#token=tok123');
    // Ensure secrets were never persisted to localStorage
    expect(window.localStorage.getItem(brokerApi.BROKER_URL_STORAGE_KEY)).not.toContain(
      'whsec_secret123',
    );
    expect(window.localStorage.getItem(brokerApi.BROKER_URL_STORAGE_KEY)).not.toContain('tok123');
  });

  it('cancels a pending offer, clears matching latestStaged, and refreshes overview', async () => {
    mockedGetOverview.mockResolvedValue(MOCK_OVERVIEW);
    mockedStageAllocation.mockResolvedValue({
      allocationId: 'std__300000000303__eu',
      balcName: 'billingAccounts/012345-ABCDEF-678901/billingAccountLicenseConfigs/std',
      status: 'PENDING_APPROVAL',
      pendingSeats: 15,
      approvalToken: 'tok123',
      approvalPath: '/approve?id=std__300000000303__eu#token=tok123',
      approvalUrl: 'https://broker-prod.a.run.app/approve?id=std__300000000303__eu#token=tok123',
      approvalExpiresAt: '2099-12-22T00:00:00Z',
      heartbeatSecret: 'whsec_secret123',
    });
    mockedCancelAllocation.mockResolvedValue({
      allocationId: 'std__300000000303__eu',
      status: 'CANCELLED',
      cancelledSeats: 15,
    });

    const { result } = renderHook(() => useLicenseBroker('012345-ABCDEF-678901'));
    await act(async () => {
      await result.current.connect('https://broker-prod.a.run.app');
    });
    await act(async () => {
      await result.current.stageAllocation({
        balcName: 'billingAccounts/012345-ABCDEF-678901/billingAccountLicenseConfigs/std',
        recipientName: 'EU Branch',
        projectNumber: '300000000303',
        location: 'eu',
        seatCount: 15,
      });
    });
    expect(result.current.latestStaged?.allocationId).toBe('std__300000000303__eu');

    await act(async () => {
      await result.current.cancelAllocation('std__300000000303__eu');
    });

    expect(mockedCancelAllocation).toHaveBeenCalledWith(
      'https://broker-prod.a.run.app',
      'std__300000000303__eu',
    );
    expect(result.current.latestStaged).toBeNull();
    expect(mockedGetOverview).toHaveBeenCalledTimes(3);
  });
});
