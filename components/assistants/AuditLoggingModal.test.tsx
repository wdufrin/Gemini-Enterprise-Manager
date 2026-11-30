import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { vi, describe, it, expect, beforeEach } from 'vitest';
import AuditLoggingModal, { AUDIT_LOG_SINK_FILTER } from './AuditLoggingModal';
import * as api from '../../services/apiService';
import { AppEngine, Config } from '../../types';

vi.mock('../../services/apiService', () => ({
  updateEngine: vi.fn(),
  listResources: vi.fn(),
  getAgent: vi.fn(),
  bulkEnforceAgentsObservability: vi.fn(),
  listBuckets: vi.fn(),
  listBigQueryDatasets: vi.fn(),
  createBigQueryDataset: vi.fn(),
  createLoggingSink: vi.fn(),
  updateLoggingSink: vi.fn(),
  getLoggingSink: vi.fn(),
  getDataset: vi.fn(),
  updateDatasetAccess: vi.fn(),
}));

describe('AuditLoggingModal - Step 2 Observability & Child Agent Enforcement', () => {
  const mockConfig: Config = {
    projectId: 'test-project',
    appLocation: 'global',
    collectionId: 'default_collection',
    appId: 'test-engine',
    assistantId: 'default_assistant',
  };

  const mockEngine: AppEngine = {
    name: 'projects/test-project/locations/global/collections/default_collection/engines/test-engine',
    displayName: 'Test Assistant Engine',
    observabilityConfig: {
      observabilityEnabled: false,
      sensitiveLoggingEnabled: false,
    },
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.getAgent).mockImplementation(async (name) => ({
      name,
      displayName: 'Hydrated Agent',
      observabilityConfig: { observabilityEnabled: false },
    }));
  });

  it('navigates to Step 2 and displays Telemetry Coverage Scope Notice', () => {
    render(
      <AuditLoggingModal
        isOpen={true}
        onClose={vi.fn()}
        config={mockConfig}
        engine={mockEngine}
        onUpdateSuccess={vi.fn()}
        projectNumber="123456"
      />,
    );

    expect(screen.getByText(/1\. Verify Permissions/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Next Step/i }));

    expect(screen.getByText(/2\. Configure Observability/i)).toBeInTheDocument();
    expect(screen.getByText(/Telemetry Coverage Notice \(App vs Agent\)/i)).toBeInTheDocument();
    expect(screen.getByText(/App ~65% \| Agent ~35%/i)).toBeInTheDocument();
    expect(screen.getByText(/Also enforce OpenTelemetry on all child agents in this engine/i)).toBeInTheDocument();
    expect(
      screen.getByLabelText(/Log User IAM Principal when Sensitive Logging is Off \(Preview\)/i),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/Artifact GCS Bucket URI/i)).toBeInTheDocument();
  });

  it('updates engine and enforces child agent telemetry when Apply Configuration is clicked', async () => {
    vi.mocked(api.updateEngine).mockResolvedValue({
      ...mockEngine,
      observabilityConfig: { observabilityEnabled: true, sensitiveLoggingEnabled: true },
    });

    vi.mocked(api.listResources).mockResolvedValue({
      agents: [
        { name: 'projects/test-project/.../agents/bot-1', displayName: 'Support Bot' },
      ],
    });

    vi.mocked(api.bulkEnforceAgentsObservability).mockResolvedValue({
      total: 1,
      updated: 1,
      alreadyCompliant: 0,
      failed: 0,
      legacyAuthCount: 0,
      errors: [],
    });

    const onUpdateSuccessMock = vi.fn();

    render(
      <AuditLoggingModal
        isOpen={true}
        onClose={vi.fn()}
        config={mockConfig}
        engine={mockEngine}
        onUpdateSuccess={onUpdateSuccessMock}
        projectNumber="123456"
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Next Step/i }));

    const obsCheckbox = screen.getByLabelText(/Enable App-Level Usage Audit Logging/i);
    fireEvent.click(obsCheckbox);

    fireEvent.click(screen.getByRole('button', { name: /Apply Configuration/i }));

    await waitFor(() => {
      expect(api.updateEngine).toHaveBeenCalledWith(
        mockEngine.name,
        {
          observabilityConfig: {
            observabilityEnabled: true,
            sensitiveLoggingEnabled: false,
          },
        },
        ['observabilityConfig'],
        mockConfig,
      );

      expect(api.bulkEnforceAgentsObservability).toHaveBeenCalledWith(
        expect.any(Array),
        mockConfig,
        {
          observabilityEnabled: true,
          sensitiveLoggingEnabled: false,
        },
      );

      expect(onUpdateSuccessMock).toHaveBeenCalledTimes(1);
      expect(screen.getByText(/Also enforced telemetry on 1 child agent\(s\)/i)).toBeInTheDocument();
    });
  });

  it('persists v1alpha userPrincipalLoggingEnabled and artifactGcsBucket to both Engine and child agents', async () => {
    vi.mocked(api.updateEngine).mockResolvedValue({
      ...mockEngine,
      observabilityConfig: {
        observabilityEnabled: true,
        sensitiveLoggingEnabled: false,
        userPrincipalLoggingEnabled: true,
        artifactGcsBucket: 'gs://enterprise-audit-artifacts-01',
      },
    });
    vi.mocked(api.listResources).mockResolvedValue({
      agents: [{ name: 'projects/test-project/.../agents/bot-1', displayName: 'Support Bot' }],
    });
    vi.mocked(api.bulkEnforceAgentsObservability).mockResolvedValue({
      total: 1,
      updated: 1,
      alreadyCompliant: 0,
      failed: 0,
      legacyAuthCount: 0,
      errors: [],
    });

    render(
      <AuditLoggingModal
        isOpen={true}
        onClose={vi.fn()}
        config={mockConfig}
        engine={mockEngine}
        onUpdateSuccess={vi.fn()}
        projectNumber="123456"
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Next Step/i }));
    fireEvent.click(screen.getByLabelText(/Enable App-Level Usage Audit Logging/i));
    fireEvent.click(
      screen.getByLabelText(/Log User IAM Principal when Sensitive Logging is Off \(Preview\)/i),
    );
    fireEvent.change(screen.getByLabelText(/Artifact GCS Bucket URI/i), {
      target: { value: '  gs://enterprise-audit-artifacts-01  ' },
    });

    fireEvent.click(screen.getByRole('button', { name: /Apply Configuration/i }));

    await waitFor(() => {
      expect(api.updateEngine).toHaveBeenCalledWith(
        mockEngine.name,
        {
          observabilityConfig: {
            observabilityEnabled: true,
            sensitiveLoggingEnabled: false,
            userPrincipalLoggingEnabled: true,
            artifactGcsBucket: 'gs://enterprise-audit-artifacts-01',
          },
        },
        ['observabilityConfig'],
        mockConfig,
      );
      expect(api.bulkEnforceAgentsObservability).toHaveBeenCalledWith(
        expect.any(Array),
        mockConfig,
        {
          observabilityEnabled: true,
          sensitiveLoggingEnabled: false,
          userPrincipalLoggingEnabled: true,
          artifactGcsBucket: 'gs://enterprise-audit-artifacts-01',
        },
      );
    });
  });

  it('rejects malformed gs:// artifact bucket URIs and prevents API mutation', async () => {
    render(
      <AuditLoggingModal
        isOpen={true}
        onClose={vi.fn()}
        config={mockConfig}
        engine={mockEngine}
        onUpdateSuccess={vi.fn()}
        projectNumber="123456"
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Next Step/i }));
    fireEvent.click(screen.getByLabelText(/Enable App-Level Usage Audit Logging/i));

    const bucketInput = screen.getByLabelText(/Artifact GCS Bucket URI/i);

    for (const hostileUri of [
      'https://storage.googleapis.com/my-bucket',
      'gs://',
      'gs://UPPERCASE_BUCKET',
      'gs://ab',
      'gs://bad..dots',
    ]) {
      fireEvent.change(bucketInput, { target: { value: hostileUri } });
      fireEvent.click(screen.getByRole('button', { name: /Apply Configuration/i }));

      const alerts = await screen.findAllByRole('alert');
      expect(alerts.length).toBeGreaterThan(0);
      expect(api.updateEngine).not.toHaveBeenCalled();
      expect(api.bulkEnforceAgentsObservability).not.toHaveBeenCalled();
    }
  });

  it('hydrates child agents via getAgent, spreads existing engine observabilityConfig, and reports bulk enforcement failures honestly', async () => {
    const engineWithExtraField: AppEngine = {
      ...mockEngine,
      observabilityConfig: {
        observabilityEnabled: false,
        sensitiveLoggingEnabled: false,
        customRetentionDays: 90,
      } as AppEngine['observabilityConfig'],
    };

    vi.mocked(api.updateEngine).mockResolvedValue({
      ...engineWithExtraField,
      observabilityConfig: {
        observabilityEnabled: true,
        sensitiveLoggingEnabled: false,
        customRetentionDays: 90,
      } as AppEngine['observabilityConfig'],
    });
    vi.mocked(api.listResources).mockResolvedValue({
      agents: [{ name: 'projects/test-project/.../agents/bot-1', displayName: 'Bot 1' }],
    });
    vi.mocked(api.getAgent).mockResolvedValue({
      name: 'projects/test-project/.../agents/bot-1',
      displayName: 'Bot 1',
      observabilityConfig: { observabilityEnabled: false, artifactGcsBucket: 'gs://existing-bucket' },
    });
    vi.mocked(api.bulkEnforceAgentsObservability).mockResolvedValue({
      total: 1,
      updated: 0,
      alreadyCompliant: 0,
      failed: 1,
      legacyAuthCount: 1,
      errors: ['Bot 1: Legacy authorizations schema blocked update'],
    });

    render(
      <AuditLoggingModal
        isOpen={true}
        onClose={vi.fn()}
        config={mockConfig}
        engine={engineWithExtraField}
        onUpdateSuccess={vi.fn()}
        projectNumber="123456"
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Next Step/i }));
    fireEvent.click(screen.getByLabelText(/Enable App-Level Usage Audit Logging/i));
    fireEvent.click(screen.getByRole('button', { name: /Apply Configuration/i }));

    await waitFor(() => {
      expect(api.updateEngine).toHaveBeenCalledWith(
        engineWithExtraField.name,
        {
          observabilityConfig: expect.objectContaining({
            observabilityEnabled: true,
            sensitiveLoggingEnabled: false,
            customRetentionDays: 90,
          }),
        },
        ['observabilityConfig'],
        mockConfig,
      );
      expect(api.getAgent).toHaveBeenCalledWith('projects/test-project/.../agents/bot-1', mockConfig);
      expect(api.bulkEnforceAgentsObservability).toHaveBeenCalledWith(
        [
          expect.objectContaining({
            observabilityConfig: expect.objectContaining({ artifactGcsBucket: 'gs://existing-bucket' }),
          }),
        ],
        mockConfig,
        expect.anything(),
      );
      expect(screen.getByRole('alert')).toHaveTextContent(/failed for 1 of 1 child agent/i);
      expect(screen.getByRole('alert')).toHaveTextContent(/Legacy authorizations schema blocked update/i);
    });
  });

  it('uses DRZ BigQuery region (europe-west2, not EU), project-number-safe filter, updates stale 409 sinks, checks WRITER role, and guards empty writerIdentity', async () => {
    const ukEngine: AppEngine = {
      name: 'projects/123456/locations/europe-west2/collections/default_collection/engines/uk-eng',
      displayName: 'UK Engine',
      observabilityConfig: { observabilityEnabled: true },
    };
    const ukConfig: Config = { ...mockConfig, projectId: '123456', appLocation: 'europe-west2' };

    vi.mocked(api.listBigQueryDatasets).mockResolvedValue({ datasets: [] });
    vi.mocked(api.createBigQueryDataset).mockResolvedValue({} as never);
    vi.mocked(api.createLoggingSink).mockRejectedValue({ status: 409, message: 'Sink already exists' });
    vi.mocked(api.getLoggingSink).mockResolvedValue({
      name: 'gemini_enterprise_user_audit_logs',
      destination: 'bigquery.googleapis.com/projects/123456/datasets/old_dataset',
      filter: 'logName="old-filter"',
      writerIdentity: 'serviceAccount:sink-sa@gcp-sa-logging.iam.gserviceaccount.com',
    });
    vi.mocked(api.updateLoggingSink).mockResolvedValue({
      name: 'gemini_enterprise_user_audit_logs',
      destination: 'bigquery.googleapis.com/projects/123456/datasets/agentspace_audit_logs',
      filter: AUDIT_LOG_SINK_FILTER,
      writerIdentity: 'serviceAccount:sink-sa@gcp-sa-logging.iam.gserviceaccount.com',
    });
    // Existing access has READER only — must NOT count as WRITER!
    vi.mocked(api.getDataset).mockResolvedValue({
      access: [{ role: 'READER', userByEmail: 'sink-sa@gcp-sa-logging.iam.gserviceaccount.com' }],
    } as never);
    vi.mocked(api.updateDatasetAccess).mockResolvedValue({} as never);

    render(
      <AuditLoggingModal
        isOpen={true}
        onClose={vi.fn()}
        config={ukConfig}
        engine={ukEngine}
        onUpdateSuccess={vi.fn()}
        projectNumber="123456"
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Next Step/i }));
    fireEvent.click(screen.getByRole('button', { name: /Next Step/i }));
    fireEvent.click(screen.getByRole('button', { name: /Setup Log Sync \(Optional\)/i }));

    await waitFor(() => expect(api.listBigQueryDatasets).toHaveBeenCalled());

    fireEvent.click(screen.getByRole('button', { name: /Setup BigQuery Log Sync/i }));

    await waitFor(() => {
      // Must preserve UK DRZ europe-west2 (not collapse to EU)
      expect(api.createBigQueryDataset).toHaveBeenCalledWith('123456', 'agentspace_audit_logs', 'europe-west2');
      // Must use project-number-safe filter
      expect(AUDIT_LOG_SINK_FILTER).toContain('log_id("discoveryengine.googleapis.com/gemini_enterprise_user_activity")');
      expect(AUDIT_LOG_SINK_FILTER).toContain('logName=~"/logs/discoveryengine\\\\.googleapis\\\\.com%2Fgen_ai\\\\."');
      // Must call updateLoggingSink on 409 when destination/filter differs
      expect(api.updateLoggingSink).toHaveBeenCalledWith(
        '123456',
        'gemini_enterprise_user_audit_logs',
        'bigquery.googleapis.com/projects/123456/datasets/agentspace_audit_logs',
        AUDIT_LOG_SINK_FILTER,
      );
      // Must still grant WRITER since READER is insufficient
      expect(api.updateDatasetAccess).toHaveBeenCalledWith(
        '123456',
        'agentspace_audit_logs',
        expect.arrayContaining([
          { role: 'WRITER', userByEmail: 'sink-sa@gcp-sa-logging.iam.gserviceaccount.com' },
        ]),
      );
    });
  });

  it('guards empty writerIdentity and surfaces listBigQueryDatasets errors in the UI', async () => {
    vi.mocked(api.listBigQueryDatasets).mockRejectedValueOnce(new Error('403 BigQuery access denied'));
    vi.mocked(api.createBigQueryDataset).mockResolvedValue({} as never);
    vi.mocked(api.createLoggingSink).mockResolvedValue({
      name: 'gemini_enterprise_user_audit_logs',
      destination: 'bigquery.googleapis.com/projects/test-project/datasets/agentspace_audit_logs',
      writerIdentity: '',
    });

    render(
      <AuditLoggingModal
        isOpen={true}
        onClose={vi.fn()}
        config={mockConfig}
        engine={mockEngine}
        onUpdateSuccess={vi.fn()}
        projectNumber="123456"
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Next Step/i }));
    fireEvent.click(screen.getByRole('button', { name: /Next Step/i }));
    fireEvent.click(screen.getByRole('button', { name: /Setup Log Sync \(Optional\)/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/403 BigQuery access denied/i);

    fireEvent.click(screen.getByRole('button', { name: /Setup BigQuery Log Sync/i }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/did not return a writerIdentity/i);
      expect(api.updateDatasetAccess).not.toHaveBeenCalled();
    });
  });
});
