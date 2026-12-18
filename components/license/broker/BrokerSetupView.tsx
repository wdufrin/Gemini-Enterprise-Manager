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
import * as api from '../../../services/apiService';
import { GcsBucket } from '../../../types';
import { toErrorMessage } from '../../../utils/errors';
import {
  BROKER_CLOUD_BUILD_REQUIRED_ROLES,
  buildBrokerCloudBuildConfig,
  createBrokerSourceZip,
  createBuyerBrokerZip,
  createTargetProjectZip,
  triggerBlobDownload,
} from './brokerBundles';

export interface Org2ExportPrefill {
  projectNumber: string;
  location: string;
  recipientName: string;
  licenseConfigName: string;
  heartbeatSecret: string;
}

export interface BrokerSetupViewProps {
  projectNumber: string;
  projectId?: string;
  billingAccountId: string;
  brokerUrl: string;
  onBuildTriggered?: (buildId: string, buildProjectId?: string) => void;
  org2Prefill?: Org2ExportPrefill | null;
}

function slugifyRecipient(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return /^[a-z]/.test(slug) ? slug : slug ? `team-${slug}` : 'client-team';
}

export const BrokerSetupView: React.FC<BrokerSetupViewProps> = ({
  projectNumber,
  projectId,
  billingAccountId,
  brokerUrl,
  onBuildTriggered,
  org2Prefill,
}) => {
  const defaultOrigin =
    typeof window !== 'undefined' && window.location?.origin?.startsWith('https://')
      ? window.location.origin
      : 'https://gem.example.com';

  // --- Card 1: One-Time Broker Setup ---
  const [hostProjectId, setHostProjectId] = useState(projectId || projectNumber || '');
  const [buyerBaId, setBuyerBaId] = useState(billingAccountId || '');
  const [buyerRegion, setBuyerRegion] = useState('us-central1');
  const [showBuyerAdvanced, setShowBuyerAdvanced] = useState(false);
  const [serviceName, setServiceName] = useState('ge-license-broker');
  const [firestoreDbId, setFirestoreDbId] = useState('ge-license-broker');
  const [firestoreLocation, setFirestoreLocation] = useState('nam5');
  const [allowedOrigins, setAllowedOrigins] = useState(defaultOrigin);
  const [buyerImageUri, setBuyerImageUri] = useState(
    `us-central1-docker.pkg.dev/${projectId || 'my-host-project'}/ge-license-broker/broker:latest`,
  );
  const [hasCustomBuyerImage, setHasCustomBuyerImage] = useState(false);
  const [buyerDemoMode, setBuyerDemoMode] = useState(false);
  const [buyerOauthClientId, setBuyerOauthClientId] = useState('');
  const [buyerRequireSignin, setBuyerRequireSignin] = useState(true);
  const [buyerMessage, setBuyerMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null,
  );
  const [isExportingBuyer, setIsExportingBuyer] = useState(false);

  // Optional Cloud Build container image updater (never grants Billing Admin)
  const [showCloudBuild, setShowCloudBuild] = useState(false);
  const [buckets, setBuckets] = useState<GcsBucket[]>([]);
  const [selectedBucket, setSelectedBucket] = useState('');
  const [isLoadingBuckets, setIsLoadingBuckets] = useState(false);
  const [isCheckingPreflight, setIsCheckingPreflight] = useState(false);
  const [preflightStatus, setPreflightStatus] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [hasAppliedBuyerTf, setHasAppliedBuyerTf] = useState(false);
  const [isDeployingBuild, setIsDeployingBuild] = useState(false);

  // --- Card 2: Optional Client Auto-Cleanup & Usage Sync Kit ---
  const [targetProjectId, setTargetProjectId] = useState('');
  const [recipientOrgId, setRecipientOrgId] = useState('');
  const [recipientBaId, setRecipientBaId] = useState('');
  const [targetGeLocation, setTargetGeLocation] = useState<'global' | 'us' | 'eu'>('global');
  const [idleDaysThreshold, setIdleDaysThreshold] = useState<number>(30);
  const [neverActivatedDays, setNeverActivatedDays] = useState<number>(7);
  const [showClientAdvanced, setShowClientAdvanced] = useState(false);
  const [allocationSlug, setAllocationSlug] = useState('client-team');
  const [targetRunRegion, setTargetRunRegion] = useState('us-central1');
  const [reaperImageUri, setReaperImageUri] = useState(
    'us-central1-docker.pkg.dev/client-project-id/ge-reaper/reaper:latest',
  );
  const [hasCustomReaperImage, setHasCustomReaperImage] = useState(false);
  const [targetBrokerUrl, setTargetBrokerUrl] = useState(brokerUrl || '');
  const [targetLicenseConfigName, setTargetLicenseConfigName] = useState('');
  const [targetHmacSecret, setTargetHmacSecret] = useState('');
  const [org2Message, setOrg2Message] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [isExportingOrg2, setIsExportingOrg2] = useState(false);

  useEffect(() => {
    if (billingAccountId) setBuyerBaId(billingAccountId);
  }, [billingAccountId]);

  useEffect(() => {
    if (brokerUrl) setTargetBrokerUrl(brokerUrl);
  }, [brokerUrl]);

  // Keep default Broker image URI aligned with Host Project ID and Region unless customized
  useEffect(() => {
    if (hasCustomBuyerImage) return;
    const proj = hostProjectId.trim() || 'my-host-project';
    setBuyerImageUri(`${buyerRegion}-docker.pkg.dev/${proj}/ge-license-broker/broker:latest`);
  }, [hostProjectId, buyerRegion, hasCustomBuyerImage]);

  // Keep default Client cleanup image URI aligned unless customized
  useEffect(() => {
    if (hasCustomReaperImage) return;
    const proj = targetProjectId.trim() || 'client-project-id';
    setReaperImageUri(`${targetRunRegion}-docker.pkg.dev/${proj}/ge-reaper/reaper:latest`);
  }, [targetProjectId, targetRunRegion, hasCustomReaperImage]);

  useEffect(() => {
    if (!org2Prefill) return;
    if (org2Prefill.recipientName) {
      setAllocationSlug(slugifyRecipient(org2Prefill.recipientName));
    }
    if (
      org2Prefill.location === 'global' ||
      org2Prefill.location === 'us' ||
      org2Prefill.location === 'eu'
    ) {
      setTargetGeLocation(org2Prefill.location);
    }
    if (org2Prefill.licenseConfigName) {
      setTargetLicenseConfigName(org2Prefill.licenseConfigName);
    }
    if (org2Prefill.heartbeatSecret) {
      setTargetHmacSecret(org2Prefill.heartbeatSecret);
    }
    // Intentionally do NOT write numeric org2Prefill.projectNumber into Client Project ID
    // (Google Cloud project_id must start with a lowercase letter).
  }, [org2Prefill]);

  // Invalidate prior project's preflight result and bucket selection whenever hostProjectId changes
  useEffect(() => {
    setPreflightStatus(null);
    setSelectedBucket('');
  }, [hostProjectId]);

  useEffect(() => {
    if (!showCloudBuild || !hostProjectId.trim()) return;
    let cancelled = false;
    setIsLoadingBuckets(true);
    api
      .listBuckets(hostProjectId.trim())
      .then((res) => {
        if (cancelled) return;
        const items = res.items || [];
        setBuckets(items);
        if (items.length > 0) {
          setSelectedBucket((prev) => prev || items[0].name);
        }
      })
      .catch(() => {
        if (!cancelled) setBuckets([]);
      })
      .finally(() => {
        if (!cancelled) setIsLoadingBuckets(false);
      });
    return () => {
      cancelled = true;
    };
  }, [showCloudBuild, hostProjectId]);

  const handleDownloadBuyerBundle = async () => {
    setBuyerMessage(null);
    setIsExportingBuyer(true);
    try {
      const blob = await createBuyerBrokerZip({
        hostProjectId,
        billingAccountId: buyerBaId,
        region: buyerRegion,
        serviceName,
        firestoreDatabaseId: firestoreDbId,
        firestoreLocation,
        allowedOrigins,
        brokerContainerImage: buyerImageUri,
        demoMode: buyerDemoMode,
        recipientOauthClientId: buyerOauthClientId,
        requireRecipientSignin: buyerRequireSignin,
      });
      triggerBlobDownload(blob, `ge-license-broker-setup-${buyerBaId.trim()}.zip`);
      setBuyerMessage({
        type: 'ok',
        text: 'Downloaded Broker Setup Kit (.zip). Follow the included README to deploy once as a Billing Admin.',
      });
    } catch (err: unknown) {
      const msg = toErrorMessage(err, 'Please check your Broker setup fields.');
      if (/Service Name|Firestore|Allowed GEM|Container Image|HTTPS|Broker URL|OAuth Client ID/i.test(msg)) {
        setShowBuyerAdvanced(true);
      }
      setBuyerMessage({
        type: 'err',
        text: msg,
      });
    } finally {
      setIsExportingBuyer(false);
    }
  };

  const cloudBuildSa = projectNumber
    ? `${projectNumber}@cloudbuild.gserviceaccount.com`
    : '';

  const handleCloudBuildPreflight = async () => {
    if (!hostProjectId.trim() || !cloudBuildSa) {
      setPreflightStatus({
        ok: false,
        message: 'Host Project ID and numeric Project Number are needed to check Cloud Build access.',
      });
      return;
    }
    setIsCheckingPreflight(true);
    setPreflightStatus(null);
    try {
      const result = await api.checkServiceAccountPermissions(
        hostProjectId.trim(),
        cloudBuildSa,
        [...BROKER_CLOUD_BUILD_REQUIRED_ROLES],
      );
      if (result.hasAll) {
        setPreflightStatus({
          ok: true,
          message:
            'Ready: Cloud Build can rebuild and update your Broker container image (no Billing Admin role needed).',
        });
      } else {
        setPreflightStatus({
          ok: false,
          message: `Missing project roles on ${cloudBuildSa}: ${result.missing.join(', ')}.`,
        });
      }
    } catch (err: unknown) {
      setPreflightStatus({
        ok: false,
        message: `Permission check failed: ${toErrorMessage(err)}`,
      });
    } finally {
      setIsCheckingPreflight(false);
    }
  };

  const handleCloudBuildUpdate = async () => {
    setBuyerMessage(null);
    if (!selectedBucket) {
      setBuyerMessage({ type: 'err', text: 'Select a Cloud Storage bucket first.' });
      return;
    }
    setIsDeployingBuild(true);
    try {
      const sourceObjectName = `source/ge-license-broker-${Date.now()}.zip`;
      const buildConfig = buildBrokerCloudBuildConfig({
        hostProjectId,
        region: buyerRegion,
        serviceName,
        imageUri: buyerImageUri,
        stagingBucket: selectedBucket,
        sourceObjectName,
      });

      const blob = await createBrokerSourceZip();
      const file = new File([blob], 'broker-source.zip', { type: 'application/zip' });
      await api.uploadFileToGcs(selectedBucket, sourceObjectName, file, hostProjectId.trim());

      const buildOp = await api.createCloudBuild(hostProjectId.trim(), buildConfig);
      const buildId = buildOp.metadata?.build?.id || buildOp.id;
      if (buildId) {
        onBuildTriggered?.(buildId, hostProjectId.trim());
      }
      setBuyerMessage({
        type: 'ok',
        text: `Started Cloud Build ${buildId || ''} to rebuild and update your Broker container image.`,
      });
    } catch (err: unknown) {
      setBuyerMessage({
        type: 'err',
        text: toErrorMessage(err, 'Failed to start Cloud Build image update.'),
      });
    } finally {
      setIsDeployingBuild(false);
    }
  };

  const handleDownloadOrg2Bundle = async () => {
    setOrg2Message(null);
    setIsExportingOrg2(true);
    try {
      const blob = await createTargetProjectZip({
        recipientOrgId,
        recipientBillingAccountId: recipientBaId,
        projectId: targetProjectId,
        allocationSlug,
        geLocation: targetGeLocation,
        cloudRunRegion: targetRunRegion,
        reaperContainerImage: reaperImageUri,
        brokerUrl: targetBrokerUrl,
        idleDaysThreshold,
        neverActivatedDays,
        licenseConfigName: targetLicenseConfigName,
        webhookHmacSecret: targetHmacSecret,
      });
      triggerBlobDownload(blob, `ge-client-auto-cleanup-${allocationSlug.trim()}.zip`);
      setOrg2Message({
        type: 'ok',
        text: 'Downloaded Client Auto-Cleanup Kit (.zip). Share it with the client’s IT admin to deploy in their project.',
      });
    } catch (err: unknown) {
      const msg = toErrorMessage(err, 'Please check the client project fields.');
      if (/Allocation Slug|Reaper Region|Cleanup Image|Broker|License Config|Reporting Secret|HTTPS/i.test(msg)) {
        setShowClientAdvanced(true);
      }
      setOrg2Message({
        type: 'err',
        text: msg,
      });
    } finally {
      setIsExportingOrg2(false);
    }
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 items-start">
      {/* Card 1: One-Time Broker Setup */}
      <section
        aria-label="Step 1: Set Up Your Broker (One-Time)"
        className="bg-gray-800 rounded-lg border border-gray-700 overflow-hidden"
      >
        <div className="p-4 border-b border-gray-700 bg-gray-900/40">
          <h3 className="text-base font-bold text-white">
            Step 1: Set Up Your Broker (One-Time)
          </h3>
          <p className="text-xs text-gray-400 mt-0.5">
            Deploy one Broker in your project to share seats with any number of teams or clients.
          </p>
        </div>

        <div className="p-5 space-y-4">
          {/* 3 Essential Fields Upfront */}
          <div>
            <label htmlFor="buyer-host-project" className="block text-xs font-medium text-gray-300 mb-1">
              Host Project ID
            </label>
            <input
              id="buyer-host-project"
              type="text"
              value={hostProjectId}
              onChange={(e) => setHostProjectId(e.target.value)}
              placeholder="my-license-broker-project"
              className="w-full bg-gray-900 border border-gray-700 rounded-md px-3 py-2 text-xs text-white font-mono"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="buyer-ba-id" className="block text-xs font-medium text-gray-300 mb-1">
                Your Billing Account
              </label>
              <input
                id="buyer-ba-id"
                type="text"
                value={buyerBaId}
                onChange={(e) => setBuyerBaId(e.target.value)}
                placeholder="012345-6789AB-CDEF01"
                className="w-full bg-gray-900 border border-gray-700 rounded-md px-3 py-2 text-xs text-white font-mono"
              />
            </div>
            <div>
              <label htmlFor="buyer-region" className="block text-xs font-medium text-gray-300 mb-1">
                Region
              </label>
              <select
                id="buyer-region"
                value={buyerRegion}
                onChange={(e) => setBuyerRegion(e.target.value)}
                className="w-full bg-gray-900 border border-gray-700 rounded-md px-3 py-2 text-xs text-white"
              >
                <option value="us-central1">us-central1</option>
                <option value="us-east1">us-east1</option>
                <option value="europe-west1">europe-west1</option>
                <option value="asia-east1">asia-east1</option>
              </select>
            </div>
          </div>

          {/* Collapsible Advanced Settings */}
          <div className="border border-gray-700/80 rounded-md bg-gray-900/40 px-3.5 py-2.5">
            <button
              type="button"
              onClick={() => setShowBuyerAdvanced((prev) => !prev)}
              aria-expanded={showBuyerAdvanced}
              className="w-full text-left text-xs font-semibold text-gray-300 hover:text-white flex items-center justify-between"
            >
              <span>Advanced Settings</span>
              <span aria-hidden="true">{showBuyerAdvanced ? '▾' : '▸'}</span>
            </button>

            {showBuyerAdvanced && (
              <div className="mt-3 pt-3 border-t border-gray-700/80 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="buyer-service-name"
                      className="block text-xs font-medium text-gray-300 mb-1"
                    >
                      Service Name
                    </label>
                    <input
                      id="buyer-service-name"
                      type="text"
                      value={serviceName}
                      onChange={(e) => setServiceName(e.target.value)}
                      className="w-full bg-gray-900 border border-gray-700 rounded-md px-3 py-2 text-xs text-white font-mono"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="buyer-fs-db"
                      className="block text-xs font-medium text-gray-300 mb-1"
                    >
                      Firestore DB
                    </label>
                    <input
                      id="buyer-fs-db"
                      type="text"
                      value={firestoreDbId}
                      onChange={(e) => setFirestoreDbId(e.target.value)}
                      className="w-full bg-gray-900 border border-gray-700 rounded-md px-3 py-2 text-xs text-white font-mono"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="buyer-fs-loc"
                      className="block text-xs font-medium text-gray-300 mb-1"
                    >
                      Firestore Location
                    </label>
                    <input
                      id="buyer-fs-loc"
                      type="text"
                      value={firestoreLocation}
                      onChange={(e) => setFirestoreLocation(e.target.value)}
                      placeholder="nam5"
                      className="w-full bg-gray-900 border border-gray-700 rounded-md px-3 py-2 text-xs text-white font-mono"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="buyer-origins"
                      className="block text-xs font-medium text-gray-300 mb-1"
                    >
                      Allowed GEM Origins
                    </label>
                    <input
                      id="buyer-origins"
                      type="text"
                      value={allowedOrigins}
                      onChange={(e) => setAllowedOrigins(e.target.value)}
                      placeholder="https://gem.example.com"
                      className="w-full bg-gray-900 border border-gray-700 rounded-md px-3 py-2 text-xs text-white font-mono"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="buyer-image"
                    className="block text-xs font-medium text-gray-300 mb-1"
                  >
                    Container Image URI
                  </label>
                  <input
                    id="buyer-image"
                    type="text"
                    value={buyerImageUri}
                    onChange={(e) => {
                      setHasCustomBuyerImage(true);
                      setBuyerImageUri(e.target.value);
                    }}
                    className="w-full bg-gray-900 border border-gray-700 rounded-md px-3 py-2 text-xs text-white font-mono"
                  />
                </div>

                <label className="flex items-center gap-2 text-xs text-gray-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={buyerDemoMode}
                    onChange={(e) => setBuyerDemoMode(e.target.checked)}
                    className="h-4 w-4 rounded border-gray-600 bg-gray-900 text-blue-600"
                  />
                  <span>
                    Enable Practice Mode (sample Standard and Plus pools — off by default)
                  </span>
                </label>

                <div>
                  <label
                    htmlFor="buyer-oauth-client-id"
                    className="block text-xs font-medium text-gray-300 mb-1"
                  >
                    Client Sign-In OAuth Client ID
                  </label>
                  <input
                    id="buyer-oauth-client-id"
                    type="text"
                    value={buyerOauthClientId}
                    onChange={(e) => setBuyerOauthClientId(e.target.value)}
                    placeholder="1234567890-abc.apps.googleusercontent.com"
                    className="w-full bg-gray-900 border border-gray-700 rounded-md px-3 py-2 text-xs text-white font-mono"
                  />
                  <p className="text-[11px] text-gray-400 mt-1">
                    Powers client Google sign-in on both <code className="font-mono">/approve</code>{' '}
                    and standalone <code className="font-mono">/seats</code>. Create this Web OAuth
                    Client ID in Cloud Console after your first deploy (it needs the Broker URL),
                    then download and apply again.
                  </p>
                </div>

                <label className="flex items-center gap-2 text-xs text-gray-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={buyerRequireSignin}
                    onChange={(e) => setBuyerRequireSignin(e.target.checked)}
                    className="h-4 w-4 rounded border-gray-600 bg-gray-900 text-blue-600"
                  />
                  <span>
                    Require clients to sign in with Google to accept (recommended — turn off
                    only for a demo)
                  </span>
                </label>
              </div>
            )}
          </div>

          {buyerRequireSignin && !buyerOauthClientId.trim() && (
            <p className="text-[11px] text-gray-400 leading-relaxed">
              <strong>Note:</strong> Client Google sign-in is on by default. After your first
              deploy, add your Web OAuth Client ID under <strong>Advanced Settings</strong> so
              clients can accept offers on <code className="font-mono">/approve</code> and sign in
              on standalone <code className="font-mono">/seats</code>.
            </p>
          )}

          {buyerMessage && (
            <div
              role={buyerMessage.type === 'err' ? 'alert' : 'status'}
              className={`p-3 rounded-md text-xs border ${
                buyerMessage.type === 'err'
                  ? 'bg-red-950/40 border-red-800 text-red-200'
                  : 'bg-green-950/40 border-green-800 text-green-200'
              }`}
            >
              {buyerMessage.text}
            </div>
          )}

          <button
            type="button"
            disabled={isExportingBuyer}
            onClick={() => void handleDownloadBuyerBundle()}
            className="w-full py-2.5 px-4 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold rounded-md transition-colors"
          >
            {isExportingBuyer
              ? 'Preparing Kit...'
              : 'Download Broker Setup Kit (.zip)'}
          </button>

          {/* Optional Cloud Build Image Updater */}
          <div className="pt-3 border-t border-gray-700">
            <button
              type="button"
              onClick={() => setShowCloudBuild((prev) => !prev)}
              aria-expanded={showCloudBuild}
              className="text-xs font-semibold text-blue-300 hover:text-blue-200 flex items-center gap-1.5"
            >
              <span aria-hidden="true">{showCloudBuild ? '▾' : '▸'}</span>
              <span>Update Broker Image via Cloud Build</span>
            </button>

            {showCloudBuild && (
              <div className="mt-3 p-3.5 bg-gray-900/70 border border-gray-700 rounded-md space-y-3">
                <p className="text-xs text-gray-300 leading-relaxed">
                  <strong>Safe image-only update:</strong> Cloud Build only rebuilds the Broker
                  container and updates the image on your existing Cloud Run service. It never
                  changes billing permissions or grants Billing Admin access.
                </p>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleCloudBuildPreflight()}
                    disabled={isCheckingPreflight}
                    className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-semibold rounded"
                  >
                    {isCheckingPreflight ? 'Checking...' : 'Check Cloud Build Access'}
                  </button>
                  <span className="text-[11px] text-gray-400">
                    Checks Cloud Run, Artifact Registry, and Service Account User roles
                  </span>
                </div>

                {preflightStatus && (
                  <p
                    role="status"
                    className={`text-xs ${
                      preflightStatus.ok ? 'text-green-400' : 'text-amber-300'
                    }`}
                  >
                    {preflightStatus.message}
                  </p>
                )}

                <div>
                  <label
                    htmlFor="broker-cb-bucket"
                    className="block text-xs font-medium text-gray-300 mb-1"
                  >
                    Upload Bucket
                  </label>
                  <select
                    id="broker-cb-bucket"
                    value={selectedBucket}
                    onChange={(e) => setSelectedBucket(e.target.value)}
                    disabled={isLoadingBuckets || isDeployingBuild}
                    className="w-full bg-gray-800 border border-gray-700 rounded-md px-2.5 py-1.5 text-xs text-white"
                  >
                    {buckets.length === 0 && (
                      <option value="">
                        {isLoadingBuckets ? 'Loading buckets...' : 'No buckets found'}
                      </option>
                    )}
                    {buckets.map((b) => (
                      <option key={b.id || b.name} value={b.name}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </div>

                <label className="flex items-start gap-2 text-xs text-gray-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={hasAppliedBuyerTf}
                    onChange={(e) => setHasAppliedBuyerTf(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-gray-600 bg-gray-800 text-blue-600"
                  />
                  <span>
                    I have already completed the one-time Broker setup kit in this project.
                  </span>
                </label>

                <button
                  type="button"
                  disabled={
                    isDeployingBuild ||
                    !selectedBucket ||
                    !hasAppliedBuyerTf ||
                    !preflightStatus?.ok
                  }
                  onClick={() => void handleCloudBuildUpdate()}
                  className="w-full py-2 px-3 bg-teal-600 hover:bg-teal-700 disabled:bg-gray-700 disabled:text-gray-400 text-white text-xs font-semibold rounded-md transition-colors"
                >
                  {isDeployingBuild
                    ? 'Starting Cloud Build...'
                    : 'Rebuild & Update Broker Image'}
                </button>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Card 2: Optional Client Auto-Cleanup & Usage Sync Kit */}
      <section
        aria-label="Optional: Client Auto-Cleanup & Usage Sync Kit"
        className="bg-gray-800 rounded-lg border border-gray-700 overflow-hidden"
      >
        <div className="p-4 border-b border-gray-700 bg-gray-900/40">
          <h3 className="text-base font-bold text-white">
            Optional: Client Auto-Cleanup &amp; Usage Sync Kit
          </h3>
          <p className="text-xs text-gray-400 mt-0.5">
            Clients can already view their seats in GEM&apos;s <strong>Seats Received</strong> tab
            or on the Broker&apos;s <code className="font-mono">/seats</code> page with zero extra
            install. Only use this kit for optional daily idle-seat cleanup (default: 7-day
            never-activated, 30-day idle) and usage sync.
          </p>
        </div>

        <div className="p-5 space-y-4">
          {/* 5 Essential Fields Upfront */}
          <div>
            <label htmlFor="org2-project-id" className="block text-xs font-medium text-gray-300 mb-1">
              Client Project ID
            </label>
            <input
              id="org2-project-id"
              type="text"
              value={targetProjectId}
              onChange={(e) => setTargetProjectId(e.target.value)}
              placeholder="client-gemini-seats-prod"
              className="w-full bg-gray-900 border border-gray-700 rounded-md px-3 py-2 text-xs text-white font-mono"
            />
            {org2Prefill?.projectNumber && (
              <p className="text-[11px] text-gray-400 mt-1">
                Project number {org2Prefill.projectNumber} — enter their text Project ID (for
                example <span className="font-mono">client-gemini-seats</span>).
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="org2-org-id" className="block text-xs font-medium text-gray-300 mb-1">
                Client Org ID
              </label>
              <input
                id="org2-org-id"
                type="text"
                inputMode="numeric"
                value={recipientOrgId}
                onChange={(e) => setRecipientOrgId(e.target.value)}
                placeholder="123456789012"
                className="w-full bg-gray-900 border border-gray-700 rounded-md px-3 py-2 text-xs text-white font-mono"
              />
            </div>
            <div>
              <label htmlFor="org2-ba-id" className="block text-xs font-medium text-gray-300 mb-1">
                Client Billing Account
              </label>
              <input
                id="org2-ba-id"
                type="text"
                value={recipientBaId}
                onChange={(e) => setRecipientBaId(e.target.value)}
                placeholder="01ABCD-23EF45-6789AB"
                className="w-full bg-gray-900 border border-gray-700 rounded-md px-3 py-2 text-xs text-white font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label htmlFor="org2-ge-loc" className="block text-xs font-medium text-gray-300 mb-1">
                Region
              </label>
              <select
                id="org2-ge-loc"
                value={targetGeLocation}
                onChange={(e) =>
                  setTargetGeLocation(e.target.value as 'global' | 'us' | 'eu')
                }
                className="w-full bg-gray-900 border border-gray-700 rounded-md px-3 py-2 text-xs text-white"
              >
                <option value="global">Global</option>
                <option value="us">US</option>
                <option value="eu">EU</option>
              </select>
            </div>
            <div>
              <label
                htmlFor="org2-never-activated-days"
                className="block text-xs font-medium text-gray-300 mb-1"
              >
                Never-Activated Days
              </label>
              <input
                id="org2-never-activated-days"
                type="number"
                min={0}
                max={365}
                value={neverActivatedDays}
                onChange={(e) => {
                  const parsed = parseInt(e.target.value, 10);
                  setNeverActivatedDays(Number.isNaN(parsed) ? 0 : Math.max(0, parsed));
                }}
                className="w-full bg-gray-900 border border-gray-700 rounded-md px-3 py-2 text-xs text-white"
              />
              <p className="text-[11px] text-gray-400 mt-1">0 matches Idle Days</p>
            </div>
            <div>
              <label htmlFor="org2-idle-days" className="block text-xs font-medium text-gray-300 mb-1">
                Idle Days
              </label>
              <input
                id="org2-idle-days"
                type="number"
                min={1}
                max={365}
                value={idleDaysThreshold}
                onChange={(e) =>
                  setIdleDaysThreshold(Math.max(1, parseInt(e.target.value, 10) || 30))
                }
                className="w-full bg-gray-900 border border-gray-700 rounded-md px-3 py-2 text-xs text-white"
              />
              <p className="text-[11px] text-gray-400 mt-1">Days since last login</p>
            </div>
          </div>

          {/* Collapsible Advanced Settings */}
          <div className="border border-gray-700/80 rounded-md bg-gray-900/40 px-3.5 py-2.5">
            <button
              type="button"
              onClick={() => setShowClientAdvanced((prev) => !prev)}
              aria-expanded={showClientAdvanced}
              className="w-full text-left text-xs font-semibold text-gray-300 hover:text-white flex items-center justify-between"
            >
              <span>Advanced Settings</span>
              <span aria-hidden="true">{showClientAdvanced ? '▾' : '▸'}</span>
            </button>

            {showClientAdvanced && (
              <div className="mt-3 pt-3 border-t border-gray-700/80 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="org2-slug"
                      className="block text-xs font-medium text-gray-300 mb-1"
                    >
                      Allocation Slug
                    </label>
                    <input
                      id="org2-slug"
                      type="text"
                      value={allocationSlug}
                      onChange={(e) => setAllocationSlug(e.target.value)}
                      placeholder="northwind-fin"
                      className="w-full bg-gray-900 border border-gray-700 rounded-md px-3 py-2 text-xs text-white font-mono"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="org2-run-region"
                      className="block text-xs font-medium text-gray-300 mb-1"
                    >
                      Reaper Region
                    </label>
                    <select
                      id="org2-run-region"
                      value={targetRunRegion}
                      onChange={(e) => setTargetRunRegion(e.target.value)}
                      className="w-full bg-gray-900 border border-gray-700 rounded-md px-3 py-2 text-xs text-white"
                    >
                      <option value="us-central1">us-central1</option>
                      <option value="us-east1">us-east1</option>
                      <option value="europe-west1">europe-west1</option>
                      <option value="asia-east1">asia-east1</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="org2-reaper-img"
                    className="block text-xs font-medium text-gray-300 mb-1"
                  >
                    Reaper Image URI
                  </label>
                  <input
                    id="org2-reaper-img"
                    type="text"
                    value={reaperImageUri}
                    onChange={(e) => {
                      setHasCustomReaperImage(true);
                      setReaperImageUri(e.target.value);
                    }}
                    className="w-full bg-gray-900 border border-gray-700 rounded-md px-3 py-2 text-xs text-white font-mono"
                  />
                </div>

                <div>
                  <label
                    htmlFor="org2-broker-url"
                    className="block text-xs font-medium text-gray-300 mb-1"
                  >
                    Broker Service URL (optional; leave empty to disable count reporting)
                  </label>
                  <input
                    id="org2-broker-url"
                    type="url"
                    value={targetBrokerUrl}
                    onChange={(e) => setTargetBrokerUrl(e.target.value)}
                    placeholder="https://ge-license-broker-xyz-uc.a.run.app"
                    className="w-full bg-gray-900 border border-gray-700 rounded-md px-3 py-2 text-xs text-white font-mono"
                  />
                </div>

                <div>
                  <label
                    htmlFor="org2-lc-name"
                    className="block text-xs font-medium text-gray-300 mb-1"
                  >
                    License Config Name (optional)
                  </label>
                  <input
                    id="org2-lc-name"
                    type="text"
                    value={targetLicenseConfigName}
                    onChange={(e) => setTargetLicenseConfigName(e.target.value)}
                    placeholder="projects/123456789012/locations/global/licenseConfigs/lc-id"
                    className="w-full bg-gray-900 border border-gray-700 rounded-md px-3 py-2 text-xs text-white font-mono"
                  />
                </div>

                <div>
                  <label
                    htmlFor="org2-hmac"
                    className="block text-xs font-medium text-gray-300 mb-1"
                  >
                    Reporting Secret (optional; never saved in browser)
                  </label>
                  <input
                    id="org2-hmac"
                    type="password"
                    autoComplete="off"
                    value={targetHmacSecret}
                    onChange={(e) => setTargetHmacSecret(e.target.value)}
                    placeholder="Auto-filled from Cleanup Kit, or add in Secret Manager later"
                    className="w-full bg-gray-900 border border-gray-700 rounded-md px-3 py-2 text-xs text-white font-mono"
                  />
                </div>
              </div>
            )}
          </div>

          {org2Message && (
            <div
              role={org2Message.type === 'err' ? 'alert' : 'status'}
              className={`p-3 rounded-md text-xs border ${
                org2Message.type === 'err'
                  ? 'bg-red-950/40 border-red-800 text-red-200'
                  : 'bg-green-950/40 border-green-800 text-green-200'
              }`}
            >
              {org2Message.text}
            </div>
          )}

          <button
            type="button"
            disabled={isExportingOrg2}
            onClick={() => void handleDownloadOrg2Bundle()}
            className="w-full py-2.5 px-4 bg-emerald-700 hover:bg-emerald-600 disabled:opacity-50 text-white text-xs font-semibold rounded-md transition-colors"
          >
            {isExportingOrg2
              ? 'Preparing Kit...'
              : 'Download Client Auto-Cleanup Kit (.zip)'}
          </button>
        </div>
      </section>
    </div>
  );
};

export default BrokerSetupView;
