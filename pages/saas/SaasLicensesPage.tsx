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

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import * as api from '../../services/apiService';
import { Config, LicenseConfig, UserLicense, UserStore } from '../../types';
import { toErrorMessage } from '../../utils/errors';
import Spinner from '../../components/Spinner';
import ConfirmationModal from '../../components/ConfirmationModal';

export interface SaasLicensesPageProps {
  projectId: string;
  projectNumber: string;
}

const formatDateObj = (d?: string | { year?: number; month?: number; day?: number }): string => {
  if (!d) return '—';
  if (typeof d === 'string') return d;
  if (!d.year) return '—';
  const m = String(d.month || 1).padStart(2, '0');
  const day = String(d.day || 1).padStart(2, '0');
  return `${d.year}-${m}-${day}`;
};

export const SaasLicensesPage: React.FC<SaasLicensesPageProps> = ({
  projectId,
  projectNumber,
}) => {
  const effectiveProject = projectId || projectNumber;
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [userLicenses, setUserLicenses] = useState<UserLicense[]>([]);
  const [licensesTruncated, setLicensesTruncated] = useState(false);
  const [licenseConfigs, setLicenseConfigs] = useState<LicenseConfig[]>([]);
  const [userStore, setUserStore] = useState<UserStore | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [assignEmails, setAssignEmails] = useState('');
  const [selectedConfigName, setSelectedConfigName] = useState('');
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [confirmRevokePrincipal, setConfirmRevokePrincipal] = useState<string | null>(null);
  const [confirmAutoToggle, setConfirmAutoToggle] = useState(false);

  const baseConfig: Config = useMemo(
    () => ({
      projectId: effectiveProject,
      appLocation: 'global',
      collectionId: 'default_collection',
      appId: 'global-gemini-enterprise',
      assistantId: 'default_assistant',
    }),
    [effectiveProject],
  );

  const loadData = useCallback(async () => {
    if (!effectiveProject) return;
    setIsLoading(true);
    setError(null);
    try {
      const [ulRes, lcRes, usRes] = await Promise.allSettled([
        api.listUserLicenses(baseConfig),
        api.listLicenseConfigs(baseConfig),
        api.getUserStore({ projectId: effectiveProject, appLocation: 'global' }),
      ]);

      if (ulRes.status === 'fulfilled') {
        const val = ulRes.value as { userLicenses?: UserLicense[]; truncated?: boolean } | undefined;
        setUserLicenses(val?.userLicenses || []);
        setLicensesTruncated(Boolean(val?.truncated));
      } else {
        setUserLicenses([]);
        setLicensesTruncated(false);
        setError(toErrorMessage(ulRes.reason, 'Failed to load user licenses.'));
      }

      if (lcRes.status === 'fulfilled') {
        const configs = lcRes.value?.licenseConfigs || [];
        setLicenseConfigs(configs);
        setSelectedConfigName((prev) =>
          prev && configs.some((c) => c.name === prev) ? prev : configs[0]?.name || '',
        );
      } else {
        setLicenseConfigs([]);
        setSelectedConfigName('');
      }

      if (usRes.status === 'fulfilled') {
        setUserStore(usRes.value);
      }
    } finally {
      setIsLoading(false);
    }
  }, [effectiveProject, baseConfig]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const assignedCount = useMemo(
    () => userLicenses.filter((u) => u.licenseAssignmentState === 'ASSIGNED').length,
    [userLicenses],
  );
  const totalSeats = useMemo(
    () => licenseConfigs.reduce((acc, c) => acc + Number(c.licenseCount || 0), 0),
    [licenseConfigs],
  );
  const availableSeats = Math.max(0, totalSeats - assignedCount);

  const filteredUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return userLicenses;
    return userLicenses.filter(
      (u) =>
        (u.userPrincipal || '').toLowerCase().includes(q) ||
        (u.licenseConfig || '').toLowerCase().includes(q) ||
        (u.licenseAssignmentState || '').toLowerCase().includes(q),
    );
  }, [userLicenses, searchQuery]);

  const handleAssign = async (e: React.FormEvent) => {
    e.preventDefault();
    const principals = assignEmails
      .split(/[,\n\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (principals.length === 0) {
      setActionMessage({ type: 'error', text: 'Enter at least one user email address.' });
      return;
    }
    const targetConfig = selectedConfigName || licenseConfigs[0]?.name || '';
    if (!targetConfig) {
      setActionMessage({ type: 'error', text: 'No active license configuration found to assign.' });
      return;
    }
    setBusyAction('assign');
    setActionMessage(null);
    try {
      const op = await api.assignUserLicenses(baseConfig, 'default_user_store', principals, targetConfig);
      const opRecord = op as {
        done?: boolean;
        error?: { message?: string };
        response?: { errorSamples?: Array<{ message?: string }> };
      } | undefined;
      if (opRecord?.error?.message) {
        setActionMessage({ type: 'error', text: `License assignment failed: ${opRecord.error.message}` });
      } else if (opRecord && opRecord.done === false) {
        setActionMessage({
          type: 'error',
          text: 'License assignment is still running (polling timed out). Refresh in a minute to confirm completion.',
        });
      } else if (Array.isArray(opRecord?.response?.errorSamples) && opRecord.response.errorSamples.length > 0) {
        const sampleMsg = opRecord.response.errorSamples
          .map((e) => e.message)
          .filter(Boolean)
          .slice(0, 2)
          .join('; ');
        setActionMessage({
          type: 'error',
          text: `Partial failure assigning licenses (${opRecord.response.errorSamples.length} error(s)): ${sampleMsg || 'check user email addresses and seat availability.'}`,
        });
      } else {
        setAssignEmails('');
        setActionMessage({
          type: 'success',
          text: `Assigned license to ${principals.length} user${principals.length === 1 ? '' : 's'}.`,
        });
      }
      await loadData();
    } catch (err: unknown) {
      setActionMessage({ type: 'error', text: toErrorMessage(err, 'Failed to assign user license(s).') });
    } finally {
      setBusyAction(null);
    }
  };

  const handleRevoke = async (principal: string) => {
    setBusyAction(`revoke-${principal}`);
    setActionMessage(null);
    try {
      const op = await api.revokeUserLicenses(baseConfig, 'default_user_store', [principal]);
      const opRecord = op as {
        done?: boolean;
        error?: { message?: string };
        response?: { errorSamples?: Array<{ message?: string }> };
      } | undefined;
      if (opRecord?.error?.message) {
        setActionMessage({ type: 'error', text: `Failed to revoke license: ${opRecord.error.message}` });
      } else if (opRecord && opRecord.done === false) {
        setActionMessage({
          type: 'error',
          text: `Revocation for ${principal} is still running (polling timed out). Refresh in a minute to confirm.`,
        });
      } else if (Array.isArray(opRecord?.response?.errorSamples) && opRecord.response.errorSamples.length > 0) {
        setActionMessage({
          type: 'error',
          text: `Revocation returned an error for ${principal}: ${opRecord.response.errorSamples[0]?.message || 'unknown error'}`,
        });
      } else {
        setActionMessage({ type: 'success', text: `Revoked license from ${principal}.` });
      }
      setConfirmRevokePrincipal(null);
      await loadData();
    } catch (err: unknown) {
      setActionMessage({ type: 'error', text: toErrorMessage(err, `Failed to revoke license from ${principal}.`) });
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleAutoRegister = async () => {
    const currentlyEnabled = Boolean(userStore?.enableLicenseAutoRegister);
    const nextEnabled = !currentlyEnabled;
    const defaultCfg = userStore?.defaultLicenseConfig || licenseConfigs[0]?.name;
    setBusyAction('auto-register');
    setActionMessage(null);
    try {
      const updateMask = ['enableLicenseAutoRegister'];
      const payload: Partial<UserStore> = { enableLicenseAutoRegister: nextEnabled };
      if (nextEnabled && defaultCfg && !userStore?.defaultLicenseConfig) {
        payload.defaultLicenseConfig = defaultCfg;
        updateMask.push('defaultLicenseConfig');
      }
      const updated = await api.updateUserStore(payload, updateMask, {
        projectId: effectiveProject,
        appLocation: 'global',
      });
      setUserStore(updated);
      setConfirmAutoToggle(false);
      setActionMessage({
        type: 'success',
        text: `Auto-licensing ${nextEnabled ? 'enabled' : 'disabled'} on default_user_store.`,
      });
    } catch (err: unknown) {
      setActionMessage({ type: 'error', text: toErrorMessage(err, 'Failed to update auto-licensing setting.') });
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div data-testid="saas-licenses-page" className="max-w-7xl mx-auto space-y-6">
      {/* Header & KPIs */}
      <div className="rounded-2xl bg-gradient-to-r from-gray-900 via-gray-900 to-emerald-950/40 border border-gray-800 p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
              GA SaaS Seats
            </span>
            <span className="text-xs font-mono text-gray-400">{effectiveProject} · default_user_store</span>
          </div>
          <h1 className="text-xl font-bold text-white tracking-tight">Licenses &amp; Seats</h1>
          <p className="text-xs text-gray-400">
            Manage user seat assignments, auto-licensing, and active Gemini Enterprise subscriptions on this GHP.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <div className="flex items-center divide-x divide-gray-800 rounded-xl bg-gray-950/70 border border-gray-800 px-3 py-2 text-center">
            <div className="px-3">
              <div className="text-base font-bold text-white leading-none">
                {assignedCount} / {totalSeats}
              </div>
              <div className="text-[10px] text-gray-400 mt-1">Assigned</div>
            </div>
            <div className="px-3">
              <div className="text-base font-bold text-emerald-300 leading-none">{availableSeats}</div>
              <div className="text-[10px] text-gray-400 mt-1">Available</div>
            </div>
            <div className="px-3">
              <div className="text-base font-bold text-blue-300 leading-none">{licenseConfigs.length}</div>
              <div className="text-[10px] text-gray-400 mt-1">Subscriptions</div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void loadData()}
            disabled={isLoading}
            className="px-3.5 py-2 rounded-lg bg-gray-800 hover:bg-gray-700 border border-gray-700 text-xs font-semibold text-gray-200 disabled:opacity-50"
          >
            {isLoading ? 'Refreshing...' : 'Refresh'}
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-red-950/30 border border-red-800/60 text-xs text-red-300">{error}</div>
      )}
      {actionMessage && (
        <div
          className={`p-3.5 rounded-xl border text-xs ${
            actionMessage.type === 'success'
              ? 'bg-emerald-950/30 border-emerald-700/60 text-emerald-200'
              : 'bg-red-950/30 border-red-800/60 text-red-300'
          }`}
        >
          {actionMessage.text}
        </div>
      )}

      {/* Subscriptions + Auto-Licensing Row */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 rounded-xl bg-gray-900/80 border border-gray-800 p-4 space-y-3">
          <div className="text-xs font-bold uppercase tracking-wider text-gray-400">Active Subscriptions</div>
          {licenseConfigs.length === 0 ? (
            <div className="text-xs text-gray-500 italic">No active license configurations found.</div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {licenseConfigs.map((lc) => {
                const lcId = (lc.name || '').split('/').pop() || 'subscription';
                return (
                  <div key={lc.name} className="p-3 rounded-lg bg-gray-950/70 border border-gray-800 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-mono font-bold text-white truncate">{lcId}</span>
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-950/70 text-emerald-300 border border-emerald-800/60">
                        {lc.state || 'ACTIVE'}
                      </span>
                    </div>
                    <div className="text-xs text-gray-300 font-semibold">{lc.licenseCount || 0} seats</div>
                    <div className="text-[11px] text-gray-400">
                      {formatDateObj(lc.startDate)} → {formatDateObj(lc.endDate)}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="rounded-xl bg-gray-900/80 border border-gray-800 p-4 flex flex-col justify-between gap-3">
          <div className="space-y-1">
            <div className="text-xs font-bold uppercase tracking-wider text-gray-400">Auto-Licensing</div>
            <p className="text-xs text-gray-400">
              Automatically assign an available seat on first sign-in to Gemini Agent SaaS.
            </p>
            {userStore?.defaultLicenseConfig && (
              <div className="text-[11px] font-mono text-gray-300 pt-1 truncate">
                Default: {userStore.defaultLicenseConfig.split('/').pop()}
              </div>
            )}
          </div>
          <button
            type="button"
            disabled={busyAction === 'auto-register'}
            onClick={() => setConfirmAutoToggle(true)}
            className={`w-full py-2 rounded-lg text-xs font-bold border transition-colors disabled:opacity-50 ${
              userStore?.enableLicenseAutoRegister
                ? 'bg-emerald-900/60 text-emerald-200 border-emerald-700 hover:bg-emerald-800/70'
                : 'bg-gray-800 text-gray-300 border-gray-700 hover:text-white'
            }`}
          >
            {busyAction === 'auto-register'
              ? 'Updating...'
              : userStore?.enableLicenseAutoRegister
                ? 'Auto-Licensing: ON (Click to Disable)'
                : 'Auto-Licensing: OFF (Click to Enable)'}
          </button>
        </div>
      </div>

      {/* Assign License Form */}
      <form
        onSubmit={handleAssign}
        className="rounded-xl bg-gray-900/80 border border-gray-800 p-4 flex flex-col md:flex-row md:items-end gap-3"
      >
        <div className="flex-1">
          <label htmlFor="saas-assign-emails" className="block text-xs font-semibold text-gray-300 mb-1">
            Assign Seat(s) to User Email(s)
          </label>
          <input
            id="saas-assign-emails"
            type="text"
            value={assignEmails}
            onChange={(e) => setAssignEmails(e.target.value)}
            placeholder="alice@company.com, bob@company.com"
            className="w-full bg-gray-950 border border-gray-700 rounded-lg px-3 py-2 text-xs text-white font-mono focus:outline-none focus:border-emerald-500"
          />
        </div>
        {licenseConfigs.length > 0 && (
          <div>
            <label htmlFor="saas-assign-config" className="block text-xs font-semibold text-gray-300 mb-1">
              Subscription
            </label>
            <select
              id="saas-assign-config"
              value={selectedConfigName}
              onChange={(e) => setSelectedConfigName(e.target.value)}
              className="bg-gray-950 border border-gray-700 rounded-lg px-3 py-2 text-xs text-white font-mono"
            >
              {licenseConfigs.map((lc) => (
                <option key={lc.name} value={lc.name}>
                  {(lc.name || '').split('/').pop()}
                </option>
              ))}
            </select>
          </div>
        )}
        <button
          type="submit"
          disabled={busyAction === 'assign' || !assignEmails.trim()}
          className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white disabled:opacity-50 shrink-0"
        >
          {busyAction === 'assign' ? 'Assigning...' : '+ Assign Seat'}
        </button>
      </form>

      {licensesTruncated && (
        <div className="p-3 rounded-xl bg-amber-950/35 border border-amber-700/60 text-xs text-amber-200">
          Showing the first {userLicenses.length.toLocaleString()} user licenses (pagination limit reached). Seat counts
          and search results may be incomplete for very large directories.
        </div>
      )}

      {/* User Table */}
      <div className="rounded-xl bg-gray-900/80 border border-gray-800 overflow-hidden">
        <div className="p-4 border-b border-gray-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h2 className="text-sm font-bold text-white">User Seat Assignments ({filteredUsers.length})</h2>
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter by user email..."
            aria-label="Filter user licenses"
            className="w-full sm:w-64 bg-gray-950 border border-gray-700 rounded-lg px-3 py-1.5 text-xs text-white focus:outline-none focus:border-emerald-500"
          />
        </div>

        {isLoading ? (
          <div className="flex justify-center p-12">
            <Spinner />
          </div>
        ) : filteredUsers.length === 0 ? (
          <div className="p-10 text-center text-xs text-gray-500">No user licenses found.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-gray-800 text-[10px] uppercase tracking-wider text-gray-400">
                  <th className="py-3 px-4">User Principal</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Subscription</th>
                  <th className="py-3 px-4">Last Login</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-800/80 text-gray-200">
                {filteredUsers.map((u) => {
                  const isAssigned = u.licenseAssignmentState === 'ASSIGNED';
                  const isBusy = busyAction === `revoke-${u.userPrincipal}`;
                  return (
                    <tr key={u.userPrincipal} className="hover:bg-gray-800/30">
                      <td className="py-3 px-4 font-mono font-medium text-white">{u.userPrincipal}</td>
                      <td className="py-3 px-4">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                            isAssigned
                              ? 'bg-emerald-950/60 text-emerald-300 border-emerald-800/60'
                              : 'bg-gray-800 text-gray-400 border-gray-700'
                          }`}
                        >
                          {u.licenseAssignmentState || 'UNASSIGNED'}
                        </span>
                      </td>
                      <td className="py-3 px-4 font-mono text-gray-300">
                        {(u.licenseConfig || '—').split('/').pop()}
                      </td>
                      <td className="py-3 px-4 text-gray-400">
                        {u.lastLoginTime ? new Date(u.lastLoginTime).toLocaleString() : 'Never'}
                      </td>
                      <td className="py-3 px-4 text-right">
                        {isAssigned && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => setConfirmRevokePrincipal(u.userPrincipal)}
                            className="px-2.5 py-1 rounded bg-red-950/60 hover:bg-red-800/80 text-red-200 border border-red-800/70 text-[11px] font-semibold disabled:opacity-50"
                          >
                            {isBusy ? 'Revoking...' : 'Revoke'}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <ConfirmationModal
        isOpen={Boolean(confirmRevokePrincipal)}
        onClose={() => setConfirmRevokePrincipal(null)}
        onConfirm={() => {
          if (confirmRevokePrincipal) {
            void handleRevoke(confirmRevokePrincipal);
          }
        }}
        title="Revoke User License"
        confirmText="Revoke Seat"
        isConfirming={Boolean(confirmRevokePrincipal && busyAction === `revoke-${confirmRevokePrincipal}`)}
      >
        <p>
          Are you sure you want to revoke the Gemini Agent SaaS license from{' '}
          <strong className="font-mono text-white">{confirmRevokePrincipal}</strong>? They will immediately lose access
          to the workspace until a seat is reassigned.
        </p>
      </ConfirmationModal>

      <ConfirmationModal
        isOpen={confirmAutoToggle}
        onClose={() => setConfirmAutoToggle(false)}
        onConfirm={() => void handleToggleAutoRegister()}
        title={userStore?.enableLicenseAutoRegister ? 'Disable Auto-Licensing' : 'Enable Auto-Licensing'}
        confirmText={userStore?.enableLicenseAutoRegister ? 'Disable Auto-Licensing' : 'Enable Auto-Licensing'}
        isConfirming={busyAction === 'auto-register'}
      >
        <p>
          {userStore?.enableLicenseAutoRegister
            ? 'Disabling auto-licensing stops new users from automatically receiving a seat on first sign-in. Existing assigned seats are unaffected.'
            : 'Enabling auto-licensing will automatically assign available paid seats to any organization user who signs in to Gemini Agent SaaS.'}
        </p>
      </ConfirmationModal>
    </div>
  );
};

export default SaasLicensesPage;
