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

import React, { useState, useEffect } from 'react';
import Spinner from '../../Spinner';
import DestructiveConfirmModal from '../../DestructiveConfirmModal';
import { SegmentedControl, SegmentedControlItem } from '../../common/Tabs';
import { BillingAccount } from '../types';
import * as api from '../../../services/apiService';
import {
  AllocationHandoffResponse,
  BrokerAllocation,
  BrokerOverview,
  BrokerPool,
  BrokerRetractionQueueItem,
  CancelAllocationResponse,
  EnqueueRetractionRequest,
  ProcessDailyRetractionResponse,
  StageAllocationRequest,
  StageAllocationResponse,
  validateBrokerUrl,
} from '../../../services/api/licenseBroker';
import { BrokerUrlValidationState } from '../../../hooks/useLicenseBroker';

const BROKER_DISCOVERY_REGIONS = ['us-central1', 'us-east1', 'europe-west1', 'asia-east1'] as const;

type BuyerViewMode = 'dashboard' | 'admin';

const BUYER_VIEW_MODES: readonly SegmentedControlItem<BuyerViewMode>[] = [
  { id: 'dashboard', label: 'Dashboard' },
  { id: 'admin', label: 'Admin Mode' },
];

export interface BrokerOperationsViewProps {
  projectNumber: string;
  projectId?: string;
  billingAccountId: string;
  setBillingAccountId: (id: string) => void;
  availableBillingAccounts: BillingAccount[];
  isBillingAccountsLoading: boolean;
  brokerUrlInput: string;
  setBrokerUrlInput: (url: string) => void;
  urlValidation: BrokerUrlValidationState;
  connectedBrokerUrl: string;
  isConnected: boolean;
  overview: BrokerOverview | null;
  selectedPoolName: string;
  setSelectedPoolName: (name: string) => void;
  filteredPools: BrokerPool[];
  filteredAllocations: BrokerAllocation[];
  filteredQueue: BrokerRetractionQueueItem[];
  isLoading: boolean;
  isRefreshing: boolean;
  isMutating: boolean;
  error: string | null;
  lastRefreshedAt: string | null;
  latestStaged: StageAllocationResponse | null;
  onClearLatestStaged: () => void;
  onConnect: () => Promise<BrokerOverview | null>;
  onDisconnect: () => void;
  onClearSavedUrl: () => void;
  onRefresh: () => Promise<BrokerOverview | null>;
  onStageAllocation: (req: StageAllocationRequest) => Promise<StageAllocationResponse>;
  onFetchHandoff: (allocationId: string) => Promise<AllocationHandoffResponse>;
  onCancelAllocation: (allocationId: string) => Promise<CancelAllocationResponse>;
  onEnqueueRetraction: (req: EnqueueRetractionRequest) => Promise<unknown>;
  onProcessDailyDrain: (balcName?: string) => Promise<ProcessDailyRetractionResponse>;
  onOpenOrg2Export: (prefill: {
    projectNumber: string;
    location: string;
    recipientName: string;
    licenseConfigName: string;
    heartbeatSecret: string;
  }) => void;
  onOpenSetup: () => void;
}

interface PendingRetractionModal {
  allocation: BrokerAllocation;
  seatsToRetract: number;
  maxSeats: number;
  usageUnreported: boolean;
  reason: string;
}

function formatRegionLabel(location: string): string {
  const lower = (location || '').toLowerCase();
  if (lower === 'global') return 'Global';
  if (lower === 'us') return 'US';
  if (lower === 'eu') return 'EU';
  return location || 'Global';
}

function formatAllocationStatus(status: string): { label: string; className: string } {
  switch (status) {
    case 'PENDING_APPROVAL':
      return {
        label: 'Waiting for Approval',
        className: 'bg-amber-950/60 text-amber-200 border-amber-700/70',
      };
    case 'ACTIVE':
      return {
        label: 'Active',
        className: 'bg-green-950/60 text-green-300 border-green-800/70',
      };
    case 'REJECTED':
      return {
        label: 'Declined',
        className: 'bg-red-950/60 text-red-300 border-red-800/70',
      };
    case 'CANCELLED':
      return {
        label: 'Cancelled',
        className: 'bg-gray-900 text-gray-300 border-gray-700',
      };
    case 'WITHDRAWN':
      return {
        label: 'Returned',
        className: 'bg-gray-900 text-gray-300 border-gray-700',
      };
    default:
      return {
        label: status,
        className: 'bg-gray-900 text-gray-200 border-gray-700',
      };
  }
}

function formatQueueStatus(status: string): { label: string; className: string } {
  switch (status) {
    case 'QUEUED':
      return {
        label: 'Queued',
        className: 'bg-blue-950/60 text-blue-200 border-blue-800/70',
      };
    case 'QUEUED_NEXT_PST_DAY':
      return {
        label: 'Waiting for Tomorrow',
        className: 'bg-amber-950/60 text-amber-200 border-amber-700/70',
      };
    case 'COMPLETED':
      return {
        label: 'Done',
        className: 'bg-green-950/60 text-green-300 border-green-800/70',
      };
    case 'FAILED':
      return {
        label: 'Failed',
        className: 'bg-red-950/60 text-red-300 border-red-800/70',
      };
    default:
      return {
        label: status,
        className: 'bg-gray-900 text-gray-200 border-gray-700',
      };
  }
}

function hasUsageReport(alloc: BrokerAllocation): boolean {
  return Boolean(
    alloc.lastHeartbeatAt &&
      alloc.assignedSeats !== null &&
      alloc.active30dSeats !== null &&
      alloc.reclaimableSeats !== null,
  );
}

function getHostnameLabel(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

function isApprovalLinkExpired(approvalExpiresAt?: string): boolean {
  if (!approvalExpiresAt) return false;
  const parsed = Date.parse(approvalExpiresAt);
  if (Number.isNaN(parsed)) return false;
  return parsed < Date.now();
}

function formatExpiryDate(approvalExpiresAt?: string): string {
  if (!approvalExpiresAt) return '';
  const parsed = Date.parse(approvalExpiresAt);
  if (Number.isNaN(parsed)) return approvalExpiresAt;
  return new Date(parsed).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  }) + ' (UTC)';
}

function buildClientSeatsPageUrl(brokerUrl: string, clientProjectNumber: string): string {
  // The client's read-only "Your seats" page. The link holds no secret: the
  // client still has to sign in with Google before anything is shown.
  return `${brokerUrl.replace(/\/+$/, '')}/seats?project=${encodeURIComponent(clientProjectNumber)}`;
}

function buildInviteEmailText(handoff: AllocationHandoffResponse): string {
  const recipient = handoff.recipientName || 'your team';
  const seats = handoff.pendingSeats || 0;
  const project = handoff.projectNumber || 'your Google Cloud project';
  const expiryLine = handoff.approvalExpiresAt
    ? `This approval link expires on ${formatExpiryDate(handoff.approvalExpiresAt)}.`
    : '';
  return [
    `Hi ${recipient} team,`,
    '',
    `We have offered ${seats} prepaid Gemini Enterprise seat(s) for your Google Cloud project (${project}, ${formatRegionLabel(handoff.location)}).`,
    '',
    'To accept these seats:',
    `1. Open this approval link: ${handoff.approvalUrl}`,
    '2. Sign in with Google when asked. Use the account this offer was sent to; it must also be allowed to manage the Google Cloud project above (a project administrator).',
    '3. Review the seat count and click "Accept Seats" — no seats move until you approve.',
    ...(expiryLine ? ['', expiryLine] : []),
    '',
    'Once accepted, you can assign seats to users in Google Cloud Console -> Gemini Enterprise -> Licenses.',
  ].join('\n');
}

export const BrokerOperationsView: React.FC<BrokerOperationsViewProps> = ({
  projectNumber,
  projectId,
  billingAccountId,
  setBillingAccountId,
  availableBillingAccounts,
  isBillingAccountsLoading,
  brokerUrlInput,
  setBrokerUrlInput,
  urlValidation,
  connectedBrokerUrl,
  isConnected,
  overview,
  selectedPoolName,
  setSelectedPoolName,
  filteredPools,
  filteredAllocations,
  filteredQueue,
  isLoading,
  isRefreshing,
  isMutating,
  error,
  lastRefreshedAt,
  latestStaged,
  onClearLatestStaged,
  onConnect,
  onDisconnect,
  onClearSavedUrl,
  onRefresh,
  onStageAllocation,
  onFetchHandoff,
  onCancelAllocation,
  onEnqueueRetraction,
  onProcessDailyDrain,
  onOpenOrg2Export,
  onOpenSetup,
}) => {
  // Default to clean read-only Dashboard; Admin Mode reveals write/mutation controls
  const [viewMode, setViewMode] = useState<BuyerViewMode>('dashboard');

  // Connection bar collapse state (auto-collapses to 1-line bar once connected)
  const [isEditingConnection, setIsEditingConnection] = useState(false);

  // Discovery state
  const [isFindingBroker, setIsFindingBroker] = useState(false);
  const [discoveryNotice, setDiscoveryNotice] = useState<{
    kind: 'info' | 'err';
    text: string;
  } | null>(null);

  // Send seats form state
  const [stageBalcName, setStageBalcName] = useState('');
  const [recipientName, setRecipientName] = useState('');
  const [targetProjectNumber, setTargetProjectNumber] = useState('');
  const [targetLocation, setTargetLocation] = useState<'global' | 'us' | 'eu'>('global');
  const [seatCount, setSeatCount] = useState<number>(25);
  const [recipientAdminEmail, setRecipientAdminEmail] = useState('');

  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string>('');
  const [activeHandoff, setActiveHandoff] = useState<AllocationHandoffResponse | null>(null);

  // DestructiveConfirmModal states
  const [pendingRetract, setPendingRetract] = useState<PendingRetractionModal | null>(null);
  const [pendingCancel, setPendingCancel] = useState<BrokerAllocation | null>(null);
  const [isDrainConfirmOpen, setIsDrainConfirmOpen] = useState(false);

  // Clear in-memory handoff secrets and collapse edit bar whenever connection changes
  useEffect(() => {
    setActiveHandoff(null);
    if (connectedBrokerUrl) {
      setIsEditingConnection(false);
    }
  }, [connectedBrokerUrl]);

  // Keep seat pool dropdown synced with selected pool or first available pool
  useEffect(() => {
    if (!overview || overview.pools.length === 0) {
      setStageBalcName('');
      return;
    }
    if (selectedPoolName !== 'ALL') {
      setStageBalcName(selectedPoolName);
    } else if (!stageBalcName || !overview.pools.some((p) => p.balcName === stageBalcName)) {
      setStageBalcName(overview.pools[0].balcName);
    }
  }, [overview, selectedPoolName, stageBalcName]);

  const copyText = (key: string, value: string) => {
    if (!value) return;
    if (!navigator.clipboard?.writeText) {
      setActionNotice('Copy to clipboard is unavailable in this browser. Copy the link directly from the box.');
      return;
    }
    navigator.clipboard
      .writeText(value)
      .then(() => {
        setCopiedKey(key);
        setTimeout(() => setCopiedKey((prev) => (prev === key ? '' : prev)), 2000);
      })
      .catch(() => {
        setActionNotice('Could not copy automatically. Select and copy the link from the box.');
      });
  };

  const handleFindBrokerInProject = async () => {
    const activeProject = (projectId || projectNumber || '').trim();
    if (!activeProject) {
      setDiscoveryNotice({
        kind: 'err',
        text: 'Select a Google Cloud project first to search for a deployed Broker.',
      });
      return;
    }
    setIsFindingBroker(true);
    setDiscoveryNotice(null);
    try {
      const apiConfig = {
        projectId: activeProject,
        appLocation: 'global',
        collectionId: '',
        appId: '',
        assistantId: '',
      };
      const results = await Promise.allSettled(
        BROKER_DISCOVERY_REGIONS.map(async (region) => {
          const res = await api.listCloudRunServices(apiConfig, region);
          return (res?.services || []).map((svc) => ({
            shortName: (svc.name || '').split('/').pop() || '',
            uri: svc.uri || '',
            region: svc.location || region,
          }));
        }),
      );

      let fulfilledCount = 0;
      const candidates: Array<{ shortName: string; uri: string; region: string }> = [];
      for (const r of results) {
        if (r.status === 'fulfilled') {
          fulfilledCount++;
          for (const svc of r.value) {
            if (/license-broker/i.test(svc.shortName) && svc.uri) {
              try {
                const validated = validateBrokerUrl(svc.uri);
                candidates.push({ ...svc, uri: validated.normalizedUrl });
              } catch {
                // Skip non-HTTPS or invalid URLs
              }
            }
          }
        }
      }

      if (fulfilledCount === 0) {
        setDiscoveryNotice({
          kind: 'err',
          text: `Permission error: could not list Cloud Run services in ${activeProject}. Check your Cloud Run access or paste your Broker Service URL manually.`,
        });
        return;
      }

      if (candidates.length === 0) {
        setDiscoveryNotice({
          kind: 'info',
          text: `No License Broker service found in ${activeProject}. Deploy one in Setup & Downloads or paste the URL manually.`,
        });
        return;
      }

      // Prefer exact ge-license-broker match when multiple services exist
      const best =
        candidates.find((c) => c.shortName.toLowerCase() === 'ge-license-broker') || candidates[0];
      setBrokerUrlInput(best.uri);
      setDiscoveryNotice({
        kind: 'info',
        text: `Found ${best.shortName} in ${best.region}. Review the security check below and click Connect.`,
      });
    } catch {
      setDiscoveryNotice({
        kind: 'err',
        text: `Permission error: could not search Cloud Run services in ${activeProject}. Paste your Broker Service URL manually.`,
      });
    } finally {
      setIsFindingBroker(false);
    }
  };

  const handleStageSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionNotice(null);
    const trimmedProject = targetProjectNumber.trim();
    if (!/^\d{1,20}$/.test(trimmedProject)) {
      setActionNotice('Project Number must contain digits only (1 to 20 numbers).');
      return;
    }
    try {
      const trimmedEmail = recipientAdminEmail.trim();
      const staged = await onStageAllocation({
        balcName: stageBalcName || undefined,
        recipientName: recipientName.trim(),
        projectNumber: trimmedProject,
        location: targetLocation,
        seatCount: Number(seatCount),
        ...(trimmedEmail ? { recipientAdminEmail: trimmedEmail } : {}),
      });
      setActiveHandoff({
        allocationId: staged.allocationId,
        balcName: staged.balcName,
        projectNumber: trimmedProject,
        location: targetLocation,
        recipientName: recipientName.trim(),
        licenseConfigName: '',
        status: staged.status,
        pendingSeats: staged.pendingSeats,
        approvalToken: staged.approvalToken,
        approvalPath: staged.approvalPath,
        approvalUrl: staged.approvalUrl,
        approvalExpiresAt: staged.approvalExpiresAt,
        heartbeatSecret: staged.heartbeatSecret,
      });
      setActionNotice(
        `Approval link ready for ${recipientName.trim()} (${staged.pendingSeats} seats). Send them the link below to complete the transfer.`,
      );
      setRecipientName('');
      setTargetProjectNumber('');
      setRecipientAdminEmail('');
    } catch {
      // Error surfaced via hook error banner
    }
  };

  const handleShareLink = async (alloc: BrokerAllocation) => {
    setActionNotice(null);
    try {
      const handoff = await onFetchHandoff(alloc.id);
      setActiveHandoff(handoff);
    } catch {
      // Error surfaced via hook error banner
    }
  };

  const handleRenewLink = async (alloc: BrokerAllocation) => {
    setActionNotice(null);
    const normalizedLocation =
      alloc.location === 'us' || alloc.location === 'eu' ? alloc.location : 'global';
    try {
      const staged = await onStageAllocation({
        balcName: alloc.balcName,
        recipientName: alloc.recipientName,
        projectNumber: alloc.projectNumber,
        location: normalizedLocation,
        seatCount: alloc.pendingSeats,
        ...(alloc.recipientAdminEmail ? { recipientAdminEmail: alloc.recipientAdminEmail } : {}),
      });
      setActiveHandoff({
        allocationId: staged.allocationId,
        balcName: staged.balcName,
        projectNumber: alloc.projectNumber,
        location: normalizedLocation,
        recipientName: alloc.recipientName,
        licenseConfigName: alloc.licenseConfigName,
        status: staged.status,
        pendingSeats: staged.pendingSeats,
        approvalToken: staged.approvalToken,
        approvalPath: staged.approvalPath,
        approvalUrl: staged.approvalUrl,
        approvalExpiresAt: staged.approvalExpiresAt,
        heartbeatSecret: staged.heartbeatSecret,
      });
      setActionNotice(
        `Created a fresh approval link for ${alloc.recipientName} (${staged.pendingSeats} seats).`,
      );
    } catch {
      // Error surfaced via hook error banner
    }
  };

  const handleConfirmCancelOffer = async () => {
    if (!pendingCancel) return;
    setActionNotice(null);
    try {
      const res = await onCancelAllocation(pendingCancel.id);
      if (activeHandoff?.allocationId === pendingCancel.id) {
        setActiveHandoff(null);
      }
      setActionNotice(
        `Cancelled the pending offer of ${res.cancelledSeats} seat(s) for ${pendingCancel.recipientName}.`,
      );
      setPendingCancel(null);
    } catch {
      setPendingCancel(null);
    }
  };

  const handleOpenCleanupKitForRow = async (alloc: BrokerAllocation) => {
    setActionNotice(null);
    try {
      const handoff = await onFetchHandoff(alloc.id);
      onOpenOrg2Export({
        projectNumber: handoff.projectNumber || alloc.projectNumber,
        location: handoff.location || alloc.location || 'global',
        recipientName: handoff.recipientName || alloc.recipientName,
        licenseConfigName: handoff.licenseConfigName || alloc.licenseConfigName,
        heartbeatSecret: handoff.heartbeatSecret,
      });
    } catch {
      // Error surfaced via hook error banner
    }
  };

  const handleConfirmRetract = async () => {
    if (!pendingRetract) return;
    setActionNotice(null);
    const boundedSeats = Math.max(
      1,
      Math.min(pendingRetract.maxSeats, pendingRetract.seatsToRetract),
    );
    const isFull = boundedSeats >= pendingRetract.allocation.allocatedSeats;
    try {
      await onEnqueueRetraction({
        allocationId: pendingRetract.allocation.id,
        seatsToRetract: boundedSeats,
        fullRetract: isFull,
        reason: pendingRetract.reason,
      });
      setActionNotice(
        `Scheduled return of ${boundedSeats} seat(s) from ${pendingRetract.allocation.recipientName}.`,
      );
      setPendingRetract(null);
    } catch {
      setPendingRetract(null);
    }
  };

  const handleConfirmDrain = async () => {
    setActionNotice(null);
    try {
      const targetBalc = selectedPoolName === 'ALL' ? undefined : selectedPoolName;
      const res = await onProcessDailyDrain(targetBalc);
      const failedCount = res.failed?.length ?? 0;
      const failedSuffix =
        failedCount > 0 ? `, failed ${failedCount} (check the list below for details)` : '';
      setActionNotice(
        `Processed seat returns: completed ${res.executed.length}, waiting for tomorrow ${res.deferred.length}${failedSuffix}.`,
      );
      setIsDrainConfirmOpen(false);
    } catch {
      setIsDrainConfirmOpen(false);
    }
  };

  const aggregated = filteredPools.reduce(
    (acc, pool) => ({
      totalSeats: acc.totalSeats + pool.totalSeats,
      availableSeats: acc.availableSeats + pool.availableSeats,
      distributedSeats: acc.distributedSeats + pool.distributedSeats,
      active30d: acc.active30d + pool.active30dAcrossTargets,
      reclaimable: acc.reclaimable + pool.reclaimableAcrossTargets,
    }),
    { totalSeats: 0, availableSeats: 0, distributedSeats: 0, active30d: 0, reclaimable: 0 },
  );

  const anyReportedTelemetry = filteredAllocations.some(hasUsageReport);

  const dailyReturnSummary = (() => {
    if (filteredPools.length === 0) {
      return { label: '--', tone: 'text-gray-400' };
    }
    if (filteredPools.length === 1) {
      const p = filteredPools[0];
      if (p.retractionOverrideActive) {
        return { label: 'No daily limit', tone: 'text-blue-300' };
      }
      return p.retractionSlotAvailableToday
        ? { label: 'Ready today', tone: 'text-green-400' }
        : { label: 'Used today', tone: 'text-amber-300' };
    }
    const availableCount = filteredPools.filter(
      (p) => p.retractionOverrideActive || p.retractionSlotAvailableToday,
    ).length;
    return {
      label: `${availableCount} of ${filteredPools.length} pools ready`,
      tone: availableCount > 0 ? 'text-green-400' : 'text-amber-300',
    };
  })();

  const displayedHandoff =
    activeHandoff ||
    (latestStaged
      ? {
          allocationId: latestStaged.allocationId,
          balcName: latestStaged.balcName,
          projectNumber: '',
          location: 'global',
          recipientName: '',
          licenseConfigName: '',
          status: latestStaged.status,
          pendingSeats: latestStaged.pendingSeats,
          approvalToken: latestStaged.approvalToken,
          approvalPath: latestStaged.approvalPath,
          approvalUrl: latestStaged.approvalUrl,
          approvalExpiresAt: latestStaged.approvalExpiresAt,
          heartbeatSecret: latestStaged.heartbeatSecret,
        }
      : null);

  const showConnectionForm = !isConnected || isEditingConnection;
  const isAdminMode = viewMode === 'admin';

  return (
    <div className="space-y-6">
      {/* Connection Card — collapses to a compact 1-line status bar once connected */}
      <section
        aria-label="License Broker connection"
        className="bg-gray-800 px-5 py-3.5 rounded-lg border border-gray-700 space-y-3"
      >
        {isConnected && overview && !isEditingConnection ? (
          <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2.5 flex-wrap text-gray-300">
              <span className="inline-flex items-center px-2 py-0.5 rounded bg-green-950/60 text-green-300 border border-green-800 font-semibold">
                Connected
              </span>
              <span className="font-mono text-white">{getHostnameLabel(connectedBrokerUrl)}</span>
              <span className="text-gray-400">· Account {overview.billingAccountId}</span>
              {lastRefreshedAt && (
                <span className="text-gray-400">
                  · Updated {new Date(lastRefreshedAt).toLocaleTimeString()}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <SegmentedControl
                items={BUYER_VIEW_MODES}
                value={viewMode}
                onChange={setViewMode}
                ariaLabel="Buyer workspace mode"
                size="xs"
              />
              <button
                type="button"
                onClick={() => void onRefresh()}
                disabled={isLoading || isMutating}
                className="px-3 py-1.5 bg-gray-700 hover:bg-gray-600 disabled:opacity-50 text-gray-100 text-xs font-semibold rounded-md border border-gray-600"
              >
                {isRefreshing ? 'Refreshing...' : 'Refresh'}
              </button>
              <button
                type="button"
                onClick={() => setIsEditingConnection(true)}
                className="px-3 py-1.5 bg-gray-900 hover:bg-gray-700 text-gray-200 text-xs font-medium rounded-md border border-gray-700"
              >
                Change
              </button>
              <button
                type="button"
                onClick={onDisconnect}
                className="px-3 py-1.5 bg-gray-900 hover:bg-gray-700 text-gray-300 text-xs font-medium rounded-md border border-gray-700"
              >
                Disconnect
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-end">
              <div className="lg:col-span-3">
                <label
                  htmlFor="broker-billing-account"
                  className="block text-xs font-semibold uppercase tracking-wider text-gray-400 mb-1"
                >
                  Your Billing Account
                </label>
                {isBillingAccountsLoading ? (
                  <div className="w-full bg-gray-900 border border-gray-700 rounded-md px-3 py-2 text-xs text-gray-400 h-[38px] flex items-center">
                    <Spinner className="w-4 h-4 mr-2" /> Loading accounts...
                  </div>
                ) : (
                  <select
                    id="broker-billing-account"
                    value={billingAccountId}
                    onChange={(e) => setBillingAccountId(e.target.value)}
                    className="w-full bg-gray-900 border border-gray-700 rounded-md px-3 py-2 text-sm text-white focus:outline-none focus:ring-2 focus:ring-blue-500 h-[38px]"
                  >
                    <option value="">-- Select Billing Account --</option>
                    {availableBillingAccounts.map((acct) => {
                      const id = acct.name.split('/').pop() || acct.name;
                      return (
                        <option key={acct.name} value={id}>
                          {acct.displayName || id} ({id})
                        </option>
                      );
                    })}
                  </select>
                )}
              </div>

              <div className="lg:col-span-6">
                <label
                  htmlFor="broker-url-input"
                  className="block text-xs font-semibold uppercase tracking-wider text-gray-400 mb-1"
                >
                  Broker Service URL
                </label>
                <div className="flex gap-2">
                  <input
                    id="broker-url-input"
                    type="url"
                    value={brokerUrlInput}
                    onChange={(e) => {
                      setBrokerUrlInput(e.target.value);
                      setDiscoveryNotice(null);
                    }}
                    placeholder="https://ge-license-broker-xyz-uc.a.run.app"
                    className="flex-1 bg-gray-900 border border-gray-700 rounded-md px-3 py-2 text-sm text-white font-mono placeholder:text-gray-500 focus:outline-none focus:ring-2 focus:ring-blue-500 h-[38px]"
                  />
                  <button
                    type="button"
                    onClick={() => void handleFindBrokerInProject()}
                    disabled={isFindingBroker || isLoading}
                    className="px-3 py-2 bg-gray-700 hover:bg-gray-600 disabled:opacity-50 text-gray-100 text-xs font-semibold rounded-md border border-gray-600 whitespace-nowrap h-[38px]"
                  >
                    {isFindingBroker ? 'Searching...' : 'Find in Project'}
                  </button>
                </div>
              </div>

              <div className="lg:col-span-3 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void onConnect()}
                  disabled={isLoading || !urlValidation.valid}
                  className="flex-1 px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:bg-gray-700 disabled:text-gray-400 text-white text-sm font-semibold rounded-md transition-colors h-[38px]"
                >
                  {isLoading ? 'Connecting...' : isConnected ? 'Reconnect' : 'Connect'}
                </button>
                {isConnected ? (
                  <button
                    type="button"
                    onClick={() => setIsEditingConnection(false)}
                    className="px-3 py-2 bg-gray-900 hover:bg-gray-700 text-gray-300 text-xs font-medium rounded-md border border-gray-700 h-[38px]"
                  >
                    Done
                  </button>
                ) : (
                  brokerUrlInput && (
                    <button
                      type="button"
                      onClick={onClearSavedUrl}
                      className="px-3 py-2 bg-gray-900 hover:bg-gray-700 text-gray-300 text-xs font-medium rounded-md border border-gray-700 h-[38px]"
                    >
                      Clear
                    </button>
                  )
                )}
              </div>
            </div>

            {discoveryNotice && (
              <p
                role={discoveryNotice.kind === 'err' ? 'alert' : 'status'}
                className={`text-xs ${
                  discoveryNotice.kind === 'err' ? 'text-red-300' : 'text-blue-200'
                }`}
              >
                {discoveryNotice.text}
              </p>
            )}

            {urlValidation.error && (
              <p role="alert" className="text-xs text-red-400">
                {urlValidation.error}
              </p>
            )}

            {/* Plain-English Endpoint Trust Confirmation (CWE-522) */}
            {urlValidation.valid && showConnectionForm && (
              <div className="bg-blue-950/40 border border-blue-800/70 rounded-md px-3.5 py-2.5 text-xs text-blue-200 flex flex-wrap items-center justify-between gap-2">
                <span>
                  <strong>Security check:</strong> Clicking <strong>Connect</strong> signs you into{' '}
                  <code className="font-mono text-blue-100 bg-blue-900/50 px-1.5 py-0.5 rounded">
                    {urlValidation.valid.hostname}
                  </code>{' '}
                  with your Google login so it can confirm your billing account access.
                </span>
                {(billingAccountId || isConnected) && (
                  <button
                    type="button"
                    onClick={onClearSavedUrl}
                    className="text-xs text-gray-300 hover:text-white underline"
                  >
                    Forget saved URL
                  </button>
                )}
              </div>
            )}
          </>
        )}
      </section>

      {/* Error Alert (Zero Silent Fallback) */}
      {error && (
        <div
          role="alert"
          className="p-4 bg-red-950/40 border border-red-800 rounded-lg text-sm text-red-200"
        >
          <strong className="font-semibold text-red-300">Could not reach Broker: </strong>
          {error}
        </div>
      )}

      {/* Persistent Practice Mode (Demo Data) Banner */}
      {overview?.demoMode === true && (
        <div
          role="status"
          data-testid="broker-demo-mode-banner"
          className="p-4 bg-amber-950/50 border-2 border-amber-500/80 rounded-lg text-sm text-amber-100 flex items-start gap-3"
        >
          <span
            aria-hidden="true"
            className="px-2 py-0.5 rounded bg-amber-500 text-gray-950 font-bold text-xs uppercase tracking-wider shrink-0 mt-0.5"
          >
            Practice Mode
          </span>
          <div>
            <p className="font-semibold text-amber-200">Practice Mode (Demo Data)</p>
            <p className="text-xs text-amber-100/90 mt-1">
              This Broker is running with sample Standard and Plus seat pools. Nothing here changes
              real billing or real licenses.
            </p>
          </div>
        </div>
      )}

      {actionNotice && (
        <div
          role="status"
          className="p-3 bg-blue-950/40 border border-blue-800 rounded-lg text-xs text-blue-100 flex items-center justify-between gap-2"
        >
          <span>{actionNotice}</span>
          <button
            type="button"
            onClick={() => setActionNotice(null)}
            className="text-blue-300 hover:text-white text-xs underline shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Main Operations Workspace */}
      {isConnected && overview ? (
        <>
          {/* Multi-Pool Selector */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filter by seat pool">
              <button
                type="button"
                aria-pressed={selectedPoolName === 'ALL'}
                onClick={() => setSelectedPoolName('ALL')}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold border transition-colors ${
                  selectedPoolName === 'ALL'
                    ? 'bg-blue-600 text-white border-blue-500'
                    : 'bg-gray-800 text-gray-300 border-gray-700 hover:bg-gray-700'
                }`}
              >
                All Pools ({overview.pools.length})
              </button>
              {overview.pools.map((pool) => {
                const active = selectedPoolName === pool.balcName;
                return (
                  <button
                    key={pool.balcName}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setSelectedPoolName(pool.balcName)}
                    className={`px-3 py-1.5 rounded-md text-xs font-semibold border transition-colors ${
                      active
                        ? 'bg-blue-600 text-white border-blue-500'
                        : 'bg-gray-800 text-gray-300 border-gray-700 hover:bg-gray-700'
                    }`}
                  >
                    {pool.displayName || pool.balcId} ({pool.availableSeats}/{pool.totalSeats} ready)
                  </button>
                );
              })}
            </div>
          </div>

          {/* 5 KPI Summary Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="bg-gray-800 p-4 rounded-lg border border-gray-700">
              <div className="text-xs text-gray-400">Total Seats</div>
              <div className="text-2xl font-bold text-white mt-1">
                {aggregated.totalSeats.toLocaleString()}
              </div>
            </div>
            <div className="bg-gray-800 p-4 rounded-lg border border-gray-700">
              <div className="text-xs text-gray-400">Ready to Share</div>
              <div className="text-2xl font-bold text-green-400 mt-1">
                {aggregated.availableSeats.toLocaleString()}
              </div>
            </div>
            <div className="bg-gray-800 p-4 rounded-lg border border-gray-700">
              <div className="text-xs text-gray-400">Shared Out</div>
              <div className="text-2xl font-bold text-blue-300 mt-1">
                {aggregated.distributedSeats.toLocaleString()}
              </div>
            </div>
            <div className="bg-gray-800 p-4 rounded-lg border border-gray-700">
              <div className="text-xs text-gray-400">Used (30d) / Unused</div>
              <div className="text-2xl font-bold text-white mt-1">
                {anyReportedTelemetry ? (
                  <>
                    {aggregated.active30d} /{' '}
                    <span className="text-amber-300">{aggregated.reclaimable}</span>
                  </>
                ) : (
                  <span className="text-base font-semibold text-gray-400">Not reported</span>
                )}
              </div>
              <div className="text-[11px] text-gray-400 mt-0.5">counts only, no emails</div>
            </div>
            <div className="bg-gray-800 p-4 rounded-lg border border-gray-700">
              <div className="text-xs text-gray-400">Daily Return Limit</div>
              <div className={`text-lg font-bold mt-1 ${dailyReturnSummary.tone}`}>
                {dailyReturnSummary.label}
              </div>
              <div className="text-[11px] text-gray-400 mt-0.5">
                Google allows 1 return/day per pool
              </div>
            </div>
          </div>

          {/* Active Handoff Banner (Admin Mode only, when an approval link is ready) */}
          {isAdminMode && displayedHandoff && displayedHandoff.approvalUrl && (
            <section
              aria-label="Approval link and next steps"
              className="bg-emerald-950/30 border border-emerald-700/70 rounded-lg p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-emerald-200">
                    {displayedHandoff.recipientName
                      ? `Ready to Send to ${displayedHandoff.recipientName}`
                      : 'Ready to Send'}
                  </h3>
                  <p className="text-xs text-emerald-100/85 mt-0.5">
                    Send this approval link to deliver seats. Optionally download the Auto-Cleanup
                    &amp; Usage Sync Kit if you want idle seats freed and counted automatically.
                  </p>
                  {displayedHandoff.approvalExpiresAt && (
                    <p className="text-xs text-amber-200 mt-1 font-medium">
                      {isApprovalLinkExpired(displayedHandoff.approvalExpiresAt)
                        ? `Link expired on ${formatExpiryDate(displayedHandoff.approvalExpiresAt)} — create a new link to resend.`
                        : `Link expires on ${formatExpiryDate(displayedHandoff.approvalExpiresAt)}.`}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      onOpenOrg2Export({
                        projectNumber: displayedHandoff.projectNumber,
                        location: displayedHandoff.location || 'global',
                        recipientName: displayedHandoff.recipientName,
                        licenseConfigName: displayedHandoff.licenseConfigName,
                        heartbeatSecret: displayedHandoff.heartbeatSecret,
                      })
                    }
                    className="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-semibold rounded-md"
                  >
                    Optional: Auto-Cleanup Kit
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveHandoff(null);
                      onClearLatestStaged();
                    }}
                    className="px-2.5 py-1.5 text-xs text-gray-300 hover:text-white"
                  >
                    Close
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="handoff-approve-url"
                  className="block text-[11px] font-semibold uppercase tracking-wider text-emerald-300"
                >
                  Approval Link
                </label>
                <div className="flex flex-wrap gap-2">
                  <input
                    id="handoff-approve-url"
                    type="text"
                    readOnly
                    value={displayedHandoff.approvalUrl}
                    className="flex-1 min-w-[220px] bg-gray-950 border border-emerald-800 rounded px-2.5 py-1.5 text-xs font-mono text-emerald-100"
                  />
                  <button
                    type="button"
                    onClick={() => copyText('approveUrl', displayedHandoff.approvalUrl)}
                    className="px-3 py-1.5 bg-gray-800 hover:bg-gray-700 text-white text-xs font-semibold rounded border border-gray-600 shrink-0"
                  >
                    {copiedKey === 'approveUrl' ? 'Copied!' : 'Copy Link'}
                  </button>
                  <button
                    type="button"
                    onClick={() => copyText('inviteEmail', buildInviteEmailText(displayedHandoff))}
                    className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded shrink-0"
                  >
                    {copiedKey === 'inviteEmail' ? 'Copied!' : 'Copy Invite Email'}
                  </button>
                </div>
              </div>
            </section>
          )}

          {/* Send Seats Form (Admin Mode only) + Teams & Returns Grid */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
            {/* Left Form (Admin Mode only) */}
            {isAdminMode && (
              <section
                aria-label="Send seats to a team or client"
                className="xl:col-span-4 bg-gray-800 rounded-lg border border-gray-700 overflow-hidden"
              >
                <div className="px-4 py-3 border-b border-gray-700 bg-gray-900/40">
                  <h3 className="text-sm font-bold text-white">Send Seats to a Team or Client</h3>
                  <p className="text-xs text-gray-400 mt-0.5">
                    Seats only move after their admin clicks your approval link.
                  </p>
                </div>
                <form onSubmit={(e) => void handleStageSubmit(e)} className="p-4 space-y-3">
                  <div>
                    <label htmlFor="stage-pool" className="block text-xs font-medium text-gray-300 mb-1">
                      Seat Pool
                    </label>
                    <select
                      id="stage-pool"
                      value={stageBalcName}
                      onChange={(e) => setStageBalcName(e.target.value)}
                      required
                      className="w-full bg-gray-900 border border-gray-700 rounded-md px-3 py-2 text-xs text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                    >
                      {overview.pools.map((pool) => (
                        <option key={pool.balcName} value={pool.balcName}>
                          {pool.displayName || pool.balcId} ({pool.availableSeats} ready)
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="stage-recipient" className="block text-xs font-medium text-gray-300 mb-1">
                      Team or Client Name
                    </label>
                    <input
                      id="stage-recipient"
                      type="text"
                      required
                      value={recipientName}
                      onChange={(e) => setRecipientName(e.target.value)}
                      placeholder="Northwind Financial"
                      className="w-full bg-gray-900 border border-gray-700 rounded-md px-3 py-2 text-xs text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="stage-project" className="block text-xs font-medium text-gray-300 mb-1">
                        Their GCP Project Number
                      </label>
                      <input
                        id="stage-project"
                        type="text"
                        required
                        inputMode="numeric"
                        value={targetProjectNumber}
                        onChange={(e) => setTargetProjectNumber(e.target.value)}
                        placeholder="200000000101"
                        className="w-full bg-gray-900 border border-gray-700 rounded-md px-3 py-2 text-xs text-white font-mono focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                      <p className="text-[11px] text-gray-400 mt-1">Numeric project number</p>
                    </div>
                    <div>
                      <label htmlFor="stage-location" className="block text-xs font-medium text-gray-300 mb-1">
                        Region
                      </label>
                      <select
                        id="stage-location"
                        value={targetLocation}
                        onChange={(e) =>
                          setTargetLocation(e.target.value as 'global' | 'us' | 'eu')
                        }
                        className="w-full bg-gray-900 border border-gray-700 rounded-md px-3 py-2 text-xs text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                      >
                        <option value="global">Global</option>
                        <option value="us">US</option>
                        <option value="eu">EU</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="stage-seats" className="block text-xs font-medium text-gray-300 mb-1">
                        Number of Seats
                      </label>
                      <input
                        id="stage-seats"
                        type="number"
                        min={1}
                        required
                        value={seatCount}
                        onChange={(e) => setSeatCount(Math.max(1, parseInt(e.target.value, 10) || 1))}
                        className="w-full bg-gray-900 border border-gray-700 rounded-md px-3 py-2 text-xs text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    </div>
                    <div>
                      <label htmlFor="stage-email" className="block text-xs font-medium text-gray-300 mb-1">
                        Their Admin&apos;s Email
                        {overview.recipientSignInRequired === true ? '' : ' (optional)'}
                      </label>
                      <input
                        id="stage-email"
                        type="email"
                        required={overview.recipientSignInRequired === true}
                        value={recipientAdminEmail}
                        onChange={(e) => setRecipientAdminEmail(e.target.value)}
                        placeholder="admin@partner.example"
                        className="w-full bg-gray-900 border border-gray-700 rounded-md px-3 py-2 text-xs text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                      <p className="text-[11px] text-gray-400 mt-1">
                        {overview.recipientSignInRequired === true
                          ? 'They must sign in with this exact Google account to accept. GEM does not send emails automatically.'
                          : 'Optional note — GEM does not send emails automatically'}
                      </p>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={isMutating || overview.pools.length === 0}
                    className="w-full py-2 px-4 bg-blue-600 hover:bg-blue-700 disabled:bg-gray-700 disabled:text-gray-400 text-white text-xs font-semibold rounded-md transition-colors"
                  >
                    {isMutating ? 'Creating Link...' : 'Create Approval Link'}
                  </button>
                </form>
              </section>
            )}

            {/* Right Column: Teams Table + Scheduled Returns (full width in Dashboard mode) */}
            <div className={`${isAdminMode ? 'xl:col-span-8' : 'xl:col-span-12'} space-y-6`}>
              {/* Teams & Clients Table */}
              <section
                aria-label="Teams and clients using your seats"
                className="bg-gray-800 rounded-lg border border-gray-700 overflow-hidden"
              >
                <div className="px-4 py-3 border-b border-gray-700 bg-gray-900/40 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-white">
                      Teams &amp; Clients Using Your Seats
                    </h3>
                    <p className="text-xs text-gray-400 mt-0.5">
                      Shows only total seat counts — employee emails stay private inside their
                      organization.
                    </p>
                  </div>
                  {!isAdminMode && (
                    <span className="text-[11px] text-gray-400">
                      Read-only view · switch to <strong className="text-gray-200">Admin Mode</strong> to send or return seats
                    </span>
                  )}
                </div>
                <div className="overflow-x-auto">
                  <table className="min-w-full text-left text-xs">
                    <thead className="bg-gray-900/60 text-gray-400 uppercase text-[11px]">
                      <tr>
                        <th className="px-3 py-2.5">Team / Pool</th>
                        <th className="px-3 py-2.5">Project</th>
                        <th className="px-3 py-2.5">Shared</th>
                        <th className="px-3 py-2.5">Assigned</th>
                        <th className="px-3 py-2.5">Active (30d)</th>
                        <th className="px-3 py-2.5">Unused</th>
                        <th className="px-3 py-2.5">Status</th>
                        {isAdminMode && <th className="px-3 py-2.5 text-right">Actions</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-700/80">
                      {filteredAllocations.length === 0 ? (
                        <tr>
                          <td
                            colSpan={isAdminMode ? 8 : 7}
                            className="px-4 py-6 text-center text-gray-400 italic"
                          >
                            No seats shared from this pool yet.
                          </td>
                        </tr>
                      ) : (
                        filteredAllocations.map((alloc) => {
                          const poolLabel =
                            overview.pools.find((p) => p.balcName === alloc.balcName)
                              ?.displayName || alloc.balcId;
                          const badge = formatAllocationStatus(alloc.status);
                          const reported = hasUsageReport(alloc);
                          const linkExpired =
                            alloc.pendingSeats > 0 &&
                            isApprovalLinkExpired(alloc.approvalExpiresAt);
                          const reportedReclaimable =
                            reported && alloc.reclaimableSeats !== null
                              ? alloc.reclaimableSeats
                              : 0;
                          return (
                            <tr key={alloc.id} className="hover:bg-gray-750/50">
                              <td className="px-3 py-2.5">
                                <div className="font-semibold text-white">{alloc.recipientName}</div>
                                <div className="text-[11px] text-gray-400">{poolLabel}</div>
                              </td>
                              <td className="px-3 py-2.5 font-mono text-gray-200">
                                <div>{alloc.projectNumber}</div>
                                <div className="text-[11px] text-gray-400">
                                  {formatRegionLabel(alloc.location)}
                                </div>
                              </td>
                              <td className="px-3 py-2.5 text-gray-200">
                                <span className="font-semibold text-white">
                                  {alloc.allocatedSeats}
                                </span>
                                {alloc.pendingSeats > 0 && (
                                  <span className="ml-1 text-amber-300">
                                    (+{alloc.pendingSeats} waiting)
                                  </span>
                                )}
                              </td>
                              <td className="px-3 py-2.5 text-gray-200">
                                {reported ? (
                                  alloc.assignedSeats
                                ) : (
                                  <span className="text-gray-400">Not reported</span>
                                )}
                              </td>
                              <td className="px-3 py-2.5 text-gray-200">
                                {reported ? (
                                  alloc.active30dSeats
                                ) : (
                                  <span className="text-gray-400">Not reported</span>
                                )}
                              </td>
                              <td className="px-3 py-2.5">
                                {reported ? (
                                  <span className="font-semibold text-amber-300">
                                    {alloc.reclaimableSeats}
                                  </span>
                                ) : (
                                  <span className="text-gray-400">Not reported</span>
                                )}
                              </td>
                              <td className="px-3 py-2.5">
                                {linkExpired && alloc.allocatedSeats <= 0 ? (
                                  <span className="inline-block px-2 py-0.5 rounded border text-[10px] font-semibold bg-red-950/60 text-red-200 border-red-800/70">
                                    Link expired
                                  </span>
                                ) : (
                                  <span
                                    className={`inline-block px-2 py-0.5 rounded border text-[10px] font-semibold ${badge.className}`}
                                  >
                                    {badge.label}
                                  </span>
                                )}
                                {linkExpired && alloc.allocatedSeats > 0 && (
                                  <div className="text-[10px] text-amber-300 font-semibold mt-0.5">
                                    Link expired
                                  </div>
                                )}
                                {alloc.lastHeartbeatAt && (
                                  <div className="text-[10px] text-gray-400 mt-0.5">
                                    Last check: {alloc.lastHeartbeatAt.slice(0, 10)}
                                  </div>
                                )}
                              </td>
                              {isAdminMode && (
                                <td className="px-3 py-2.5 text-right whitespace-nowrap space-x-2">
                                  <button
                                    type="button"
                                    disabled={overview.recipientSignInRequired !== true}
                                    title={
                                      overview.recipientSignInRequired === true
                                        ? "Copy the address of this client's read-only seats page. They sign in with Google to open it."
                                        : 'Not available: client Google sign-in is switched off on this Broker, so the seats page does not open for anyone.'
                                    }
                                    onClick={() =>
                                      copyText(
                                        `clientPage:${alloc.id}`,
                                        buildClientSeatsPageUrl(
                                          connectedBrokerUrl,
                                          alloc.projectNumber,
                                        ),
                                      )
                                    }
                                    className="px-2 py-1 bg-gray-800 hover:bg-gray-700 disabled:opacity-50 disabled:cursor-not-allowed text-gray-200 border border-gray-600 rounded text-[11px] font-medium"
                                  >
                                    {copiedKey === `clientPage:${alloc.id}`
                                      ? 'Copied!'
                                      : 'Copy Client Page'}
                                  </button>
                                  {alloc.pendingSeats > 0 ? (
                                    <>
                                      {linkExpired ? (
                                        <button
                                          type="button"
                                          disabled={isMutating}
                                          onClick={() => void handleRenewLink(alloc)}
                                          className="px-2 py-1 bg-amber-600 hover:bg-amber-700 text-white rounded text-[11px] font-medium"
                                        >
                                          Create New Link
                                        </button>
                                      ) : (
                                        <button
                                          type="button"
                                          disabled={isMutating}
                                          onClick={() => void handleShareLink(alloc)}
                                          className="px-2 py-1 bg-blue-700 hover:bg-blue-600 text-white rounded text-[11px] font-medium"
                                        >
                                          Share Link
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        disabled={isMutating}
                                        onClick={() => setPendingCancel(alloc)}
                                        className="px-2 py-1 bg-gray-800 hover:bg-red-900/70 text-red-200 border border-red-800/70 rounded text-[11px] font-medium"
                                      >
                                        Cancel offer
                                      </button>
                                    </>
                                  ) : (
                                    alloc.allocatedSeats > 0 && (
                                      <button
                                        type="button"
                                        disabled={isMutating}
                                        onClick={() => void handleOpenCleanupKitForRow(alloc)}
                                        className="px-2 py-1 bg-gray-700 hover:bg-gray-600 text-gray-100 rounded text-[11px] font-medium"
                                      >
                                        Cleanup Kit
                                      </button>
                                    )
                                  )}
                                  {reported && reportedReclaimable > 0 && (
                                    <button
                                      type="button"
                                      disabled={isMutating}
                                      onClick={() =>
                                        setPendingRetract({
                                          allocation: alloc,
                                          seatsToRetract: reportedReclaimable,
                                          maxSeats: reportedReclaimable,
                                          usageUnreported: false,
                                          reason: 'Return unused seats',
                                        })
                                      }
                                      className="px-2 py-1 bg-red-900/60 hover:bg-red-800 text-red-100 border border-red-700/70 rounded text-[11px] font-medium"
                                    >
                                      Take Back ({reportedReclaimable})
                                    </button>
                                  )}
                                  {!reported && alloc.allocatedSeats > 0 && (
                                    <button
                                      type="button"
                                      disabled={isMutating}
                                      onClick={() =>
                                        setPendingRetract({
                                          allocation: alloc,
                                          seatsToRetract: 1,
                                          maxSeats: alloc.allocatedSeats,
                                          usageUnreported: true,
                                          reason: 'Manual seat return',
                                        })
                                      }
                                      className="px-2 py-1 bg-gray-800 hover:bg-gray-700 text-gray-200 border border-gray-600 rounded text-[11px] font-medium"
                                    >
                                      Return Seats...
                                    </button>
                                  )}
                                </td>
                              )}
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </section>

              {/* Scheduled Seat Returns Table — hidden until at least one return exists */}
              {filteredQueue.length > 0 && (
                <section
                  aria-label="Scheduled seat returns"
                  className="bg-gray-800 rounded-lg border border-gray-700 overflow-hidden"
                >
                  <div className="px-4 py-3 border-b border-gray-700 bg-gray-900/40 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold text-white">Scheduled Seat Returns</h3>
                      <p className="text-xs text-gray-400 mt-0.5">
                        Google allows taking seats back from 1 project per pool each day (Pacific
                        time). Same-project requests combine automatically; extra projects wait for
                        tomorrow.
                      </p>
                    </div>
                    {isAdminMode && (
                      <button
                        type="button"
                        disabled={isMutating}
                        onClick={() => setIsDrainConfirmOpen(true)}
                        className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white text-xs font-semibold rounded-md shrink-0"
                      >
                        Process Returns Now
                      </button>
                    )}
                  </div>
                  <div className="overflow-x-auto">
                    <table className="min-w-full text-left text-xs">
                      <thead className="bg-gray-900/60 text-gray-400 uppercase text-[11px]">
                        <tr>
                          <th className="px-3 py-2.5">Request</th>
                          <th className="px-3 py-2.5">Team / Project</th>
                          <th className="px-3 py-2.5">Seats</th>
                          <th className="px-3 py-2.5">Reason</th>
                          <th className="px-3 py-2.5">Status</th>
                          <th className="px-3 py-2.5">Note</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-700/80">
                        {filteredQueue.map((item) => {
                          const qBadge = formatQueueStatus(item.status);
                          return (
                            <tr key={item.id} className="hover:bg-gray-750/50">
                              <td className="px-3 py-2.5 font-mono text-gray-300">{item.id}</td>
                              <td className="px-3 py-2.5">
                                <span className="font-semibold text-white">
                                  {item.recipientName}
                                </span>{' '}
                                <span className="font-mono text-gray-400">
                                  ({item.projectNumber})
                                </span>
                              </td>
                              <td className="px-3 py-2.5 font-semibold text-white">
                                {item.seatsToRetract}
                                {item.fullRetract ? ' (all)' : ''}
                              </td>
                              <td className="px-3 py-2.5 text-gray-300">{item.reason}</td>
                              <td className="px-3 py-2.5">
                                <span
                                  className={`inline-block px-2 py-0.5 rounded border text-[10px] font-semibold ${qBadge.className}`}
                                >
                                  {qBadge.label}
                                </span>
                              </td>
                              <td className="px-3 py-2.5 text-gray-400">{item.detail}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}
            </div>
          </div>
        </>
      ) : (
        /* Clean 3-Step Visual Getting Started Guide */
        <section
          aria-label="How to get started with License Broker"
          className="bg-gray-800/70 border border-gray-700 rounded-lg p-6 space-y-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold text-white">Get Started in 3 Simple Steps</h3>
              <p className="text-xs text-gray-400 mt-0.5">
                Connect your Broker service above to start sharing and reclaiming seats.
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenSetup}
              className="px-3.5 py-2 bg-gray-700 hover:bg-gray-600 text-white text-xs font-semibold rounded-md border border-gray-600"
            >
              Open Setup &amp; Downloads
            </button>
          </div>
          <ol className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <li className="bg-gray-900/60 border border-gray-700/80 rounded-lg p-4 space-y-1.5">
              <div className="text-xs font-bold text-blue-300">1. Deploy Broker once</div>
              <p className="text-xs text-gray-300 leading-relaxed">
                Open <strong>Setup &amp; Downloads</strong> to download the one-time setup kit and
                deploy your Broker in your Google Cloud project.
              </p>
            </li>
            <li className="bg-gray-900/60 border border-gray-700/80 rounded-lg p-4 space-y-1.5">
              <div className="text-xs font-bold text-blue-300">
                2. Find or paste Broker URL &amp; Connect
              </div>
              <p className="text-xs text-gray-300 leading-relaxed">
                Click <strong>Find in Project</strong> above or paste your Broker Service URL, then
                click <strong>Connect</strong>.
              </p>
            </li>
            <li className="bg-gray-900/60 border border-gray-700/80 rounded-lg p-4 space-y-1.5">
              <div className="text-xs font-bold text-blue-300">
                3. Send seats &amp; share the approval link
              </div>
              <p className="text-xs text-gray-300 leading-relaxed">
                Enter the recipient&apos;s project number and seat count, then copy the approval
                link or ready-made invite email for their admin.
              </p>
            </li>
          </ol>
        </section>
      )}

      {/* Destructive Confirmation: Schedule Seat Return (with editable seat count) */}
      <DestructiveConfirmModal
        isOpen={Boolean(pendingRetract)}
        onClose={() => setPendingRetract(null)}
        onConfirm={handleConfirmRetract}
        title="Schedule Seat Return"
        description={
          pendingRetract ? (
            <div className="space-y-2.5">
              <p>
                Choose how many seats to take back from{' '}
                <strong className="text-white">{pendingRetract.allocation.recipientName}</strong>{' '}
                (project {pendingRetract.allocation.projectNumber}).
              </p>
              {pendingRetract.usageUnreported && (
                <p className="text-amber-200 bg-amber-950/50 border border-amber-800/70 rounded px-2.5 py-1.5">
                  This team has not sent a usage report yet. Google will only allow returning
                  unassigned seats.
                </p>
              )}
              <div className="flex items-center gap-2 pt-1">
                <label htmlFor="return-seat-count" className="text-xs font-medium text-gray-200">
                  Seats to take back (1–{pendingRetract.maxSeats}):
                </label>
                <input
                  id="return-seat-count"
                  type="number"
                  min={1}
                  max={pendingRetract.maxSeats}
                  value={pendingRetract.seatsToRetract}
                  onChange={(e) => {
                    const parsed = parseInt(e.target.value, 10);
                    const next = Number.isNaN(parsed)
                      ? 1
                      : Math.max(1, Math.min(pendingRetract.maxSeats, parsed));
                    setPendingRetract((prev) =>
                      prev ? { ...prev, seatsToRetract: next } : null,
                    );
                  }}
                  className="w-24 bg-gray-900 border border-gray-600 rounded px-2 py-1 text-xs text-white font-mono"
                />
              </div>
            </div>
          ) : (
            ''
          )
        }
        resources={
          pendingRetract
            ? [
                {
                  name: `${pendingRetract.allocation.recipientName} (${pendingRetract.allocation.projectNumber})`,
                  details: `${pendingRetract.seatsToRetract} of ${pendingRetract.allocation.allocatedSeats} seat(s) · ${formatRegionLabel(pendingRetract.allocation.location)}`,
                },
              ]
            : []
        }
        resourceType="Team"
        confirmKeyword="RETURN"
        confirmButtonText="Schedule Seat Return"
        consequences={[
          'These seats will be queued and returned to your billing account during the next daily return run.',
          'Google allows taking seats back from 1 project per pool each day (Pacific time).',
        ]}
        isLoading={isMutating}
      />

      {/* Destructive Confirmation: Cancel Pending Offer */}
      <DestructiveConfirmModal
        isOpen={Boolean(pendingCancel)}
        onClose={() => setPendingCancel(null)}
        onConfirm={handleConfirmCancelOffer}
        title="Cancel Pending Offer"
        description={
          pendingCancel
            ? `Cancel the pending offer of ${pendingCancel.pendingSeats} seat(s) for ${pendingCancel.recipientName} (project ${pendingCancel.projectNumber})? The approval link will stop working right away.`
            : ''
        }
        resources={
          pendingCancel
            ? [
                {
                  name: `${pendingCancel.recipientName} (${pendingCancel.projectNumber})`,
                  details: `${pendingCancel.pendingSeats} pending seat(s) · ${formatRegionLabel(pendingCancel.location)}`,
                },
              ]
            : []
        }
        resourceType="Offer"
        confirmKeyword="CANCEL"
        confirmButtonText="Cancel Offer"
        consequences={[
          'The existing approval link will stop working immediately.',
          'Any seats already accepted by this team remain untouched.',
        ]}
        isLoading={isMutating}
      />

      {/* Destructive Confirmation: Process Returns Now */}
      <DestructiveConfirmModal
        isOpen={isDrainConfirmOpen}
        onClose={() => setIsDrainConfirmOpen(false)}
        onConfirm={handleConfirmDrain}
        title="Process Scheduled Seat Returns Now"
        description={
          selectedPoolName === 'ALL'
            ? 'Immediately process queued seat returns across all pools on your billing account.'
            : 'Immediately process queued seat returns for the selected seat pool.'
        }
        confirmKeyword="PROCESS"
        confirmButtonText="Process Returns Now"
        consequences={[
          'Takes back queued unused seats immediately instead of waiting for the nightly schedule.',
          'Uses today’s 1-project-per-day Google return limit for each pool; extra projects will wait until tomorrow.',
        ]}
        isLoading={isMutating}
      />
    </div>
  );
};

export default BrokerOperationsView;
