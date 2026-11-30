import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import CostsUI, {
  validateSingleUserMultiplier,
  calculateEditionQuotas,
  resolveEditionFromTier,
  buildFinOpsBillingExportQuery,
  classifyBillingExportTable,
  sumTimeSeriesUsageInWindow,
  MANUAL_BILLING_TABLE_OPTION,
  FINOPS_SAVED_TABLES_STORAGE_KEY,
  DEFAULT_SINGLE_USER_MULTIPLIER,
  EDITION_QUOTA_SPECS,
} from './CostsUI';
import { GEMINI_ENTERPRISE_LOCATION_IDS } from '../../utils/locations';
import GEQuotaUsagePage from '../../pages/GEQuotaUsagePage';
import * as api from '../../services/apiService';
import * as bigqueryApi from '../../services/api/bigquery';

vi.mock('../../services/apiService', () => ({
  listBillingAccounts: vi.fn(),
  listBillingAccountLicenseConfigs: vi.fn(),
  listLicenseConfigsUsageStats: vi.fn(),
  getLicenseConfig: vi.fn(),
  getCloudMonitoringMetrics: vi.fn(),
}));

vi.mock('../../services/api/bigquery', () => ({
  listBigQueryDatasets: vi.fn(),
  listBigQueryTables: vi.fn(),
  dryRunBigQueryQuery: vi.fn(),
  runBigQueryQuery: vi.fn(),
}));

const mockedApi = vi.mocked(api);
const mockedBq = vi.mocked(bigqueryApi);

const createInMemoryStorage = (): Storage => {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear: () => store.clear(),
    getItem: (key: string) => store.get(key) ?? null,
    key: (index: number) => Array.from(store.keys())[index] ?? null,
    removeItem: (key: string) => {
      store.delete(key);
    },
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
  };
};

describe('CostsUI & GEQuotaUsagePage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.defineProperty(window, 'localStorage', {
      value: createInMemoryStorage(),
      configurable: true,
      writable: true,
    });
    mockedApi.listBillingAccounts.mockResolvedValue({ billingAccounts: [] });
    mockedApi.listBillingAccountLicenseConfigs.mockResolvedValue({ billingAccountLicenseConfigs: [] });
    mockedApi.listLicenseConfigsUsageStats.mockResolvedValue({ licenseConfigUsageStats: [] });
    mockedApi.getCloudMonitoringMetrics.mockResolvedValue({ timeSeries: [] });
    mockedBq.listBigQueryDatasets.mockResolvedValue({ datasets: [] });
    mockedBq.listBigQueryTables.mockResolvedValue({ tables: [] });
    mockedBq.dryRunBigQueryQuery.mockResolvedValue({ totalBytesProcessed: 1024 * 1024 });
    mockedBq.runBigQueryQuery.mockResolvedValue({ jobComplete: true, rows: [], totalBytesProcessed: '1048576' });
  });

  it('calculates pooled quotas from Standard/Plus multipliers, omits shut-down Idea Generation, and renders tooltips on all 7 QuotaCards', async () => {
    mockedApi.getCloudMonitoringMetrics.mockResolvedValue({
      timeSeries: [
        {
          points: [{ value: { int64Value: '420' } }],
        },
      ],
    } as never);

    const { container } = render(<GEQuotaUsagePage projectNumber="glm-prod-123" />);

    // Shut-down Idea Generation Agent (removed July 2026) must not appear
    expect(screen.queryByText(/Idea generation/i)).not.toBeInTheDocument();
    expect('ideaGeneration' in EDITION_QUOTA_SPECS.Standard).toBe(false);

    const licenseInput = screen.getByRole('spinbutton', { name: /Number of User Licenses/i });
    fireEvent.change(licenseInput, { target: { value: '10' } });

    await waitFor(() => {
      expect(screen.getAllByText('/ 1,600').length).toBeGreaterThanOrEqual(4);
      expect(screen.getByTestId('entitlement-agent-creation')).toHaveTextContent('10');
      expect(screen.getByTestId('entitlement-storage-gib')).toHaveTextContent('300');
      expect(screen.getByTestId('entitlement-devtools-weekly')).toHaveTextContent('$25');
    });

    const editionSelect = screen.getByDisplayValue('Standard');
    fireEvent.change(editionSelect, { target: { value: 'Plus' } });

    await waitFor(() => {
      expect(screen.getAllByText('/ 2,000').length).toBeGreaterThanOrEqual(4);
      expect(screen.getByTestId('entitlement-agent-creation')).toHaveTextContent('100');
      expect(screen.getByTestId('entitlement-storage-gib')).toHaveTextContent('750');
      expect(screen.getByTestId('entitlement-devtools-weekly')).toHaveTextContent('$37.5');
    });

    expect(container.textContent).not.toContain('NaN');
  });

  it('surfaces license-discovery-warning and monitoring permission error across all 7 QuotaCards when regional APIs reject with 403', async () => {
    mockedApi.listLicenseConfigsUsageStats.mockRejectedValue(
      new Error('403 PERMISSION_DENIED: discoveryengine.licenseConfigs.list denied')
    );
    mockedApi.getCloudMonitoringMetrics.mockRejectedValue({
      status: 403,
      message: '403 PERMISSION_DENIED: monitoring.timeSeries.list denied',
    });

    render(<CostsUI projectNumber="glm-prod-123" />);

    const warningBanner = await screen.findByTestId('license-discovery-warning');
    expect(warningBanner).toHaveTextContent(/403 PERMISSION_DENIED/);

    expect(
      await screen.findByText(/Missing 'monitoring\.timeSeries\.list' permission/i)
    ).toBeInTheDocument();
    expect(screen.getAllByText('Unavailable').length).toBe(7);
  });

  it('calculates daily single-user quota caps AND AI Developer Tools weekly single-user cap (GA Nov 13, 2026) dynamically', async () => {
    render(<CostsUI projectNumber="glm-prod-123" />);
    await waitFor(() => expect(mockedApi.listBillingAccounts).toHaveBeenCalled());

    const licenseInput = screen.getByLabelText(/Number of User Licenses/i);
    fireEvent.change(licenseInput, { target: { value: '100' } });

    // Initially single-user limit badges are not rendered
    expect(screen.queryByTestId('single-user-cap-badge')).not.toBeInTheDocument();
    expect(screen.queryByTestId('devtools-single-user-weekly-cap')).not.toBeInTheDocument();

    // Enable Single-User Quota Limit (defaults to 10x)
    const toggle = screen.getByTestId('single-user-limit-toggle');
    fireEvent.click(toggle);

    const multiplierInput = screen.getByTestId('single-user-multiplier-input') as HTMLInputElement;
    expect(multiplierInput.value).toBe('10');

    // On Standard with 100 seats and 10x multiplier:
    // Assistant queries per-user cap = 160 * 10 = 1,600 generations / day
    // Image generation per-user cap = 5 * 10 = 50 images / day
    // AI Dev Tools weekly per-user cap = ($10 / 4) * 10 = $25 / week
    // Min users to exhaust pool = 100 / 10 = 10
    expect(screen.getByTestId('single-user-limit-summary')).toHaveTextContent(
      /Min 10 max-cap users required to exhaust daily pool/i
    );
    const capBadges = screen.getAllByTestId('single-user-cap-badge');
    expect(capBadges.length).toBe(7);
    expect(capBadges.some((el) => el.textContent?.includes('1,600 generations / day'))).toBe(true);
    expect(capBadges.some((el) => el.textContent?.includes('50 images / day'))).toBe(true);

    const devToolsCapBadge = screen.getByTestId('devtools-single-user-weekly-cap');
    expect(devToolsCapBadge).toHaveTextContent('$25 / week');

    // Change multiplier to 5x -> AI Dev Tools weekly cap becomes $12.5 / week
    fireEvent.change(multiplierInput, { target: { value: '5' } });
    expect(screen.getByTestId('single-user-limit-summary')).toHaveTextContent(
      /Min 20 max-cap users required to exhaust daily pool/i
    );
    expect(
      screen.getAllByTestId('single-user-cap-badge').some((el) => el.textContent?.includes('800 generations / day'))
    ).toBe(true);
    expect(screen.getByTestId('devtools-single-user-weekly-cap')).toHaveTextContent('$12.5 / week');

    // Switch to Plus edition at 10x -> ($15 / 4) * 10 = $37.5 / week
    fireEvent.change(multiplierInput, { target: { value: '10' } });
    fireEvent.change(screen.getByLabelText(/Gemini Enterprise Edition/i), {
      target: { value: 'Plus' },
    });
    await waitFor(() => {
      expect(screen.getByTestId('devtools-single-user-weekly-cap')).toHaveTextContent('$37.5 / week');
    });
  });

  it('supports Pay-As-You-Go (Consumption Only) edition ($0 seat, 0 base pooled quota) and resolves SUBSCRIPTION_TIER_CONSUMPTION_ONLY', async () => {
    const paygQuotas = calculateEditionQuotas('Pay-As-You-Go (Consumption Only)', 50, true, 10);
    expect(paygQuotas.tasksAndActions).toBe(0);
    expect(paygQuotas.textAnswerGen).toBe(0);
    expect(paygQuotas.storageGiB).toBe(0);
    expect(paygQuotas.devToolsCreditsMonthlyUsd).toBe(0);
    expect(paygQuotas.devToolsCreditsWeeklyUsd).toBe(0);
    expect(paygQuotas.singleUserLimitActive).toBe(false);
    expect(paygQuotas.singleUserCaps).toBeNull();

    render(<CostsUI projectNumber="glm-prod-123" />);
    await waitFor(() => expect(mockedApi.listBillingAccounts).toHaveBeenCalled());

    const editionSelect = screen.getByLabelText(/Gemini Enterprise Edition/i);
    fireEvent.change(editionSelect, { target: { value: 'Pay-As-You-Go (Consumption Only)' } });

    await waitFor(() => {
      expect(screen.getByTestId('payg-consumption-only-banner')).toHaveTextContent(
        /SUBSCRIPTION_TIER_CONSUMPTION_ONLY/i
      );
      expect(screen.getByTestId('payg-consumption-only-banner')).toHaveTextContent(/\$0 monthly per-seat fee/i);
    });
  });

  it('rejects malformed or hostile multiplier inputs (0, negative, float, NaN, empty) with explicit validation errors', () => {
    expect(validateSingleUserMultiplier(10)).toEqual({ valid: true, value: 10 });
    expect(validateSingleUserMultiplier('1')).toEqual({ valid: true, value: 1 });

    // Negative and zero inputs
    const zeroResult = validateSingleUserMultiplier(0);
    expect(zeroResult.valid).toBe(false);
    expect(zeroResult.value).toBe(1);
    expect(zeroResult.error).toMatch(/1 or greater/i);

    const negResult = validateSingleUserMultiplier('-5');
    expect(negResult.valid).toBe(false);
    expect(negResult.value).toBe(1);
    expect(negResult.error).toMatch(/1 or greater/i);

    // Float / decimal inputs
    const floatResult = validateSingleUserMultiplier('2.5');
    expect(floatResult.valid).toBe(false);
    expect(floatResult.value).toBe(2);
    expect(floatResult.error).toMatch(/whole number/i);

    // Non-numeric / NaN / Infinity / empty inputs
    for (const hostile of ['', '   ', 'abc', NaN, Infinity, -Infinity, null, undefined]) {
      const res = validateSingleUserMultiplier(hostile);
      expect(res.valid).toBe(false);
      expect(res.value).toBe(DEFAULT_SINGLE_USER_MULTIPLIER);
      expect(res.error).toBeDefined();
    }
  });

  it('surfaces multiplier validation error alert in the UI and warns when edition does not support single-user limits', async () => {
    render(<CostsUI projectNumber="glm-prod-123" />);
    await waitFor(() => expect(mockedApi.listBillingAccounts).toHaveBeenCalled());

    fireEvent.click(screen.getByTestId('single-user-limit-toggle'));
    const multiplierInput = screen.getByTestId('single-user-multiplier-input');

    // Enter invalid 0 multiplier
    fireEvent.change(multiplierInput, { target: { value: '0' } });
    const validationAlert = screen.getByTestId('multiplier-validation-error');
    expect(validationAlert).toHaveTextContent(/Multiplier must be 1 or greater/i);

    // Enter decimal 3.5 multiplier
    fireEvent.change(multiplierInput, { target: { value: '3.5' } });
    expect(screen.getByTestId('multiplier-validation-error')).toHaveTextContent(
      /whole number \(decimals are not supported\)/i
    );

    // Switch edition to Frontline Worker (does not support single-user quota limits)
    const editionSelect = screen.getByLabelText(/Gemini Enterprise Edition/i);
    fireEvent.change(editionSelect, { target: { value: 'Frontline Worker' } });

    await waitFor(() => {
      expect(screen.getByTestId('single-user-unsupported-edition-warning')).toHaveTextContent(
        /only supported for Standard, Plus, and Standard Emerging Market/i
      );
    });
    expect(screen.queryByTestId('single-user-cap-badge')).not.toBeInTheDocument();
  });

  it('caps single-user daily and weekly DevTools quotas at the total edition pool when multiplier exceeds seat count and resolves all edition tiers', () => {
    // 5 Standard seats (800 total Assistant queries/day, $12.50 total weekly DevTools pool) with 10x multiplier -> capped at pool
    const capped = calculateEditionQuotas('Standard', 5, true, 10);
    expect(capped.textAnswerGen).toBe(800);
    expect(capped.singleUserCaps?.textAnswerGen).toBe(800);
    expect(capped.devToolsCreditsWeeklyUsd).toBe(12.5);
    expect(capped.singleUserCaps?.devToolsCreditsWeeklyUsd).toBe(12.5);
    expect(capped.usersToExhaustPool).toBe(1);

    // Standard Emerging Market has 0 base image/video/DevTools quota
    const emerging = calculateEditionQuotas('Standard Emerging Market', 20, true, 5);
    expect(emerging.textAnswerGen).toBe(800);
    expect(emerging.singleUserCaps?.textAnswerGen).toBe(200);
    expect(emerging.imageGen).toBe(0);
    expect(emerging.singleUserCaps?.imageGen).toBe(0);
    expect(emerging.singleUserCaps?.devToolsCreditsWeeklyUsd).toBe(0);

    // Tier string resolution
    expect(resolveEditionFromTier('SUBSCRIPTION_TIER_CONSUMPTION_ONLY')).toBe(
      'Pay-As-You-Go (Consumption Only)'
    );
    expect(resolveEditionFromTier('SUBSCRIPTION_TIER_SEARCH_AND_ASSISTANT')).toBe('Plus');
    expect(resolveEditionFromTier('SUBSCRIPTION_TIER_ENTERPRISE')).toBe('Standard');
    expect(resolveEditionFromTier('SUBSCRIPTION_TIER_ENTERPRISE_EMERGING')).toBe(
      'Standard Emerging Market'
    );
    expect(resolveEditionFromTier('GEMINI_ENTERPRISE_PLUS')).toBe('Plus');
    expect(resolveEditionFromTier('GEMINI_ENTERPRISE_EMERGING')).toBe('Standard Emerging Market');
    expect(resolveEditionFromTier('GEMINI_ENTERPRISE_EDU_PRO')).toBe('EDU Pro');
    expect(resolveEditionFromTier('GEMINI_ENTERPRISE_EDU')).toBe('EDU');
    expect(resolveEditionFromTier('GEMINI_ENTERPRISE_FRONTLINE_STARTER')).toBe('Frontline Starter');
    expect(resolveEditionFromTier('GEMINI_ENTERPRISE_FRONTLINE_WORKER')).toBe('Frontline Worker');
    expect(resolveEditionFromTier('GEMINI_ENTERPRISE')).toBe('Standard');
  });

  it('builds FinOps SQL with _PARTITIONTIME pruning, project.id/project.number filter, GROUP BY currency, and rejects SQL injection filters', () => {
    const sql = buildFinOpsBillingExportQuery(
      'billing-proj.billing_export.gcp_billing_export_v1_012345',
      { projectId: 'acme-prod', projectNumber: '9876543210' }
    );

    expect(sql).toContain('WHERE _PARTITIONTIME >= TIMESTAMP_TRUNC(CURRENT_TIMESTAMP(), MONTH)');
    expect(sql).toContain('AND usage_start_time >= TIMESTAMP_TRUNC(CURRENT_TIMESTAMP(), MONTH)');
    expect(sql).toContain("AND (project.id = 'acme-prod' OR project.number = '9876543210')");
    expect(sql).toContain('GROUP BY service_description, sku_description, currency');
    expect(sql).not.toContain('ANY_VALUE(currency)');

    // Adversarial SQL injection payloads in projectId and projectNumber MUST be rejected
    expect(() =>
      buildFinOpsBillingExportQuery('billing-proj.ds.tbl', {
        projectId: "acme' OR 1=1 --",
      })
    ).toThrow(/Invalid GCP projectId filter/i);

    expect(() =>
      buildFinOpsBillingExportQuery('billing-proj.ds.tbl', {
        projectNumber: '12345 OR 1=1',
      })
    ).toThrow(/Invalid GCP projectNumber filter/i);
  });

  it('discovers project-local licenses across all 10 GEMINI_ENTERPRISE_LOCATIONS and renders all 10 regions in the billing region dropdown', async () => {
    mockedApi.listBillingAccounts.mockResolvedValue({
      billingAccounts: [{ name: 'billingAccounts/01A2B3', displayName: 'Corp Billing' }],
    } as never);
    mockedApi.listBillingAccountLicenseConfigs.mockResolvedValue({
      billingAccountLicenseConfigs: [
        {
          name: 'billingAccounts/01A2B3/locations/global/licenseConfigs/ent-plus',
          subscriptionTier: 'GEMINI_ENTERPRISE_PLUS',
          licenseConfigDistributions: {
            'projects/123456/locations/asia-northeast1': 25,
          },
        },
      ],
    } as never);

    render(<CostsUI projectNumber="123456" />);

    await waitFor(() => {
      expect(mockedApi.listLicenseConfigsUsageStats).toHaveBeenCalledTimes(
        GEMINI_ENTERPRISE_LOCATION_IDS.length
      );
    });

    const queriedLocations = mockedApi.listLicenseConfigsUsageStats.mock.calls.map(
      (call) => (call[0] as { appLocation: string }).appLocation
    );
    expect(queriedLocations).toEqual(expect.arrayContaining([...GEMINI_ENTERPRISE_LOCATION_IDS]));
    expect(queriedLocations).toContain('asia-northeast1');
    expect(queriedLocations).toContain('europe-west2');
    expect(queriedLocations).toContain('ca');
    expect(queriedLocations).toContain('br');
    expect(queriedLocations).toContain('sg');
    expect(queriedLocations).toContain('in');
    expect(queriedLocations).toContain('au');

    // Verify Project Region dropdown includes in-country DRZ locations
    await waitFor(() => {
      expect(screen.getByRole('option', { name: /asia-northeast1/i })).toBeInTheDocument();
      expect(screen.getByRole('option', { name: /europe-west2/i })).toBeInTheDocument();
      expect(screen.getByRole('option', { name: /Canada \(In-Country DRZ\)/i })).toBeInTheDocument();
    });
  });

  it('auto-discovers BigQuery Cloud Billing Export tables into dropdown, excludes pricing tables, and supports switching to manual entry', async () => {
    expect(classifyBillingExportTable('gcp_billing_export_resource_v1_01A2B3')).toBe('detailed');
    expect(classifyBillingExportTable('gcp_billing_export_v1_01A2B3')).toBe('standard');
    expect(classifyBillingExportTable('custom_billing_export_view')).toBe('custom');
    expect(classifyBillingExportTable('cloud_pricing_export')).toBeNull();
    expect(classifyBillingExportTable('random_analytics_table')).toBeNull();

    mockedBq.listBigQueryDatasets.mockResolvedValue({
      datasets: [
        { datasetReference: { projectId: 'acme-prod', datasetId: 'billing_export' } },
        { datasetReference: { projectId: 'acme-prod', datasetId: 'app_logs' } },
      ],
    });
    mockedBq.listBigQueryTables.mockImplementation(async (_proj, datasetId) => {
      if (datasetId === 'billing_export') {
        return {
          tables: [
            { tableReference: { projectId: 'acme-prod', datasetId: 'billing_export', tableId: 'gcp_billing_export_v1_01A2B3' } },
            { tableReference: { projectId: 'acme-prod', datasetId: 'billing_export', tableId: 'gcp_billing_export_resource_v1_01A2B3' } },
            { tableReference: { projectId: 'acme-prod', datasetId: 'billing_export', tableId: 'cloud_pricing_export' } },
          ],
        };
      }
      return {
        tables: [
          { tableReference: { projectId: 'acme-prod', datasetId: 'app_logs', tableId: 'request_events' } },
        ],
      };
    });

    render(<CostsUI projectId="acme-prod" projectNumber="123456" activeSection="finops" />);

    const select = (await screen.findByTestId('finops-billing-table-select')) as HTMLSelectElement;

    // Auto-selects Detailed export first and hides manual input while in dropdown mode
    await waitFor(() => {
      expect(select.value).toBe('acme-prod.billing_export.gcp_billing_export_resource_v1_01A2B3');
    });
    expect(screen.queryByTestId('finops-billing-table-input')).not.toBeInTheDocument();
    expect(
      screen.getByRole('option', {
        name: /acme-prod\.billing_export\.gcp_billing_export_v1_01A2B3 \(Standard\)/i,
      })
    ).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /cloud_pricing_export/i })).not.toBeInTheDocument();

    // Switching dropdown to manual reveals input and saves cross-project table to history after dry run
    fireEvent.change(select, { target: { value: MANUAL_BILLING_TABLE_OPTION } });
    const manualInput = screen.getByTestId('finops-billing-table-input') as HTMLInputElement;
    fireEvent.change(manualInput, { target: { value: 'bad; DROP TABLE x;--' } });
    expect(screen.getByTestId('finops-table-validation-error')).toBeInTheDocument();
    expect(screen.getByTestId('finops-dry-run-button')).toBeDisabled();

    fireEvent.change(manualInput, {
      target: { value: 'corp-finops.central_billing.gcp_billing_export_v1_*' },
    });
    fireEvent.click(screen.getByTestId('finops-dry-run-button'));

    await waitFor(() => {
      expect(mockedBq.dryRunBigQueryQuery).toHaveBeenCalledWith(
        '123456',
        expect.stringContaining('`corp-finops.central_billing.gcp_billing_export_v1_*`')
      );
    });

    const saved = JSON.parse(window.localStorage.getItem(FINOPS_SAVED_TABLES_STORAGE_KEY) || '[]');
    expect(saved).toContain('corp-finops.central_billing.gcp_billing_export_v1_*');
    expect(
      screen.getByRole('option', {
        name: 'corp-finops.central_billing.gcp_billing_export_v1_*',
      })
    ).toBeInTheDocument();
  });

  it('falls back cleanly to manual entry with discovery note when BigQuery dataset listing fails', async () => {
    mockedBq.listBigQueryDatasets.mockRejectedValue(new Error('403 PERMISSION_DENIED: bigquery.datasets.get'));

    render(<CostsUI projectId="restricted-proj" activeSection="finops" />);

    expect(await screen.findByTestId('finops-discovery-note')).toHaveTextContent(
      /Could not scan BigQuery datasets in restricted-proj/i
    );
    const select = screen.getByTestId('finops-billing-table-select') as HTMLSelectElement;
    expect(select.value).toBe(MANUAL_BILLING_TABLE_OPTION);
    expect(screen.getByTestId('finops-billing-table-input')).toBeInTheDocument();
  });

  it('queries Cloud Monitoring with 3600s alignment (never 86400s), excludes pre-midnight points, and parses float values without parseInt truncation', async () => {
    render(<CostsUI projectNumber="glm-prod-123" />);

    await waitFor(() => {
      expect(mockedApi.getCloudMonitoringMetrics).toHaveBeenCalled();
    });

    for (const call of mockedApi.getCloudMonitoringMetrics.mock.calls) {
      expect(call[4]).toBe('ALIGN_SUM');
      expect(call[5]).toBe('3600s');
      expect(call[5]).not.toBe('86400s');
    }

    const windowStart = '2026-11-30T08:00:00.000Z';
    const windowEnd = '2026-11-30T14:30:00.000Z';
    const sum = sumTimeSeriesUsageInWindow(
      [
        {
          points: [
            // Yesterday's traffic (starts before Pacific midnight) -> MUST be excluded
            {
              interval: {
                startTime: '2026-11-30T07:00:00.000Z',
                endTime: '2026-11-30T08:00:00.000Z',
              },
              value: { int64Value: '9999' },
            },
            // Straddling bucket starting before Pacific midnight -> MUST be excluded
            {
              interval: {
                startTime: '2026-11-30T07:30:00.000Z',
                endTime: '2026-11-30T08:30:00.000Z',
              },
              value: { int64Value: '500' },
            },
            // Valid integer bucket today
            {
              interval: {
                startTime: '2026-11-30T09:00:00.000Z',
                endTime: '2026-11-30T10:00:00.000Z',
              },
              value: { int64Value: '40' },
            },
            // Valid fractional doubleValue today (must NOT truncate via parseInt)
            {
              interval: {
                startTime: '2026-11-30T10:00:00.000Z',
                endTime: '2026-11-30T11:00:00.000Z',
              },
              value: { doubleValue: 12.75 },
            },
            // Malformed/non-finite point -> MUST be safely ignored (no NaN)
            {
              interval: {
                startTime: '2026-11-30T11:00:00.000Z',
                endTime: '2026-11-30T12:00:00.000Z',
              },
              value: { int64Value: 'not-a-number' },
            },
            // Future point outside windowEnd -> MUST be excluded
            {
              interval: {
                startTime: '2026-11-30T14:00:00.000Z',
                endTime: '2026-11-30T15:00:00.000Z',
              },
              value: { int64Value: '888' },
            },
          ],
        },
      ],
      windowStart,
      windowEnd,
    );

    expect(sum).toBe(52.75);
  });
});
