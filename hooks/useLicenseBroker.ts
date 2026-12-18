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

import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  AllocationHandoffResponse,
  BrokerAllocation,
  BrokerOverview,
  BrokerPool,
  BrokerRetractionQueueItem,
  CancelAllocationResponse,
  EnqueueRetractionRequest,
  EnqueueRetractionResponse,
  ProcessDailyRetractionResponse,
  StageAllocationRequest,
  StageAllocationResponse,
  ValidatedBrokerUrl,
  cancelBrokerAllocation,
  enqueueBrokerRetraction,
  getBrokerAllocationHandoff,
  getBrokerOverview,
  getStoredBrokerUrl,
  processDailyBrokerRetractions,
  setStoredBrokerUrl,
  stageBrokerAllocation,
  validateBrokerUrl,
} from '../services/api/licenseBroker';
import { toErrorMessage } from '../utils/errors';

export interface BrokerUrlValidationState {
  valid: ValidatedBrokerUrl | null;
  error: string | null;
}

const AUTO_REFRESH_COOLDOWN_MS = 2000;

export function useLicenseBroker(
  billingAccountId: string,
  onBillingAccountResolved?: (billingAccountId: string) => void,
) {
  const [brokerUrlInput, setBrokerUrlInput] = useState<string>(() =>
    getStoredBrokerUrl(billingAccountId),
  );
  const [connectedBrokerUrl, setConnectedBrokerUrl] = useState<string>('');
  const [overview, setOverview] = useState<BrokerOverview | null>(null);
  const [selectedPoolName, setSelectedPoolName] = useState<string>('ALL');
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isMutating, setIsMutating] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [lastRefreshedAt, setLastRefreshedAt] = useState<string | null>(null);
  const [latestStaged, setLatestStaged] = useState<StageAllocationResponse | null>(null);

  const connectedBrokerUrlRef = useRef<string>('');
  const connectedBillingAccountRef = useRef<string>('');
  const prevBillingAccountRef = useRef<string>(billingAccountId);
  const lastFocusRefreshMsRef = useRef<number>(0);

  connectedBrokerUrlRef.current = connectedBrokerUrl;

  // Sync saved Broker URL input when billingAccountId changes, without wiping an active
  // connection when billingAccountId auto-selects from "" to the connected Broker's account.
  useEffect(() => {
    const prevBa = prevBillingAccountRef.current;
    prevBillingAccountRef.current = billingAccountId;

    if (prevBa === billingAccountId) return;

    const activeUrl = connectedBrokerUrlRef.current;
    const activeBa = connectedBillingAccountRef.current;

    if (activeUrl && billingAccountId && (!activeBa || billingAccountId === activeBa)) {
      // Billing account auto-populated to match the already-connected Broker: preserve connection.
      setStoredBrokerUrl(billingAccountId, activeUrl);
      return;
    }

    const saved = getStoredBrokerUrl(billingAccountId);
    if (!activeUrl && !prevBa && billingAccountId && !saved) {
      // Initial auto-select when user already typed/found a URL before billing accounts loaded:
      // keep their typed URL intact instead of blanking it out.
      return;
    }

    setBrokerUrlInput(saved);
    setConnectedBrokerUrl('');
    connectedBillingAccountRef.current = '';
    setOverview(null);
    setSelectedPoolName('ALL');
    setLatestStaged(null);
    setError(null);
    setLastRefreshedAt(null);
  }, [billingAccountId]);

  const urlValidation: BrokerUrlValidationState = useMemo(() => {
    if (!brokerUrlInput.trim()) {
      return { valid: null, error: null };
    }
    try {
      return { valid: validateBrokerUrl(brokerUrlInput), error: null };
    } catch (err: unknown) {
      return { valid: null, error: toErrorMessage(err, 'Invalid Broker URL.') };
    }
  }, [brokerUrlInput]);

  const refreshWithUrl = useCallback(async (targetUrl: string): Promise<BrokerOverview> => {
    setIsLoading(true);
    setError(null);
    try {
      const data = await getBrokerOverview(targetUrl);
      setOverview(data);
      setLastRefreshedAt(new Date().toISOString());
      return data;
    } catch (err: unknown) {
      const msg = toErrorMessage(err, 'Could not load seats from your License Broker.');
      setError(msg);
      throw err;
    } finally {
      setIsLoading(false);
    }
  }, []);

  const connect = useCallback(
    async (overrideUrl?: string): Promise<BrokerOverview | null> => {
      const raw = (overrideUrl ?? brokerUrlInput).trim();
      let validated: ValidatedBrokerUrl;
      try {
        validated = validateBrokerUrl(raw);
      } catch (err: unknown) {
        setError(toErrorMessage(err, 'Invalid Broker URL.'));
        return null;
      }

      if (billingAccountId) {
        setStoredBrokerUrl(billingAccountId, validated.normalizedUrl);
      }
      setBrokerUrlInput(validated.normalizedUrl);

      try {
        const data = await refreshWithUrl(validated.normalizedUrl);
        setConnectedBrokerUrl(validated.normalizedUrl);
        connectedBillingAccountRef.current = data.billingAccountId || billingAccountId;
        if (data.billingAccountId) {
          setStoredBrokerUrl(data.billingAccountId, validated.normalizedUrl);
          if (!billingAccountId) {
            onBillingAccountResolved?.(data.billingAccountId);
          }
        }
        return data;
      } catch {
        setConnectedBrokerUrl('');
        connectedBillingAccountRef.current = '';
        setOverview(null);
        return null;
      }
    },
    [billingAccountId, brokerUrlInput, onBillingAccountResolved, refreshWithUrl],
  );

  const disconnect = useCallback(() => {
    setConnectedBrokerUrl('');
    connectedBillingAccountRef.current = '';
    setOverview(null);
    setSelectedPoolName('ALL');
    setLatestStaged(null);
    setError(null);
    setLastRefreshedAt(null);
  }, []);

  const clearSavedUrl = useCallback(() => {
    const baToClear = billingAccountId || connectedBillingAccountRef.current;
    if (baToClear) {
      setStoredBrokerUrl(baToClear, '');
    }
    setBrokerUrlInput('');
    disconnect();
  }, [billingAccountId, disconnect]);

  const refresh = useCallback(async () => {
    if (!connectedBrokerUrl) return null;
    try {
      return await refreshWithUrl(connectedBrokerUrl);
    } catch {
      return null;
    }
  }, [connectedBrokerUrl, refreshWithUrl]);

  // Auto-refresh when the browser tab regains focus while an approval offer is pending
  const hasPendingOffers = useMemo(
    () => Boolean(overview?.allocations.some((a) => a.pendingSeats > 0)),
    [overview],
  );

  useEffect(() => {
    if (!connectedBrokerUrl || !hasPendingOffers || typeof window === 'undefined') {
      return;
    }
    const triggerRefreshIfStale = () => {
      if (document.visibilityState && document.visibilityState !== 'visible') {
        return;
      }
      const now = Date.now();
      if (now - lastFocusRefreshMsRef.current < AUTO_REFRESH_COOLDOWN_MS) {
        return;
      }
      lastFocusRefreshMsRef.current = now;
      void refresh();
    };
    window.addEventListener('focus', triggerRefreshIfStale);
    document.addEventListener('visibilitychange', triggerRefreshIfStale);
    return () => {
      window.removeEventListener('focus', triggerRefreshIfStale);
      document.removeEventListener('visibilitychange', triggerRefreshIfStale);
    };
  }, [connectedBrokerUrl, hasPendingOffers, refresh]);

  const stageAllocation = useCallback(
    async (payload: StageAllocationRequest): Promise<StageAllocationResponse> => {
      if (!connectedBrokerUrl) {
        throw new Error('Connect to a License Broker before sending seats.');
      }
      setIsMutating(true);
      setError(null);
      try {
        const res = await stageBrokerAllocation(connectedBrokerUrl, payload);
        setLatestStaged(res);
        await refreshWithUrl(connectedBrokerUrl);
        return res;
      } catch (err: unknown) {
        setError(toErrorMessage(err, 'Could not create the approval link.'));
        throw err;
      } finally {
        setIsMutating(false);
      }
    },
    [connectedBrokerUrl, refreshWithUrl],
  );

  const fetchAllocationHandoff = useCallback(
    async (allocationId: string): Promise<AllocationHandoffResponse> => {
      if (!connectedBrokerUrl) {
        throw new Error('Connect to a License Broker before fetching handoff details.');
      }
      setIsMutating(true);
      setError(null);
      try {
        return await getBrokerAllocationHandoff(connectedBrokerUrl, allocationId);
      } catch (err: unknown) {
        setError(toErrorMessage(err, 'Could not load handoff details.'));
        throw err;
      } finally {
        setIsMutating(false);
      }
    },
    [connectedBrokerUrl],
  );

  const cancelAllocation = useCallback(
    async (allocationId: string): Promise<CancelAllocationResponse> => {
      if (!connectedBrokerUrl) {
        throw new Error('Connect to a License Broker before cancelling an offer.');
      }
      setIsMutating(true);
      setError(null);
      try {
        const res = await cancelBrokerAllocation(connectedBrokerUrl, allocationId);
        setLatestStaged((prev) => (prev?.allocationId === allocationId ? null : prev));
        await refreshWithUrl(connectedBrokerUrl);
        return res;
      } catch (err: unknown) {
        setError(toErrorMessage(err, 'Could not cancel the pending offer.'));
        throw err;
      } finally {
        setIsMutating(false);
      }
    },
    [connectedBrokerUrl, refreshWithUrl],
  );

  const enqueueRetraction = useCallback(
    async (payload: EnqueueRetractionRequest): Promise<EnqueueRetractionResponse> => {
      if (!connectedBrokerUrl) {
        throw new Error('Connect to a License Broker before scheduling a seat return.');
      }
      setIsMutating(true);
      setError(null);
      try {
        const res = await enqueueBrokerRetraction(connectedBrokerUrl, payload);
        await refreshWithUrl(connectedBrokerUrl);
        return res;
      } catch (err: unknown) {
        setError(toErrorMessage(err, 'Could not schedule the seat return.'));
        throw err;
      } finally {
        setIsMutating(false);
      }
    },
    [connectedBrokerUrl, refreshWithUrl],
  );

  const processDailyDrain = useCallback(
    async (balcName?: string): Promise<ProcessDailyRetractionResponse> => {
      if (!connectedBrokerUrl) {
        throw new Error('Connect to a License Broker before processing seat returns.');
      }
      setIsMutating(true);
      setError(null);
      try {
        const res = await processDailyBrokerRetractions(connectedBrokerUrl, balcName);
        await refreshWithUrl(connectedBrokerUrl);
        return res;
      } catch (err: unknown) {
        setError(toErrorMessage(err, 'Could not process scheduled seat returns.'));
        throw err;
      } finally {
        setIsMutating(false);
      }
    },
    [connectedBrokerUrl, refreshWithUrl],
  );

  // Reset pool filter if selected pool is no longer in overview
  useEffect(() => {
    if (
      selectedPoolName !== 'ALL' &&
      overview &&
      !overview.pools.some((p) => p.balcName === selectedPoolName)
    ) {
      setSelectedPoolName('ALL');
    }
  }, [overview, selectedPoolName]);

  const filteredPools: BrokerPool[] = useMemo(() => {
    if (!overview) return [];
    return selectedPoolName === 'ALL'
      ? overview.pools
      : overview.pools.filter((p) => p.balcName === selectedPoolName);
  }, [overview, selectedPoolName]);

  const filteredAllocations: BrokerAllocation[] = useMemo(() => {
    if (!overview) return [];
    return selectedPoolName === 'ALL'
      ? overview.allocations
      : overview.allocations.filter((a) => a.balcName === selectedPoolName);
  }, [overview, selectedPoolName]);

  const filteredQueue: BrokerRetractionQueueItem[] = useMemo(() => {
    if (!overview) return [];
    return selectedPoolName === 'ALL'
      ? overview.retractionQueue
      : overview.retractionQueue.filter((q) => q.balcName === selectedPoolName);
  }, [overview, selectedPoolName]);

  return {
    brokerUrlInput,
    setBrokerUrlInput,
    urlValidation,
    connectedBrokerUrl,
    isConnected: Boolean(connectedBrokerUrl && overview),
    isRefreshing: Boolean(connectedBrokerUrl && overview && isLoading),
    overview,
    selectedPoolName,
    setSelectedPoolName,
    filteredPools,
    filteredAllocations,
    filteredQueue,
    isLoading,
    isMutating,
    error,
    setError,
    lastRefreshedAt,
    latestStaged,
    setLatestStaged,
    connect,
    disconnect,
    clearSavedUrl,
    refresh,
    stageAllocation,
    fetchAllocationHandoff,
    cancelAllocation,
    enqueueRetraction,
    processDailyDrain,
  };
}
