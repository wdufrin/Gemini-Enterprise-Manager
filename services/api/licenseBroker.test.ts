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

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  BROKER_URL_STORAGE_KEY,
  LicenseBrokerError,
  cancelBrokerAllocation,
  enqueueBrokerRetraction,
  fetchClientSeats,
  getBrokerAllocationHandoff,
  getBrokerOverview,
  getStoredBrokerUrl,
  processDailyBrokerRetractions,
  setStoredBrokerUrl,
  stageBrokerAllocation,
  validateBrokerUrl,
} from './licenseBroker';
import * as coreApi from './core';

vi.mock('../gapiService', () => ({
  getGapiClient: vi.fn().mockResolvedValue({
    getToken: () => ({ access_token: 'mock-oauth-token' }),
  }),
}));

vi.mock('./core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./core')>();
  return {
    ...actual,
    notifyAuthExpired: vi.fn(),
  };
});

const mockedNotifyAuthExpired = vi.mocked(coreApi.notifyAuthExpired);

describe('services/api/licenseBroker', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  describe('validateBrokerUrl', () => {
    it('accepts valid HTTPS Cloud Run URLs and strips trailing slashes', () => {
      const res = validateBrokerUrl('https://ge-license-broker-abc-uc.a.run.app///');
      expect(res).toEqual({
        normalizedUrl: 'https://ge-license-broker-abc-uc.a.run.app',
        hostname: 'ge-license-broker-abc-uc.a.run.app',
        isGoogleHosted: true,
      });
    });

    it('accepts custom HTTPS origins and flags isGoogleHosted=false', () => {
      const res = validateBrokerUrl('https://broker.corp.example.com');
      expect(res).toEqual({
        normalizedUrl: 'https://broker.corp.example.com',
        hostname: 'broker.corp.example.com',
        isGoogleHosted: false,
      });
    });

    it('rejects plaintext HTTP, embedded credentials, query strings, and fragments', () => {
      expect(() => validateBrokerUrl('http://ge-license-broker-abc-uc.a.run.app')).toThrow(
        LicenseBrokerError,
      );
      expect(() =>
        validateBrokerUrl('https://user:pass@ge-license-broker-abc-uc.a.run.app'),
      ).toThrow(LicenseBrokerError);
      expect(() =>
        validateBrokerUrl('https://ge-license-broker-abc-uc.a.run.app?foo=bar'),
      ).toThrow(LicenseBrokerError);
      expect(() =>
        validateBrokerUrl('https://ge-license-broker-abc-uc.a.run.app#frag'),
      ).toThrow(LicenseBrokerError);
    });
  });

  describe('per-billing-account localStorage mapping', () => {
    it('stores, reads, and clears Broker URLs keyed by billingAccountId', () => {
      expect(getStoredBrokerUrl('012345-ABCDEF-678901')).toBe('');

      setStoredBrokerUrl('012345-ABCDEF-678901', 'https://broker-1.a.run.app/');
      expect(getStoredBrokerUrl('012345-ABCDEF-678901')).toBe('https://broker-1.a.run.app');
      expect(getStoredBrokerUrl('OTHER-BA')).toBe('');

      setStoredBrokerUrl('012345-ABCDEF-678901', '');
      expect(getStoredBrokerUrl('012345-ABCDEF-678901')).toBe('');
    });

    it('ignores invalid non-HTTPS entries in localStorage', () => {
      window.localStorage.setItem(
        BROKER_URL_STORAGE_KEY,
        JSON.stringify({ 'BA-1': 'http://insecure.example.com' }),
      );
      expect(getStoredBrokerUrl('BA-1')).toBe('');
    });
  });

  describe('authenticated Broker API methods', () => {
    it('sends caller OAuth bearer token with redirect:error on getBrokerOverview', async () => {
      const overview = {
        demoMode: true,
        billingAccountId: '012345-ABCDEF-678901',
        pools: [],
        allocations: [],
        retractionQueue: [],
      };
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        text: async () => JSON.stringify(overview),
      });
      global.fetch = mockFetch as unknown as typeof fetch;

      const result = await getBrokerOverview('https://broker-1.a.run.app');
      expect(result).toEqual(overview);
      expect(mockFetch).toHaveBeenCalledWith(
        'https://broker-1.a.run.app/api/overview',
        expect.objectContaining({
          method: 'GET',
          mode: 'cors',
          redirect: 'error',
          headers: expect.objectContaining({
            Authorization: 'Bearer mock-oauth-token',
          }),
        }),
      );
    });

    it('calls notifyAuthExpired on HTTP 401 and never falls back to mock data on errors', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
        text: async () => JSON.stringify({ error: 'Invalid or expired Google OAuth token.' }),
      }) as unknown as typeof fetch;

      await expect(getBrokerOverview('https://broker-1.a.run.app')).rejects.toThrow(
        'Invalid or expired Google OAuth token.',
      );
      expect(mockedNotifyAuthExpired).toHaveBeenCalledTimes(1);

      mockedNotifyAuthExpired.mockClear();
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 403,
        text: async () => JSON.stringify({ error: 'Missing billing permission' }),
      }) as unknown as typeof fetch;

      await expect(getBrokerOverview('https://broker-1.a.run.app')).rejects.toThrow(
        'Missing billing permission',
      );
      expect(mockedNotifyAuthExpired).not.toHaveBeenCalled();

      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 429,
        text: async () => JSON.stringify({ error: 'rate limit' }),
      }) as unknown as typeof fetch;

      await expect(getBrokerOverview('https://broker-1.a.run.app')).rejects.toThrow(
        'Too many requests, try again in a moment.',
      );
      expect(mockedNotifyAuthExpired).not.toHaveBeenCalled();

      global.fetch = vi
        .fn()
        .mockRejectedValue(new TypeError('Failed to fetch')) as unknown as typeof fetch;
      await expect(getBrokerOverview('https://broker-1.a.run.app')).rejects.toThrow(
        /web address is allowed/i,
      );
    });

    it('calls stage, handoff, enqueue, and process-daily and preserves #token= fragment links', async () => {
      const mockFetch = vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          status: 201,
          text: async () =>
            JSON.stringify({
              allocationId: 'p1__123456__global',
              balcName: 'billingAccounts/BA1/billingAccountLicenseConfigs/p1',
              status: 'PENDING_APPROVAL',
              pendingSeats: 25,
              approvalToken: 'abc123',
              approvalPath: '/approve?id=p1__123456__global#token=abc123',
              approvalUrl: '/approve?id=p1__123456__global#token=abc123',
              heartbeatSecret: 'whsec_test',
            }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              allocationId: 'p1__123456__global',
              balcName: 'billingAccounts/BA1/billingAccountLicenseConfigs/p1',
              projectNumber: '123456',
              location: 'global',
              recipientName: 'Client Team',
              licenseConfigName: '',
              status: 'PENDING_APPROVAL',
              pendingSeats: 25,
              approvalToken: 'abc123',
              approvalPath: '/approve?id=p1__123456__global#token=abc123',
              approvalUrl: 'https://broker-1.a.run.app/approve?id=p1__123456__global#token=abc123',
              heartbeatSecret: 'whsec_test',
            }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 201,
          text: async () =>
            JSON.stringify({
              queueId: 'ret_123',
              allocationId: 'p1__123456__global',
              balcName: 'billingAccounts/BA1/billingAccountLicenseConfigs/p1',
              status: 'QUEUED',
              seatsToRetract: 10,
            }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ executed: [], deferred: [], failed: [] }),
        });
      global.fetch = mockFetch as unknown as typeof fetch;

      const staged = await stageBrokerAllocation('https://broker-1.a.run.app', {
        balcName: 'billingAccounts/BA1/billingAccountLicenseConfigs/p1',
        recipientName: 'Client Team',
        projectNumber: '123456',
        location: 'global',
        seatCount: 25,
      });
      expect(staged.heartbeatSecret).toBe('whsec_test');
      expect(staged.approvalUrl).toBe(
        'https://broker-1.a.run.app/approve?id=p1__123456__global#token=abc123',
      );

      const handoff = await getBrokerAllocationHandoff(
        'https://broker-1.a.run.app',
        'p1__123456__global',
      );
      expect(handoff.allocationId).toBe('p1__123456__global');
      expect(handoff.approvalUrl).toContain('#token=abc123');

      const queued = await enqueueBrokerRetraction('https://broker-1.a.run.app', {
        allocationId: 'p1__123456__global',
        seatsToRetract: 10,
        fullRetract: false,
        reason: 'Return unused seats',
      });
      expect(queued.queueId).toBe('ret_123');

      const drained = await processDailyBrokerRetractions(
        'https://broker-1.a.run.app',
        'billingAccounts/BA1/billingAccountLicenseConfigs/p1',
      );
      expect(drained).toEqual({ executed: [], deferred: [], failed: [] });

      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            allocationId: 'p1__123456__global',
            status: 'CANCELLED',
            cancelledSeats: 25,
          }),
      }) as unknown as typeof fetch;

      const cancelled = await cancelBrokerAllocation(
        'https://broker-1.a.run.app',
        'p1__123456__global',
      );
      expect(cancelled).toEqual({
        allocationId: 'p1__123456__global',
        status: 'CANCELLED',
        cancelledSeats: 25,
      });
      expect(global.fetch).toHaveBeenCalledWith(
        'https://broker-1.a.run.app/api/allocations/p1__123456__global/cancel',
        expect.objectContaining({ method: 'POST', body: '{}' }),
      );
    });

    it('fetches client seats from /api/client/seats with bearer token and maps 401/403/503/400 errors', async () => {
      const payload = {
        from: 'Acme Platform',
        clientName: 'Northwind Financial',
        projectNumber: '200000000101',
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
        demoMode: false,
      };
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        text: async () => JSON.stringify(payload),
      });
      global.fetch = mockFetch as unknown as typeof fetch;

      const res = await fetchClientSeats('https://broker-1.a.run.app', '200000000101');
      expect(res).toEqual(payload);
      expect(mockFetch).toHaveBeenCalledWith(
        'https://broker-1.a.run.app/api/client/seats?project=200000000101',
        expect.objectContaining({
          method: 'GET',
          mode: 'cors',
          redirect: 'error',
          headers: expect.objectContaining({
            Authorization: 'Bearer mock-oauth-token',
          }),
        }),
      );

      // Invalid project number rejected locally without calling fetch
      mockFetch.mockClear();
      await expect(fetchClientSeats('https://broker-1.a.run.app', 'not-a-number')).rejects.toThrow(
        /digits only/i,
      );
      expect(mockFetch).not.toHaveBeenCalled();

      // 401 notifies auth expired
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
        text: async () => JSON.stringify({ error: 'Expired' }),
      }) as unknown as typeof fetch;
      await expect(fetchClientSeats('https://broker-1.a.run.app', '200000000101')).rejects.toThrow(
        'Expired',
      );
      expect(mockedNotifyAuthExpired).toHaveBeenCalledTimes(1);

      // 403 maps to clear viewer-permission message without notifyAuthExpired
      mockedNotifyAuthExpired.mockClear();
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 403,
        text: async () => JSON.stringify({ error: 'We could not show seats for this sign-in.' }),
      }) as unknown as typeof fetch;
      await expect(fetchClientSeats('https://broker-1.a.run.app', '200000000101')).rejects.toThrow(
        /Viewer access/i,
      );
      expect(mockedNotifyAuthExpired).not.toHaveBeenCalled();

      // 503 maps to retry message
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 503,
        text: async () => JSON.stringify({ error: 'Unavailable' }),
      }) as unknown as typeof fetch;
      await expect(fetchClientSeats('https://broker-1.a.run.app', '200000000101')).rejects.toThrow(
        /try again/i,
      );
    });
  });
});
