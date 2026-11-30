import React, { useState, useEffect, useRef } from 'react';
import { AppEngine, Config } from '../../types';
import * as api from '../../services/apiService';
import { BigQueryDataset, BigQueryAccessEntry } from '../../services/api/bigquery';
import { toErrorMessage } from '../../utils/errors';
import { resolveBigQueryLocation } from '../../utils/locations';
import { useModalA11y } from '../../hooks/useModalA11y';
import InfoTooltip from '../InfoTooltip';

/**
 * Project-number-safe Cloud Logging sink filter matching both Discovery Engine user activity
 * logs and GenAI OpenTelemetry log streams (works identically whether the project identifier
 * is a project ID or numeric project number).
 */
export const AUDIT_LOG_SINK_FILTER = String.raw`log_id("discoveryengine.googleapis.com/gemini_enterprise_user_activity") OR logName=~"/logs/discoveryengine\\.googleapis\\.com%2Fgen_ai\\."`;

const BIGQUERY_WRITER_ROLES = new Set([
    'WRITER',
    'OWNER',
    'roles/bigquery.dataEditor',
    'roles/bigquery.dataOwner',
    'roles/bigquery.admin',
]);

interface AuditLoggingModalProps {
    isOpen: boolean;
    onClose: () => void;
    config: Config;
    engine: AppEngine;
    onUpdateSuccess: (updatedEngine: AppEngine) => void;
    projectNumber: string;
}

export function validateArtifactGcsBucket(rawUri: string): string | null {
    const trimmed = rawUri.trim();
    if (!trimmed) return null;
    if (!trimmed.startsWith('gs://')) {
        return 'Artifact GCS Bucket URI must start with "gs://" (e.g., gs://my-audit-artifacts-bucket).';
    }
    const rest = trimmed.slice('gs://'.length);
    if (!rest || rest.startsWith('/')) {
        return 'Artifact GCS Bucket URI must specify a valid bucket name after "gs://".';
    }
    const slashIdx = rest.indexOf('/');
    const bucketName = slashIdx === -1 ? rest : rest.slice(0, slashIdx);
    const objectPrefix = slashIdx === -1 ? '' : rest.slice(slashIdx + 1);
    if (
        bucketName.length < 3 ||
        bucketName.length > 222 ||
        !/^[a-z0-9][a-z0-9._-]{1,220}[a-z0-9]$/.test(bucketName) ||
        bucketName.includes('..')
    ) {
        return `Invalid GCS bucket name "${bucketName}". Bucket names must be at least 3 characters using lowercase letters, numbers, hyphens, underscores, or dots, and start/end with a letter or number.`;
    }
    if (/\s/.test(objectPrefix)) {
        return 'Artifact GCS Bucket URI cannot contain whitespace.';
    }
    return null;
}

const AuditLoggingModal: React.FC<AuditLoggingModalProps> = ({ isOpen, onClose, config, engine, onUpdateSuccess, projectNumber: _projectNumber }) => {
    const containerRef = useRef<HTMLDivElement>(null);
    const [step, setStep] = useState(1);
    const [status, setStatus] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);

    // Engine states (Observability)
    const [observabilityEnabled, setObservabilityEnabled] = useState(false);
    const [sensitiveLoggingEnabled, setSensitiveLoggingEnabled] = useState(false);
    const [userPrincipalLoggingEnabled, setUserPrincipalLoggingEnabled] = useState(false);
    const [artifactGcsBucket, setArtifactGcsBucket] = useState('');
    const [enforceOnAgents, setEnforceOnAgents] = useState(false);
    const [isSaving, setIsSaving] = useState(false);

    // BigQuery Log Sync states
    const [datasetId, setDatasetId] = useState('agentspace_audit_logs');
    const [isSyncing, setIsSyncing] = useState(false);
    const [availableDatasets, setAvailableDatasets] = useState<BigQueryDataset[]>([]);
    const [isLoadingDatasets, setIsLoadingDatasets] = useState(false);
    const [isCreatingNewDataset, setIsCreatingNewDataset] = useState(false);

    useModalA11y({
        isOpen,
        onClose,
        containerRef,
        preventClose: isSaving || isSyncing,
    });

    useEffect(() => {
        if (isOpen) {
            const obs = Boolean(engine.observabilityConfig?.observabilityEnabled);
            setObservabilityEnabled(obs);
            setSensitiveLoggingEnabled(Boolean(engine.observabilityConfig?.sensitiveLoggingEnabled));
            setUserPrincipalLoggingEnabled(Boolean(engine.observabilityConfig?.userPrincipalLoggingEnabled));
            setArtifactGcsBucket(engine.observabilityConfig?.artifactGcsBucket || '');
            setEnforceOnAgents(obs);
            setStatus(null);
            setError(null);
            setStep(1);
        }
    }, [isOpen, engine]);

    useEffect(() => {
        if (isOpen && step === 4) {
            let cancelled = false;
            const fetchDatasets = async () => {
                setIsLoadingDatasets(true);
                setError(null);
                try {
                    const res = await api.listBigQueryDatasets(config.projectId);
                    if (cancelled) return;
                    const items = res.datasets || [];
                    setAvailableDatasets(items);
                    if (items.length > 0) {
                        setDatasetId(items[0].datasetReference.datasetId);
                        setIsCreatingNewDataset(false);
                    } else {
                        setIsCreatingNewDataset(true);
                    }
                } catch (e) {
                    if (cancelled) return;
                    setAvailableDatasets([]);
                    setIsCreatingNewDataset(true);
                    setError(`Failed to fetch BigQuery datasets: ${toErrorMessage(e)}`);
                } finally {
                    if (!cancelled) {
                        setIsLoadingDatasets(false);
                    }
                }
            };
            fetchDatasets();
            return () => {
                cancelled = true;
            };
        }
    }, [isOpen, step, config.projectId]);

    const handleSaveEngineConfig = async () => {
        setError(null);
        setStatus(null);

        const bucketErr = validateArtifactGcsBucket(artifactGcsBucket);
        if (bucketErr) {
            setError(bucketErr);
            return;
        }

        setIsSaving(true);
        try {
            const trimmedBucket = artifactGcsBucket.trim();
            const hadPrincipalFlag = engine.observabilityConfig?.userPrincipalLoggingEnabled !== undefined;
            const hadBucket = Boolean(engine.observabilityConfig?.artifactGcsBucket);

            const observabilityConfig: NonNullable<AppEngine['observabilityConfig']> = {
                ...(engine.observabilityConfig || {}),
                observabilityEnabled,
                sensitiveLoggingEnabled,
                ...(userPrincipalLoggingEnabled || hadPrincipalFlag
                    ? { userPrincipalLoggingEnabled }
                    : {}),
                ...(trimmedBucket || hadBucket
                    ? { artifactGcsBucket: trimmedBucket }
                    : {}),
            };

            const payload: Partial<AppEngine> = {
                observabilityConfig,
            };
            const updated = await api.updateEngine(engine.name, payload, ['observabilityConfig'], config);
            onUpdateSuccess(updated);

            let agentFeedback = '';
            if (observabilityEnabled && enforceOnAgents) {
                try {
                    const res = await api.listResources('agents', config);
                    const baseAgents = res.agents || [];
                    if (baseAgents.length > 0) {
                        let hydrateFailures = 0;
                        const hydratedAgents = await Promise.all(
                            baseAgents.map(async (agent) => {
                                if (typeof api.getAgent !== 'function') return agent;
                                try {
                                    return await api.getAgent(agent.name, config);
                                } catch (hydrateErr) {
                                    hydrateFailures++;
                                    console.warn(`Failed to hydrate agent ${agent.name}:`, hydrateErr);
                                    return agent;
                                }
                            }),
                        );
                        const childObsConfig: NonNullable<AppEngine['observabilityConfig']> = {
                            observabilityEnabled: true,
                            sensitiveLoggingEnabled,
                            ...(userPrincipalLoggingEnabled ? { userPrincipalLoggingEnabled: true } : {}),
                            ...(trimmedBucket ? { artifactGcsBucket: trimmedBucket } : {}),
                        };
                        const bulkRes = await api.bulkEnforceAgentsObservability(hydratedAgents, config, childObsConfig);
                        agentFeedback = ` Also enforced telemetry on ${bulkRes.updated} child agent(s) (${bulkRes.alreadyCompliant} already compliant).`;
                        if (hydrateFailures > 0) {
                            agentFeedback += ` (${hydrateFailures} agent(s) could not be hydrated before enforcement.)`;
                        }
                        if (bulkRes.failed > 0) {
                            const detailLines =
                                bulkRes.errors && bulkRes.errors.length > 0
                                    ? `\n${bulkRes.errors.join('\n')}`
                                    : '';
                            setError(
                                `App Engine updated, but telemetry enforcement failed for ${bulkRes.failed} of ${bulkRes.total} child agent(s).${detailLines}`,
                            );
                        }
                    }
                } catch (agentErr) {
                    console.warn("Child agent telemetry enforcement note:", agentErr);
                    setError(
                        `App Engine updated, but could not enforce telemetry on child agents: ${toErrorMessage(agentErr)}`,
                    );
                }
            }

            setStatus(`Engine configuration updated successfully!${agentFeedback}`);
        } catch (err: unknown) {
            setError(toErrorMessage(err, "Failed to update engine configuration."));
        } finally {
            setIsSaving(false);
        }
    };

    const handleSetupBigQuerySync = async () => {
        setIsSyncing(true);
        setError(null);
        setStatus(null);
        try {
            // Resolve canonical DRZ-compliant BigQuery dataset location from engine path (or config fallback)
            const locationMatch = engine.name.match(/locations\/([^/]+)/);
            const rawLocation = locationMatch?.[1] || config.appLocation || 'global';
            const location = resolveBigQueryLocation(rawLocation);

            // 1. Create BigQuery dataset
            if (isCreatingNewDataset) {
                setStatus("Creating BigQuery dataset...");
                try {
                    await api.createBigQueryDataset(config.projectId, datasetId, location);
                } catch (datasetErr: unknown) {
                    const dErr = datasetErr as { status?: number; body?: string; message?: string };
                    if (
                        dErr.status !== 409 &&
                        !(dErr.body && dErr.body.includes("Already Exists")) &&
                        !(dErr.message && dErr.message.includes("Already Exists"))
                    ) {
                        throw datasetErr;
                    }
                }
            }

            // 2. Create or update Logging Sink
            setStatus("Creating Logging Sink...");
            const sinkName = `gemini_enterprise_user_audit_logs`;
            const destination = `bigquery.googleapis.com/projects/${config.projectId}/datasets/${datasetId}`;
            const filter = AUDIT_LOG_SINK_FILTER;

            let writerIdentity = '';
            try {
                const sinkRes = await api.createLoggingSink(config.projectId, sinkName, destination, filter);
                writerIdentity = sinkRes.writerIdentity || '';
                setStatus("Log sink created successfully!");
            } catch (sinkErr: unknown) {
                const sErr = sinkErr as { status?: number; body?: string; message?: string };
                const isAlreadyExists =
                    sErr.status === 409 ||
                    Boolean(sErr.body && /already exists/i.test(sErr.body)) ||
                    Boolean(sErr.message && /already exists/i.test(sErr.message));
                if (isAlreadyExists) {
                    const existingSink = await api.getLoggingSink(config.projectId, sinkName);
                    const needsUpdate =
                        existingSink.destination !== destination ||
                        (existingSink.filter || '').trim() !== filter.trim();
                    if (needsUpdate) {
                        setStatus("Updating existing Logging Sink destination and filter...");
                        const updatedSink = await api.updateLoggingSink(
                            config.projectId,
                            sinkName,
                            destination,
                            filter,
                        );
                        writerIdentity = updatedSink.writerIdentity || existingSink.writerIdentity || '';
                        setStatus("Existing log sink updated successfully!");
                    } else {
                        writerIdentity = existingSink.writerIdentity || '';
                    }
                } else {
                    throw sinkErr;
                }
            }

            const writerEmail = writerIdentity.replace(/^serviceAccount:/, '').trim();
            if (!writerEmail) {
                setError(
                    "Log sink did not return a writerIdentity service account. Please grant roles/bigquery.dataEditor to the sink's writer identity on the dataset manually.",
                );
                return;
            }

            // 3. Attempt dataset access update automatically
            try {
                setStatus("Configuring dataset permissions...");
                const dataset = await api.getDataset(config.projectId, datasetId);
                const currentAccess = [...(dataset.access || [])];

                const hasAccess = currentAccess.some(
                    (a: BigQueryAccessEntry) =>
                        a.userByEmail?.toLowerCase() === writerEmail.toLowerCase() &&
                        typeof a.role === 'string' &&
                        BIGQUERY_WRITER_ROLES.has(a.role),
                );
                if (!hasAccess) {
                    currentAccess.push({
                        role: "WRITER",
                        userByEmail: writerEmail,
                    });
                    await api.updateDatasetAccess(config.projectId, datasetId, currentAccess);
                    setStatus("Log Sync setup fully automated successfully!");
                } else {
                    setStatus("Permissions already granted!");
                }
            } catch (iamErr: unknown) {
                console.warn("Failed to update dataset permissions automatically:", iamErr);
                setError(
                    `Log sink is configured, but automatic dataset IAM configuration failed (${toErrorMessage(iamErr)}). Please grant roles/bigquery.dataEditor to ${writerEmail} manually.`,
                );
            }
        } catch (err: unknown) {
            setError(toErrorMessage(err, "Failed to setup BigQuery log sync."));
        } finally {
            setIsSyncing(false);
        }
    };

    const logsUrl = `https://console.cloud.google.com/logs/query;query=${encodeURIComponent(AUDIT_LOG_SINK_FILTER)}?project=${encodeURIComponent(config.projectId)}`;

    if (!isOpen) return null;

    const inlineBucketError = artifactGcsBucket.trim()
        ? validateArtifactGcsBucket(artifactGcsBucket)
        : null;

    return (
        <div
            className="fixed inset-0 bg-black bg-opacity-75 flex justify-center items-center z-50 p-4 animate-fade-in"
            role="dialog"
            aria-modal="true"
            aria-labelledby="audit-logging-title"
            onClick={(e) => {
                if (e.target === e.currentTarget && !(isSaving || isSyncing)) onClose();
            }}
        >
            <div
                ref={containerRef}
                tabIndex={-1}
                className="bg-gray-800 rounded-lg shadow-xl w-full max-w-3xl p-6 border border-gray-700 font-sans max-h-[90vh] overflow-y-auto outline-none"
                onClick={(e) => e.stopPropagation()}
            >
                <h2 id="audit-logging-title" className="text-xl font-bold text-white mb-2">Usage Audit Logging Setup</h2>
                <p className="text-sm text-gray-400 mb-6">
                    As an administrator, you can turn on and monitor usage audit logging for Gemini Enterprise.
                </p>

                {/* Steps Navigation */}
                <div className="flex items-center justify-between mb-8 border-b border-gray-700 pb-4">
                    {[1, 2, 3, 4].map((s) => (
                        <div key={s} className="flex items-center gap-2">
                            <div className={`rounded-full h-8 w-8 flex items-center justify-center font-bold border ${step === s ? 'bg-blue-600 text-white border-blue-600' : step > s ? 'bg-green-600 text-white border-green-600' : 'bg-gray-700 text-gray-400 border-gray-600'}`}>
                                {step > s ? '✓' : s}
                            </div>
                            <span className={`text-sm ${step === s ? 'text-white font-semibold' : 'text-gray-400'}`}>
                                {s === 1 ? 'Prerequisites' : s === 2 ? 'Configure Observability' : s === 3 ? 'View Logs' : 'Sync to BQ'}
                            </span>
                            {s < 4 && <div className="h-[2px] w-12 bg-gray-700"></div>}
                        </div>
                    ))}
                </div>

                {/* Step 1: Prerequisites */}
                {step === 1 && (
                    <div className="space-y-4">
                        <h3 className="text-lg font-semibold text-white">1. Verify Permissions</h3>
                        <p className="text-sm text-gray-300">
                            Before configuring audit logs, ensure you have the following IAM roles:
                        </p>
                        <ul className="space-y-2 bg-gray-900/50 p-4 rounded-md border border-gray-700 text-sm text-gray-300">
                            <li className="flex items-start gap-2">
                                <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5 text-blue-400 mt-0.5 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2C6.477 2 2 6.477 2 12s4.477 10 10 10 10-4.477 10-10c0-1.718-.433-3.333-1.2-4.782" />
                                </svg>
                                <div>
                                    <strong className="text-white">Discovery Engine Admin</strong> (<code>roles/discoveryengine.admin</code>)
                                    <p className="text-xs text-gray-400">Required to turn on the audit logging.</p>
                                </div>
                            </li>
                            <li className="flex items-start gap-2">
                                <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5 text-blue-400 mt-0.5 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2C6.477 2 2 6.477 2 12s4.477 10 10 10 10-4.477 10-10c0-1.718-.433-3.333-1.2-4.782" />
                                </svg>
                                <div>
                                    <strong className="text-white">Logs Viewer</strong> (<code>roles/logging.viewer</code>)
                                    <p className="text-xs text-gray-400">Required to access and view logs in Cloud Logging.</p>
                                </div>
                            </li>
                        </ul>

                        <div className="bg-yellow-900/30 border border-yellow-700 p-3 rounded-md">
                            <p className="text-xs text-yellow-400">
                                <strong>Note:</strong> Sensitive data is not filtered out of the audit logs when sensitive data logging is enabled.
                            </p>
                        </div>

                        <div className="flex justify-between pt-4 border-t border-gray-700 mt-6">
                            <button onClick={onClose} className="px-4 py-2 bg-gray-600 text-white rounded-md hover:bg-gray-700">Close</button>
                            <button onClick={() => setStep(2)} className="px-4 py-2 bg-blue-600 text-white font-bold rounded-md hover:bg-blue-700">Next Step</button>
                        </div>
                    </div>
                )}

                {/* Step 2: Engine Toggle */}
                {step === 2 && (
                    <div className="space-y-4">
                        <h3 className="text-lg font-semibold text-white">2. Configure Observability</h3>
                        <p className="text-sm text-gray-300">
                            Enable usage audit logging by updating the app&apos;s <code>observabilityConfig</code>.
                        </p>

                        {/* Telemetry Coverage Scope Notice */}
                        <div className="p-3.5 bg-blue-950/40 border border-blue-800/70 rounded-lg text-xs space-y-2">
                            <div className="flex items-center justify-between">
                                <span className="text-blue-300 font-bold flex items-center gap-1.5">
                                    <svg className="w-4 h-4 text-blue-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                                    </svg>
                                    Telemetry Coverage Notice (App vs Agent)
                                </span>
                                <span className="text-[10px] px-2 py-0.5 rounded bg-blue-900/80 text-blue-200 border border-blue-700/60 font-semibold">
                                    App ~65% | Agent ~35%
                                </span>
                            </div>
                            <p className="text-gray-300 leading-relaxed">
                                Enabling observability below activates <strong>App-Level</strong> logging (~65% of telemetry, covering user prompts, Search queries, and session boundaries).
                            </p>
                            <div className="p-2.5 bg-amber-950/50 border border-amber-800/70 rounded text-amber-200/95 leading-relaxed text-[11px]">
                                <strong>⚠️ Google Cloud Console Default:</strong> Every newly created no-code agent starts with its telemetry set to <code className="font-mono text-white">false</code> (due to trace billing and consent boundaries). Without agent-level OpenTelemetry, sub-agent reasoning loops and tool execution traces are omitted.
                            </div>
                        </div>

                        <div className="space-y-4 p-4 bg-gray-900/30 rounded-md border border-gray-700">
                            <div className="flex items-center space-x-3 cursor-pointer">
                                <input
                                    type="checkbox"
                                    id="observabilityEnabledModal"
                                    checked={observabilityEnabled}
                                    onChange={(e) => {
                                        const checked = e.target.checked;
                                        setObservabilityEnabled(checked);
                                        if (!checked) {
                                            setSensitiveLoggingEnabled(false);
                                            setUserPrincipalLoggingEnabled(false);
                                            setEnforceOnAgents(false);
                                        } else {
                                            setEnforceOnAgents(true);
                                        }
                                    }}
                                    className="h-5 w-5 bg-gray-700 border-gray-600 rounded text-blue-600 focus:ring-blue-500"
                                />
                                <label htmlFor="observabilityEnabledModal" className="flex items-center text-sm font-medium text-gray-200 cursor-pointer">
                                    Enable App-Level Usage Audit Logging
                                    <InfoTooltip text="Captures request and response data, including prompts and grounding metadata, and stores it in Cloud Logging." />
                                </label>
                            </div>
                            
                            <div className={`flex items-center space-x-3 pl-6 transition-opacity ${observabilityEnabled ? 'opacity-100' : 'opacity-50 pointer-events-none'}`}>
                                <input
                                    type="checkbox"
                                    id="sensitiveLoggingEnabledModal"
                                    checked={sensitiveLoggingEnabled}
                                    onChange={(e) => setSensitiveLoggingEnabled(e.target.checked)}
                                    disabled={!observabilityEnabled}
                                    className="h-4 w-4 bg-gray-700 border-gray-600 rounded text-blue-600 focus:ring-blue-500"
                                />
                                <label htmlFor="sensitiveLoggingEnabledModal" className="flex items-center text-xs font-medium text-gray-300 cursor-pointer">
                                    Enable Sensitive Data Logging
                                    <InfoTooltip text="WARNING: Sensitive data isn't filtered out of the audit logs when this is enabled." />
                                </label>
                            </div>

                            <div className={`flex items-center space-x-3 pl-6 transition-opacity ${observabilityEnabled ? 'opacity-100' : 'opacity-50 pointer-events-none'}`}>
                                <input
                                    type="checkbox"
                                    id="userPrincipalLoggingEnabledModal"
                                    checked={userPrincipalLoggingEnabled}
                                    onChange={(e) => setUserPrincipalLoggingEnabled(e.target.checked)}
                                    disabled={!observabilityEnabled}
                                    className="h-4 w-4 bg-gray-700 border-gray-600 rounded text-blue-600 focus:ring-blue-500"
                                />
                                <label htmlFor="userPrincipalLoggingEnabledModal" className="flex items-center flex-wrap gap-1.5 text-xs font-medium text-gray-300 cursor-pointer">
                                    <span>Log User IAM Principal when Sensitive Logging is Off (Preview)</span>
                                    <span className="text-[10px] bg-blue-950/80 text-blue-300 px-1.5 py-0.5 rounded border border-blue-800/60">
                                        v1alpha
                                    </span>
                                    <InfoTooltip text="Records the authenticated user's IAM principal for identity auditing while keeping prompt and response payloads redacted when Sensitive Data Logging is disabled." />
                                </label>
                            </div>

                            <div className={`pl-6 space-y-1.5 transition-opacity ${observabilityEnabled ? 'opacity-100' : 'opacity-70'}`}>
                                <label htmlFor="artifactGcsBucketModal" className="flex items-center gap-1.5 text-xs font-medium text-gray-300">
                                    <span>Artifact GCS Bucket URI (Optional — Preview)</span>
                                    <span className="text-[10px] bg-blue-950/80 text-blue-300 px-1.5 py-0.5 rounded border border-blue-800/60">
                                        v1alpha
                                    </span>
                                    <InfoTooltip text="Optional Cloud Storage bucket URI (gs://bucket-name) where large multimodal or binary observability artifacts are offloaded." />
                                </label>
                                <input
                                    type="text"
                                    id="artifactGcsBucketModal"
                                    value={artifactGcsBucket}
                                    onChange={(e) => {
                                        setArtifactGcsBucket(e.target.value);
                                        if (error) setError(null);
                                    }}
                                    disabled={isSaving}
                                    placeholder="gs://my-observability-artifacts-bucket"
                                    className="w-full bg-gray-700 border border-gray-600 rounded text-white text-xs font-mono px-3 py-2 placeholder-gray-500 focus:outline-none focus:border-blue-500"
                                />
                                {inlineBucketError && (
                                    <p role="alert" className="text-[11px] text-red-400">
                                        {inlineBucketError}
                                    </p>
                                )}
                            </div>

                            <div className={`pt-3 border-t border-gray-700/60 flex items-start space-x-3 transition-opacity ${observabilityEnabled ? 'opacity-100' : 'opacity-50 pointer-events-none'}`}>
                                <input
                                    type="checkbox"
                                    id="enforceOnAgentsModal"
                                    checked={observabilityEnabled && enforceOnAgents}
                                    onChange={(e) => setEnforceOnAgents(e.target.checked)}
                                    disabled={!observabilityEnabled}
                                    className="h-4 w-4 mt-0.5 bg-gray-700 border-gray-600 rounded text-blue-600 focus:ring-blue-500 disabled:opacity-40"
                                />
                                <label htmlFor="enforceOnAgentsModal" className="text-xs text-gray-200 cursor-pointer">
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                        <span className="font-semibold text-white">Also enforce OpenTelemetry on all child agents in this engine</span>
                                        <span className="text-[10px] bg-blue-900/80 text-blue-300 px-1.5 py-0.2 rounded border border-blue-700/50">Option 2 Bulk Sweep</span>
                                    </div>
                                    <p className="text-gray-400 text-[11px] mt-0.5">
                                        Automatically discovers child agents under this engine and batch-patches their <code className="font-mono text-gray-300">observabilityConfig</code> to eliminate blindspots.
                                    </p>
                                </label>
                            </div>
                        </div>

                        <button 
                            onClick={handleSaveEngineConfig} 
                            disabled={isSaving} 
                            className="px-4 py-2 bg-blue-600 text-white font-semibold rounded-md hover:bg-blue-700 disabled:opacity-50 flex items-center gap-2"
                        >
                            {isSaving && <div className="animate-spin rounded-full h-4 w-4 border-t-2 border-b-2 border-white"></div>}
                            Apply Configuration
                        </button>

                        <div className="flex justify-between pt-4 border-t border-gray-700 mt-6">
                            <button onClick={() => setStep(1)} className="px-4 py-2 bg-gray-700 text-white rounded-md hover:bg-gray-600">Back</button>
                            <button onClick={() => setStep(3)} className="px-4 py-2 bg-blue-600 text-white font-bold rounded-md hover:bg-blue-700">Next Step</button>
                        </div>
                    </div>
                )}

                {/* Step 3: View Logs */}
                {step === 3 && (
                    <div className="space-y-4 text-center py-6">
                        <div className="flex justify-center mb-4">
                            <div className="rounded-full bg-green-900/50 p-4 border border-green-700">
                                <svg xmlns="http://www.w3.org/2000/svg" className="h-12 w-12 text-green-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 8" />
                                </svg>
                            </div>
                        </div>
                        <h3 className="text-xl font-bold text-white">Configuration Applied!</h3>
                        <p className="text-sm text-gray-300 max-w-md mx-auto mb-6">
                            Audit logging settings have been updated. To view logs, use the shortcut below to open Logs Explorer with the correct query filters.
                        </p>

                        <a 
                            href={logsUrl} 
                            target="_blank" 
                            rel="noreferrer" 
                            className="inline-flex items-center px-6 py-3 bg-gradient-to-r from-green-600 to-teal-500 hover:from-green-500 hover:to-teal-400 text-white font-bold rounded-md shadow-lg gap-2 transform hover:scale-105 transition-all"
                        >
                            <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
                                <path fillRule="evenodd" d="M3 4a1 1 0 011-1h12a1 1 0 110 2H4a1 1 0 01-1-1zm0 4a1 1 0 011-1h12a1 1 0 110 2H4a1 1 0 01-1-1zm0 4a1 1 0 011-1h12a1 1 0 110 2H4a1 1 0 01-1-1zm0 4a1 1 0 011-1h12a1 1 0 110 2H4a1 1 0 01-1-1z" clipRule="evenodd" />
                            </svg>
                            Access Usage Logs
                        </a>

                        <div className="flex justify-between pt-6 border-t border-gray-700 mt-8">
                            <button onClick={onClose} className="px-4 py-2 bg-gray-700 text-white rounded-md hover:bg-gray-600">Finish</button>
                            <button onClick={() => setStep(4)} className="px-4 py-2 bg-blue-600 text-white font-bold rounded-md hover:bg-blue-700">Setup Log Sync (Optional)</button>
                        </div>
                    </div>
                )}
                {/* Step 4: BigQuery Log Sync */}
                {step === 4 && (
                    <div className="space-y-4">
                        <h3 className="text-lg font-semibold text-white">4. BigQuery Log Sync (Optional)</h3>
                        <p className="text-sm text-gray-300">
                            Setup a Logging Sink to automatically stream audit logs to a BigQuery dataset for long-term storage and analytics.
                        </p>

                        <div className="space-y-4 p-4 bg-gray-900/30 rounded-md border border-gray-700">
                            <div>
                                <label htmlFor="datasetId" className="block text-xs font-medium text-gray-400 mb-1">
                                    BigQuery Dataset
                                </label>
                                <div className="flex items-center gap-2">
                                    {!isCreatingNewDataset ? (
                                        <>
                                            <select
                                                id="datasetIdSelect"
                                                value={datasetId}
                                                onChange={(e) => setDatasetId(e.target.value)}
                                                className="flex-1 bg-gray-700 border-gray-600 rounded text-white text-sm px-3 py-2 focus:outline-none focus:border-blue-500"
                                                disabled={isSyncing || isLoadingDatasets}
                                            >
                                                {isLoadingDatasets ? (
                                                    <option>Loading datasets...</option>
                                                ) : availableDatasets.length === 0 ? (
                                                    <option>No datasets found</option>
                                                ) : (
                                                    availableDatasets.map((ds) => (
                                                        <option key={ds.id} value={ds.datasetReference.datasetId}>
                                                            {ds.datasetReference.datasetId}
                                                        </option>
                                                    ))
                                                )}
                                            </select>
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setIsCreatingNewDataset(true);
                                                    setDatasetId('agentspace_audit_logs'); 
                                                }}
                                                className="px-3 py-2 bg-gray-700 text-white rounded hover:bg-gray-600 text-sm font-bold"
                                                title="Create New Dataset"
                                                disabled={isSyncing}
                                            >
                                                +
                                            </button>
                                        </>
                                    ) : (
                                        <>
                                            <input
                                                type="text"
                                                id="datasetId"
                                                value={datasetId}
                                                onChange={(e) => setDatasetId(e.target.value)}
                                                className="flex-1 bg-gray-700 border-gray-600 rounded text-white text-sm px-3 py-2 focus:outline-none focus:border-blue-500"
                                                placeholder="agentspace_audit_logs"
                                                disabled={isSyncing}
                                            />
                                            {availableDatasets.length > 0 && (
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        setIsCreatingNewDataset(false);
                                                        setDatasetId(availableDatasets[0].datasetReference.datasetId);
                                                    }}
                                                    className="px-3 py-2 bg-gray-700 text-white rounded hover:bg-gray-600 text-sm font-bold"
                                                    title="Select Existing Dataset"
                                                    disabled={isSyncing}
                                                >
                                                    ✕
                                                </button>
                                            )}
                                        </>
                                    )}
                                </div>
                            </div>
                        </div>

                        <button 
                            onClick={handleSetupBigQuerySync} 
                            disabled={isSyncing} 
                            className="px-4 py-2 bg-blue-600 text-white font-semibold rounded-md hover:bg-blue-700 disabled:opacity-50 flex items-center gap-2"
                        >
                            {isSyncing && <div className="animate-spin rounded-full h-4 w-4 border-t-2 border-b-2 border-white"></div>}
                            Setup BigQuery Log Sync
                        </button>


                        <div className="flex justify-between pt-4 border-t border-gray-700 mt-6">
                            <button onClick={() => setStep(3)} className="px-4 py-2 bg-gray-700 text-white rounded-md hover:bg-gray-600" disabled={isSyncing}>Back</button>
                            <button onClick={onClose} className="px-4 py-2 bg-blue-600 text-white font-bold rounded-md hover:bg-blue-700" disabled={isSyncing}>Finish</button>
                        </div>
                    </div>
                )}
                {error && <div role="alert" className="p-3 bg-red-900/30 text-red-300 text-xs rounded-md border border-red-800 mt-4 whitespace-pre-wrap">{error}</div>}
                {status && <div className="p-3 bg-blue-900/30 text-blue-300 text-xs rounded-md border border-blue-800 mt-4">{status}</div>}
            </div>
        </div>
    );
};

export default AuditLoggingModal;
