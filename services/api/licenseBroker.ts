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

import { getGapiClient } from '../gapiService';
import { notifyAuthExpired } from './core';
import {
  buildValidatedUrl,
  getSecureHostname,
  isGoogleHostedRuntime,
} from '../urlSecurity';

export interface BrokerPool {
  billingAccountId: string;
  balcName: string;
  balcId: string;
  displayName: string;
  totalSeats: number;
  distributedSeats: number;
  availableSeats: number;
  active30dAcrossTargets: number;
  reclaimableAcrossTargets: number;
  currentPstDate: string;
  retractionSlotAvailableToday: boolean;
  retractionOverrideActive: boolean;
}

export type BrokerAllocationStatus =
  | 'PENDING_APPROVAL'
  | 'ACTIVE'
  | 'REJECTED'
  | 'CANCELLED'
  | 'WITHDRAWN'
  | string;

export interface BrokerAllocation {
  id: string;
  balcName: string;
  balcId: string;
  recipientName: string;
  projectNumber: string;
  location: 'global' | 'us' | 'eu' | string;
  recipientAdminEmail: string;
  licenseConfigName: string;
  allocatedSeats: number;
  pendingSeats: number;
  assignedSeats: number | null;
  active30dSeats: number | null;
  reclaimableSeats: number | null;
  lastHeartbeatAt: string;
  approvalExpiresAt?: string;
  stagedBy?: string;
  decidedAt?: string;
  /** Google-verified email of whoever last accepted, declined, or cancelled ('' if not verified). */
  decidedBy?: string;
  status: BrokerAllocationStatus;
  createdAt: string;
}

export type BrokerRetractionQueueStatus =
  | 'QUEUED'
  | 'QUEUED_NEXT_PST_DAY'
  | 'COMPLETED'
  | 'FAILED'
  | string;

export interface BrokerRetractionQueueItem {
  id: string;
  balcName: string;
  allocationId: string;
  recipientName: string;
  projectNumber: string;
  location: string;
  seatsToRetract: number;
  fullRetract: boolean;
  reason: string;
  status: BrokerRetractionQueueStatus;
  detail: string;
  enqueuedBy?: string;
  createdAt: string;
  executedAt: string;
}

export interface BrokerOverview {
  demoMode: boolean;
  /** True when the Broker requires clients to sign in with Google to accept (admin email is then mandatory). Absent on older Brokers. */
  recipientSignInRequired?: boolean;
  billingAccountId: string;
  pools: BrokerPool[];
  allocations: BrokerAllocation[];
  retractionQueue: BrokerRetractionQueueItem[];
}

export interface StageAllocationRequest {
  balcName?: string;
  recipientName: string;
  projectNumber: string;
  location: 'global' | 'us' | 'eu';
  seatCount: number;
  recipientAdminEmail?: string;
}

export interface StageAllocationResponse {
  allocationId: string;
  balcName: string;
  status: BrokerAllocationStatus;
  pendingSeats: number;
  approvalToken: string;
  approvalPath: string;
  approvalUrl: string;
  approvalExpiresAt?: string;
  heartbeatSecret: string;
}

export interface AllocationHandoffResponse {
  allocationId: string;
  balcName: string;
  projectNumber: string;
  location: string;
  recipientName: string;
  licenseConfigName: string;
  status: BrokerAllocationStatus;
  pendingSeats: number;
  approvalToken: string;
  approvalPath: string;
  approvalUrl: string;
  approvalExpiresAt?: string;
  heartbeatSecret: string;
}

export interface CancelAllocationResponse {
  allocationId: string;
  status: BrokerAllocationStatus;
  cancelledSeats: number;
}

export interface EnqueueRetractionRequest {
  allocationId: string;
  seatsToRetract: number;
  fullRetract?: boolean;
  reason?: string;
}

export interface EnqueueRetractionResponse {
  queueId: string;
  allocationId: string;
  balcName: string;
  status: BrokerRetractionQueueStatus;
  seatsToRetract: number;
}

export interface ProcessDailyExecutedItem {
  balcName: string;
  allocationId: string;
  recipientName: string;
  retractedSeats: number;
  remainingSeats: number;
  licenseConfigState?: string;
  coalescedIds: string[];
}

export interface ProcessDailyDeferredItem {
  balcName: string;
  allocationId: string;
  recipientName: string;
  coalescedIds: string[];
}

export interface ProcessDailyFailedItem {
  balcName: string;
  allocationId: string;
  recipientName: string;
  coalescedIds: string[];
  error?: string;
  detail?: string;
}

export interface ProcessDailyRetractionResponse {
  executed: ProcessDailyExecutedItem[];
  deferred: ProcessDailyDeferredItem[];
  failed?: ProcessDailyFailedItem[];
}

export interface ClientSeatHolding {
  pool: string;
  region: 'global' | 'us' | 'eu' | string;
  seats: number;
  assigned: number | null;
  usedLast30Days: number | null;
  usageReportedAt: string;
}

export interface ClientSeatOffer {
  seats: number;
  pool: string;
  expiresAt: string;
}

export interface ClientSeatGrant {
  seats: number;
  pool: string;
  acceptedAt: string;
}

export interface ClientSeatReturn {
  seats: number;
  pool: string;
  returnedAt: string;
}

export interface ClientSeatsResponse {
  from: string;
  clientName: string;
  projectNumber: string;
  seatsHeld: number;
  seatsWaiting: number;
  seatsReturned: number;
  holdings: ClientSeatHolding[];
  offers: ClientSeatOffer[];
  received: ClientSeatGrant[];
  returned: ClientSeatReturn[];
  demoMode: boolean;
}

export interface ValidatedBrokerUrl {
  normalizedUrl: string;
  hostname: string;
  isGoogleHosted: boolean;
}

export class LicenseBrokerError extends Error {
  status: number;

  constructor(message: string, status: number = 0) {
    super(message);
    this.name = 'LicenseBrokerError';
    this.status = status;
    Object.setPrototypeOf(this, LicenseBrokerError.prototype);
  }
}

export const BROKER_URL_STORAGE_KEY = 'gem.licenseBroker.urlsByBillingAccount';
export const BROKER_URL_CHANGED_EVENT = 'gem:license-broker-url-changed';

/**
 * Validates that a License Broker base URL is HTTPS, has no embedded credentials,
 * and contains no query string or fragment.
 */
export function validateBrokerUrl(rawUrl: string): ValidatedBrokerUrl {
  const trimmed = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  const hostname = getSecureHostname(trimmed);
  if (!hostname) {
    throw new LicenseBrokerError(
      'Broker URL must be a valid HTTPS URL without embedded credentials (e.g. https://ge-license-broker-xyz-uc.a.run.app).',
      0,
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new LicenseBrokerError('Broker URL is not a valid URL.', 0);
  }

  if (parsed.search || parsed.hash) {
    throw new LicenseBrokerError(
      'Broker URL must be a base service URL without query parameters or hash fragments.',
      0,
    );
  }

  const normalizedUrl = trimmed.replace(/\/+$/, '');
  const probeUrl = buildValidatedUrl(normalizedUrl, '/api/overview');
  if (!probeUrl) {
    throw new LicenseBrokerError('Broker URL failed security validation.', 0);
  }

  return {
    normalizedUrl,
    hostname,
    isGoogleHosted: isGoogleHostedRuntime(normalizedUrl),
  };
}

export function getStoredBrokerUrls(): Record<string, string> {
  if (typeof window === 'undefined' || !window.localStorage) return {};
  try {
    const raw = window.localStorage.getItem(BROKER_URL_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    const clean: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof k === 'string' && typeof v === 'string' && getSecureHostname(v)) {
        clean[k] = v.trim().replace(/\/+$/, '');
      }
    }
    return clean;
  } catch {
    return {};
  }
}

export function getStoredBrokerUrl(billingAccountId: string): string {
  const key = (billingAccountId || '').trim();
  if (!key) return '';
  return getStoredBrokerUrls()[key] || '';
}

export function setStoredBrokerUrl(billingAccountId: string, brokerUrl: string): void {
  const key = (billingAccountId || '').trim();
  if (!key || typeof window === 'undefined' || !window.localStorage) return;

  const existing = getStoredBrokerUrls();
  const trimmed = (brokerUrl || '').trim();
  if (!trimmed) {
    delete existing[key];
  } else {
    const { normalizedUrl } = validateBrokerUrl(trimmed);
    existing[key] = normalizedUrl;
  }

  try {
    window.localStorage.setItem(BROKER_URL_STORAGE_KEY, JSON.stringify(existing));
    window.dispatchEvent(
      new CustomEvent(BROKER_URL_CHANGED_EVENT, {
        detail: { billingAccountId: key, brokerUrl: existing[key] || '' },
      }),
    );
  } catch {
    // Ignore storage quota or private-browsing errors
  }
}

async function resolveAccessToken(explicitToken?: string): Promise<string> {
  if (explicitToken && explicitToken.trim()) {
    return explicitToken.trim();
  }
  const client = await getGapiClient();
  const token = client.getToken()?.access_token;
  if (!token) {
    notifyAuthExpired();
    throw new LicenseBrokerError(
      'Your Google sign-in has expired. Sign in again to connect to your License Broker.',
      401,
    );
  }
  return token;
}

async function brokerRequest<T>(
  brokerUrl: string,
  path: string,
  method: 'GET' | 'POST',
  body?: unknown,
  accessToken?: string,
): Promise<T> {
  const { normalizedUrl } = validateBrokerUrl(brokerUrl);
  const fullUrl = buildValidatedUrl(normalizedUrl, path);
  if (!fullUrl) {
    throw new LicenseBrokerError('Broker URL failed security validation.', 0);
  }

  const token = await resolveAccessToken(accessToken);
  const headers: Record<string, string> = {
    Accept: 'application/json',
    Authorization: `Bearer ${token}`,
  };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  let response: Response;
  try {
    response = await fetch(fullUrl, {
      method,
      mode: 'cors',
      redirect: 'error',
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (err: unknown) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new LicenseBrokerError(
      `Unable to reach your License Broker (${detail}). Check that the HTTPS URL is correct and that this app's web address is allowed by the Broker.`,
      0,
    );
  }

  const rawText = await response.text();
  let parsed: Record<string, unknown> | null = null;
  if (rawText) {
    try {
      parsed = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      parsed = null;
    }
  }

  if (!response.ok) {
    if (response.status === 401) {
      notifyAuthExpired();
    }
    if (response.status === 429) {
      throw new LicenseBrokerError('Too many requests, try again in a moment.', 429);
    }
    const serverMsg =
      parsed && typeof parsed.error === 'string' && parsed.error.trim()
        ? parsed.error.trim()
        : rawText.trim() || `Broker request failed with HTTP ${response.status}.`;
    throw new LicenseBrokerError(serverMsg, response.status);
  }

  if (!parsed) {
    throw new LicenseBrokerError('License Broker returned a non-JSON response.', response.status);
  }

  return parsed as unknown as T;
}

export async function getBrokerOverview(
  brokerUrl: string,
  accessToken?: string,
): Promise<BrokerOverview> {
  return brokerRequest<BrokerOverview>(brokerUrl, '/api/overview', 'GET', undefined, accessToken);
}

export async function stageBrokerAllocation(
  brokerUrl: string,
  payload: StageAllocationRequest,
  accessToken?: string,
): Promise<StageAllocationResponse> {
  const res = await brokerRequest<StageAllocationResponse>(
    brokerUrl,
    '/api/allocations',
    'POST',
    payload,
    accessToken,
  );
  if (res.approvalUrl && res.approvalUrl.startsWith('/')) {
    const resolved = buildValidatedUrl(brokerUrl, res.approvalUrl);
    if (resolved) {
      return { ...res, approvalUrl: resolved };
    }
  }
  return res;
}

export async function getBrokerAllocationHandoff(
  brokerUrl: string,
  allocationId: string,
  accessToken?: string,
): Promise<AllocationHandoffResponse> {
  const safeId = encodeURIComponent(allocationId.trim());
  if (!safeId) {
    throw new LicenseBrokerError('Allocation ID is required to fetch handoff details.', 400);
  }
  const res = await brokerRequest<AllocationHandoffResponse>(
    brokerUrl,
    `/api/allocations/${safeId}/handoff`,
    'GET',
    undefined,
    accessToken,
  );
  if (res.approvalUrl && res.approvalUrl.startsWith('/')) {
    const resolved = buildValidatedUrl(brokerUrl, res.approvalUrl);
    if (resolved) {
      return { ...res, approvalUrl: resolved };
    }
  }
  return res;
}

export async function cancelBrokerAllocation(
  brokerUrl: string,
  allocationId: string,
  accessToken?: string,
): Promise<CancelAllocationResponse> {
  const safeId = encodeURIComponent(allocationId.trim());
  if (!safeId) {
    throw new LicenseBrokerError('Allocation ID is required to cancel a pending offer.', 400);
  }
  return brokerRequest<CancelAllocationResponse>(
    brokerUrl,
    `/api/allocations/${safeId}/cancel`,
    'POST',
    {},
    accessToken,
  );
}

export async function enqueueBrokerRetraction(
  brokerUrl: string,
  payload: EnqueueRetractionRequest,
  accessToken?: string,
): Promise<EnqueueRetractionResponse> {
  return brokerRequest<EnqueueRetractionResponse>(
    brokerUrl,
    '/api/retractions/enqueue',
    'POST',
    payload,
    accessToken,
  );
}

export async function processDailyBrokerRetractions(
  brokerUrl: string,
  balcName?: string,
  accessToken?: string,
): Promise<ProcessDailyRetractionResponse> {
  const body = balcName ? { balcName } : {};
  return brokerRequest<ProcessDailyRetractionResponse>(
    brokerUrl,
    '/api/retractions/process-daily',
    'POST',
    body,
    accessToken,
  );
}

const CLIENT_PROJECT_NUMBER_PATTERN = /^\d{1,20}$/;

export async function fetchClientSeats(
  brokerUrl: string,
  projectNumber: string,
  accessToken?: string,
): Promise<ClientSeatsResponse> {
  const trimmedProject = (projectNumber || '').trim();
  if (!CLIENT_PROJECT_NUMBER_PATTERN.test(trimmedProject)) {
    throw new LicenseBrokerError(
      'Project Number must contain digits only (1 to 20 numbers).',
      400,
    );
  }
  try {
    return await brokerRequest<ClientSeatsResponse>(
      brokerUrl,
      `/api/client/seats?project=${encodeURIComponent(trimmedProject)}`,
      'GET',
      undefined,
      accessToken,
    );
  } catch (err: unknown) {
    if (err instanceof LicenseBrokerError) {
      if (err.status === 403) {
        throw new LicenseBrokerError(
          'Could not view seats for this project. Make sure your Google account has Viewer access to this project and that this project has seats shared by this Broker.',
          403,
        );
      }
      if (err.status === 503) {
        throw new LicenseBrokerError(
          'Could not verify your project access right now. Wait a moment and try again.',
          503,
        );
      }
    }
    throw err;
  }
}
