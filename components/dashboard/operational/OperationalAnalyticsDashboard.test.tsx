import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { OperationalAnalyticsDashboard } from './OperationalAnalyticsDashboard';
import * as apiService from '../../../services/apiService';

vi.mock('../../../services/apiService', () => ({
    runBigQueryQuery: vi.fn(),
    listLoggingSinks: vi.fn(),
    listBigQueryTables: vi.fn()
}));

describe('OperationalAnalyticsDashboard', () => {
    const mockTables = [
        { tableReference: { tableId: 'v_consolidated_user_activity' } },
        { tableReference: { tableId: 'discoveryengine_googleapis_com_gemini_enterprise_user_activity_20260801' } }
    ];

    beforeEach(() => {
        vi.clearAllMocks();
        window.location.hash = '';
        sessionStorage.clear();
        (apiService.runBigQueryQuery as any).mockResolvedValue({ rows: [] });
    });

    it('renders KPI summary cards and category filters', async () => {
        render(
            <OperationalAnalyticsDashboard
                projectId="test-project"
                projectNumber="123456"
                datasetId="test_dataset"
                tables={mockTables}
            />
        );

        expect(screen.getByText('Extended Operational Analytics')).toBeInTheDocument();
        expect(screen.getByText('Total Interactions')).toBeInTheDocument();
        expect(screen.getByText('Telemetry Events')).toBeInTheDocument();
        expect(screen.getByText('Active Connectors')).toBeInTheDocument();

        expect(screen.getByText('All Analytics Views')).toBeInTheDocument();
        expect(screen.getByText('GenAI Telemetry & Tokens')).toBeInTheDocument();
        expect(screen.getByText('Connector Usage')).toBeInTheDocument();

        await waitFor(() => {
            expect(apiService.runBigQueryQuery).toHaveBeenCalled();
        });
    });

    it('shows Live View for installed views and NOT DEPLOYED for missing views by default, revealing MOCK only on opt-in Sample Preview', async () => {
        render(
            <OperationalAnalyticsDashboard
                projectId="test-project"
                projectNumber="123456"
                datasetId="test_dataset"
                tables={mockTables}
            />
        );

        // v_consolidated_user_activity is in mockTables -> Live View
        const liveBadges = screen.getAllByText('Live View');
        expect(liveBadges.length).toBeGreaterThanOrEqual(1);

        // Missing views must NOT silently show MOCK badges before opt-in
        expect(screen.queryByText('MOCK')).not.toBeInTheDocument();
        expect(screen.getAllByText('NOT DEPLOYED').length).toBeGreaterThanOrEqual(1);

        // Explicit opt-in enables Sample Preview with MOCK badges
        fireEvent.click(screen.getByTestId('toggle-sample-preview-btn'));
        expect(screen.getByTestId('operational-simulated-banner')).toBeInTheDocument();
        expect(screen.getAllByText('MOCK').length).toBeGreaterThanOrEqual(1);

        await waitFor(() => {
            expect(apiService.runBigQueryQuery).toHaveBeenCalled();
        });
    });

    it('calls runBigQueryQuery when Add View to BigQuery is clicked', async () => {
        (apiService.runBigQueryQuery as any).mockResolvedValueOnce({ kind: 'bigquery#queryResponse' });
        const onRefreshTables = vi.fn().mockResolvedValue(undefined);

        render(
            <OperationalAnalyticsDashboard
                projectId="test-project"
                projectNumber="123456"
                datasetId="test_dataset"
                tables={mockTables}
                onRefreshTables={onRefreshTables}
            />
        );

        // Find an "Add View to BigQuery" button
        const addButtons = screen.getAllByRole('button', { name: /Add View to BigQuery/i });
        expect(addButtons.length).toBeGreaterThanOrEqual(1);

        fireEvent.click(addButtons[0]);

        await waitFor(() => {
            expect(apiService.runBigQueryQuery).toHaveBeenCalledWith(
                'test-project',
                expect.stringContaining('CREATE OR REPLACE VIEW `test-project.test_dataset.')
            );
            expect(onRefreshTables).toHaveBeenCalled();
        });
    });

    it('calls runBigQueryQuery to drop view after confirmation', async () => {
        (apiService.runBigQueryQuery as any).mockResolvedValueOnce({ kind: 'bigquery#queryResponse' });
        const onRefreshTables = vi.fn().mockResolvedValue(undefined);

        render(
            <OperationalAnalyticsDashboard
                projectId="test-project"
                projectNumber="123456"
                datasetId="test_dataset"
                tables={mockTables}
                onRefreshTables={onRefreshTables}
            />
        );

        // Click Drop View on the installed view
        const dropButton = screen.getByRole('button', { name: /Drop View/i });
        fireEvent.click(dropButton);

        // Confirm button "Yes"
        const confirmYes = screen.getByRole('button', { name: 'Yes' });
        fireEvent.click(confirmYes);

        await waitFor(() => {
            expect(apiService.runBigQueryQuery).toHaveBeenCalledWith(
                'test-project',
                'DROP VIEW IF EXISTS `test-project.test_dataset.v_consolidated_user_activity`;'
            );
            expect(onRefreshTables).toHaveBeenCalled();
            expect(screen.getByText(/Successfully dropped view/i)).toBeInTheDocument();
            expect(screen.queryByText(/schema errors in BigQuery/i)).not.toBeInTheDocument();
            expect(screen.queryByText('VIEW ERROR')).not.toBeInTheDocument();
        });
    });

    it('filters charts when category pill is selected', async () => {
        render(
            <OperationalAnalyticsDashboard
                projectId="test-project"
                projectNumber="123456"
                datasetId="test_dataset"
                tables={mockTables}
            />
        );

        // Filter to Connector Usage
        fireEvent.click(screen.getByText('Connector Usage'));

        expect(screen.getByText('Connector Usage (Rolling 30 Days)')).toBeInTheDocument();
        expect(screen.queryByText('GenAI Telemetry & Token Consumption')).not.toBeInTheDocument();

        await waitFor(() => {
            expect(apiService.runBigQueryQuery).toHaveBeenCalled();
        });
    });

    it('displays EmptyChartState for live views that have 0 records instead of mock data', async () => {
        (apiService.runBigQueryQuery as any).mockResolvedValue({ rows: [] });

        render(
            <OperationalAnalyticsDashboard
                projectId="test-project"
                projectNumber="123456"
                datasetId="test_dataset"
                tables={mockTables}
            />
        );

        await waitFor(() => {
            expect(screen.getByText('No interaction records found')).toBeInTheDocument();
            expect(screen.getByText('The live view is connected in BigQuery, but returned 0 events.')).toBeInTheDocument();
        });
    });

    it('navigates to dedicated GenAI Telemetry view, renders DataTable, and opens DetailDrawer on row click', async () => {
        render(
            <OperationalAnalyticsDashboard
                projectId="test-project"
                projectNumber="123456"
                datasetId="test_dataset"
                tables={mockTables}
            />
        );

        // Select GenAI Telemetry from top-bar unified view selector
        const viewSelect = screen.getByRole('combobox', { name: /Select Operational View/i });
        fireEvent.change(viewSelect, { target: { value: 'v_gemini_genai_telemetry' } });

        // Expect to see the dedicated view with Tool Calls Populated KPI and DataTable
        expect(screen.getByText('Tool Calls Populated')).toBeInTheDocument();
        expect(screen.getByText('GenAI Telemetry & Tool Invocations Records')).toBeInTheDocument();
        expect(screen.getByText('Back to Global Overview')).toBeInTheDocument();

        // Search input is rendered in DataTable
        expect(screen.getByPlaceholderText(/Search rows/i)).toBeInTheDocument();

        // Unprovisioned view starts empty without silent sample rows until Preview Sample Data is clicked
        expect(screen.queryByText(/What is Mr\. Whiskers Stage Name\?/i)).not.toBeInTheDocument();
        fireEvent.click(screen.getByTestId('toggle-sample-preview-btn'));

        // Find and click a table row to open DetailDrawer
        const promptCells = await screen.findAllByText(/What is Mr. Whiskers Stage Name\?/i);
        expect(promptCells.length).toBeGreaterThan(0);
        fireEvent.click(promptCells[0]);

        // Detail drawer should open with Copy JSON button
        await waitFor(() => {
            expect(screen.getByRole('button', { name: /Copy JSON/i })).toBeInTheDocument();
            expect(screen.getByText(/Deep inspection of row attributes & payloads/i)).toBeInTheDocument();
        });

        // Click Back to Global Overview
        fireEvent.click(screen.getByText('Back to Global Overview'));
        expect(screen.getByText('Extended Operational Analytics')).toBeInTheDocument();
        expect(screen.getByText('Total Interactions')).toBeInTheDocument();
    });

    it('switches to v_admin_feedback_review view cleanly without corrupting the router hash', async () => {
        window.location.hash = '#/observability';
        render(
            <OperationalAnalyticsDashboard
                projectId="test-project"
                projectNumber="123456"
                datasetId="test_dataset"
                tables={mockTables}
            />
        );

        const viewSelect = screen.getByRole('combobox', { name: /Select Operational View/i });
        fireEvent.change(viewSelect, { target: { value: 'v_admin_feedback_review' } });

        expect(screen.getByText('Admin Feedback Review Records')).toBeInTheDocument();
        expect(window.location.hash).not.toBe('#v_admin_feedback_review');
        expect(window.location.hash).toBe('#/observability?view=v_admin_feedback_review');
        expect(sessionStorage.getItem('agentspace-observability-view')).toBe('v_admin_feedback_review');

        await waitFor(() => {
            expect(apiService.runBigQueryQuery).toHaveBeenCalled();
        });
    });

    it('generates view DDLs without trailing _* when tables are time-partitioned or no _YYYYMMDD fragments exist, and uses _* only when date-sharded fragments exist', async () => {
        const { OPERATIONAL_VIEWS, resolveSinkTable, USER_ACTIVITY_TABLE } = await import('./analyticsData');

        // 1. Brand-new log sink (no fragments yet) or time-partitioned table -> NO trailing _*
        const partitionedTables = new Set([USER_ACTIVITY_TABLE]);
        const partitionedResolved = resolveSinkTable('g7372485-eap-dev-154850-a0', 'gesynclogs', USER_ACTIVITY_TABLE, partitionedTables);
        expect(partitionedResolved.isWildcard).toBe(false);
        expect(partitionedResolved.tableRef).toBe('`g7372485-eap-dev-154850-a0.gesynclogs.discoveryengine_googleapis_com_gemini_enterprise_user_activity`');

        const emptyTables = new Set<string>();
        const emptyResolved = resolveSinkTable('g7372485-eap-dev-154850-a0', 'gesynclogs', USER_ACTIVITY_TABLE, emptyTables);
        expect(emptyResolved.isWildcard).toBe(false);
        expect(emptyResolved.tableRef).not.toContain('_*');

        // Verify all non-rollup views generate DDL without trailing _* when no fragments exist
        for (const view of Object.values(OPERATIONAL_VIEWS)) {
            const ddl = view.getDdl('g7372485-eap-dev-154850-a0', 'gesynclogs', partitionedTables);
            expect(ddl).not.toContain('discoveryengine_googleapis_com_gemini_enterprise_user_activity_*');
            expect(ddl).not.toContain('discoveryengine_googleapis_com_gen_ai_user_message_*');
            expect(ddl).not.toContain('discoveryengine_googleapis_com_gen_ai_choice_*');
            expect(ddl).not.toContain('discoveryengine_googleapis_com_gen_ai_client_inference_operation_details_*');
            expect(ddl).not.toContain('_TABLE_SUFFIX');
        }

        // 2. Legacy date-sharded sink tables -> uses _* and _TABLE_SUFFIX
        const shardedTables = new Set([`${USER_ACTIVITY_TABLE}_20260801`]);
        const shardedResolved = resolveSinkTable('g7372485-eap-dev-154850-a0', 'gesynclogs', USER_ACTIVITY_TABLE, shardedTables);
        expect(shardedResolved.isWildcard).toBe(true);
        expect(shardedResolved.tableRef).toBe('`g7372485-eap-dev-154850-a0.gesynclogs.discoveryengine_googleapis_com_gemini_enterprise_user_activity_*`');

        const activityView = OPERATIONAL_VIEWS['v_consolidated_user_activity'];
        const shardedActivityDdl = activityView.getDdl('g7372485-eap-dev-154850-a0', 'gesynclogs', shardedTables);
        expect(shardedActivityDdl).toContain('`g7372485-eap-dev-154850-a0.gesynclogs.discoveryengine_googleapis_com_gemini_enterprise_user_activity_*`');

        const shardedMessageTables = new Set(['discoveryengine_googleapis_com_gen_ai_user_message_20260801']);
        const messagesView = OPERATIONAL_VIEWS['v_consolidated_user_messages'];
        const shardedMessagesDdl = messagesView.getDdl('g7372485-eap-dev-154850-a0', 'gesynclogs', shardedMessageTables);
        expect(shardedMessagesDdl).toContain('`g7372485-eap-dev-154850-a0.gesynclogs.discoveryengine_googleapis_com_gen_ai_user_message_*`');
        expect(shardedMessagesDdl).toContain('_TABLE_SUFFIX AS table_date');
    });

    it('falls back to toggling wildcard and empty schema-compatible view DDL when BigQuery reports "does not match any table" or "Not found: Table"', async () => {
        const onRefreshTables = vi.fn().mockResolvedValue(undefined);
        // Simulate first query failing with wildcard error, second query failing with table not found (brand-new sink with 0 logs), third query succeeding with empty view DDL
        (apiService.runBigQueryQuery as any)
            .mockRejectedValueOnce(new Error('g7372485-eap-dev-154850-a0:gesynclogs.discoveryengine_googleapis_com_gen_ai_user_message_* does not match any table.'))
            .mockRejectedValueOnce(new Error('Not found: Table g7372485-eap-dev-154850-a0:gesynclogs.discoveryengine_googleapis_com_gen_ai_user_message was not found'))
            .mockResolvedValue({ kind: 'bigquery#queryResponse', rows: [] });

        render(
            <OperationalAnalyticsDashboard
                projectId="g7372485-eap-dev-154850-a0"
                projectNumber="123456"
                datasetId="gesynclogs"
                tables={[]}
                onRefreshTables={onRefreshTables}
            />
        );

        const addButtons = screen.getAllByRole('button', { name: /Add View to BigQuery/i });
        fireEvent.click(addButtons[0]);

        await waitFor(() => {
            const createViewCalls = (apiService.runBigQueryQuery as any).mock.calls.filter(
                (call: [string, string]) => call[1].includes('CREATE OR REPLACE VIEW')
            );
            expect(createViewCalls.length).toBe(3);
            expect(createViewCalls[2][1]).toContain('FROM (SELECT 1) WHERE FALSE');
            expect(onRefreshTables).toHaveBeenCalled();
            expect(screen.getByText(/Successfully created view/i)).toBeInTheDocument();
        });
    });

    it('displays active query progress banner while BigQuery view queries are running', async () => {
        let resolveQuery: ((val: unknown) => void) | null = null;
        (apiService.runBigQueryQuery as any).mockImplementation(
            () =>
                new Promise((resolve) => {
                    resolveQuery = resolve;
                })
        );

        render(
            <OperationalAnalyticsDashboard
                projectId="test-project"
                projectNumber="123456"
                datasetId="test_dataset"
                tables={mockTables}
            />
        );

        expect(await screen.findByTestId('operational-query-progress-banner')).toBeInTheDocument();
        expect(screen.getByTestId('operational-query-running-badge')).toHaveTextContent(/Running Queries/i);

        // Resolve queries and verify banner disappears
        (apiService.runBigQueryQuery as any).mockResolvedValue({ rows: [] });
        if (resolveQuery) {
            (resolveQuery as (val: unknown) => void)({ rows: [] });
        }

        await waitFor(() => {
            expect(screen.queryByTestId('operational-query-progress-banner')).not.toBeInTheDocument();
        });
    });

    it('validates schemas and views and reports healthy status when all required columns and views pass', async () => {
        (apiService.runBigQueryQuery as any).mockImplementation(async (_proj: string, sql: string) => {
            if (sql.includes('INFORMATION_SCHEMA.COLUMNS')) {
                return {
                    rows: [
                        { f: [{ v: 'discoveryengine_googleapis_com_gemini_enterprise_user_activity_20260801' }, { v: 'timestamp' }, { v: 'TIMESTAMP' }] },
                        { f: [{ v: 'discoveryengine_googleapis_com_gemini_enterprise_user_activity_20260801' }, { v: 'jsonPayload' }, { v: 'RECORD' }] },
                        { f: [{ v: 'discoveryengine_googleapis_com_gemini_enterprise_user_activity_20260801' }, { v: 'trace' }, { v: 'STRING' }] },
                        { f: [{ v: 'discoveryengine_googleapis_com_gemini_enterprise_user_activity_20260801' }, { v: 'insertId' }, { v: 'STRING' }] }
                    ]
                };
            }
            if (sql.includes('INFORMATION_SCHEMA.VIEWS')) {
                return {
                    rows: [
                        {
                            f: [
                                { v: 'v_consolidated_user_activity' },
                                { v: 'SELECT * FROM `test-project.test_dataset.discoveryengine_googleapis_com_gemini_enterprise_user_activity_*`' }
                            ]
                        }
                    ]
                };
            }
            return { rows: [] };
        });

        render(
            <OperationalAnalyticsDashboard
                projectId="test-project"
                projectNumber="123456"
                datasetId="test_dataset"
                tables={mockTables}
            />
        );

        const validateBtn = screen.getByRole('button', { name: /Validate Schemas & Views/i });
        fireEvent.click(validateBtn);

        const report = await screen.findByTestId('schema-validation-report');
        expect(report).toHaveTextContent('All Schemas & Views Healthy');
        expect(report).toHaveTextContent(/Checked 1 base table\(s\) & 1 deployed view\(s\)/i);
    });

    it('detects missing base table columns, stale WHERE FALSE placeholder views, and broken view schemas during validation', async () => {
        (apiService.runBigQueryQuery as any).mockImplementation(async (_proj: string, sql: string) => {
            if (sql.includes('INFORMATION_SCHEMA.COLUMNS')) {
                // Missing jsonPayload and trace columns
                return {
                    rows: [
                        { f: [{ v: 'discoveryengine_googleapis_com_gemini_enterprise_user_activity_20260801' }, { v: 'timestamp' }, { v: 'TIMESTAMP' }] },
                        { f: [{ v: 'discoveryengine_googleapis_com_gemini_enterprise_user_activity_20260801' }, { v: 'insertId' }, { v: 'STRING' }] }
                    ]
                };
            }
            if (sql.includes('INFORMATION_SCHEMA.VIEWS')) {
                return {
                    rows: [
                        {
                            f: [
                                { v: 'v_consolidated_user_activity' },
                                { v: 'SELECT CAST(NULL AS TIMESTAMP) AS event_time FROM (SELECT 1) WHERE FALSE' }
                            ]
                        }
                    ]
                };
            }
            if (sql.includes('LIMIT 0')) {
                return {
                    error: { message: 'Unrecognized name: legacy_field at [1:15]' }
                };
            }
            return { rows: [] };
        });

        render(
            <OperationalAnalyticsDashboard
                projectId="test-project"
                projectNumber="123456"
                datasetId="test_dataset"
                tables={mockTables}
            />
        );

        const validateBtn = screen.getByRole('button', { name: /Validate Schemas & Views/i });
        fireEvent.click(validateBtn);

        const report = await screen.findByTestId('schema-validation-report');
        expect(report).toHaveTextContent('3 Issue(s) Detected');
        expect(report).toHaveTextContent(/missing expected Cloud Logging column\(s\): jsonPayload, trace/i);
        expect(report).toHaveTextContent(/still bound to an empty placeholder stub/i);
        expect(report).toHaveTextContent(/Unrecognized name: legacy_field/i);
        expect(screen.getAllByRole('button', { name: /Repair \/ Upgrade View/i }).length).toBeGreaterThanOrEqual(1);
    });

    it('falls back to projectNumber when projectId is empty so queries still execute', async () => {
        render(
            <OperationalAnalyticsDashboard
                projectId=""
                projectNumber="987654321"
                datasetId="test_dataset"
                tables={mockTables}
            />
        );

        await waitFor(() => {
            expect(apiService.runBigQueryQuery).toHaveBeenCalledWith(
                '987654321',
                expect.stringContaining('`987654321.test_dataset.v_consolidated_user_activity`'),
                true
            );
        });
    });

    it('toggles from Views mode to Main Tables mode and pulls overview metrics directly from raw Cloud Logging sink tables without views installed', async () => {
        sessionStorage.setItem('agentspace-observability-source-mode', 'views');
        const rawSinkTablesOnly = [
            { tableReference: { tableId: 'discoveryengine_googleapis_com_gemini_enterprise_user_activity_20260801' } },
            { tableReference: { tableId: 'discoveryengine_googleapis_com_gen_ai_user_message_20260801' } },
            { tableReference: { tableId: 'discoveryengine_googleapis_com_gen_ai_choice_20260801' } },
            { tableReference: { tableId: 'discoveryengine_googleapis_com_gen_ai_client_inference_operation_details_20260801' } }
        ];

        render(
            <OperationalAnalyticsDashboard
                projectId="test-project"
                projectNumber="123456"
                datasetId="test_dataset"
                tables={rawSinkTablesOnly}
            />
        );

        // Initially in Views mode with zero v_* views installed -> all sections show NOT DEPLOYED (never silent MOCK) and Add View buttons are visible
        expect(screen.queryByText('MOCK')).not.toBeInTheDocument();
        expect(screen.getAllByText('NOT DEPLOYED').length).toBeGreaterThanOrEqual(5);
        expect(screen.getAllByRole('button', { name: /Add View to BigQuery/i }).length).toBeGreaterThanOrEqual(1);
        expect(screen.getByRole('button', { name: /Validate Schemas & Views/i })).toBeInTheDocument();
        expect(apiService.runBigQueryQuery).not.toHaveBeenCalled();

        // Click the toggle switch in the header
        const toggleSwitch = screen.getByTestId('datasource-mode-toggle');
        expect(toggleSwitch).toHaveAttribute('aria-checked', 'false');
        fireEvent.click(toggleSwitch);

        expect(toggleSwitch).toHaveAttribute('aria-checked', 'true');
        expect(sessionStorage.getItem('agentspace-observability-source-mode')).toBe('tables');

        // Verify that Create/Drop/Validate View buttons are hidden in Main Tables mode
        expect(screen.queryByRole('button', { name: /Add View to BigQuery/i })).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /Drop View/i })).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /Validate Schemas & Views/i })).not.toBeInTheDocument();

        // Verify that Live Main Table badges appear and BigQuery queries run directly against the sink tables
        await waitFor(() => {
            const liveTableBadges = screen.getAllByTestId('live-main-table-badge');
            expect(liveTableBadges.length).toBeGreaterThanOrEqual(5);
            expect(apiService.runBigQueryQuery).toHaveBeenCalled();
        });

        const executedQueries = (apiService.runBigQueryQuery as any).mock.calls.map(
            (call: [string, string]) => call[1]
        );
        expect(executedQueries.length).toBeGreaterThanOrEqual(5);
        // None of the queries should execute CREATE VIEW or query uninstalled `v_*` views
        for (const sql of executedQueries) {
            expect(sql).not.toContain('CREATE OR REPLACE VIEW');
            expect(sql).not.toContain('`test-project.test_dataset.v_');
        }
        expect(
            executedQueries.some((sql: string) =>
                sql.includes('`test-project.test_dataset.discoveryengine_googleapis_com_gemini_enterprise_user_activity_*`')
            )
        ).toBe(true);
        expect(
            executedQueries.some((sql: string) =>
                sql.includes('`test-project.test_dataset.discoveryengine_googleapis_com_gen_ai_client_inference_operation_details_*`')
            )
        ).toBe(true);
    });

    it('queries v_user_connector_usage_30d in Main Tables mode by inlining v_user_connector_usage over the base user activity table and renders live rows', async () => {
        const rawSinkTablesOnly = [
            { tableReference: { tableId: 'discoveryengine_googleapis_com_gemini_enterprise_user_activity_20260801' } }
        ];

        (apiService.runBigQueryQuery as any).mockImplementation(async (_proj: string, sql: string) => {
            if (sql.includes('LIMIT 100')) {
                return {
                    schema: {
                        fields: [
                            { name: 'user_email' },
                            { name: 'connector_name' },
                            { name: 'connector_type' },
                            { name: 'usage_count' },
                            { name: 'tools_used' },
                            { name: 'first_used_at' },
                            { name: 'last_used_at' }
                        ]
                    },
                    rows: [
                        {
                            f: [
                                { v: 'alice@example.com' },
                                { v: 'jira_enterprise_prod' },
                                { v: 'Search Data Source' },
                                { v: '42' },
                                { v: 'jira_search_tool' },
                                { v: '2026-08-01T00:00:00Z' },
                                { v: '2026-08-15T12:30:00Z' }
                            ]
                        }
                    ]
                };
            }
            return { rows: [] };
        });

        sessionStorage.setItem('agentspace-observability-source-mode', 'tables');

        render(
            <OperationalAnalyticsDashboard
                projectId="test-project"
                projectNumber="123456"
                datasetId="test_dataset"
                tables={rawSinkTablesOnly}
            />
        );

        const viewSelect = screen.getByRole('combobox', { name: /Select Operational View/i });
        fireEvent.change(viewSelect, { target: { value: 'v_user_connector_usage_30d' } });

        // Wait for live row from the main table query to render in the DataTable
        expect(await screen.findByText('alice@example.com')).toBeInTheDocument();
        expect(screen.getAllByText('jira_enterprise_prod').length).toBeGreaterThanOrEqual(1);

        // Ensure Add View / Drop View buttons are hidden in the individual view detail header as well
        expect(screen.queryByRole('button', { name: /Add View to BigQuery/i })).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /Drop View/i })).not.toBeInTheDocument();

        // Confirm the SQL inlined v_user_connector_usage directly from the base sink table without referencing `v_user_connector_usage` view
        const rowQueryCall = (apiService.runBigQueryQuery as any).mock.calls.find(
            (call: [string, string]) => call[1].includes('LIMIT 100')
        );
        expect(rowQueryCall).toBeDefined();
        expect(rowQueryCall[1]).toContain(
            '`test-project.test_dataset.discoveryengine_googleapis_com_gemini_enterprise_user_activity_*`'
        );
        expect(rowQueryCall[1]).not.toContain('`test-project.test_dataset.v_user_connector_usage`');
        expect(rowQueryCall[1]).not.toContain('`test-project.test_dataset.v_user_connector_usage_30d`');
    });

    it('switches to Main Tables mode when clicking "Query Main Tables Directly" on an uninstalled view banner', async () => {
        sessionStorage.setItem('agentspace-observability-source-mode', 'views');
        const rawSinkTablesOnly = [
            { tableReference: { tableId: 'discoveryengine_googleapis_com_gemini_enterprise_user_activity_20260801' } }
        ];

        render(
            <OperationalAnalyticsDashboard
                projectId="test-project"
                projectNumber="123456"
                datasetId="test_dataset"
                tables={rawSinkTablesOnly}
            />
        );

        const shortcutButtons = screen.getAllByTestId('switch-to-main-tables-btn');
        expect(shortcutButtons.length).toBeGreaterThanOrEqual(1);

        fireEvent.click(shortcutButtons[0]);

        await waitFor(() => {
            expect(sessionStorage.getItem('agentspace-observability-source-mode')).toBe('tables');
            expect(screen.getAllByTestId('live-main-table-badge').length).toBeGreaterThanOrEqual(1);
            expect(apiService.runBigQueryQuery).toHaveBeenCalled();
        });
    });

    it('surfaces QUERY ERROR and error details when a direct main table query fails in BigQuery without swallowing the error or showing view repair buttons', async () => {
        const rawSinkTablesOnly = [
            { tableReference: { tableId: 'discoveryengine_googleapis_com_gemini_enterprise_user_activity_20260801' } }
        ];

        (apiService.runBigQueryQuery as any).mockRejectedValue(
            new Error('Access Denied: Table test-project:test_dataset.discoveryengine_googleapis_com_gemini_enterprise_user_activity_20260801: User does not have bigquery.tables.getData permission.')
        );

        sessionStorage.setItem('agentspace-observability-source-mode', 'tables');

        render(
            <OperationalAnalyticsDashboard
                projectId="test-project"
                projectNumber="123456"
                datasetId="test_dataset"
                tables={rawSinkTablesOnly}
            />
        );

        await waitFor(() => {
            expect(screen.getAllByText('QUERY ERROR').length).toBeGreaterThanOrEqual(1);
            expect(
                screen.getAllByText(/User does not have bigquery\.tables\.getData permission/i).length
            ).toBeGreaterThanOrEqual(1);
        });

        // View repair/recreate buttons and banners should be hidden in Main Tables mode
        expect(screen.queryByRole('button', { name: /Repair All Views/i })).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /Recreate View/i })).not.toBeInTheDocument();
    });

    it('computes step_latency_ms and trace_duration_ms in enrichTelemetryRowsWithLatency for multi-step traces and rejects malformed or negative timestamps', async () => {
        const { enrichTelemetryRowsWithLatency } = await import('../../../hooks/useOperationalDashboardState');

        const rawRows = [
            // Out-of-order steps for trace A (should sort chronologically: 10:00:00 -> 10:00:04 -> 10:00:11)
            {
                trace: 'trace-alpha',
                timestamp: '2026-08-01 10:00:04 UTC',
                agent_name: 'Cosmere',
                input_tokens: 1200,
                output_tokens: 150
            },
            {
                trace: 'trace-alpha',
                timestamp: '2026-08-01 10:00:00 UTC',
                agent_name: 'Cosmere',
                input_tokens: 800,
                output_tokens: 90
            },
            {
                trace: 'trace-alpha',
                timestamp: '2026-08-01 10:00:11 UTC',
                agent_name: 'Cosmere',
                input_tokens: 2100,
                output_tokens: 340
            },
            // Single-step trace B (no multi-step delta -> null latency rather than fake number, even if SQL returned '0')
            {
                trace: 'trace-single',
                timestamp: '2026-08-01 11:00:00 UTC',
                agent_name: 'Support',
                input_tokens: 500,
                output_tokens: 100,
                step_latency_ms: '0',
                trace_duration_ms: '0'
            },
            // Malformed timestamp in trace C (adversarial input)
            {
                trace: 'trace-malformed',
                timestamp: 'NOT_A_VALID_TIMESTAMP',
                agent_name: 'Support',
                input_tokens: 100,
                output_tokens: 20
            },
            // Row that already has BigQuery-computed latency (should preserve server values)
            {
                trace: 'trace-bq',
                timestamp: '2026-08-01 12:00:00 UTC',
                agent_name: 'Entraid',
                step_latency_ms: 1850,
                trace_duration_ms: 4200
            },
            // Multi-step trace where SQL GREATEST(0, ...) returned '0' string (must be overridden by client delta)
            {
                trace: 'trace-zero-override',
                timestamp: '2026-08-01 13:00:00 UTC',
                agent_name: 'Cosmere',
                step_latency_ms: '0',
                trace_duration_ms: '0'
            },
            {
                trace: 'trace-zero-override',
                timestamp: '2026-08-01 13:00:05 UTC',
                agent_name: 'Cosmere',
                step_latency_ms: '0',
                trace_duration_ms: '0'
            },
            // Adversarial negative numeric timestamp (must be rejected as null rather than treated as pre-1970 epoch)
            {
                trace: 'trace-negative-ts',
                timestamp: -500,
                agent_name: 'AdversarialAgent',
                step_latency_ms: '0',
                trace_duration_ms: '0'
            }
        ];

        const enriched = enrichTelemetryRowsWithLatency(rawRows);
        expect(enriched).toHaveLength(9);

        // Row 0 is the 10:00:04 step (step 2 of trace-alpha: 4000ms after 10:00:00, total trace 11000ms)
        expect(enriched[0].step_index).toBe(2);
        expect(enriched[0].is_final_step).toBe(false);
        expect(enriched[0].step_latency_ms).toBe(4000);
        expect(enriched[0].trace_duration_ms).toBe(11000);

        // Row 1 is the 10:00:00 step (step 1 of trace-alpha: initial step has null step_latency_ms, total trace 11000ms)
        expect(enriched[1].step_index).toBe(1);
        expect(enriched[1].is_final_step).toBe(false);
        expect(enriched[1].step_latency_ms).toBeNull();
        expect(enriched[1].trace_duration_ms).toBe(11000);

        // Row 2 is the 10:00:11 step (step 3 of trace-alpha: 7000ms after 10:00:04, total trace 11000ms)
        expect(enriched[2].step_index).toBe(3);
        expect(enriched[2].is_final_step).toBe(true);
        expect(enriched[2].step_latency_ms).toBe(7000);
        expect(enriched[2].trace_duration_ms).toBe(11000);

        // Single-step trace normalizes SQL '0' strings to null step_latency_ms and null trace_duration_ms
        expect(enriched[3].step_latency_ms).toBeNull();
        expect(enriched[3].trace_duration_ms).toBeNull();

        // Malformed timestamp does not throw or produce NaN
        expect(enriched[4].step_latency_ms).toBeNull();
        expect(enriched[4].trace_duration_ms).toBeNull();

        // Server-computed BigQuery values are preserved
        expect(enriched[5].step_latency_ms).toBe(1850);
        expect(enriched[5].trace_duration_ms).toBe(4200);

        // '0' string values from SQL GREATEST(0, ...) are overridden by positive computed latencies
        expect(enriched[6].step_latency_ms).toBeNull();
        expect(enriched[6].trace_duration_ms).toBe(5000);
        expect(enriched[7].step_latency_ms).toBe(5000);
        expect(enriched[7].trace_duration_ms).toBe(5000);

        // Negative numeric timestamp is rejected and SQL '0' is normalized to null
        expect(enriched[8].step_latency_ms).toBeNull();
        expect(enriched[8].trace_duration_ms).toBeNull();
    });

    it('renders Trace Latency (P50 / P95) KPI and Inference & Tool-Loop Latency chart in v_gemini_genai_telemetry', async () => {
        const { OPERATIONAL_VIEWS } = await import('./analyticsData');
        const telemetryView = OPERATIONAL_VIEWS['v_gemini_genai_telemetry'];

        const ddlAllLogs = telemetryView.getDdl('test-project', 'test_dataset', new Set(['_AllLogs']));
        expect(ddlAllLogs).toContain('step_latency_ms');
        expect(ddlAllLogs).toContain('trace_duration_ms');
        expect(ddlAllLogs).toContain('TIMESTAMP_DIFF');

        const ddlSinkTables = telemetryView.getDdl(
            'test-project',
            'test_dataset',
            new Set(['discoveryengine_googleapis_com_gen_ai_client_inference_operation_details'])
        );
        expect(ddlSinkTables).toContain('step_latency_ms');
        expect(ddlSinkTables).toContain('trace_duration_ms');

        render(
            <OperationalAnalyticsDashboard
                projectId="test-project"
                projectNumber="123456"
                datasetId="test_dataset"
                tables={mockTables}
            />
        );

        const viewSelect = screen.getByRole('combobox', { name: /Select Operational View/i });
        fireEvent.change(viewSelect, { target: { value: 'v_gemini_genai_telemetry' } });

        expect(screen.getByText('Trace Latency (P50 / P95)')).toBeInTheDocument();
        expect(screen.getByText('Inference & Tool-Loop Latency by Agent (ms)')).toBeInTheDocument();
        expect(screen.getByText('Step Latency (ms)')).toBeInTheDocument();
        expect(screen.getByText('Trace Duration (ms)')).toBeInTheDocument();

        await waitFor(() => {
            expect(apiService.runBigQueryQuery).toHaveBeenCalled();
        });
    });

    it('renders live zero KPIs (never hardcoded mock numbers) in TelemetryAndConnectorPanels when isSimulated is false and data is empty, and labels stubViews as Simulated Data', async () => {
        const { TelemetryAndConnectorPanels } = await import('./view-panels/TelemetryAndConnectorPanels');
        const { IndividualViewDetail } = await import('./IndividualViewDetail');

        const { unmount } = render(
            <TelemetryAndConnectorPanels
                viewId="v_gemini_genai_telemetry"
                data={[]}
                isSimulated={false}
            />
        );

        // Must never display hardcoded simulated KPI numbers when isSimulated is false
        expect(screen.queryByText('2,578')).not.toBeInTheDocument();
        expect(screen.queryByText('35.7M')).not.toBeInTheDocument();
        expect(screen.queryByText('4.5s / 11.0s')).not.toBeInTheDocument();
        expect(screen.queryByText('STOP (100%)')).not.toBeInTheDocument();
        expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(2);
        unmount();

        // Verify IndividualViewDetail treats a view in stubViews as simulated (R2-3)
        render(
            <IndividualViewDetail
                viewId="v_gemini_genai_telemetry"
                data={[]}
                projectId="test-project"
                datasetId="test_dataset"
                dataSourceMode="views"
                availableMainTables={new Set()}
                installedViews={new Set(['v_gemini_genai_telemetry'])}
                installedViewsMap={new Map([['v_gemini_genai_telemetry', 'v_gemini_genai_telemetry']])}
                operatingViewId={null}
                brokenViews={new Map()}
                stubViews={new Set(['v_gemini_genai_telemetry'])}
                tableNames={new Set()}
                onBackToOverview={vi.fn()}
                onCreateView={vi.fn()}
                onDropView={vi.fn()}
                onSwitchToMainTables={vi.fn()}
                onRowClick={vi.fn()}
            />
        );

        expect(screen.getByText('Simulated Data')).toBeInTheDocument();
        expect(screen.queryByText('Live BigQuery')).not.toBeInTheDocument();
    });

    it('estimates P50 and P95 percentiles from Cloud Monitoring distributions and handles malformed bucket inputs safely', async () => {
        const { estimateDistributionPercentile } = await import('../../assistants/AgentEngineMetricsViewer');

        // 1. Explicit buckets: bounds [100, 500, 1000, 2000], counts [0, 50, 40, 10, 0] (total = 100)
        // P50 (target=50) lands at top of bucket 1 ([100, 500]) -> 500ms
        // P95 (target=95) lands halfway through bucket 3 ([1000, 2000]) -> 1500ms
        const explicitDist = {
            count: '100',
            mean: 620,
            bucketOptions: {
                explicitBuckets: { bounds: [100, 500, 1000, 2000] }
            },
            bucketCounts: ['0', '50', '40', '10', '0']
        };
        expect(estimateDistributionPercentile(explicitDist, 0.5)).toBe(500);
        expect(estimateDistributionPercentile(explicitDist, 0.95)).toBe(1500);

        // 2. Linear buckets: offset=100, width=200, numFiniteBuckets=3 -> bounds [100, 300, 500, 700]
        const linearDist = {
            count: '10',
            mean: 350,
            bucketOptions: {
                linearBuckets: { numFiniteBuckets: 3, width: 200, offset: 100 }
            },
            bucketCounts: ['0', '5', '5', '0', '0']
        };
        expect(estimateDistributionPercentile(linearDist, 0.5)).toBe(300);
        expect(estimateDistributionPercentile(linearDist, 0.9)).toBe(460);

        // 3. Adversarial / empty inputs
        expect(estimateDistributionPercentile(undefined, 0.95)).toBeNull();
        expect(estimateDistributionPercentile({ count: '0', bucketCounts: [] }, 0.5)).toBeNull();
        expect(
            estimateDistributionPercentile(
                { count: '0', bucketOptions: { explicitBuckets: { bounds: [100, 200] } }, bucketCounts: ['0', '0', '0'] },
                0.95
            )
        ).toBeNull();
    });

    it('renders explicit BigQuery error banner in Main Tables mode and suppresses FALLBACK_SNAPSHOT rows in detail view until opt-in sample preview is clicked', async () => {
        const rawSinkTablesOnly = [
            { tableReference: { tableId: 'discoveryengine_googleapis_com_gen_ai_client_inference_operation_details_20260801' } }
        ];

        (apiService.runBigQueryQuery as any).mockRejectedValue(
            new Error('403 Access Denied: bigquery.jobs.create denied on test-project')
        );

        sessionStorage.setItem('agentspace-observability-source-mode', 'tables');

        render(
            <OperationalAnalyticsDashboard
                projectId="test-project"
                projectNumber="123456"
                datasetId="test_dataset"
                tables={rawSinkTablesOnly}
            />
        );

        const errorBanner = await screen.findByTestId('operational-query-error-banner');
        expect(errorBanner).toHaveTextContent(/BigQuery Main Table/i);
        expect(errorBanner).toHaveTextContent(/403 Access Denied: bigquery\.jobs\.create denied/i);
        expect(screen.queryByRole('button', { name: /Repair All Views/i })).not.toBeInTheDocument();

        // Navigate to GenAI Telemetry detail view -> must NOT silently render simulated rows on 403
        const viewSelect = screen.getByRole('combobox', { name: /Select Operational View/i });
        fireEvent.change(viewSelect, { target: { value: 'v_gemini_genai_telemetry' } });

        await waitFor(() => {
            expect(screen.queryByText(/What is Mr\. Whiskers Stage Name\?/i)).not.toBeInTheDocument();
        });

        // Clicking explicit opt-in sample preview reveals sample rows
        fireEvent.click(screen.getByTestId('toggle-sample-preview-btn'));
        expect((await screen.findAllByText(/What is Mr\. Whiskers Stage Name\?/i)).length).toBeGreaterThan(0);
    });

    it('renders red ERROR badges (never MOCK) on broken OverviewKpiCards and EMPTY STUB (never Live View) on stub views', async () => {
        const { OverviewKpiCards } = await import('./OverviewKpiCards');
        const { ViewControlHeader } = await import('./ViewControlHeader');

        const { unmount } = render(
            <OverviewKpiCards
                isUserActivityLive={false}
                isUserActivityBroken={true}
                totalInteractions={0}
                isGenAiTelemetryLive={false}
                isGenAiTelemetryBroken={true}
                totalTelemetry={0}
                tokensTrackedStr="Error"
                isConnectorUsageLive={false}
                isConnectorUsageBroken={false}
                activeConnectorsCount={0}
                showSamplePreview={false}
            />
        );

        expect(screen.getAllByText('ERROR')).toHaveLength(3);
        expect(screen.getAllByText('NOT DEPLOYED')).toHaveLength(1);
        expect(screen.queryByText('MOCK')).not.toBeInTheDocument();
        unmount();

        render(
            <ViewControlHeader
                title="User Activity"
                viewName="v_consolidated_user_activity"
                datasetId="ds"
                isInstalled={true}
                isStub={true}
                onCreate={vi.fn()}
                onDrop={vi.fn()}
                ddlQuery="CREATE VIEW..."
            />
        );

        expect(screen.getByTestId('empty-stub-badge')).toHaveTextContent('EMPTY STUB');
        expect(screen.queryByText('Live View')).not.toBeInTheDocument();
    });

    it('eliminates all hardcoded fake KPIs in ActivityAndMessagePanels and ChoicesAndFeedbackPanels on empty live views and normalizes lowercase OTel finish reasons', async () => {
        const { ActivityAndMessagePanels } = await import('./view-panels/ActivityAndMessagePanels');
        const { ChoicesAndFeedbackPanels } = await import('./view-panels/ChoicesAndFeedbackPanels');

        for (const viewId of [
            'v_consolidated_user_activity',
            'v_consolidated_user_messages',
            'v_gemini_assist_activity',
            'v_gemini_search_activity',
        ]) {
            const { unmount } = render(
                <ActivityAndMessagePanels viewId={viewId} data={[]} isSimulated={false} />
            );
            expect(screen.queryByText('2,089')).not.toBeInTheDocument();
            expect(screen.queryByText('2,012')).not.toBeInTheDocument();
            expect(screen.queryByText('entraid-test')).not.toBeInTheDocument();
            expect(screen.queryByText('8,197+')).not.toBeInTheDocument();
            expect(screen.queryByText('40')).not.toBeInTheDocument();
            expect(screen.queryByText('885+')).not.toBeInTheDocument();
            expect(screen.queryByText('277+')).not.toBeInTheDocument();
            expect(screen.queryByText('Cosmere')).not.toBeInTheDocument();
            unmount();
        }

        for (const viewId of [
            'v_consolidated_ai_choices',
            'v_admin_feedback_review',
            'v_agent_feedback',
            'v_agent_feedback_detailed',
        ]) {
            const { unmount } = render(
                <ChoicesAndFeedbackPanels viewId={viewId} data={[]} isSimulated={false} />
            );
            expect(screen.queryByText('4,536')).not.toBeInTheDocument();
            expect(screen.queryByText('4,501')).not.toBeInTheDocument();
            expect(screen.queryByText('100% Ready')).not.toBeInTheDocument();
            expect(screen.queryByText('Enterprise Data')).not.toBeInTheDocument();
            expect(screen.queryByText('CANVAS_NOT_GENERATED')).not.toBeInTheDocument();
            unmount();
        }

        // Verify lowercase OTel finish_reason normalization & null non-coercion
        const { unmount: unmountChoices } = render(
            <ChoicesAndFeedbackPanels
                viewId="v_consolidated_ai_choices"
                data={[
                    { finish_reason: 'stop' },
                    { finish_reason: 'max_tokens' },
                    { finish_reason: 'error' },
                    { finish_reason: null },
                ]}
                isSimulated={false}
            />
        );
        expect(screen.getByText('4')).toBeInTheDocument(); // Total Choices
        expect(screen.getAllByText('1').length).toBeGreaterThanOrEqual(3); // 1 STOP (not 2!), 1 MAX_TOKENS, 1 ERROR
        unmountChoices();

        // Verify JSON-array feedback_reasons parsing
        render(
            <ChoicesAndFeedbackPanels
                viewId="v_admin_feedback_review"
                data={[
                    {
                        agent_name: 'Billing Agent',
                        feedback_type: 'DISLIKE',
                        feedback_reasons: '["CANVAS_NOT_GENERATED", "INACCURATE"]',
                    },
                ]}
                isSimulated={false}
            />
        );
        expect(screen.getByText('CANVAS_NOT_GENERATED')).toBeInTheDocument();
        expect(screen.getByText('INACCURATE')).toBeInTheDocument();
        expect(screen.getByText('Billing Agent')).toBeInTheDocument();
    });

    it('uses nearest-rank percentile math in computePercentile and scrubs leaked project number 180054373655 from fallback fixtures', async () => {
        const { computePercentile, formatTokenCount } = await import('./view-panels/TelemetryAndConnectorPanels');
        const { activityFallbacks } = await import('./fallbacks/activityFallbacks');
        const { feedbackFallbacks } = await import('./fallbacks/feedbackFallbacks');
        const { FALLBACK_SNAPSHOT } = await import('./fallbacks/fallbackSnapshot');

        const hundred = Array.from({ length: 100 }, (_, i) => i + 1);
        expect(computePercentile(hundred, 50)).toBe(50);
        expect(computePercentile(hundred, 95)).toBe(95);
        expect(computePercentile([100, 500], 50)).toBe(100);
        expect(computePercentile([100, 500], 95)).toBe(500);
        expect(computePercentile([], 95)).toBe(0);

        expect(formatTokenCount(500)).toBe('500');
        expect(formatTokenCount(12_500)).toBe('12.5K');
        expect(formatTokenCount(2_400_000)).toBe('2.4M');

        // Verify leaked project number (plain or base64) is scrubbed from activityFallbacks
        const serializedActivity = JSON.stringify(activityFallbacks);
        expect(serializedActivity).not.toContain('180054373655');
        expect(serializedActivity).not.toContain('MTgwMDU0MzczNjU1');
        expect(serializedActivity).not.toContain('xODAwNTQzNzM2NTU');
        expect(serializedActivity).not.toContain('E4MDA1NDM3MzY1NS');
        expect(activityFallbacks.v_gemini_genai_telemetry[0]).toHaveProperty('user_email');
        expect(activityFallbacks.v_gemini_genai_telemetry[0]).not.toHaveProperty('user_id');

        // Verify feedback fallback schema alignment & unused connectorUsageAll removal
        expect(feedbackFallbacks.v_consolidated_ai_choices[0]).toHaveProperty('role');
        expect(feedbackFallbacks.v_consolidated_user_messages[0]).toHaveProperty('role');
        expect(feedbackFallbacks.v_consolidated_user_messages[0]).toHaveProperty('parts_count');
        expect(FALLBACK_SNAPSHOT).not.toHaveProperty('connectorUsageAll');
    });

    it('auto-defaults fresh projects with raw sink tables and zero installed views to Main Tables mode', async () => {
        const rawSinkTablesOnly = [
            { tableReference: { tableId: 'discoveryengine_googleapis_com_gemini_enterprise_user_activity_20261201' } }
        ];

        render(
            <OperationalAnalyticsDashboard
                projectId="test-project"
                projectNumber="123456"
                datasetId="test_dataset"
                tables={rawSinkTablesOnly}
            />
        );

        await waitFor(() => {
            expect(screen.getByTestId('datasource-mode-toggle')).toHaveAttribute('aria-checked', 'true');
            expect(screen.getAllByTestId('live-main-table-badge').length).toBeGreaterThanOrEqual(1);
            expect(apiService.runBigQueryQuery).toHaveBeenCalled();
        });
    });

    it('records a view in brokenViews instead of silently marking it dropped when an underlying sink table returns Not found', async () => {
        sessionStorage.setItem('agentspace-observability-source-mode', 'views');
        (apiService.runBigQueryQuery as any).mockRejectedValue(
            new Error('Not found: Table test-project:test_dataset.discoveryengine_googleapis_com_gemini_enterprise_user_activity_20260101 was not found in location US')
        );

        render(
            <OperationalAnalyticsDashboard
                projectId="test-project"
                projectNumber="123456"
                datasetId="test_dataset"
                tables={[{ tableReference: { tableId: 'v_consolidated_user_activity' } }]}
            />
        );

        await waitFor(() => {
            expect(screen.getAllByText('VIEW ERROR').length).toBeGreaterThanOrEqual(1);
        });
    });

    it('normalizes FQN gRPC method names, strips <elided> principals with userPseudoId fallback, and extracts model/cache/reasoning tokens in view DDLs', async () => {
        const { OPERATIONAL_VIEWS } = await import('./analyticsData');
        const allLogs = new Set(['_AllLogs']);
        const activityDdl = OPERATIONAL_VIEWS.v_consolidated_user_activity.getDdl('proj', 'ds', allLogs);
        expect(activityDdl).toContain("REGEXP_EXTRACT(");
        expect(activityDdl).toContain("'<elided>'");
        expect(activityDdl).toContain('userPseudoId');
        expect(activityDdl).toContain('coreAssistant');

        const messagesDdl = OPERATIONAL_VIEWS.v_consolidated_user_messages.getDdl('proj', 'ds', allLogs);
        expect(messagesDdl).toContain("log_name LIKE '%gen_ai.user.message%'");

        const telemetryDdl = OPERATIONAL_VIEWS.v_gemini_genai_telemetry.getDdl('proj', 'ds', allLogs);
        expect(telemetryDdl).toContain('cached_input_tokens');
        expect(telemetryDdl).toContain('reasoning_tokens');
        expect(telemetryDdl).toContain('model_name');
    });
});


