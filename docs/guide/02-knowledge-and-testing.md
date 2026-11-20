# Chapter 2 — Knowledge, Resources, and Testing

**Who this chapter is for** — Administrators who need to get content *into* Gemini Enterprise, keep an eye on quota limits and real Cloud Billing spend, configure or audit engines and branded vanity URLs, benchmark `:streamAssist` latency, and map project topology end to end.

**What you'll be able to do**

- Create a Discovery Engine **data store**, manage Data Store IAM permissions, upload/import documents through GCS, and run raw search queries (Default or WIF) without leaving the app.
- Provision a custom **BYO-MCP connector**, inspect GCS dead-letter queues, deploy Cloud Monitoring sync/quota alerts, and diagnose third-party connector sync or OAuth failures using the 159-connector validation catalog.
- Model pooled daily quotas across **8 Gemini Enterprise editions**, simulate GA single-user quota caps, and query actual month-to-date net Cloud Billing spend (`cost + credits`) in BigQuery with a zero-cost dry-run and 5 GiB safety guardrail.
- Configure engines, assistants, Model Armor safety templates, Banned Phrases, SDP policies, Agent telemetry enforcement, 5-pillar configuration audits, and public/private **Domains & Vanity URLs** (with declarative `main.tf` Terraform export).
- Benchmark live `:streamAssist` latency waterfalls (`TTFB`, `TTFT`, `TTFA`, total), run controlled **Before vs. After Skill A/B** comparisons, and inspect multi-store/BYOMCP fan-out bottlenecks.
- Scan your project and explore an interactive dependency graph (plus WCAG accessible matrix table) across projects, engines, assistants, agents, agent runtimes, data stores, authorizations, and Cloud Run services.

**Before you start**

| Requirement | Why | Where it bites if missing |
|---|---|---|
| Project **ID** *and* **Number** configured in top bar | Almost every Discovery Engine, Cloud Monitoring, and Cloud Build call needs the project context and `X-Goog-User-Project` header | Global workspace `ScopeBar` selectors and `PageHeader` Console deep links cannot target your project |
| `discoveryengine.googleapis.com` enabled | Data stores, collections, connectors, engines, assistants, agents, `:streamAssist` | List and mutation calls return 403 |
| `roles/discoveryengine.admin` (or editor) | Create / edit / delete data stores, patch engines/assistants, deploy Skills, patch BYO-MCP connectors | Mutations return 403 PERMISSION_DENIED |
| `roles/discoveryengine.viewer` **and** `roles/resourcemanager.organizationViewer` | Probing project-level DataStore Access Control (`dataStoreAccessControlEnabled`) | **Connected DataStores** tab remains visible, but an amber diagnostic warning banner appears because ACL support could not be verified (`services/api/dataStores.ts`, `pages/AssistantPage.tsx`) |
| `monitoring.timeSeries.list` & `serviceconsumermanagement.quota.get` | Live pooled quota usage cards and Cloud Monitoring alert policies | Quota cards show **Unavailable** with `Requires monitoring.timeSeries.list & serviceconsumermanagement.quota.get` |
| `bigquery.jobs.create` & read access on billing export table | **FinOps Cloud Billing (BigQuery)** dry-run estimates and MTD net spend queries | `FinOps` tab queries fail permission checks |
| `roles/storage.objectAdmin` on a staging bucket + bucket CORS rule | Browser-side uploads before import; inspecting GCS dead-letter prefixes | Upload dies with a CORS error until you apply the printed `gcloud` fix; Dead-Letter Inspector cannot read `gs://...` objects |
| `logging.logEntries.list` | Connector diagnostics pulls recent Cloud Logging error entries | Diagnostics records a warning: `Could not fetch Cloud Logging entries.` |
| `roles/compute.loadBalancerAdmin`, `roles/compute.networkAdmin`, `roles/dns.admin` (on Cloud Build / Compute SA) | Deploying HTTP `302` branded redirect load balancers and Private PSC DNS zones via **Domains & Vanity URLs** | Banner warns **Cloud Build Service Account IAM Roles Needed**; click **Grant Cloud Build IAM Roles** |
| `roles/run.viewer` | Discovering Cloud Run services in the Architecture scan | Scan logs `NOTE: Could not scan Cloud Run in <loc>: <msg>` and omits Cloud Run nodes |

---

## At a glance

These five modules cover content ingestion, FinOps & quota capacity, conversational app configuration, live latency benchmarking, and topology mapping across four sidebar groups (`components/Sidebar.tsx`):

| Tab | Sidebar Group | Route | One-line job |
|---|---|---|---|
| **Connectors & Data Stores** | Knowledge & Integrations | `#/datastores` (`?tab=datastores\|connectors`) | Index documents, inspect data stores, provision/diagnose connectors and BYO-MCP servers |
| **Quota & Cost Estimator** | Operations & FinOps | `#/quota` (`?tab=quota\|finops`) | Simulate pooled/single-user quotas across 8 editions and query MTD BigQuery Cloud Billing net spend |
| **Engines & Assistants** | Apps & Agents | `#/assistant` | Configure engines/assistants, run 5-pillar evaluations, deploy Skills & Vanity URLs, test in Playground |
| **Architecture** | Apps & Agents | `#/architecture` | Scan regional/global GCP resources to map topology, edge lineage, and orphaned references |
| **Latency Testing Lab** | Build & Evaluation | `#/latency-lab` (`?tab=benchmark\|skill-ab\|fan-out`) | Benchmark live `:streamAssist` waterfalls, run Before/After Skill A/B labs, and inspect fan-out |

### How an answer actually gets made

This is the path your content takes, end to end. Every arrow below corresponds to a real call in the codebase.

```mermaid
flowchart TD
  src["Source content (GCS bucket, Jira, SharePoint, BYO-MCP server...)"]
  imp["Import / sync (documents:import or DataConnector sync)"]
  ds["Data Store (indexed documents) / BYO-MCP Connector (tools/list)"]
  eng["Engine / App (engine.dataStoreIds + attached connectors)"]
  asst["Assistant (default_assistant) + Organizational Routing Skills"]
  tools["toolsSpec: vertexAiSearchSpec.dataStoreSpecs (optional store scoping)"]
  sa["streamAssist (v1alpha, streaming chunks)"]
  ans["Answer bubble + LLM Reasoning panel"]
  cite["Citations (textGroundingMetadata.references)"]
  det["Response Details & :streamAssist Trace / Latency Lab Waterfall"]

  src --> imp --> ds
  ds --> eng
  eng --> asst
  asst --> sa
  tools --> sa
  ds -. "Playground Filters or Latency Lab Advanced Scope" .-> tools
  sa --> ans
  sa --> cite
  sa --> det
```

**Reading it in plain English:** content is imported into a **data store** (or exposed live via a **BYO-MCP** or federated connector); data stores and connectors are attached to an **engine**; an engine exposes an **assistant** whose planner matches user prompts against **Skills**, **DataStores**, and connector **instructions**; when you ask a question, `:streamAssist` streams intermediate planner thought chunks (`TTFT`) followed by grounded answer chunks (`TTFA`), citations (`textGroundingMetadata.references`), and structured tool calls.

> [!NOTE]
> `components/layout/AppRoutes.tsx` redirects legacy routes (`#/mcp-servers`, `#/a2a-tester`, `/cloud-run-agents`, and `/dialogflow-agents`) to `/runtimes` (`Agent Runtimes`). There is no standalone `McpServersPage` or separate sidebar-hidden MCP discovery page.

---

## Connectors & Data Stores

Route: `#/datastores` (the alias `#/connectors` lands here and can be deep-linked directly with `?tab=connectors`). Sidebar group: **Knowledge & Integrations**, with expandable sub-links **Data Stores** (`?tab=datastores`) and **Enterprise Connectors** (`?tab=connectors`). Source: `pages/DataStoresPage.tsx` and `pages/ConnectorsPage.tsx`.

### What it's for

A **data store** is a labelled container of indexed content. Content must live in a data store (or a federated/MCP connector) attached to an engine before Gemini Enterprise can ground answers on it.

This module has two sub-tabs:
- **Data Stores (`?tab=datastores`)**: manages unstructured Discovery Engine data stores, GCS-staged document imports, Data Store IAM permissions, and direct `:search` testing.
- **Enterprise Connectors (`?tab=connectors`)**: manages third-party and custom **collections** (`DataConnector` resources), **BYO-MCP** (`custom_mcp`) creation and configuration, diagnostics, SLA monitoring, GCS dead-letter inspection, and Cloud Monitoring alerts.

### The screen, explained

At the top sits a shared `PageHeader` (`pages/DataStoresPage.tsx`) with the Cloud Console button (`console.cloud.google.com/gen-app-builder/data-stores?project=<projectNumber>`), a **Refresh** action, and `<Tabs>` syncing `?tab=datastores` or `?tab=connectors`. Below the tabs sits a unified `ScopeBar` (`components/layout/ScopeBar.tsx`):

| Control | Behaviour |
|---|---|
| **Global Project Context** (top bar) | Project ID and Project Number come from the top-bar workspace selector; there is no per-page project input box or placeholder |
| **Location** | `global`, `us`, or `eu`. Selecting a location syncs `WorkspaceScopeContext` and re-queries collections and data stores |
| **Collection ID** | Dropdown when multiple collections exist (or read-only when only `default_collection` is present) |

> [!NOTE]
> If custom collections cannot be listed (for example due to missing permissions), `pages/DataStoresPage.tsx` no longer fails silently: it renders an amber dismissible banner reading **`Collection Discovery Notice: Could not list custom collections (<msg>). Defaulting to default_collection.`**

**The Data Stores list** (`components/datastores/DataStoreList.tsx`) provides:
- Client-side **search filter** (`Filter data stores...`) with a live `N / M` match count badge.
- Primary blue **Create New** button and red **Delete Selected** button (with `N selected` count).
- Table columns: Checkbox, **Display Name**, **Data Store ID**, **Solution Types**, and **Actions** (**View**, **Edit**, **IAM** in amber, **Delete**).
- Empty state: `No data stores found for the provided configuration.`
- **Fixed pagination indicator**: renders `Page {currentPage}` starting cleanly at `Page 1` (1-indexed via `currentPageIndex = 1` in `pages/DataStoresPage.tsx`).

![Connectors & Data Stores — The Data Stores sub-tab showing the Location and Collection ScopeBar, search filter, IAM and CRUD controls, and indexed data store table.](../assets/14-data-stores.png)

### How to: create a data store

1. Confirm **Location** and **Collection ID** in the `ScopeBar` — a data store cannot be moved between locations or collections later.
2. Click **Create New** (`components/datastores/CreateDataStoreModal.tsx`).
3. Enter a **Display Name** (editable later).
4. Enter a **Data Store ID** (lowercase letters, digits, hyphens; max 63 characters; hint: *"A unique ID for the data store. Must use lowercase, numbers, and hyphens."* — **permanent**).
5. Choose a **Default Parser**:
   - `Digital Parser - Default for all file types unless overridden.`
   - `Layout Parser - Recommended for HTML, PDF, or DOCX files for RAG.`
   - `OCR Parser - For scanned PDFs or PDFs with text inside images.`
6. Optionally set **Parser Overrides** per file type (`pdf`, `docx`, `xlsx`, `pptx`, `html`, each defaulting to `Use Default ({defaultParser})`).
7. Click Create. You see `Submitting data store creation request...` followed by `Provisioning Data Store in Google Cloud... (this may take 2-4 minutes)`.

**Expected result:** the UI polls the LRO every 5 seconds for up to 60 attempts (5 minutes), then refreshes the table. If polling hits 5 minutes it reports `Data Store creation is taking longer than expected. It is still provisioning in Google Cloud: <operation>`.

> [!IMPORTANT]
> **This modal only creates generic unstructured search data stores.** `components/datastores/CreateDataStoreModal.tsx` sends `industryVertical: 'GENERIC'`, `solutionTypes: ["SOLUTION_TYPE_SEARCH"]`, and `contentConfig: "CONTENT_REQUIRED"`. BigQuery, website/sitemap, structured, media, healthcare, or third-party connector stores must be created in Google Cloud Console (or via **+ Create BYO MCP Connector** on the Enterprise Connectors tab), though existing stores of any type can be viewed, queried, and deleted here.

<details>
<summary>Under the hood — createDataStore API request</summary>

```http
POST https://discoveryengine.googleapis.com/v1beta/projects/{project}/locations/{location}/collections/{collection}/dataStores?dataStoreId={dataStoreId}
```

```json
{
  "displayName": "My Docs",
  "industryVertical": "GENERIC",
  "solutionTypes": ["SOLUTION_TYPE_SEARCH"],
  "contentConfig": "CONTENT_REQUIRED",
  "documentProcessingConfig": { "defaultParsingConfig": { "digitalParsingConfig": {} } }
}
```

Source: `createDataStore` in `services/api/dataStores.ts`. Returns a long-running operation polled by the modal.
</details>

### How to: import documents and manage Data Store IAM

Click **View** on any row to open `components/datastores/DataStoreDetails.tsx`. The header shows metadata (**Full Resource Name**, **Data Store ID**, **Industry Vertical**, **Solution Types**, **Content Config**) and four action buttons:
- **Query Data Store** (teal) — opens raw `:search` modal.
- **Edit** (indigo) — opens `components/datastores/EditDataStoreModal.tsx` (Display Name only).
- **IAM Permissions** (amber) — opens `components/assistants/SetDataStoreIamPolicyModal.tsx` (also accessible directly from the amber **IAM** button on each table row) to inspect or update Data Store IAM bindings (`getDataStoreIamPolicy` / `setDataStoreIamPolicy`).
- **Delete Data Store** (red) — deletes the store after typed/explicit confirmation (`This action cannot be undone and will delete all documents within the store(s).`).

To import documents:
1. **Step 1: Select GCS Bucket for Staging** — pick a Cloud Storage bucket and click **Load**.
2. **Step 2: Select or Upload Document**:
   - **Select Existing File** — optionally filter by folder prefix (`Folder path (optional, e.g., my-docs/)`) and click **Load Files**.
   - **Upload New File** — choose `.pdf`, `.txt`, `.html`, `.htm`, `.md`, `.markdown`, `.csv`, `.json`, `.xlsx`, `.docx`, or `.pptx`.
3. Click **Import Selected File** or **Upload & Import New File**.
4. Watch the **Import Log**. It polls every 5 seconds up to 60 attempts (`Polling operation status... (n/60)`). When the LRO finishes, the detail view parses partial import counters (`failureCount`, `successCount`, and up to 3 `errorSamples`) rather than assuming silent success. Documents list 100 per page with **Load More Documents**.

> [!CAUTION]
> **Browser uploads to GCS require a CORS rule permitting `OPTIONS` and `Authorization`.** If CORS blocks the upload, `components/datastores/DataStoreDetails.tsx` logs `❌ GCS Upload blocked by browser CORS policy.`, prints the exact `gcloud` fix, and throws `GCS upload failed due to bucket CORS policy on gs://<bucket>. See instructions above.`:
> ```bash
> echo '[{"origin":["*"],"method":["GET","PUT","POST","OPTIONS"],"responseHeader":["Content-Type","Authorization"],"maxAgeSeconds":3600}]' > cors.json
> gcloud storage buckets update gs://<bucket> --cors-file=cors.json
> ```
> Replace `"origin":["*"]` with your exact console origin before applying this to buckets containing sensitive data.

<details>
<summary>Under the hood — documents:import call</summary>

```http
POST .../dataStores/{dataStoreId}/branches/default_branch/documents:import
```

```json
{
  "reconciliationMode": "INCREMENTAL",
  "gcsSource": { "inputUris": ["gs://bucket/path/file.pdf"], "dataSchema": "content" }
}
```

Source: `importDocuments` in `services/api/dataStores.ts`. Documents are listed via `GET .../branches/default_branch/documents?pageSize=100`.
</details>

### How to: query a data store directly

Click **Query Data Store** (`components/datastores/query/DataStoreQueryModal.tsx`) to run raw retrieval (`POST .../servingConfigs/default_serving_config:search`, bypassing any engine or LLM synthesis). You can configure **Results per query**, switch auth between **Default** and **WIF** (Workforce Identity Federation token testing for document ACL verification), and click the code icon (`View exportable code snippets`) backed by `components/datastores/query/QueryCodeGenerator.tsx`.

### The Enterprise Connectors sub-tab

Source: `pages/ConnectorsPage.tsx`, `hooks/useConnectorsPage.ts`, `components/connectors/ConnectorConfigHeader.tsx`, and `components/connectors/ConnectorCollectionTable.tsx`.

**Header & Action Toolbar:**
- `ConnectorConfigHeader.tsx`: **Location** (`global`, `us`, `eu`), **Log Scan Duration (Hours)** (default `2`, minimum `1`), **Scan Collections** (blue), and **Run Bulk Diagnosis** (emerald).
- Action Toolbar (`pages/ConnectorsPage.tsx`):
  - **`+ Create BYO MCP Connector`** — launches the 3-step `CreateByoMcpModal` wizard.
  - **`GCS Dead-Letter Inspector`** — launches `DeadLetterInspectorModal` to inspect Cloud Storage import error files.
  - **`Cloud Monitoring Alerts`** — launches `ConnectorAlertPolicyModal` to deploy `connector_sync_failure` and `daily_quota_threshold` policies.
- Table Header & Filter Controls (`ConnectorCollectionTable.tsx`):
  - `Collections (N)` with **`Clone [Experimental]`** toggle (enabled by default), live search filter (`Search collections or apps...`), and status filter (`All Statuses`, `PASS`, `FAIL`, `SLA Stale`, `N/A`, `Not Checked`).
  - Columns: **Display Name** (inline editable via pencil icon), **Collection ID**, **Status** (plus `SLA Stale` indicator badge when applicable), **Associated App**, and **Action**.
  - Per-row buttons: **Run Diagnostics**, **Details** (`Opening...`), and **`RowActionMenu`** (`More actions for <name>`) containing:
    - **Dead-Letter** (shows a `GCS` badge when diagnostics detected an import error prefix)
    - **Alert** (opens `ConnectorAlertPolicyModal` pre-targeted to that connector)
    - **Clone** (`Exp` badge, shown when `Clone [Experimental]` is on and the connector meets expanded clone eligibility)
    - **Delete** (danger item; hidden for `default_collection`)

> [!NOTE]
> **Associated App Discovery & API Warnings:** `getAssociatedApps` (`hooks/useConnectorsPage.ts`) discovers associations across collections and connectors by matching full resource paths, `collections/<id>/` prefixes, `colObj.dataStores`, `connectorObj.entities`, and `<collectionId>_*` / `<collectionId>-*` store names. If engine or data-store list calls fail during discovery, `pages/ConnectorsPage.tsx` displays an amber **`Association Discovery Warning`** banner and renders `Unverified (API Warning)` in the **Associated App** cell rather than failing silently.

> [!NOTE]
> **Sync SLA Stale Detection:** `evaluateConnectorSyncSla` (`components/connectors/ConnectorCollectionTable.tsx`) inspects recent sync operations and `refreshInterval`. If the latest run ended in `FAILED` / `error`, or elapsed time since the latest sync exceeds `2x` the configured `refreshInterval` (`>2x` warning, `>4x` or failed run error), the row renders an **`SLA Stale`** badge and appears under the `SLA Stale` filter.

### How to: create a BYO-MCP connector (`+ Create BYO MCP Connector`)

Click **`+ Create BYO MCP Connector`** (`components/connectors/CreateByoMcpModal.tsx`) to provision a new `custom_mcp` connector collection in three guided steps:

1. **Step 1 — Endpoint & Identity**:
   - **Collection ID** (`[a-z0-9][a-z0-9_-]{1,62}`), **Display Name**, and **Location** (`global`, `us`, `eu`).
   - **HTTPS Endpoint URL** (validated against `isDisallowedMcpHost` SSRF rules rejecting localhost, loopback, link-local metadata `169.254.169.254`, and RFC 1918 private IPs).
   - **Auth Mode**: `none`, `oauth`, or `bearer` (with optional OAuth/Bearer fields).
2. **Step 2 — Probe Tools, Guidance & RFC 6901 Citations**:
   - Click **`Probe tools/list`** to inspect live MCP tools directly from your endpoint.
   - Configure **`mcp_server_description`** (what domain queries route here), **`mcp_agent_instructions`** (how the planner chains tools and filters parameters), and **RFC 6901** JSON Pointer **`citation_mappings`** (`items`, `uri`, `title`, `snippet`, `id`).
3. **Step 3 — Review Payload & Provision**:
   - Inspect the secret-redacted `:setUpDataConnector` JSON payload preview, then click **`Provision BYO MCP Connector`**.

### How to: inspect GCS dead-letter errors and deploy Monitoring alerts

- **`GCS Dead-Letter Inspector`** (`components/connectors/DeadLetterInspectorModal.tsx`): Enter any `gs://bucket/prefix` (or click **Dead-Letter** in a connector row's `RowActionMenu` to auto-populate the detected GCS error prefix). The inspector scans objects under the prefix, parses JSONL or JSON error arrays, maps gRPC status codes (`0` through `16`, e.g., `7 PERMISSION_DENIED`, `3 INVALID_ARGUMENT`, `13 INTERNAL`) with actionable hints, and flags unparseable files with `MALFORMED_JSONL` notices so corrupt error logs never pass silently.
- **`Cloud Monitoring Alerts`** (`components/connectors/ConnectorAlertPolicyModal.tsx`): Create GCP Cloud Monitoring alerting policies directly in your project (`1-click deploy`) or copy the equivalent `gcloud` commands for:
  - **`connector_sync_failure`** — alerts on Discovery Engine connector sync failure logs.
  - **`daily_quota_threshold`** — alerts on high daily connector sync/quota utilization.
  Lists existing notification channels and deployed alert policies (with one-click delete).

### How to: diagnose a failing connector and read the 5-tab Details modal

1. Set **Log Scan Duration (Hours)** (default `2`, min `1`).
2. Click **Run Diagnostics** on a row or **Run Bulk Diagnosis** for all collections.
3. Click **Details** (`components/ConnectorDetailsModal.tsx`) to open the **5-tab** inspection modal:

| Tab | Contents & Behavior |
|---|---|
| **Diagnostics** | Summary banner, automated remediation card, **Filter** status bar, **MCP Tools & Citations** bar (with `Configure BYOMCP Settings →` and `Refresh Tools from MCP` for `custom_mcp`), step-by-step table (`Fetch DataConnector`, `Fetch Recent Operations` within last 24h, `Operation Failed: <name>`, `Verify MCP Connectivity` for `custom_mcp`, `Fetch Recent Error Logs`), and a quick-jump link to **Logs & Raw State**. |
| **Validation Checklist** | `ConnectorVerificationTab.tsx` backed by the **159-connector** validation catalog (**1,352** validation checkboxes and **433** automated diagnostic probes across 5 JSON catalog files verified by `node scripts/syncChecklists.mjs --check-only`). |
| **Filters** | `ConnectorFiltersTab.tsx` managing inclusion/exclusion filtering rules (`Indexing Filters: N active rules configured` vs `None configured (indexing all accessible data)`), with vendor-specific field definitions (`components/connectors/filters/filterDefinitions.ts`, such as SharePoint `Path`, `Site`, `Folder`, `InformationProtectionLabelId`, `FileType`). |
| **Configuration** | Relabelled **BYOMCP Settings & JSON** when `dataSource === 'custom_mcp'`. Holds the live BYO-MCP form sections plus raw connector JSON viewer/editor. |
| **Logs & Raw State** | Badge shows `recentErrorLogsCount + failedOpsCount`. Houses collapsible panels for **Raw Data Connector State**, **Recent Operations (N)** (`(Failures Detected)` if any op failed), and **Recent Error Logs (N)**. |

> [!NOTE]
> **Fixed Diagnostic Accuracy & 9-Rule Remediation Engine (`components/connectors/connectorDiagnostics.ts`):**
> - **No false `FAIL` on recovered `ACTIVE` connectors:** Operations are strictly filtered to the last 24 hours and scoped to the target collection. When a connector is in `ACTIVE` state with no `latestRun.error` or `errorConfig.error`, historical Cloud Logging error entries (or errors logged prior to the latest healthy sync timestamp) are surfaced as **`info` steps and warnings** — they no longer force the overall status to `FAIL`. Only unhealthy/errored connectors (or `FAILED` states / recent failed ops) flip the verdict to `FAIL`. Diagnostics still retains up to `recentOps.slice(0, 5)` recent operations.
> - **9 Remediation Rules (`deriveConnectorRemediation`):** Automatically classifies failures across 9 categories — Microsoft Entra ID (`AADSTS700016` / `AADSTS65001` / `AADSTS7000215`), OAuth (`invalid_grant` / `redirect_uri_mismatch`), ServiceNow ACLs/roles, Salesforce Connected App/IP restrictions, Atlassian 3LO scopes (`JIRA_INVALID_AUTH`), Discovery Engine Service Agent GCP IAM, BYOMCP / Cloud Run connectivity, generic HTTP `401`/`403`/`429`, and structured fallback — displaying target portal links (`targetPortal`, `targetSurface`), step-by-step fix steps, and an **Open Checklist →** shortcut.

![Connectors sub-tab — Enterprise Connectors table showing collection statuses, Sync SLA monitoring, associated apps, BYO-MCP creation, dead-letter inspection, and alerting controls.](../assets/15-connectors.png)

### Validation Checklist Catalog (159 Connectors)

The **Validation Checklist** tab (`components/connectors/ConnectorVerificationTab.tsx`) loads five JSON catalog files under `components/connectors/checklist/catalog/` (kept deterministic by `node scripts/syncChecklists.mjs --check-only`):

| Catalog File | Connectors | Validation Items | Automated Probes | Domain Coverage |
|---|---:|---:|---:|---|
| `google-cloud-workspace.json` | 22 | 146 | 49 | Google Drive/Workspace, BigQuery, GCS, Cloud SQL, Spanner, AlloyDB, BYO-MCP |
| `microsoft-enterprise.json` | 8 | 147 | 23 | SharePoint, OneDrive, Teams, Outlook, Entra ID, Dynamics 365 |
| `atlassian-devtools.json` | 26 | 260 | 73 | Jira, Confluence, GitHub, GitLab, Azure DevOps, Bitbucket |
| `crm-itsm-erp.json` | 48 | 412 | 140 | Salesforce, ServiceNow, Workday, SAP, Oracle, Zendesk |
| `collaboration-productivity.json` | 55 | 387 | 148 | Slack, Box, Dropbox, Notion, Linear, Asana, Smartsheet |
| **Total** | **159** | **1,352** | **433** | **All supported ingestion, federated, actions, & BYOMCP connectors** |

### Connector credentials & cross-project cloning

Connector credentials live inside `dataConnector.params` and `actionConfig.actionParams`, completely separate from `projects/*/locations/*/authorizations/*` (which belongs to agent tool OAuth under **Authorizations**). The in-modal **Token Help** panel links to `docs/Connectors_Auth_Guide.md` (covering Atlassian and Microsoft OAuth 3LO setups requiring `offline_access`).

- **Copy cURL** (`components/ConnectorDetailsModal.tsx`): Generates a `:setUpDataConnector` command for a 29-entry vendor allowlist (`jira` through `workday`), redacting `client_id`, `client_secret`, `refresh_token`, `instance_id`, `tenant_id`, and `azure_tenant` to `[YOUR_...]` placeholders and stripping `static_ip_enabled`.
- **Clone (`DuplicateConnectorModal` / `duplicateFieldUtils.ts`)**: Expanded beyond legacy federated sources (`components/connectors/duplicate/duplicateFieldUtils.ts`). Eligible connectors include:
  - **34** headless ingestion sources (`HEADLESS_INGESTION_SOURCES`, including Entra ID, Teams, Outlook, ServiceNow, Workday, Notion, Linear, Shopify, SAP S/4HANA, Concur, NetSuite, Oracle Fusion, PeopleSoft, PagerDuty, Airtable, `custom_mcp`, `bigquery_mcp`, `looker_mcp`, `geminidataanalytics_mcp`, Google Workspace/GCP stores)
  - All non-Google-managed `THIRD_PARTY_FEDERATED`, `FEDERATED`, and `ACTIONS` connectors
  - Any connector using headless `authType` (`OAUTH_TWO_LEGGED`, `API_KEY`, `PAT`, `BASIC`, `BASIC_AUTH`, `PASSWORD`, `NO_AUTH`, `SERVICE_ACCOUNT`)
  - `slack_federated_search` when using API Token or Google-managed OAuth
  - Legacy V1 Google sources (`google_mail`, `google_drive`, `google_calendar`, `google_chat`) in `DATA_INGESTION` mode when Domain-Wide Delegation (`DOMAIN_WIDE_DELEGATION`) is configured.

> [!CAUTION]
> **Raw connector JSON is unredacted.** Copy cURL redacts secret keys, but the raw JSON editor on the **Configuration** tab displays stored secret fields on screen when returned by the API. Avoid screen-sharing that view.

### BYO-MCP (Bring Your Own MCP Server)

For `custom_mcp` connectors, the **BYOMCP Settings & JSON** tab (`components/connectors/BYOMCPConfigTab.tsx`, backed by `hooks/useBYOMCPConfig.ts` and `components/connectors/byomcp/*`) edits Discovery Engine's live `actionConfig` schema cleanly:

1. **Agent Guidelines & Templates (`components/connectors/byomcp/AgentGuidelinesSection.tsx`)**:
   - Edits **`actionConfig.actionParams.mcp_server_description`** and **`actionConfig.actionParams.mcp_agent_instructions`** (saved via `PATCH` with `updateMask=action_config.action_params`).
   - Offers **4 domain archetype templates** (`Enterprise Search`, `Database / SQL Query Server`, `Issue Tracker & Project Management`, `General Enterprise Knowledge Server` in `components/connectors/byomcp/types.ts`) plus **`✨ Auto-Generate from Tools`** (`generateByomcpGuidance`) which inspects discovered tool names and parameters to synthesize planner guidance.
2. **RFC 6901 JSON Pointer Citation Mappings (`CitationMappingsSection.tsx` & `citationPointerUtils.ts`)**:
   - Reads and writes **`actionConfig.actionParams.citation_mappings`**, allowing grounded answers from MCP tool outputs to display clickable titles, URLs, snippets, and IDs.
   - Supported roles per tool entry: **`items`** (root array pointer), **`uri`** (source link), **`title`**, **`snippet`**, and **`id`**.
   - Validated against **RFC 6901** JSON Pointer syntax: empty string `""` targets the root object; non-empty pointers must start with `/` (max 512 chars, `~0` / `~1` escaping); supports up to **101** keys (up to 100 named tools plus the `""` default entry).
   - Includes **Live Citation Preview** (renders sample citations from raw tool JSON) and **Auto-Discover from Live Tool** (invokes live `tools/call` or falls back to `outputSchema` to infer JSON Pointers automatically).
3. **Tool Discovery (`Fetch Tools` vs `Refresh Tools from MCP`)**:
   - **`Fetch Tools`** inside **BYOMCP Settings & JSON** (`DiscoveredToolsSection.tsx`): runs `handleRefreshToolsFromEndpoint`, **merges** newly discovered tools while preserving existing enabled/disabled tool selections and MCP tool annotations (`Read-Only`, `Destructive`, `Idempotent`, `Open-World`, `HITL`), and stages `bap_config` (`enabledActions`) until you click Save.
   - **`Refresh Tools from MCP`** on the **Diagnostics** tab (`components/ConnectorDetailsModal.tsx`): calls `:refreshDataConnectorTools` (for Google-internal endpoints) or `listMcpTools`, marks **every** discovered tool `enabled: true`, and **immediately PATCHes** `dynamic_tools` and `bap_config` with no confirmation or diff.
   - **3-tier CORS fallback (`services/api/mcp.ts`)**: `tools/list` attempts (1) direct JSON POST, (2) credential-free simple `text/plain;charset=UTF-8` POST (avoiding preflight 404s on first-party endpoints), and (3) same-origin `/api/mcp-proxy` middleware, decoding both `application/json` and `text/event-stream` SSE payloads.
4. **OAuth, PKCE, Agent Gateway & VPC-SC (`AuthSettingsSection.tsx` & `AdvancedParamsSection.tsx`)**:
   - **Credential-Safe OAuth PATCH**: When `client_id` and `client_secret` are untouched/blank (`!authChanged`), saving omits all `OAUTH_ACTION_PARAM_KEYS` so masked secrets in Discovery Engine are preserved and `400 INVALID_ARGUMENT` rejections are prevented.
   - **PKCE & HTTP Basic Override**: Toggles for **Enable OAuth 2.0 PKCE** (`pkce_support_enabled`) and **HTTP Basic Secret Override** (`client_secret_basic_override`).
   - **Agent Gateway & Service Directory**: Supports **Enable Agent Gateway Private Egress** (`use_agent_gateway_egress`, `agent_gateway_engine`, `egress_fqdns`) and **Service Directory Service Name (VPC-SC)** (`actionConfig.serviceName`, `updateMask=action_config.service_name`).

### Field reference — Create Data Store & Connector Configuration

| Surface | Field | What to enter | Notes / Default |
|---|---|---|---|
| Create Data Store | **Display Name** | Human-readable label | Editable later via **Edit** |
| Create Data Store | **Data Store ID** | `[a-z0-9-]{1,63}` | **Permanent** |
| Create Data Store | **Default Parser** | Digital / Layout / OCR | Defaults to Digital |
| Create Data Store | **Parser Overrides** | `pdf`, `docx`, `xlsx`, `pptx`, `html` | Defaults to `Use Default` |
| Connector Header | **Location** | `global` / `us` / `eu` | Re-scans collections on change |
| Connector Header | **Log Scan Duration (Hours)** | Integer hours ≥ 1 | Default `2` |

### Known limitations & gotchas

- **Create Data Store modal only creates generic unstructured search stores** (`GENERIC`, `SOLUTION_TYPE_SEARCH`, `CONTENT_REQUIRED`).
- **`Refresh Tools from MCP` on the Diagnostics tab has no confirmation** and immediately enables all discovered tools; use **Fetch Tools** inside **BYOMCP Settings & JSON** when you need staged merging.
- **Diagnostics keeps only `recentOps.slice(0, 5)`** recent operations in the UI detail panel.
- **Raw connector JSON is unredacted** on screen (unlike Copy cURL and the BYO-MCP wizard preview).
- `components/discovery/DiscoveryActionsCard.tsx` remains dead code (imported nowhere in the app).

### Troubleshooting

| Symptom / exact message | Cause | Fix |
|---|---|---|
| `No data stores found for the provided configuration.` | Wrong Location/Collection, or none exist | Try `global`, `us`, `eu`; verify Collection ID |
| `Collection Discovery Notice: Could not list custom collections (<msg>). Defaulting to default_collection.` | Missing collection list permission | Safe fallback to `default_collection`; grant viewer if custom collections exist |
| `Association Discovery Warning: Could not verify Associated Apps...` | Engine/DataStore list lookup failed while mapping connectors | Verify permissions; check **Architecture** for full project wiring |
| `GCS upload failed due to bucket CORS policy on gs://<bucket>. See instructions above.` | Missing CORS rule or missing `OPTIONS` / `Authorization` headers | Apply the printed `gcloud storage buckets update` command |
| `SLA Stale` badge on a connector row | Latest sync run failed or exceeded `2x` configured `refreshInterval` | Click **Run Diagnostics** and inspect **Logs & Raw State** or **GCS Dead-Letter Inspector** |
| `MCP endpoint <url> returned HTTP <status>: <body>` | Endpoint unreachable, SSRF blocked, or auth rejected | Verify public HTTPS URL and `tools/list` auth configuration |
| `MALFORMED_JSONL` in Dead-Letter Inspector | Corrupt JSON line inside GCS error file | Inspect raw line reported by the dead-letter parser |

---

## Quota & Cost Estimator

Route: `#/quota` (supports `?tab=quota` and `?tab=finops`). Sidebar group: **Operations & FinOps**, with sub-links **Quota & Capacity Simulator** and **FinOps Cloud Billing**. Source: `pages/GEQuotaUsagePage.tsx` → `components/dashboard/CostsUI.tsx`.

### What it's for

This module combines two operational views behind `<Tabs>`:
1. **Quota & Capacity Simulator (`?tab=quota`)**: Models daily pooled quota limits and per-user caps across **8 Gemini Enterprise editions**, then compares them against live daily usage pulled from Cloud Monitoring (`America/Los_Angeles` Pacific midnight reset window).
2. **FinOps Cloud Billing (BigQuery) (`?tab=finops`)**: Queries **real month-to-date (MTD) net spend (`cost + credits`)**, gross spend, and credits directly from your Cloud Billing BigQuery export table.

### Tab 1: Quota & Capacity Simulator (`?tab=quota`)

| Region | Contents |
|---|---|
| Header | Title **`Quota & Cost Estimator`**, **Refresh** button (triggers fresh license discovery + Cloud Monitoring queries), and Cloud Console link (`console.cloud.google.com/gemini-enterprise/user-license?project=<p>`) |
| Auto-fill row | **Project-Local Licenses (Auto-fill)** and **Auto-fill from Cloud Billing** (`listBillingAccounts` → `listBillingAccountLicenseConfigs`) |
| Inputs | **Subscription Profile**, **Project Region (Auto-fill)** (`All Regions (Total Pooled)`, `Global`, `US`, `EU`), **Gemini Enterprise Edition** (**8 editions**), **Number of User Licenses** |
| **Limit any single-user's quota (`GA`)** | Toggle + whole-number multiplier ≥ `1` (defaults to `10`, quick presets `1x`, `5x`, `10x`, `20x`) computing per-user daily caps and `usersToExhaustPool` |
| **Live Quota Cards (7 cards)** | Live Cloud Monitoring daily usage vs. pooled daily ceiling (colored blue `<75%`, yellow `>75%`, red `>90%`) |
| **Edition Entitlements & Pooled Allocations (Calculated)** | 3 entitlement cards: **No-code agent building tools (Create)** (`1`/`10` per seat/day), **Storage + data indexing** (`30`/`75` GiB/seat; `$5/GiB/month` prorated overage), and **AI developer tools credits** (`$10`/`$15` per seat/month, 7-day rolling pool capped on Standard/Plus) |

> [!NOTE]
> **Key Fixes Since Earlier Versions:**
> - **Pacific Midnight Window (`America/Los_Angeles`):** Cloud Monitoring queries now align to `getPacificMidnightStartIso` (resetting daily at 00:00 PT) rather than a rolling 24-hour window.
> - **Live Region Re-Query & Refresh:** Selecting a specific region (`global`, `us`, `eu`) appends `AND resource.labels.location="<loc>"` and immediately re-queries live Cloud Monitoring metrics; clicking the header **Refresh** button re-runs both license discovery and metrics without reloading the page.
> - **No Silent License Failures:** If probing project-local licenses fails, an amber **`licenseDiscoveryWarning`** banner displays the exact API error.
> - **Card Footnote:** Unavailable cards cite both required permissions: `Requires monitoring.timeSeries.list & serviceconsumermanagement.quota.get`.

![Quota & Cost Estimator — Quota & Capacity Simulator showing edition selection, GA single-user limit multiplier, and live Pacific-midnight Cloud Monitoring cards.](../assets/16-quota-cost.png)

### The 8 Editions & 7 Live Quota Cards

Source: `EDITION_QUOTA_SPECS` in `components/dashboard/CostsUI.tsx` (`Idea generation` was removed from the live card grid, leaving **7** monitored capabilities):

| Edition | Tasks / Text / Search / Web Grounding (per seat/day) | Image / Video | Deep Research | No-code Agents | Storage (GiB/seat) | Dev Credits ($/mo) | Single-User Limit Supported? |
|---|---|---|---|---|---|---|---|
| **Standard** | 160 | 5 / 2 | 3 | 1 | 30 | $10 | Yes |
| **Plus** | 200 | 10 / 3 | 10 | 10 | 75 | $15 | Yes |
| **Standard Emerging Market** | 40 | 0 / 0 | 1 | 1 | 10 | $0 | Yes |
| **Pay-As-You-Go (Consumption Only)** | 0 | 0 / 0 | 0 | 0 | 0 | $0 | No |
| **EDU** | 40 | 2 / 1 | 1 | 1 | 5 | $0 | No |
| **EDU Pro** | 200 | 10 / 3 | 10 | 10 | 50 | $0 | No |
| **Frontline Worker** | 40 | 2 / 1 | 1 | 0 | 2 | $0 | No |
| **Frontline Starter** | 20 | 0 / 0 | 0 | 0 | 2 | $0 | No |

<details>
<summary>Under the hood — live Cloud Monitoring metric suffixes</summary>

Metrics query `discoveryengine.googleapis.com/quota/<SUFFIX>/usage` with `resource.type="discoveryengine.googleapis.com/Location"` (plus optional `resource.labels.location` filter) from Pacific midnight to `now`:

| Card Title | Standard Monitoring Tier Suffix | Plus Monitoring Tier Suffix |
|---|---|---|
| `Tasks and actions` | `tasks_and_actions_tier_enterprise_regional` | `tasks_and_actions_tier_enterprise_plus_regional` |
| `Text answer generation` | `text_answer_gen_tier_enterprise_standard_regional` | `text_answer_gen_tier_enterprise_plus_regional` |
| `Image generation` | `image_gen_tier_enterprise_regional` | `image_gen_tier_enterprise_plus_regional` |
| `Video generation` | `video_gen_numbers_tier_enterprise_regional` | `video_gen_numbers_tier_enterprise_plus_regional` |
| `Grounding with Google search` | `grounding_with_search_tier_enterprise_regional` | `grounding_with_search_tier_enterprise_plus_regional` |
| `Web grounding for enterprise` | `web_grounding_for_enterprise_tier_enterprise_regional` | `web_grounding_for_enterprise_tier_enterprise_plus_regional` |
| `Deep research` | `deep_research_query_total_tier_enterprise_standard_regional` | `deep_research_query_total_tier_enterprise_regional` |

Note: `Plus` and `EDU Pro` share the `Plus` `monitoringTier`, and `Deep research` on `Plus` still uses `deep_research_query_total_tier_enterprise_regional` without `_plus_` — verify high Deep Research numbers against Cloud Console if needed.
</details>

### Tab 2: FinOps Cloud Billing (BigQuery) (`?tab=finops`)

Source: `components/dashboard/CostsUI.tsx` (`data-testid="finops-billing-export-section"`).

1. Enter your Cloud Billing BigQuery export table in the **Billing Export Table** input (validated against `BILLING_EXPORT_TABLE_REGEX`, e.g., `my-billing-proj.billing_export.gcp_billing_export_v1_*` or exact partition/date table).
2. Click **`Estimate Scan (Dry Run)`** (or let **`Query MTD Net Spend`** run the automatic zero-cost dry run first via `dryRunBigQueryQuery`).
3. If the estimated scan size is within the **`5 GiB`** (`5,120.00 MB`, `FINOPS_MAX_BYTES_BILLED = '5368709120'`) guardrail, `runBigQueryQuery` queries month-to-date (`usage_start_time >= TIMESTAMP_TRUNC(CURRENT_TIMESTAMP(), MONTH)`) charges matching Discovery Engine / Gemini Enterprise / Agentspace / Vertex AI / AI Platform / BigQuery / Cloud Run SKUs and renders:
   - **Net Spend (`cost + credits`)**
   - **Gross Cost** and **Total Credits**
   - Per-service and per-SKU breakdown table.

![FinOps Cloud Billing (BigQuery) — Querying real month-to-date net spend, gross cost, and credits from Cloud Billing BigQuery export with a 5 GiB scan guardrail.](../assets/30-finops-billing.png)

> [!CAUTION]
> **Per-seat multipliers in `EDITION_QUOTA_SPECS` remain front-end reference constants.** Confirm binding contractual limits with Google Cloud Console (`IAM & Admin -> Quotas`) or your account team, and rely on **FinOps Cloud Billing (BigQuery)** for authoritative MTD spend.

### Troubleshooting

| Symptom / exact error | Cause | Fix |
|---|---|---|
| `Missing 'monitoring.timeSeries.list' permission to view live usage.` | Missing Monitoring Viewer | Grant `roles/monitoring.viewer` |
| `Failed to fetch live usage metrics from Cloud Monitoring.` | Monitoring API disabled or request failed | Enable `monitoring.googleapis.com` and click **Refresh** |
| `N metric(s) could not be fetched and are marked as Unavailable.` | Subset of metrics failed or unavailable on tier | Inspect amber cards; verify `monitoring.timeSeries.list` & `serviceconsumermanagement.quota.get` |
| `Failed to auto-discover project-local licenses: <msg>` | `listLicenseConfigsUsageStats` failed across `global`/`us`/`eu` | Grant license viewer permissions or enter user license count manually |
| `Estimated scan (<X> MB) exceeds the 5,120 MB (5 GiB) FinOps safety guardrail.` | BigQuery billing export scan exceeds 5 GiB limit | Target a narrower export view or date-partitioned table |

---

## Engines & Assistants

Route: `#/assistant` (`#/assistant?tab=customize` deep-links to **Domains & Vanity URLs**). Sidebar group: **Apps & Agents**, with expandable sub-links **All Engines & Apps** and **Domains & Vanity URLs**. Source: `pages/AssistantPage.tsx`, `hooks/useAssistantList.ts`, `components/assistants/page/AssistantListTable.tsx`, and `components/assistants/page/AssistantDetailView.tsx`.

### What it's for

An **Engine** (App) ties together your data stores, web app features, CMEK status, egress gateway, and IAM access; its **`default_assistant`** carries system/style instructions, retention TTL, Model Armor guardrails, banned phrases, SDP policies, Skills, User Memories, and attached agents. Here you manage them, audit production readiness, configure **Domains & Vanity URLs**, and test answers live in the **Playground**.

### The screen, explained

**Engine List (`components/assistants/page/AssistantListTable.tsx`):**
- `PageHeader` + `ScopeBar` with **Location** (`global`, `us`, `eu`) synced to `WorkspaceScopeContext`.
- **`Columns`** dropdown button allowing admins to toggle/pin secondary columns (`Show All`, `Reset Auto`).
- Sortable columns: **Display Name**, **Engine ID**, **App Type**, **Web Grounding**, **Instructions**, **Policy**, **Vertex Agents**.
- Per-row actions: **Chat** (green chat-bubble icon launching Playground), **`Evaluate [Experimental]`** (launches 5-pillar Evaluation Studio directly from the table), and **`View / Edit`**.

**Assistant Detail Header & Sub-Tabs (`components/assistants/page/AssistantDetailView.tsx`):**
- **5 header action buttons**:
  1. **`Open Playground`** (emerald) — opens the live streaming `:streamAssist` chat drawer.
  2. **`Latency Lab`** (indigo) — jumps straight into **Latency Testing Lab** pre-scoped to this engine.
  3. **`Evaluate Config` `[Experimental]`** (purple) — opens the **5-Pillar Assistant Evaluation Studio**.
  4. **`Backup Usage Logging`** (blue) — opens `AuditLoggingModal` for BigQuery/Cloud Logging export & setup.
  5. **`Backup Analytics`** (gray) — opens `ExportMetricsModal` to export/inspect analytics metrics.
- **8 sub-tabs** (URL-synced via `?tab=`): **`Overview`**, **`Agents`**, **`Skills`** (`Capabilities` badge), **`User Memories`** (`Internal` badge, shown only when `isGoogleInternal` is detected), **`Connected DataStores`** (`Beta` badge — **always visible**; if the ACL support probe fails, `pages/AssistantPage.tsx` shows an amber warning banner `assistant-diagnostics-warning` instead of hiding the tab), **`Notebooks`**, **`History`**, and **`Domains & Vanity URLs`** (`id: 'customize'`, `?tab=customize`).

````carousel
![Engines & Assistants — Discovery Engine applications table with column customization, per-row Evaluate button, and Playground launcher.](../assets/17-engines-assistants.png)
<!-- slide -->
![Assistant Detail & Configuration — Live header with 5 quick actions (Playground, Latency Lab, Evaluate Config, Backup Usage Logging, Backup Analytics) and the Overview engine/assistant editors.](../assets/18-assistant-detail.png)
````

### Engine & Assistant Editors (`Overview` tab)

**Engine Editor (`components/assistants/EngineDetailsForm.tsx`):**
- **`Procurement Contact Emails (GA)`** (`engine.procurementContactEmails`)
- **`Default Egress Agent Gateway (GA)`** (`engine.agentGatewaySetting.defaultEgressAgentGateway.name`)
- **`Associated Agent Registry`** (read-only binding status for `engine.associatedAgentRegistry`)
- **`Encryption / CMEK Status`** (`CMEK (ACTIVE)` with KMS key or `Google-Managed`, explicitly warning that frontier models such as Gemini 4 Neon and Gemini 4 Carbon are unavailable on CMEK-encrypted engines)
- **`Disable Analytics`** (`disableAnalytics`) & **`Cross-Domain Document Grounding`** (`engine.includeCrossDomainDocuments`)
- Model selection (`ModelConfigurationSection`), Search Engine config (`searchTier`, `requiredSubscriptionTier`, `searchAddOnLlm`), Web App UI settings, Mobile Access, IdP config, `FeatureManagementSection`, `AdvancedEngineControlsSection`, Prompt Chips, and Raw GE App JSON viewer.

**Assistant Details Editor (`components/assistants/AssistantDetailsForm.tsx`):**
- **Display Name** (read-only), **Web Grounding Type** (`Disabled`, `Google Search`, `Enterprise Web Search`).
- **GA Generation Config**: **Default Language** (`generationConfig.defaultLanguage`) and **Default Model ID** (`generationConfig.defaultModelId`).
- **System & Style Instructions** (`additionalSystemInstruction`).
- **Chat History Retention (Days)**: persisted on **`Engine.sessionConfig.sessionTtl`** with quick preset day chips plus **`Indefinite (Google Internal)`** when internal enrollment is active.
- **`ModelArmorSection` (`components/assistants/form/ModelArmorSection.tsx`)**:
  - Amber **Assistant Model Armor Screening Scope** banner clarifying that Assistant Model Armor screens **Core Assistant**, **Workflow Builder agents**, **Google-made agents**, **OOTB connectors**, and **file uploads** — **not** custom ADK, A2A, or Dialogflow agents.
  - Input/Output Model Armor template pickers and **Failure Mode** (`FAIL_CLOSED` vs `FAIL_OPEN`).
  - **Banned Phrases (GA)** (`SIMPLE_STRING_MATCH` / `WORD_BOUNDARY_STRING_MATCH`, `Ignore Diacritics`).
  - **Sensitive Data Protection (SDP) Content Policy (GA)** (`customerPolicy.dataProtectionPolicy`).
  - **Hide Agent Reasoning / AI Thinking Traces** (`Internal / Trusted Tester`, `customerPolicy.agentReasoningHidden`).
- **`FeatureManagementSection` (`components/assistants/form/FeatureManagementSection.tsx`)**:
  - **Dataplex Knowledge Catalog Integration — Preview** (`knowledgeCatalogEnabled`), **Enable End-User Agent Creation** (`v1alpha Legacy`), **Disable Location Context**, **Default Web Grounding to Off**, plus Trusted Tester **Maps Grounding Type**, **Default Maps Grounding to Off**, and **`vertexAiSearchToolConfig`**.
- **App-level IAM Permissions** and **Attached Vertex AI Agent Configs** (removal supported; attaching new configs is done via GE Agent Manager).

### 5-Pillar Assistant Evaluation Studio

Source: `services/assistantEvaluationService.ts` and `components/assistants/AssistantEvaluationModal.tsx`. Launch via **`Evaluate`** on any engine row or **`Evaluate Config`** in the detail header.

The evaluator runs live project probes (`getEngine`, `listResources('dataStores')`, `listCollections`, `getEngineIamPolicy`, `getDiscoveryProjectConfig`, `fetchModelArmorTemplates`, and `getDataConnector` per candidate collection) and scores the assistant out of **100 points** across **5 weighted pillars** (`pillarBudgets` in `services/assistantEvaluationService.ts`):

| Pillar | Weight | What it audits (key finding IDs) |
|---|---:|---|
| **Retrieval & Fan-Out** | **25** | Critical fan-out latency (`>10` stores: `datastore-critical-fanout-latency`, lighter penalty when `>=2` active Skills exist), moderate fan-out (`6–10` stores: `datastore-moderate-fanout-latency`), unscoped search tool config (`datastore-unscoped-search-tool-config`), web grounding always-on (`latency-web-grounding-always-on`), cross-domain grounding (`latency-cross-domain-grounding`) |
| **Skills & Query Routing** | **20** | Missing skills for attached stores (`skills-missing-for-datastores`), low coverage (`skills-low-coverage-ratio`), direct corpus skill coverage (`skills-direct-datastore-coverage`), private/disabled skill traps (`skills-private-or-disabled-trap`), missing description / thin instructions (`skills-missing-description`, `skills-thin-instructions`), assistant/connector conflicts, overlap, or system-override anti-patterns |
| **Engine & Assistant Config** | **25** | Bloated or fan-out-encouraging system instructions (`config-bloated-system-instructions`, `config-fanout-anti-pattern-instruction`), search tier/LLM add-on (`config-search-tier-or-llm-addon`), legacy preview models (`config-legacy-preview-models`), observability disabled (`config-observability-disabled`) |
| **Security & Guardrails** | **15** | Model Armor template input/output & fail mode (`security-model-armor-*`), Web Grounding data residency (`security-web-grounding-residency`), public IAM principals `allUsers`/`allAuthenticatedUsers` (`security-public-iam-principal`), multi-store ACL status (`security-datastore-acl-disabled`) |
| **BYOMCP Readiness** | **15** | Audits every attached `custom_mcp` connector (`byomcp-config-<collectionId>`): enforces `>= 30` chars `mcp_server_description`, `>= 50` chars `mcp_agent_instructions`, `1–15` enabled tools, tool descriptions, and citation mappings. When 0 BYOMCP connectors are attached, this pillar scales proportionally to the other 4 pillars. |

**Three interactive Studio tabs & Markdown Export:**
1. **Diagnostic Findings**: Displays `CRITICAL`, `WARNING`, and `INFO` cards with jump links to the relevant config tab. (`PASS` items are filtered out of the UI tab for clarity, **while `Export .md` includes the full `## Verified Controls (PASS) (N)` section** alongside scorecard, metrics, findings, and recommendations.)
2. **BYOMCP Descriptions** (`BYOMCP Descriptions & Instructions Advisor`):
   - Inspects enabled tools and parameter schemas for each attached BYOMCP connector.
   - Offers **`✨ Tailor with Gemini`** (`synthesizeByomcpWithGemini` via `gemini-2.5-flash`/`gemini-2.5-pro`), `Load Recommended Template`, **`Apply + Default Citations`**, `Apply to Connector`, and bulk **`Apply All Fixes (N)`**.
   - Patches `actionConfig.actionParams` (`updateMask=action_config.action_params`) cleanly while stripping `client_id`, `client_secret`, and `instance_uri`.
3. **Recommended Query-Routing Skills**:
   - Generates tailored `Enterprise DataStore Query Router and Optimizer` skills (for direct ingested DataStores), per-direct-datastore Corpus Skills (when `1–6` direct stores coexist with multiple sources), and BYOMCP Companion Skills.
   - Supports **`✨ Tailor with Gemini`**, `Create Organizational Skill (1-Click)`, `🔄 Update Skill & Full A/B Re-Test`, `📂 Import .md` / `⬇️ Export SKILL.md` / `💾 Save SKILL.md`, and an expandable inline **`⚡ Test Performance`** panel with **`🔧 Apply Suggested Fix to Skill Draft`**.

### Domains & Vanity URLs (`?tab=customize`)

Source: `components/assistants/VanityUrlDeploymentForm.tsx`, `hooks/useVanityUrlDeployment.ts`, `components/assistants/vanity/*`, and `utils/terraformExporter.ts`.

Creates an HTTP **`302` (`FOUND`)** redirect from a branded custom domain (`https://ai.yourcompany.com`) to `https://vertexaisearch.cloud.google.com/u/0/home/cid/{widgetConfigId}` in **Public Mode** (Global External HTTPS Load Balancer, Google-Managed SSL Certificate, URL Map `302 FOUND`, HTTPS Proxy, optional Cloud DNS A-record) or **Private Mode** (Private Service Connect endpoint, optional Cloud DNS private zones for `googleapis.com` / `cloud.google` / `cloud.google.com`, plus when a custom domain is entered: a **Regional Proxy-Only Subnet** `REGIONAL_MANAGED_PROXY` `10.129.0.0/23`, **Regional URL Map (`302 FOUND`)**, **Regional Target HTTP Proxy**, **Internal Managed Forwarding Rule on port `80`**, and Private DNS A-record).

Key capabilities on this tab:
- **Portal CID auto-discovery & initialization**: Resolves `widgetConfigId` (`default_search_widget_config`) or offers 1-click Web App initialization.
- **`dnsProjectId` (`Cloud DNS Host Project ID`)**: Supported in both Public and Private routing modes so Cloud Build (and generated Terraform) can create DNS zones/records in a separate Shared VPC / host DNS project.
- **Pre-flight IAM & API Recovery**:
  - Checks `{projectNumber}@cloudbuild.gserviceaccount.com` and `{projectNumber}-compute@developer.gserviceaccount.com` for `roles/compute.loadBalancerAdmin`, `roles/compute.networkAdmin`, and (when DNS is automated or custom private domain is set) `roles/dns.admin` (including cross-project on **`dnsProjectId`**). Surfaces **`Grant Cloud Build IAM Roles`** in the **`Cloud Build Service Account IAM Roles Needed`** banner.
  - If Compute or DNS APIs are disabled, surfaces **`Enable Networking & DNS APIs`**.
- **`Export Terraform (main.tf)`**: Generates complete `main.tf` HCL via `generateVanityUrlTerraform` (`utils/terraformExporter.ts`) with **`Copy HCL`**, **`Download main.tf`**, and a Private Mode opt-in checkbox to manage shared `*.googleapis.com.` Private DNS zones safely.
- **Provisioned Redirects List (`ProvisionedRedirectList.tsx`)**: Lists existing `-fwd-rule` and `-internal-fwd-rule` deployments in the project (including redirects for other service names so nothing is orphaned) with one-click Cloud Build teardown.

![Domains & Vanity URLs — Configuring 302 branded portal redirects, cross-project dnsProjectId, Cloud Build IAM pre-flight grants, Terraform main.tf export, and Private PSC routing.](../assets/29-domains-vanity-urls.png)

### Attached Agents & Observability Policy (`Agents` tab)

Source: `components/assistants/AgentListForAssistant.tsx`.

- Customizable columns (`Columns` dropdown) including **Display Name**, **Status**, **Agent Owner**, **Sharing Scope** (`All Users`, `Restricted IAM`, `Private`), **Telemetry**, **Agent Type**, **Agent ID**, **Last Modified**.
- Badges highlight **`Google Built-in`** (protected first-party agents) and **`Legacy Schema`** (older agents using deprecated `agent.authorizations`, blocking in-place updates; use **Download** to export JSON and recreate).
- **Telemetry Coverage & Enforcement**: Status pills distinguish **`All Enabled (Full)`**, **`Part Enabled (Traces Only)`**, **`Disabled (Legacy Blocked)`**, and **`Disabled`**. Includes per-row **`1. Traces: ON|OFF`** & **`2. Sensitive: ON|OFF`** quick toggles, a **`Configure Agent Telemetry`** modal, and bulk **`Enforce Telemetry Policy`** (`All Agents Monitored` when already compliant; disabled with tooltip if App-level observability on the parent Engine is OFF).

### Playground (`Open Playground`) & `:streamAssist` Trace

Source: `components/agents/ChatWindow.tsx` and `components/agents/ResponseDetailsModal.tsx`.

1. Click **Open Playground** (or the green row chat icon) to launch the chat drawer (supports **Default** and **WIF** identity testing, **Filters (`N`)** store restriction, and **Memories** when `isGoogleInternal` is active).
2. Non-fatal initialization failures (such as linked-tools fetch failures, WIF pool/provider lookup errors, or session creation fallbacks) no longer disappear into the console — they appear in an amber **`Playground Diagnostics:`** banner at the top of the drawer.
3. Click **`(i)`** on any assistant message to open **`Response Details & :streamAssist Trace`**:
   - **Side-by-Side Request vs. Response** view comparing `Request Query & Grounding Spec` against `:streamAssist Backend Response`.
   - **`Planner Reasoning Steps (N)`**, **`Data Sources Accessed`** (note: data stores returning `permission_denied` / `access was denied` are still filtered out of `Data Sources Accessed`), and **`Tool Execution Log`** supporting **both** `executableCode` (regex-labeled `Tool: <var>` or `Python / Code Execution`) and structured **`functionCall`** / **`functionResponse`** (`Function: <name>`).

> [!WARNING]
> **"Clear All" in Playground `Filters` removes the `dataStoreSpecs` restriction** rather than setting zero stores (`ChatWindow.tsx` sends `toolsSpec: undefined` when zero boxes are ticked, allowing the assistant to use all attached stores).

### Troubleshooting

| Symptom / exact message | Cause | Fix |
|---|---|---|
| `No engines found in this location.` | Wrong Location or no engines exist | Switch `global`, `us`, `eu` in `ScopeBar` |
| `This engine (<name>) has not been fully initialized with an assistant yet...` | Missing `default_assistant` | Open configuration or finish provisioning in Cloud Console |
| **Cloud Build Service Account IAM Roles Needed** banner on Domains & Vanity URLs | Cloud Build / Compute SA lacks `compute.loadBalancerAdmin`, `compute.networkAdmin`, or `dns.admin` (including on `dnsProjectId`) | Click **`Grant Cloud Build IAM Roles`** in the banner |
| Partial BYOMCP connector errors during `Evaluate Config` | Connector missing `mcp_server_description`, `mcp_agent_instructions`, or too many tools | Open **`BYOMCP Descriptions`** tab, run **`✨ Tailor with Gemini`** + **`Apply All Fixes`** |
| **Playground Diagnostics:** banner appears | WIF discovery, session creation, or tool fetch returned non-fatal warning | Read bulleted warning inside the drawer; verify IAM / WIF pool config |

---

## Architecture

Route: `#/architecture`. Sidebar group: **Apps & Agents**. Source: `pages/ArchitecturePage.tsx`, `hooks/useArchitectureScanner.ts`, `components/architecture/DetailsPanel.tsx`, `components/architecture/ArchitectureGraph.tsx`, `components/architecture/ArchitectureMatrixTable.tsx`, and `components/architecture/Node.tsx`.

### What it's for

Crawls your active project across Discovery Engine (`global`, `us`, `eu`), Vertex AI Reasoning Engines (9 locations), and Cloud Run (5 locations) to visualize dependency wiring across **10 node types** and highlight orphaned references or unlinked resources.

### The screen, explained

- **`PageHeader` (`pages/ArchitecturePage.tsx`)**: Displays title **`Architecture`**, Cloud Console link, **`Info`** icon (`CurlInfoModal`), **`Scan Project`** (`Scanning... (Ns)`), and **`Cancel Scan`** while active. Uses the shared top-bar project selector (no separate Project ID/Number inputs).
- **Metric cards**: Counts **Agents**, **Agent Engines** (`ReasoningEngine`), **Data Stores**, and **Cloud Run Services**.
- **Scan Log**: Auto-expands on scan start and stays open if an error occurs. Logs tri-region `listAuthorizations` failures individually as `WARNING: Could not fetch authorizations in <loc>: <msg>`.
- **Canvas Toolbar**: **`Graph`** vs **`Table (WCAG)`** segmented toggle, **`Filter resources...`** input, and **Full Screen** toggle (pressing **`Escape`** exits fullscreen canvas mode).
- **Details Panel (`components/architecture/DetailsPanel.tsx`)**: Selecting a node opens the right-hand drawer showing metadata, **`Edge Lineage (N Upstream / N Downstream)`**, a **`Raw Backend Resource JSON`** toggle (`data-testid="toggle-architecture-raw-json"`), **View in Cloud Console**, and type-specific actions:
  - `Agent` → **`Test in Playground`** (navigates to `Engines & Assistants` for that engine)
  - `ReasoningEngine` → **`Direct Query`**
  - `CloudRunService` → **`Test A2A Endpoint`** (navigates to `Page.A2A_TESTER`, which redirects to **`Agent Runtimes`** at `/runtimes` per `components/layout/AppRoutes.tsx`)

![Architecture Topology Canvas — Interactive node graph grouped by resource layer with edge lineage inspection, WCAG table toggle, and raw backend JSON inspection.](../assets/19-architecture.png)

### Node types, scan scope, and known caveats

- **Hard-coded scan scope (`hooks/useArchitectureScanner.ts`)**: Discovery Engine scans `global`, `us`, `eu` (only `default_collection` for data stores and engines); Agent Runtimes scan 9 regions (`us-central1`, `us-east1`, `us-east4`, `us-west1`, `europe-west1`, `europe-west2`, `europe-west4`, `asia-east1`, `asia-southeast1`); Cloud Run scans 5 regions (`us-central1`, `us-east1`, `us-west1`, `europe-west1`, `asia-northeast1`). Resources outside these lists are omitted.
- **No status/health badges on nodes (`components/architecture/Node.tsx`)**: Node accent colors identify **type only**, not uptime.
- **Layout is grouped by `NODE_TYPE_ORDER` rows, not topological call depth**, and **Cancel Scan** discards in-memory results without sending `AbortSignal` to in-flight HTTP calls (`pages/ArchitecturePage.tsx` / `hooks/useArchitectureScanner.ts`).
- **Search isolates nodes**: Filtering hides edges whose endpoints are filtered out; click a node instead of filtering to inspect its full subgraph.
- **Orphan detector**: An engine referencing a deleted or out-of-scope DataStore adds a placeholder `DataStore` node (`error: 'Not found in initial scan'`) and logs a `WARNING` in **Scan Log**.

---

## Latency Testing Lab

Route: `#/latency-lab` (`?tab=benchmark`, `?tab=skill-ab`, `?tab=fan-out`). Sidebar group: **Build & Evaluation**, with sub-links **Latency Benchmark**, **Skill A/B Lab**, and **Fan-Out Inspector**. Also reachable from the **Latency Lab** button in `AssistantDetailView` or inside the Evaluation modal. Source: `pages/LatencyLabPage.tsx` and `services/assistantEvaluationService.ts`.

### What it's for

Provides an end-to-end performance engineering workbench for Gemini Enterprise `:streamAssist`: measuring real client-observed streaming milestones (**`TTFB`**, **`TTFT`**, **`TTFA`**, total duration), isolating multi-store fan-out latency with `dataStoreSpecs`, and measuring **Before vs. After Organizational Skill** speedups alongside 8 automated skill mistake diagnostics.

### Shared header, ScopeBar, and Engine Telemetry Pill Strip

- **`PageHeader` (`pages/LatencyLabPage.tsx`)**: Includes **`🛡️ Open Full Evaluation Studio`**, **`View in Engines & Assistants`**, and **Refresh**.
- **`ScopeBar`**: Choose **Location** (`global`, `us`, `eu`) and **Target Gemini Enterprise App Engine**.
- **Engine Telemetry Pill Strip**: Automatically runs live 5-pillar inspection for the selected engine and displays **5 pills**: **`Architecture Grade`**, **`Fan-Out Latency Risk`**, **`Connected DataStores`**, **`BYOMCP Connectors`**, and **`Active Org Skills`**.

![Latency Testing Lab — Live :streamAssist waterfall benchmarking, Engine Telemetry Pill Strip, and Before/After Skill A/B comparison workspace.](../assets/28-latency-lab.png)

### Tab 1: `1. :streamAssist Latency Benchmark` (`?tab=benchmark`)

1. Configure benchmark queries manually, or click **`Auto-Generate from Attached Sources`** / **`Load Single-Source vs. Fan-Out Probes`**.
2. Optionally expand **`⚙️ Advanced: DataStores & Connectors`** (`data-testid="toggle-advanced-datastore-selector"`):
   - Check/uncheck attached Vertex AI Search DataStores (`toolsSpec.vertexAiSearchSpec.dataStoreSpecs`) or click **`1-Store Direct (<id>)`** / **`Select All`** / **`Clear (Engine Default)`** to quantify multi-store fan-out overhead.
   - Attached BYOMCP tool servers appear in a dedicated note because they scope via Routing Skills / connector tool state rather than `dataStoreSpecs`.
3. Click **`⚡ Run Live :streamAssist Benchmark`**.
4. Inspect results:
   - **Client-Observed Stream Telemetry** banner showing **`Avg 1st Wire Frame (TTFB)`** and sample count `n`.
   - **5 Live Summary Cards**:
     1. **Avg End-to-End Latency** (with Min/Max and Max/`P95`)
     2. **Avg TTFT (1st Thought Chunk)** (`TTFC-Thought`)
     3. **Avg TTFA (1st Answer Chunk)** (showing `+Planner & Retrieval` time)
     4. **Avg Planner Thought Steps** (showing `Answer Streaming Tail`)
     5. **Grounded Citations & Routing** (citation total, `% grounded`, and matched source count)
   - **3-Segment Latency Waterfall** per query: **TTFT (1st Thought Chunk)** → **Planner & Retrieval (`TTFA - TTFT`)** → **Answer Streaming Tail (`Total - TTFA`)**, plus expandable **`Inspect Trace`** (`Planner Reasoning Steps (N)` and `Grounded Answer Preview`).
   - Click **`Export Telemetry (.json)`** to download summary stats and per-query runs.

### Tab 2: `2. Before vs. After Skill A/B Lab` (`?tab=skill-ab`)

1. Pick a Recommended Skill template or Deployed Organizational Skill in `#abSkillSelector` and refine its Display Name, ID, Trigger Description, and `SKILL.md` Instructions.
2. Execute the 3-step loop over identical test queries:
   - **`1. Run Baseline (Before Skill)`**
   - **`2. Deploy / Update Skill`**
   - **`3. Run After Skill & Diagnose`**

> [!CAUTION]
> **`Live Production Impact Warning` (`data-testid="all-users-skill-ab-warning"`):** When `ALL_USERS` Organizational Skills are deployed on the selected engine, clicking **`1. Run Baseline (Before Skill)`** temporarily calls **`:disableAgent`** on any matching enabled skill (and re-enables it in a `finally` block afterward), and **`2. Deploy / Update Skill`** mutates live production Assistant routing across all organization users. Run live Skill A/B toggles during a maintenance window, or use **Shadow Eval Gate** in **Agent Manager** for zero-mutation evaluation.

#### All 8 Automated Skill Mistake Diagnostic Codes

`diagnoseSkillPerformanceAndMistakes` (`services/assistantEvaluationService.ts`) audits drafted/deployed skills and `:streamAssist` A/B runs for **8 diagnostic codes**:

| Code | What triggers it |
|---|---|
| `NO_GROUNDED_ANSWER` | One or more benchmark queries errored, triggered `assistSkippedReasons`, or returned an empty answer body |
| `TRIGGER_VOCABULARY_MISMATCH` | Trigger Description is `< 40` chars or misses key domain tokens present in test queries (or trigger rate `< 50%`) |
| `BROAD_FANOUT_INSTRUCTION` | Instructions encourage searching all sources or lack an explicit Single-Source First rule |
| `MISSING_TARGET_SOURCE_IDENTIFIER` | Target DataStore/BYOMCP IDs are omitted from `SKILL.md`, forcing planner guesswork |
| `THIN_OR_VAGUE_INSTRUCTION` | `SKILL.md` instructions are `< 160` characters |
| `SKILL_INSTRUCTION_CONFLICT` | Detects system-override phrasing, `"strip conversational filler"`, strict single-call caps (`at most 1 retrieval/tool`), disabled connector tools, or Assistant formatting conflicts |
| `BEHAVIORAL_GROUNDING_CONFLICT` | Baseline queries produced citations (`> 0`), but Post-Skill queries dropped to `0` citations |
| `LATENCY_REGRESSION_MULTI_HOP` | Post-Skill latency increased `> 5%` above Baseline |

When a finding provides an automated description or instruction patch, click **`✨ Apply Fix to Skill Draft`** in **Latency Testing Lab** (`pages/LatencyLabPage.tsx`) — or **`🔧 Apply Suggested Fix to Skill Draft`** when running inline benchmarks inside **Evaluation Studio** (`components/assistants/AssistantEvaluationModal.tsx`) — to patch the draft immediately and re-run Step 2 & Step 3.

### Tab 3: `3. DataStore & Connector Fan-Out Inspector` (`?tab=fan-out`)

Lists all attached DataStore IDs, attached BYOMCP connector statuses (`OPTIMAL` vs `NEEDS_ATTENTION` and enabled tool counts), and filtered evaluation findings (`LATENCY_AND_DATASTORES`, `SKILLS_AND_ROUTING`, `BYOMCP_ADVISOR`). Any finding tied to a recommended routing skill includes a **`Benchmark Skill in A/B Lab →`** button that loads that skill directly into Tab 2.

---

## Chapter troubleshooting index

Exact messages and symptoms produced by the modules in this chapter:

| Error / message (verbatim or signature) | Where | Cause | Fix |
|---|---|---|---|
| `No data stores found for the provided configuration.` | Data Stores list | Wrong Location/Collection or none exist | Try `global`, `us`, `eu`; verify collection |
| `Collection Discovery Notice: Could not list custom collections (<msg>). Defaulting to default_collection.` | Data Stores banner | Collection list permission failed | Safe fallback; grant viewer if needed |
| `Data Store creation is taking longer than expected. It is still provisioning in Google Cloud: <op>` | Create Data Store modal | LRO poll reached 5 min | Wait, then click Refresh |
| `GCS upload failed due to bucket CORS policy on gs://<bucket>. See instructions above.` | Data Store import | Missing bucket CORS (`OPTIONS` + `Authorization`) | Run the printed `gcloud storage buckets update` snippet |
| `Failed to delete N data store(s):` | Data Store delete | Permissions or in-use reference | Read per-store error; detach from engine first |
| `Association Discovery Warning: Could not verify Associated Apps...` | Enterprise Connectors | Engine/store lookup failed | Check permissions; confirm topology in **Architecture** |
| `SLA Stale` | Enterprise Connectors row | Latest sync run failed or age `> 2x` refresh interval | Run diagnostics; inspect logs or Dead-Letter Inspector |
| `MALFORMED_JSONL` | GCS Dead-Letter Inspector | Invalid JSON line in GCS dead-letter log | Inspect indicated GCS object and line |
| `MCP endpoint <url> returned HTTP <status>: <body>` | BYO-MCP / Diagnostics | Endpoint down, SSRF-rejected, or auth failed | Verify public HTTPS endpoint and credentials |
| `Validation Failed: N Recent Errors` | Connector Diagnostics | Unhealthy connector with recent error logs (note: `ACTIVE` connectors stay `PASS` with warnings) | Read **Logs & Raw State** and remediation card |
| `Missing 'monitoring.timeSeries.list' permission to view live usage.` | Quota & Cost Estimator | Missing Monitoring Viewer | Grant `roles/monitoring.viewer` |
| `Unavailable` (`Requires monitoring.timeSeries.list & serviceconsumermanagement.quota.get`) | Quota card | Monitoring metric or Service Usage check failed | Enable API and grant both permissions |
| `Failed to auto-discover project-local licenses: <msg>` | Quota license discovery | `listLicenseConfigsUsageStats` failed across regions | Enter licenses manually or grant license viewer |
| `Estimated scan (<X> MB) exceeds the 5,120 MB (5 GiB) FinOps safety guardrail.` | FinOps Cloud Billing | BigQuery table scan too broad | Narrow table/view or partition before querying |
| `No engines found in this location.` | Engines & Assistants / Latency Lab | Wrong location or no apps | Switch `global`, `us`, `eu` in `ScopeBar` |
| `Cloud Build Service Account IAM Roles Needed` | Domains & Vanity URLs | Build/Compute SA lacks Compute LB, Network, or DNS Admin (including on `dnsProjectId`) | Click **`Grant Cloud Build IAM Roles`** |
| `Playground Diagnostics:` | Chat Playground drawer | Non-fatal warning from WIF discovery, linked tools, or session creation | Read bullet inside banner and verify IAM/WIF config |
| `[The agent ignored the greeting as it was not a direct question...]` | Playground | `NON_ASSIST_SEEKING_QUERY_IGNORED` | Ask an information-seeking question |
| `WARNING: Engine '<n>' links to DataStore '<id>' which was not found in the initial scan...` | Architecture Scan Log | Orphaned store or custom-collection reference | Detach store from engine or confirm location |
| `Live Production Impact Warning` | Latency Lab (Skill A/B) | Baseline calls `:disableAgent` on matching `ALL_USERS` skill | Run during maintenance window or use **Shadow Eval Gate** in Agent Manager |
| `NO_GROUNDED_ANSWER` / `BEHAVIORAL_GROUNDING_CONFLICT` / `LATENCY_REGRESSION_MULTI_HOP` | Latency Lab / Evaluation Studio | Skipped query, dropped citations, or Post-Skill slowdown `> 5%` | Review diagnostic card and click **`✨ Apply Fix to Skill Draft`** (or **`🔧 Apply Suggested Fix to Skill Draft`**) |
