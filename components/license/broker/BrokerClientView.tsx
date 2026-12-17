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

import React, { useState, useEffect, useMemo } from 'react';
import * as api from '../../../services/apiService';
import {
  ClientSeatsResponse,
  ValidatedBrokerUrl,
  fetchClientSeats,
  getStoredBrokerUrls,
  validateBrokerUrl,
} from '../../../services/api/licenseBroker';
import { toErrorMessage } from '../../../utils/errors';

const BROKER_DISCOVERY_REGIONS = ['us-central1', 'us-east1', 'europe-west1', 'asia-east1'] as const;
const PROJECT_NUMBER_PATTERN = /^\d{1,20}$/;

export interface BrokerClientViewProps {
  projectNumber: string;
  projectId?: string;
  defaultBrokerUrl: string;
  onOpenSetup: () => void;
}

function formatRegionLabel(location: string): string {
  const lower = (location || '').toLowerCase();
  if (lower === 'global') return 'Global';
  if (lower === 'us') return 'US';
  if (lower === 'eu') return 'EU';
  return location || 'Global';
}

function formatDateLabel(iso: string): string {
  if (!iso) return '';
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return iso;
  return new Date(parsed).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function getHostnameLabel(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

function buildStandaloneSeatsUrl(normalizedBrokerUrl: string, projectNumber: string): string {
  return `${normalizedBrokerUrl.replace(/\/+$/, '')}/seats?project=${encodeURIComponent(projectNumber)}`;
}

export const BrokerClientView: React.FC<BrokerClientViewProps> = ({
  projectNumber,
  projectId,
  defaultBrokerUrl,
  onOpenSetup,
}) => {
  const [brokerUrlInput, setBrokerUrlInput] = useState<string>(() => {
    if (defaultBrokerUrl.trim()) return defaultBrokerUrl.trim();
    const stored = Object.values(getStoredBrokerUrls());
    return stored[0] || '';
  });
  const [targetProjectNumber, setTargetProjectNumber] = useState<string>(projectNumber || '');
  const [connectedUrl, setConnectedUrl] = useState<string>('');
  const [loadedProjectNumber, setLoadedProjectNumber] = useState<string>('');
  const [seatsData, setSeatsData] = useState<ClientSeatsResponse | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [lastRefreshedAt, setLastRefreshedAt] = useState<string | null>(null);
  const [isEditingConnection, setIsEditingConnection] = useState<boolean>(false);

  const [isFindingBroker, setIsFindingBroker] = useState<boolean>(false);
  const [discoveryNotice, setDiscoveryNotice] = useState<{
    kind: 'info' | 'err';
    text: string;
  } | null>(null);

  // Sync default Broker URL if user hasn't entered one yet
  useEffect(() => {
    if (defaultBrokerUrl.trim() && !brokerUrlInput.trim()) {
      setBrokerUrlInput(defaultBrokerUrl.trim());
    }
  }, [defaultBrokerUrl, brokerUrlInput]);

  // Sync default Project Number if GEM's active project populates and user hasn't loaded one yet
  useEffect(() => {
    if (projectNumber && !targetProjectNumber.trim() && !loadedProjectNumber) {
      setTargetProjectNumber(projectNumber);
    }
  }, [projectNumber, targetProjectNumber, loadedProjectNumber]);

  const urlValidation: { valid: ValidatedBrokerUrl | null; error: string | null } = useMemo(() => {
    if (!brokerUrlInput.trim()) {
      return { valid: null, error: null };
    }
    try {
      return { valid: validateBrokerUrl(brokerUrlInput), error: null };
    } catch (err: unknown) {
      return { valid: null, error: toErrorMessage(err, 'Invalid Broker URL.') };
    }
  }, [brokerUrlInput]);

  const trimmedProject = targetProjectNumber.trim();
  const isProjectValid = PROJECT_NUMBER_PATTERN.test(trimmedProject);

  const loadSeats = async (urlToUse: string, projectToUse: string) => {
    setIsLoading(true);
    setError(null);
    try {
      const validated = validateBrokerUrl(urlToUse);
      const data = await fetchClientSeats(validated.normalizedUrl, projectToUse);
      setBrokerUrlInput(validated.normalizedUrl);
      setConnectedUrl(validated.normalizedUrl);
      setLoadedProjectNumber(projectToUse.trim());
      setSeatsData(data);
      setLastRefreshedAt(new Date().toISOString());
      setIsEditingConnection(false);
    } catch (err: unknown) {
      setError(toErrorMessage(err, 'Could not load seats from the License Broker.'));
    } finally {
      setIsLoading(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!urlValidation.valid) {
      setError(urlValidation.error || 'Enter a valid HTTPS Broker Service URL.');
      return;
    }
    if (!isProjectValid) {
      setError('Project Number must contain digits only (1 to 20 numbers).');
      return;
    }
    void loadSeats(urlValidation.valid.normalizedUrl, trimmedProject);
  };

  const handleFindBrokerInProject = async () => {
    const activeProject = (projectId || projectNumber || '').trim();
    if (!activeProject) {
      setDiscoveryNotice({
        kind: 'err',
        text: 'Select a Google Cloud project first, or paste the Broker Service URL from your provider.',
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
          text: `Could not list Cloud Run services in ${activeProject}. Paste the Broker Service URL from the organization sharing seats with you.`,
        });
        return;
      }

      if (candidates.length === 0) {
        setDiscoveryNotice({
          kind: 'info',
          text: `No License Broker service found in ${activeProject}. Paste the Broker Service URL provided by the sharing organization.`,
        });
        return;
      }

      const best =
        candidates.find((c) => c.shortName.toLowerCase() === 'ge-license-broker') || candidates[0];
      setBrokerUrlInput(best.uri);
      setDiscoveryNotice({
        kind: 'info',
        text: `Found ${best.shortName} in ${best.region}. Review the security check below and click View Seats.`,
      });
    } catch {
      setDiscoveryNotice({
        kind: 'err',
        text: `Could not search Cloud Run services in ${activeProject}. Paste the Broker Service URL manually.`,
      });
    } finally {
      setIsFindingBroker(false);
    }
  };

  const standaloneUrl = useMemo(() => {
    const base = connectedUrl || urlValidation.valid?.normalizedUrl || '';
    const proj = loadedProjectNumber || (isProjectValid ? trimmedProject : '');
    if (!base || !proj) return '';
    return buildStandaloneSeatsUrl(base, proj);
  }, [connectedUrl, urlValidation.valid, loadedProjectNumber, isProjectValid, trimmedProject]);

  const usageTotals = useMemo(() => {
    if (!seatsData) {
      return { hasAnyReport: false, assigned: 0, active30d: 0, unused: 0 };
    }
    let hasAnyReport = false;
    let assigned = 0;
    let active30d = 0;
    let reportedHeld = 0;

    for (const h of seatsData.holdings) {
      if (h.assigned !== null && h.usedLast30Days !== null) {
        hasAnyReport = true;
        assigned += h.assigned;
        active30d += h.usedLast30Days;
        reportedHeld += h.seats;
      }
    }
    return {
      hasAnyReport,
      assigned,
      active30d,
      unused: Math.max(0, reportedHeld - active30d),
    };
  }, [seatsData]);

  const isLoaded = Boolean(connectedUrl && seatsData);
  const showConnectionForm = !isLoaded || isEditingConnection;

  return (
    <div className="space-y-6">
      {/* Connection Card */}
      <section
        aria-label="Client seats connection"
        className="bg-gray-800 px-5 py-3.5 rounded-lg border border-gray-700 space-y-3"
      >
        {isLoaded && seatsData && !isEditingConnection ? (
          <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2.5 flex-wrap text-gray-300">
              <span className="inline-flex items-center px-2 py-0.5 rounded bg-green-950/60 text-green-300 border border-green-800 font-semibold">
                Read-Only
              </span>
              <span className="font-semibold text-white">{seatsData.clientName}</span>
              <span className="text-gray-400">· Project</span>
              <span className="font-mono text-gray-200">{seatsData.projectNumber}</span>
              <span className="text-gray-400">· From {seatsData.from}</span>
              <span className="text-gray-400 font-mono">({getHostnameLabel(connectedUrl)})</span>
              {lastRefreshedAt && (
                <span className="text-gray-400">
                  · Updated {new Date(lastRefreshedAt).toLocaleTimeString()}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => void loadSeats(connectedUrl, loadedProjectNumber)}
                disabled={isLoading}
                className="px-3 py-1.5 bg-gray-700 hover:bg-gray-600 disabled:opacity-50 text-gray-100 text-xs font-semibold rounded-md border border-gray-600"
              >
                {isLoading ? 'Refreshing...' : 'Refresh'}
              </button>
              <button
                type="button"
                onClick={() => setIsEditingConnection(true)}
                className="px-3 py-1.5 bg-gray-900 hover:bg-gray-700 text-gray-200 text-xs font-medium rounded-md border border-gray-700"
              >
                Change
              </button>
              {standaloneUrl && (
                <a
                  href={standaloneUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3 py-1.5 bg-gray-900 hover:bg-gray-700 text-blue-300 text-xs font-medium rounded-md border border-gray-700"
                >
                  Open Standalone Page
                </a>
              )}
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-3">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-end">
              <div className="lg:col-span-6">
                <label
                  htmlFor="client-broker-url"
                  className="block text-xs font-semibold uppercase tracking-wider text-gray-400 mb-1"
                >
                  Broker Service URL
                </label>
                <div className="flex gap-2">
                  <input
                    id="client-broker-url"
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

              <div className="lg:col-span-3">
                <label
                  htmlFor="client-project-number"
                  className="block text-xs font-semibold uppercase tracking-wider text-gray-400 mb-1"
                >
                  Target Project Number
                </label>
                <input
                  id="client-project-number"
                  type="text"
                  inputMode="numeric"
                  value={targetProjectNumber}
                  onChange={(e) => setTargetProjectNumber(e.target.value)}
                  placeholder="200000000101"
                  className="w-full bg-gray-900 border border-gray-700 rounded-md px-3 py-2 text-sm text-white font-mono placeholder:text-gray-500 focus:outline-none focus:ring-2 focus:ring-blue-500 h-[38px]"
                />
              </div>

              <div className="lg:col-span-3 flex items-center gap-2">
                <button
                  type="submit"
                  disabled={isLoading || !urlValidation.valid || !isProjectValid}
                  className="flex-1 px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:bg-gray-700 disabled:text-gray-400 text-white text-sm font-semibold rounded-md transition-colors h-[38px]"
                >
                  {isLoading ? 'Loading...' : 'View Seats'}
                </button>
                {isLoaded && (
                  <button
                    type="button"
                    onClick={() => setIsEditingConnection(false)}
                    className="px-3 py-2 bg-gray-900 hover:bg-gray-700 text-gray-300 text-xs font-medium rounded-md border border-gray-700 h-[38px]"
                  >
                    Done
                  </button>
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

            {trimmedProject && !isProjectValid && (
              <p role="alert" className="text-xs text-red-400">
                Target Project Number must contain digits only (1 to 20 numbers).
              </p>
            )}

            {/* Plain-English Endpoint Trust Confirmation (CWE-522) */}
            {urlValidation.valid && isProjectValid && showConnectionForm && (
              <div className="bg-blue-950/40 border border-blue-800/70 rounded-md px-3.5 py-2.5 text-xs text-blue-200">
                <strong>Security check:</strong> Clicking <strong>View Seats</strong> sends your
                Google sign-in to{' '}
                <code className="font-mono text-blue-100 bg-blue-900/50 px-1.5 py-0.5 rounded">
                  {urlValidation.valid.hostname}
                </code>{' '}
                so it can confirm your Viewer access to project{' '}
                <code className="font-mono text-blue-100 bg-blue-900/50 px-1.5 py-0.5 rounded">
                  {trimmedProject}
                </code>
                .
              </div>
            )}
          </form>
        )}
      </section>

      {/* Error Alert (Zero Silent Fallback) */}
      {error && (
        <div
          role="alert"
          className="p-4 bg-red-950/40 border border-red-800 rounded-lg text-sm text-red-200 flex flex-wrap items-center justify-between gap-3"
        >
          <div>
            <strong className="font-semibold text-red-300">Could not load seats: </strong>
            {error}
          </div>
          {standaloneUrl && (
            <a
              href={standaloneUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="px-3 py-1.5 bg-red-900/60 hover:bg-red-800 text-red-100 text-xs font-semibold rounded-md border border-red-700 shrink-0"
            >
              Open Standalone Page
            </a>
          )}
        </div>
      )}

      {/* Persistent Practice Mode Banner */}
      {seatsData?.demoMode === true && (
        <div
          role="status"
          data-testid="broker-client-demo-mode-banner"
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
              These are sample seats from a Practice Mode Broker, not real Gemini Enterprise
              licenses.
            </p>
          </div>
        </div>
      )}

      {isLoaded && seatsData ? (
        <>
          {/* Pending Offers Banner (never exposes tokens or approve links) */}
          {seatsData.offers.length > 0 && (
            <section
              aria-label="Pending seat offers"
              className="bg-amber-950/35 border border-amber-700/70 rounded-lg p-4 space-y-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-amber-200">
                  {seatsData.seatsWaiting} Seat{seatsData.seatsWaiting === 1 ? '' : 's'} Waiting
                  for Approval
                </h3>
                <span className="text-[11px] text-amber-200/80">
                  To accept or decline, your invited project admin should open the approval link
                  from their email.
                </span>
              </div>
              <ul className="divide-y divide-amber-800/40 text-xs">
                {seatsData.offers.map((offer, idx) => (
                  <li
                    key={`${offer.pool}-${offer.seats}-${idx}`}
                    className="py-1.5 flex flex-wrap items-center justify-between gap-2 text-amber-100"
                  >
                    <span>
                      <strong>{offer.seats}</strong> seat{offer.seats === 1 ? '' : 's'} ·{' '}
                      {offer.pool}
                    </span>
                    {offer.expiresAt && (
                      <span className="text-amber-200/80">
                        Expires {formatDateLabel(offer.expiresAt)} (UTC)
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* 4 KPI Summary Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-gray-800 p-4 rounded-lg border border-gray-700">
              <div className="text-xs text-gray-400">Total Seats Received</div>
              <div className="text-2xl font-bold text-white mt-1">
                {seatsData.seatsHeld.toLocaleString()}
              </div>
              <div className="text-[11px] text-gray-400 mt-0.5">
                {seatsData.seatsWaiting > 0
                  ? `+${seatsData.seatsWaiting} waiting approval`
                  : `From ${seatsData.from}`}
              </div>
            </div>

            <div className="bg-gray-800 p-4 rounded-lg border border-gray-700">
              <div className="text-xs text-gray-400">Assigned</div>
              <div className="text-2xl font-bold text-blue-300 mt-1">
                {usageTotals.hasAnyReport ? (
                  usageTotals.assigned.toLocaleString()
                ) : (
                  <span className="text-base font-semibold text-gray-400">Not reported</span>
                )}
              </div>
              <div className="text-[11px] text-gray-400 mt-0.5">given to users in your project</div>
            </div>

            <div className="bg-gray-800 p-4 rounded-lg border border-gray-700">
              <div className="text-xs text-gray-400">Active (30d)</div>
              <div className="text-2xl font-bold text-green-400 mt-1">
                {usageTotals.hasAnyReport ? (
                  usageTotals.active30d.toLocaleString()
                ) : (
                  <span className="text-base font-semibold text-gray-400">Not reported</span>
                )}
              </div>
              <div className="text-[11px] text-gray-400 mt-0.5">active in the last 30 days</div>
            </div>

            <div className="bg-gray-800 p-4 rounded-lg border border-gray-700">
              <div className="text-xs text-gray-400">Unused / Idle</div>
              <div className="text-2xl font-bold text-amber-300 mt-1">
                {usageTotals.hasAnyReport ? (
                  usageTotals.unused.toLocaleString()
                ) : (
                  <span className="text-base font-semibold text-gray-400">Not reported</span>
                )}
              </div>
              <div className="text-[11px] text-gray-400 mt-0.5">
                {seatsData.seatsReturned > 0
                  ? `${seatsData.seatsReturned} returned previously`
                  : 'seats without recent activity'}
              </div>
            </div>
          </div>

          {/* Received Seat Pools Table */}
          <section
            aria-label="Received seat pools"
            className="bg-gray-800 rounded-lg border border-gray-700 overflow-hidden"
          >
            <div className="px-4 py-3 border-b border-gray-700 bg-gray-900/40 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-white">Received Seat Pools</h3>
                <p className="text-xs text-gray-400 mt-0.5">
                  Read-only view of seats currently shared with project {seatsData.projectNumber}.
                  Employee emails stay private inside your organization.
                </p>
              </div>
              <div className="flex items-center gap-2">
                {standaloneUrl && (
                  <a
                    href={standaloneUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3 py-1.5 bg-gray-900 hover:bg-gray-700 text-blue-300 text-xs font-medium rounded-md border border-gray-700"
                  >
                    Open Standalone Page
                  </a>
                )}
                <button
                  type="button"
                  onClick={onOpenSetup}
                  className="px-3 py-1.5 bg-gray-700 hover:bg-gray-600 text-gray-100 text-xs font-semibold rounded-md border border-gray-600"
                >
                  Set Up Auto-Cleanup Job
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="min-w-full text-left text-xs">
                <thead className="bg-gray-900/60 text-gray-400 uppercase text-[11px]">
                  <tr>
                    <th className="px-3 py-2.5">Pool / Offer</th>
                    <th className="px-3 py-2.5">Region</th>
                    <th className="px-3 py-2.5">Seats Received</th>
                    <th className="px-3 py-2.5">Assigned</th>
                    <th className="px-3 py-2.5">Active (30d)</th>
                    <th className="px-3 py-2.5">Usage Sync</th>
                    <th className="px-3 py-2.5">Last Updated</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-700/80">
                  {seatsData.holdings.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-6 text-center text-gray-400 italic">
                        No active seats received for this project yet.
                      </td>
                    </tr>
                  ) : (
                    seatsData.holdings.map((holding, idx) => {
                      const reported =
                        Boolean(holding.usageReportedAt) &&
                        holding.assigned !== null &&
                        holding.usedLast30Days !== null;
                      return (
                        <tr
                          key={`${holding.pool}-${holding.region}-${idx}`}
                          className="hover:bg-gray-750/50"
                        >
                          <td className="px-3 py-2.5 font-semibold text-white">{holding.pool}</td>
                          <td className="px-3 py-2.5 text-gray-300">
                            {formatRegionLabel(holding.region)}
                          </td>
                          <td className="px-3 py-2.5 font-semibold text-white">
                            {holding.seats.toLocaleString()}
                          </td>
                          <td className="px-3 py-2.5 text-gray-200">
                            {reported && holding.assigned !== null ? (
                              holding.assigned.toLocaleString()
                            ) : (
                              <span className="text-gray-400">Not reported</span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-gray-200">
                            {reported && holding.usedLast30Days !== null ? (
                              holding.usedLast30Days.toLocaleString()
                            ) : (
                              <span className="text-gray-400">Not reported</span>
                            )}
                          </td>
                          <td className="px-3 py-2.5">
                            {reported ? (
                              <span className="inline-block px-2 py-0.5 rounded border text-[10px] font-semibold bg-green-950/60 text-green-300 border-green-800/70">
                                Reporting
                              </span>
                            ) : (
                              <span className="inline-block px-2 py-0.5 rounded border text-[10px] font-semibold bg-gray-900 text-gray-400 border-gray-700">
                                Not set up
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-gray-300">
                            {holding.usageReportedAt
                              ? formatDateLabel(holding.usageReportedAt)
                              : '--'}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {/* Compact History (Received & Returned) — only shown when records exist */}
          {(seatsData.received.length > 0 || seatsData.returned.length > 0) && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {seatsData.received.length > 0 && (
                <section
                  aria-label="Seat grant history"
                  className="bg-gray-800 rounded-lg border border-gray-700 overflow-hidden"
                >
                  <div className="px-4 py-2.5 border-b border-gray-700 bg-gray-900/40">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-gray-300">
                      Seats Received History
                    </h3>
                  </div>
                  <ul className="divide-y divide-gray-700/80 text-xs">
                    {seatsData.received.map((grant, idx) => (
                      <li
                        key={`${grant.pool}-${grant.acceptedAt}-${idx}`}
                        className="px-4 py-2.5 flex items-center justify-between gap-2"
                      >
                        <span className="text-white font-medium">
                          {grant.seats} seat{grant.seats === 1 ? '' : 's'} · {grant.pool}
                        </span>
                        <span className="text-gray-400">
                          {grant.acceptedAt
                            ? `Accepted ${formatDateLabel(grant.acceptedAt)}`
                            : 'Date not recorded'}
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {seatsData.returned.length > 0 && (
                <section
                  aria-label="Seat return history"
                  className="bg-gray-800 rounded-lg border border-gray-700 overflow-hidden"
                >
                  <div className="px-4 py-2.5 border-b border-gray-700 bg-gray-900/40">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-gray-300">
                      Seats Returned History
                    </h3>
                  </div>
                  <ul className="divide-y divide-gray-700/80 text-xs">
                    {seatsData.returned.map((ret, idx) => (
                      <li
                        key={`${ret.pool}-${ret.returnedAt}-${idx}`}
                        className="px-4 py-2.5 flex items-center justify-between gap-2"
                      >
                        <span className="text-white font-medium">
                          {ret.seats} seat{ret.seats === 1 ? '' : 's'} · {ret.pool}
                        </span>
                        <span className="text-gray-400">
                          {ret.returnedAt ? `Returned ${formatDateLabel(ret.returnedAt)}` : '--'}
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </div>
          )}
        </>
      ) : (
        /* Clean Initial Empty State */
        <section
          aria-label="How to view received seats"
          className="bg-gray-800/70 border border-gray-700 rounded-lg p-6 flex flex-wrap items-center justify-between gap-4"
        >
          <div className="space-y-1 max-w-2xl">
            <h3 className="text-base font-semibold text-white">View Seats Shared With Your Project</h3>
            <p className="text-xs text-gray-300 leading-relaxed">
              Enter the Broker Service URL from the organization sharing Gemini Enterprise seats
              with you and your Google Cloud project number above, then click{' '}
              <strong>View Seats</strong>. Nothing here requires installing extra software — you
              only need Viewer access to your project.
            </p>
          </div>
          <div className="flex items-center gap-2">
            {standaloneUrl && (
              <a
                href={standaloneUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="px-3.5 py-2 bg-gray-900 hover:bg-gray-700 text-blue-300 text-xs font-semibold rounded-md border border-gray-700"
              >
                Open Standalone Page
              </a>
            )}
            <button
              type="button"
              onClick={onOpenSetup}
              className="px-3.5 py-2 bg-gray-700 hover:bg-gray-600 text-white text-xs font-semibold rounded-md border border-gray-600"
            >
              Set Up Auto-Cleanup Job
            </button>
          </div>
        </section>
      )}
    </div>
  );
};

export default BrokerClientView;
