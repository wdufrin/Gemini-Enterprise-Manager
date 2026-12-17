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

import React, { useState, useEffect } from 'react';
import * as api from '../../services/apiService';
import { AclConfig, Config, WidgetConfig, WorkloadIdentityProvider } from '../../types';
import { toErrorMessage } from '../../utils/errors';
import ConfirmationModal from '../ConfirmationModal';

const WORKFORCE_POOL_RE = /^locations\/global\/workforcePools\/([a-zA-Z0-9._-]+)$/;
const WORKFORCE_PROVIDER_RE =
  /^locations\/global\/workforcePools\/([a-zA-Z0-9._-]+)\/providers\/([a-zA-Z0-9._-]+)$/;

/**
 * Normalizes a short pool ID (e.g. `my-pool`) or full resource name
 * (`locations/global/workforcePools/my-pool`) and validates its syntax.
 */
export function normalizeWorkforcePool(input: string): string {
  const cleaned = input.trim().replace(/^\/+|\/+$/g, '');
  if (!cleaned) {
    throw new Error('Workforce Pool ID or resource name is required.');
  }
  const candidate = cleaned.includes('/') ? cleaned : `locations/global/workforcePools/${cleaned}`;
  const match = candidate.match(WORKFORCE_POOL_RE);
  if (!match || match[1] === '.' || match[1] === '..') {
    throw new Error(
      `Invalid Workforce Pool "${input}". Expected a pool ID (e.g. my-pool) or "locations/global/workforcePools/<pool-id>".`,
    );
  }
  return candidate;
}

/**
 * Normalizes and cross-validates a Workforce Pool + Provider pair against the exact
 * `locations/global/workforcePools/<pool>/providers/<provider>` format required by
 * Discovery Engine `aclConfig` and `widgetConfig.accessSettings`.
 */
export function normalizeWorkforceProvider(
  poolInput: string,
  providerInput: string,
): { workforcePoolName: string; workforceIdentityPoolProvider: string } {
  const workforcePoolName = normalizeWorkforcePool(poolInput);
  const cleanedProvider = providerInput.trim().replace(/^\/+|\/+$/g, '');
  if (!cleanedProvider) {
    throw new Error('Workforce Pool Provider ID or resource name is required.');
  }

  let candidate: string;
  if (cleanedProvider.includes('/')) {
    candidate = cleanedProvider;
  } else {
    candidate = `${workforcePoolName}/providers/${cleanedProvider}`;
  }

  const match = candidate.match(WORKFORCE_PROVIDER_RE);
  if (!match || match[2] === '.' || match[2] === '..') {
    throw new Error(
      `Invalid Workforce Pool Provider "${providerInput}". Expected a provider ID (e.g. my-provider) or "${workforcePoolName}/providers/<provider-id>".`,
    );
  }

  if (!candidate.startsWith(`${workforcePoolName}/providers/`)) {
    throw new Error(
      `Provider "${candidate}" does not belong to pool "${workforcePoolName}". Both must reference the same Workforce Pool.`,
    );
  }

  return { workforcePoolName, workforceIdentityPoolProvider: candidate };
}

export interface SaasIdentityHealth {
  idpType: string;
  isWif: boolean;
  workforcePoolName: string;
  workforceIdentityPoolProvider: string;
  hasProviderMismatch: boolean;
}

export function getSaasIdentityHealth(
  aclConfig: AclConfig | null,
  widgetConfig: WidgetConfig | null,
): SaasIdentityHealth {
  const idpType = aclConfig?.idpConfig?.idpType || 'GSUITE';
  const isWif = idpType === 'THIRD_PARTY';
  const workforcePoolName = aclConfig?.idpConfig?.externalIdpConfig?.workforcePoolName || '';
  const workforceIdentityPoolProvider = widgetConfig?.accessSettings?.workforceIdentityPoolProvider || '';
  const hasProviderMismatch =
    isWif &&
    (!workforceIdentityPoolProvider ||
      (Boolean(workforcePoolName) && !workforceIdentityPoolProvider.startsWith(`${workforcePoolName}/providers/`)));

  return {
    idpType,
    isWif,
    workforcePoolName,
    workforceIdentityPoolProvider,
    hasProviderMismatch,
  };
}

export interface SaasIdentityCardProps {
  projectId: string;
  projectNumber: string;
  engineName: string;
  baseConfig: Config;
  aclConfig: AclConfig | null;
  widgetConfig: WidgetConfig | null;
  loadError?: string | null;
  onUpdated: () => Promise<void> | void;
}

export const SaasIdentityCard: React.FC<SaasIdentityCardProps> = ({
  projectId,
  projectNumber,
  engineName,
  baseConfig,
  aclConfig,
  widgetConfig,
  loadError = null,
  onUpdated,
}) => {
  const isIdentityUnavailable = Boolean(loadError) || !aclConfig;
  const health = getSaasIdentityHealth(aclConfig, widgetConfig);

  const [isEditing, setIsEditing] = useState(false);
  const [poolInput, setPoolInput] = useState('');
  const [providerInput, setProviderInput] = useState('');
  const [discoveredProviders, setDiscoveredProviders] = useState<WorkloadIdentityProvider[]>([]);
  const [isLoadingProviders, setIsLoadingProviders] = useState(false);
  const [providerLookupNote, setProviderLookupNote] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [pendingTarget, setPendingTarget] = useState<{
    workforcePoolName: string;
    workforceIdentityPoolProvider: string;
  } | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (!isEditing) {
      setPoolInput(health.workforcePoolName);
      setProviderInput(health.workforceIdentityPoolProvider);
    }
  }, [health.workforcePoolName, health.workforceIdentityPoolProvider, isEditing]);

  const handleOpenEditor = () => {
    setPoolInput(health.workforcePoolName);
    setProviderInput(health.workforceIdentityPoolProvider);
    setDiscoveredProviders([]);
    setProviderLookupNote(null);
    setValidationError(null);
    setStatusMessage(null);
    setIsEditing(true);
  };

  const handleLoadProviders = async () => {
    setValidationError(null);
    setProviderLookupNote(null);
    let normalizedPool: string;
    try {
      normalizedPool = normalizeWorkforcePool(poolInput);
    } catch (err: unknown) {
      setValidationError(toErrorMessage(err, 'Enter a valid Workforce Pool ID first.'));
      return;
    }

    setIsLoadingProviders(true);
    try {
      const res = await api.getWorkforcePoolProviders(normalizedPool, baseConfig, true);
      const list = res?.workforcePoolProviders || [];
      setDiscoveredProviders(list);
      if (list.length === 0) {
        setProviderLookupNote(
          'No providers returned via IAM API (the pool may live in another org or lack iam.workforcePoolProviders.list permission). Enter the Provider ID manually below.',
        );
      } else {
        setProviderLookupNote(`Found ${list.length} provider${list.length === 1 ? '' : 's'} in ${normalizedPool}.`);
        if (!providerInput.trim() && list[0]?.name) {
          setProviderInput(list[0].name);
        }
      }
    } catch (err: unknown) {
      setDiscoveredProviders([]);
      setProviderLookupNote(
        `Could not list providers (${toErrorMessage(err, 'permission denied')}). Enter the Provider ID manually below.`,
      );
    } finally {
      setIsLoadingProviders(false);
    }
  };

  const handleRequestSave = (e: React.FormEvent) => {
    e.preventDefault();
    setValidationError(null);
    setStatusMessage(null);
    try {
      const normalized = normalizeWorkforceProvider(poolInput, providerInput);
      setPendingTarget(normalized);
    } catch (err: unknown) {
      setValidationError(toErrorMessage(err, 'Invalid Workforce Identity Federation configuration.'));
    }
  };

  const handleConfirmSave = async () => {
    if (!pendingTarget) return;
    setIsSaving(true);
    setStatusMessage(null);

    const { workforcePoolName, workforceIdentityPoolProvider } = pendingTarget;
    const aclResourceName = `projects/${projectNumber || projectId}/locations/global/aclConfig`;

    // Preflight Step 2 read BEFORE irreversible Step 1 (aclConfig) so permission/404 issues abort safely
    let preflightWidget: WidgetConfig;
    try {
      preflightWidget = await api.getWidgetConfig(engineName, baseConfig);
    } catch (err: unknown) {
      setIsSaving(false);
      setPendingTarget(null);
      setStatusMessage({
        type: 'error',
        text: `Preflight failed reading widgetConfig (no changes were made to aclConfig): ${toErrorMessage(err, 'Unknown error')}`,
      });
      return;
    }

    // Step 1: Update project-level aclConfig to THIRD_PARTY + workforcePoolName
    try {
      await api.updateAclConfig(
        {
          name: aclResourceName,
          idpConfig: {
            idpType: 'THIRD_PARTY',
            externalIdpConfig: {
              workforcePoolName,
            },
          },
        },
        baseConfig,
      );
    } catch (err: unknown) {
      setIsSaving(false);
      setPendingTarget(null);
      setStatusMessage({
        type: 'error',
        text: `Failed to update aclConfig: ${toErrorMessage(err, 'Unknown error')}`,
      });
      return;
    }

    // Step 2: Update widgetConfig.accessSettings preserving existing fields
    try {
      await api.updateWidgetConfig(
        engineName,
        {
          accessSettings: {
            ...(preflightWidget?.accessSettings || {}),
            enableWebApp: preflightWidget?.accessSettings?.enableWebApp ?? true,
            workforceIdentityPoolProvider,
          },
        },
        ['access_settings'],
        baseConfig,
      );

      setPendingTarget(null);
      setIsEditing(false);
      setStatusMessage({
        type: 'success',
        text: `Saved Workforce Identity Federation (${workforceIdentityPoolProvider}). Sign-in changes can take a few minutes to propagate.`,
      });
      await onUpdated();
    } catch (err: unknown) {
      setPendingTarget(null);
      setStatusMessage({
        type: 'error',
        text: `Step 1 (aclConfig) succeeded, but Step 2 (widgetConfig.accessSettings) failed: ${toErrorMessage(
          err,
          'Unknown error',
        )}. Users cannot sign in until you retry saving the WIF provider.`,
      });
      await onUpdated();
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="rounded-xl bg-gray-900/80 border border-gray-800 p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-gray-800 pb-3">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-base font-bold text-white">Identity Provider (IdP &amp; Workforce Identity)</h2>
            <span
              className={`px-2 py-0.5 rounded text-[11px] font-bold border ${
                isIdentityUnavailable
                  ? 'bg-red-950/60 text-red-200 border-red-800'
                  : health.isWif
                    ? 'bg-emerald-900/60 text-emerald-200 border-emerald-700'
                    : 'bg-blue-900/50 text-blue-200 border-blue-700/70'
              }`}
            >
              {isIdentityUnavailable
                ? 'STATUS UNAVAILABLE'
                : health.isWif
                  ? 'Workforce Identity (THIRD_PARTY)'
                  : `Cloud Identity (${health.idpType})`}
            </span>
          </div>
          <p className="text-xs text-gray-400 mt-0.5">
            Controls how users authenticate to <code className="text-gray-300">enterprise.gemini.google.com</code> via{' '}
            <code className="text-gray-300">aclConfig</code> and{' '}
            <code className="text-gray-300">default_search_widget_config</code>.
          </p>
        </div>
        {!isEditing && (
          <button
            type="button"
            disabled={isIdentityUnavailable}
            onClick={handleOpenEditor}
            title={isIdentityUnavailable ? 'Cannot modify IdP until current aclConfig is loaded' : undefined}
            className="px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-bold text-white transition-colors shrink-0 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {health.isWif ? 'Update WIF Pool / Provider' : 'Switch to Workforce Identity (WIF)'}
          </button>
        )}
      </div>

      {isIdentityUnavailable && (
        <div className="p-3 rounded-lg bg-red-950/35 border border-red-800/60 text-xs text-red-200">
          Unable to read current IdP configuration{loadError ? `: ${loadError}` : ''}. IdP switching is disabled until
          live <code>aclConfig</code> state is loaded.
        </div>
      )}

      {statusMessage && (
        <div
          className={`p-3 rounded-lg border text-xs ${
            statusMessage.type === 'success'
              ? 'bg-emerald-950/30 border-emerald-700/60 text-emerald-200'
              : 'bg-red-950/30 border-red-800/60 text-red-200'
          }`}
        >
          {statusMessage.text}
        </div>
      )}

      {health.hasProviderMismatch && (
        <div className="p-3.5 rounded-lg bg-red-950/40 border border-red-700/70 text-xs text-red-200 space-y-1">
          <div className="font-bold text-red-300">Sign-In Blocked: Missing or Mismatched WIF Provider</div>
          <p>
            <code>aclConfig</code> is set to <code>THIRD_PARTY</code> (
            <code>{health.workforcePoolName || 'unset'}</code>), but{' '}
            <code>widgetConfig.accessSettings.workforceIdentityPoolProvider</code> is{' '}
            <code>{health.workforceIdentityPoolProvider || 'not set'}</code>. Users cannot sign in until a provider
            belonging to this pool is saved.
          </p>
        </div>
      )}

      {/* Current State Summary */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
        <div className="p-3 rounded-lg bg-gray-950/60 border border-gray-800">
          <div className="text-[11px] uppercase tracking-wider text-gray-500 font-semibold">Sign-In Mode</div>
          <div className="mt-1 font-semibold text-gray-100">
            {health.isWif ? 'Workforce Identity Federation' : 'Google Accounts (Cloud Identity)'}
          </div>
          <div className="mt-0.5 text-[11px] font-mono text-gray-400">idpType: {health.idpType}</div>
        </div>
        <div className="p-3 rounded-lg bg-gray-950/60 border border-gray-800">
          <div className="text-[11px] uppercase tracking-wider text-gray-500 font-semibold">Workforce Pool</div>
          <div className="mt-1 font-mono text-gray-200 break-all">
            {health.workforcePoolName || <span className="text-gray-500 font-sans">Not configured</span>}
          </div>
        </div>
        <div className="p-3 rounded-lg bg-gray-950/60 border border-gray-800">
          <div className="text-[11px] uppercase tracking-wider text-gray-500 font-semibold">
            Widget Sign-In Provider
          </div>
          <div className="mt-1 font-mono text-gray-200 break-all">
            {health.workforceIdentityPoolProvider || <span className="text-gray-500 font-sans">Not configured</span>}
          </div>
        </div>
      </div>

      {/* WIF Configuration Form */}
      {isEditing && (
        <form
          onSubmit={handleRequestSave}
          className="p-4 rounded-xl bg-gray-950/70 border border-blue-800/50 space-y-4"
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-white">Configure Workforce Identity Federation (WIF)</h3>
              <p className="text-xs text-gray-400 mt-0.5">
                Matches the official <code className="text-gray-300">ge_setup.sh identity set-wif</code> flow: updates
                both <code className="text-gray-300">aclConfig</code> and{' '}
                <code className="text-gray-300">widgetConfig.accessSettings</code>.
              </p>
            </div>
          </div>

          <div className="p-3.5 rounded-lg bg-amber-950/30 border border-amber-700/60 text-xs text-amber-200 space-y-1.5">
            <div className="font-bold text-amber-300">Before You Switch Identity Providers</div>
            <ul className="list-disc pl-4 space-y-1">
              {!health.isWif ? (
                <li>
                  <strong className="text-amber-100">One-way switch:</strong> Moving from Cloud Identity (
                  <code>GSUITE</code>) to Workforce Identity Federation (<code>THIRD_PARTY</code>) cannot be reverted
                  back to Cloud Identity on a GA SaaS workspace. (You can still switch to a different WIF pool or
                  provider later.)
                </li>
              ) : (
                <li>
                  <strong className="text-amber-100">WIF-to-WIF updates:</strong> You can update to a different
                  Workforce Pool or Provider, but reverting back to Cloud Identity (<code>GSUITE</code>) is not
                  supported.
                </li>
              )}
              <li>
                <strong className="text-amber-100">Existing connectors &amp; user identities:</strong> Connectors
                created under the previous IdP retain stale auth configuration and must be deleted and recreated. User
                identities are re-keyed, so prior chat history will not carry over and user seats should be verified
                after switching.
              </li>
              <li>
                <strong className="text-amber-100">Cross-org prerequisites:</strong> Because this GA SaaS project runs
                in a Google-managed organization, ensure your Workforce Pool permits cross-org access. If your
                organization enforces IAM Principal Access Boundary (PAB), add an <code>ALLOW</code> rule for project{' '}
                <code className="text-amber-100">{projectNumber || projectId}</code> to avoid <code>403</code> sign-in
                errors.
              </li>
            </ul>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="saas-wif-pool" className="block text-xs font-semibold text-gray-200">
                Workforce Pool ID or Resource Name
              </label>
              <div className="flex gap-2">
                <input
                  id="saas-wif-pool"
                  type="text"
                  value={poolInput}
                  onChange={(e) => {
                    setPoolInput(e.target.value);
                    setValidationError(null);
                  }}
                  placeholder="my-pool or locations/global/workforcePools/my-pool"
                  className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-gray-900 border border-gray-700 text-xs font-mono text-white placeholder-gray-500 focus:outline-none focus:border-blue-500"
                />
                <button
                  type="button"
                  onClick={() => void handleLoadProviders()}
                  disabled={isLoadingProviders || !poolInput.trim()}
                  className="px-3 py-2 rounded-lg bg-gray-800 hover:bg-gray-700 border border-gray-700 text-xs font-semibold text-gray-200 disabled:opacity-50 shrink-0"
                >
                  {isLoadingProviders ? 'Loading...' : 'Load Providers'}
                </button>
              </div>
              <p className="text-[11px] text-gray-500">
                Short IDs expand automatically to <code>locations/global/workforcePools/&lt;pool-id&gt;</code>.
              </p>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="saas-wif-provider" className="block text-xs font-semibold text-gray-200">
                Workforce Pool Provider ID or Resource Name
              </label>
              <input
                id="saas-wif-provider"
                type="text"
                value={providerInput}
                onChange={(e) => {
                  setProviderInput(e.target.value);
                  setValidationError(null);
                }}
                placeholder="my-provider or locations/global/workforcePools/.../providers/my-provider"
                className="w-full px-3 py-2 rounded-lg bg-gray-900 border border-gray-700 text-xs font-mono text-white placeholder-gray-500 focus:outline-none focus:border-blue-500"
              />
              <p className="text-[11px] text-gray-500">
                Must belong to the Workforce Pool above (e.g. Okta / Entra ID OIDC or SAML provider ID).
              </p>
            </div>
          </div>

          {discoveredProviders.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold text-gray-300">Discovered Providers (click to select)</div>
              <div className="flex flex-wrap gap-2">
                {discoveredProviders.map((prov) => {
                  const shortId = prov.name.split('/').pop() || prov.name;
                  const isSelected = providerInput.trim() === prov.name || providerInput.trim() === shortId;
                  return (
                    <button
                      key={prov.name}
                      type="button"
                      onClick={() => setProviderInput(prov.name)}
                      className={`px-2.5 py-1 rounded-md text-xs font-mono border transition-colors ${
                        isSelected
                          ? 'bg-blue-900/60 text-blue-200 border-blue-500'
                          : 'bg-gray-900 text-gray-300 border-gray-700 hover:border-gray-500'
                      }`}
                    >
                      {prov.displayName ? `${prov.displayName} (${shortId})` : shortId}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {providerLookupNote && <p className="text-[11px] text-gray-400">{providerLookupNote}</p>}

          {validationError && (
            <div className="p-2.5 rounded-lg bg-red-950/40 border border-red-800/70 text-xs text-red-200">
              {validationError}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-gray-800">
            <button
              type="button"
              onClick={() => {
                setIsEditing(false);
                setValidationError(null);
              }}
              className="px-3.5 py-2 rounded-lg bg-gray-800 hover:bg-gray-700 text-xs font-semibold text-gray-200"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!poolInput.trim() || !providerInput.trim()}
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-bold text-white disabled:opacity-50"
            >
              Review &amp; Apply WIF
            </button>
          </div>
        </form>
      )}

      <ConfirmationModal
        isOpen={Boolean(pendingTarget)}
        onClose={() => setPendingTarget(null)}
        onConfirm={() => void handleConfirmSave()}
        title={health.isWif ? 'Update Workforce Identity Provider?' : 'Switch GA SaaS to Workforce Identity (WIF)?'}
        confirmText={health.isWif ? 'Update WIF' : 'Switch to WIF'}
        isConfirming={isSaving}
      >
        <div className="space-y-3 text-xs">
          <p>
            This changes how <strong>all users</strong> sign in to Gemini Enterprise on{' '}
            <code className="text-white">{projectId || projectNumber}</code>:
          </p>
          <div className="p-3 rounded-lg bg-gray-900 border border-gray-700 font-mono text-[11px] space-y-1.5 break-all">
            <div>
              <span className="text-gray-400">1. aclConfig.idpConfig.externalIdpConfig.workforcePoolName:</span>
              <div className="text-emerald-300">{pendingTarget?.workforcePoolName}</div>
            </div>
            <div>
              <span className="text-gray-400">2. widgetConfig.accessSettings.workforceIdentityPoolProvider:</span>
              <div className="text-emerald-300">{pendingTarget?.workforceIdentityPoolProvider}</div>
            </div>
          </div>
          {!health.isWif && (
            <p className="text-amber-300 font-semibold">
              Warning: Switching from Cloud Identity (GSUITE) to Workforce Identity Federation (THIRD_PARTY) cannot be
              reverted back to Cloud Identity on a GA SaaS workspace.
            </p>
          )}
          <p className="text-amber-200/90">
            Existing connectors created under the previous IdP must be deleted and recreated, user identities will be
            re-keyed (prior chat history will not carry over), and IAM PAB policies (if enforced) must allow project{' '}
            <code className="text-white">{projectNumber || projectId}</code>.
          </p>
          <p className="text-gray-400">Sign-in changes can take a few minutes to propagate across active sessions.</p>
        </div>
      </ConfirmationModal>
    </div>
  );
};

export default SaasIdentityCard;
