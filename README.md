# Gemini Enterprise Manager

A comprehensive, production-grade web console to inspect, configure, test, and govern Google Cloud Gemini Enterprise resources. This application provides a unified operational dashboard for Discovery Engine, Vertex AI Reasoning Engines, Agent Registry (Skills), Data Stores, Cloud Run runtimes, Model Armor safety, Observability, and Enterprise Access Governance.

Built with **React 18**, **TypeScript**, **Vite**, and **Tailwind CSS**, communicating directly with Google Cloud APIs using the **Google API JavaScript Client (`gapi`)** and OAuth 2.0.

---

## Complete Feature Matrix (17 Active Sidebar Modules Across 5 Pillars + Deep-Link Routes)

The left sidebar organizes the console into **17 active modules across 5 operational pillars** (`Apps & Agents`, `Knowledge & Integrations`, `Build & Evaluation`, `Security & Governance`, `Operations & FinOps`) with **12 expandable sub-tab menus (35 sub-links)**, backed by **22 `Page` routes** (`types.ts` and `utils/routeUtils.ts`), a persistent `ScopeBar` (`WorkspaceScopeContext`), a global **`Jump to... ⌘K` Command Palette**, and an interactive 5-chapter **In-App User Guide (`Docs`)** modal (`UserGuideModal.tsx`).

### 🤖 Group 1: Apps & Agents
1. **Engines & Assistants (`/assistant`, `/chat`)**: Configure Discovery Engine apps and default assistants across 8 detail sub-tabs (`Overview`, `Agents`, `Skills`, `User Memories`, `Connected DataStores`, `Notebooks`, `History`, **`Domains & Vanity URLs`** at `/assistant?tab=customize`), plus the streaming chat **Playground**:
   - **Assistant Configuration & Best-Practices Evaluator (`AssistantEvaluationModal.tsx`)**: Live probe scoring (`0–100`, Grade `A–F`) across **5 weighted pillars** (**Retrieval & Fan-Out** 25, **Skills & Query Routing** 20, **Engine & Assistant Config** 25, **Security & Guardrails** 15, **BYOMCP Readiness** 15). Surfaces actionable-only findings (`CRITICAL`, `WARNING`, `INFO`), a **BYOMCP Descriptions & Instructions Advisor** (`✨ Tailor with Gemini`, saving credential-safe `actionConfig.actionParams`), and **1-Click Recommended Query-Routing Skills** (per-datastore + organizational `ALL_USERS` skills).
   - **Domains & Vanity URLs (`/assistant?tab=customize`)**: Provision Public Global External Application Load Balancers (HTTP **302** redirect + managed SSL) or Private Internal Application Load Balancers + Private Cloud DNS + VPC-SC / PSC bundles via Cloud Build or **`Export Terraform (main.tf)`**. Features **Cloud Build service account IAM pre-flight** (`Grant Cloud Build IAM Roles`), **Target Portal CID** auto-discovery, optional cross-project **Cloud DNS Host Project ID (`dnsProjectId`)**, and idempotent provisioning/teardown (`vanityBuildScript.ts`). *(Legacy routes `/domains`, `/custom-domains`, and `/vanity-urls` redirect here automatically.)*
   - **Agent Telemetry & Observability Enforcement (`Agents` tab)**: Real-time coverage tracking (`Observability`, `Sensitive Logging`, preview `User Principal Logging` & `Artifact GCS Bucket`), App Engine vs. Agent telemetry guardrails, and 1-click policy enforcement.
2. **GE Agent Manager (`/agents`)**: Expandable sub-tabs for **Registered Agents** (`/agents?tab=list`) and **Bulk Update** (`/agents?tab=bulk-datasources`):
   - **Fleet View, Lifecycle Governance & Access Proposals**: Switch between a single app or **`All Regions & Engines (Fleet View)`**, inline edit No-Code/ADK/A2A metadata with automatic `lowCodeAgentDefinition` normalization, manage **`Suspend Agent`** / **`Reject Agent`**, inspect **Agent SPIFFE Identity**, and approve/reject **Access Proposals (`AgentIamProposal`)**.
   - **Shadow Eval Gate & 30d Adoption (BQ)**: Run non-destructive Golden Q&A `:streamAssist` regression gates (`ShadowEvalGateModal.tsx`) in ephemeral sessions or overlay 30-day BigQuery query adoption (`gem_accel_user_activity`) + `Zombie` badges.
   - **A2A Auth Manager & Bulk Wizard**: Configure A2A **3LO Auth Manager Callback**, **A2UI Rich UI Extension**, and `authorizationConfig.toolAuthorizations`, execute the 3-step `Bulk Edit / Share / Publish` wizard or export CSV/JSONL/BQ scripts, and run decoupled publish, share (`:shareAgent`), withdraw (`:withdrawAgent`), or transfer-ownership (`:transferAgentOwner`) workflows. *(Legacy `/catalog` redirects here.)*
3. **Agent Runtimes (`/runtimes`)**: Unified `Available Runtimes` inventory (`All | Agent Engine | Cloud Run` segmented filter), absorbing legacy `/cloud-run`, `/dialogflow`, `/a2a-tester`, and `/mcp-servers` redirects:
   - **Vertex AI Agent Engines & Cloud Run (A2A)**: Paginated runtime discovery across 14 GCP regions, on-demand **`Load Session Counts`**, session inspection/deletion, Direct Query playground, A2A Agent Card preview (`/.well-known/agent-card.json` / `/a2a/v1/card`), and agent dependency checks before deletion (`Force Delete & Break N Agent(s)`).
4. **Skills Registry (`/skills`)**: Centralized enterprise skills governance powered by **Google Cloud Agent Registry (`agentregistry.googleapis.com` `v1` GA)**:
   - **Display Name & Description Validation**: Enforces max **64 characters** for Display Name (`&` → `and`, letters/numbers/spaces/hyphens) and max **1,024 characters** for Description (`utils/skillExportUtils.ts`).
   - **Automated Security Scanning, Findings & Revision Rollback**: Configure `custom.skillsScanningEnforcement` Org Policy (`🛡️ Org Scan Policy`), run per-skill scans (`ENABLED_BLOCKING` / `ENABLED_NONBLOCKING` / `DISABLED`), triage **Security Findings**, edit `SKILL.md` inline (`Edit SKILL.md`), and roll back revisions (`Restore Revision`).
   - **Multi-Format Export & Gallery Publishing**: Export skills as `.csv`, `.json`, `.jsonl`, or `SKILL.md` (`.md`), author inline or via Cloud Storage `.zip` (`gs://`), and publish to Gemini Enterprise Gallery (`LINK` or inline `SKILL.md` copy) as Organizational (`ALL_USERS`) or Private skills.
5. **Architecture (`/architecture`)**: Interactive React Flow topology graph mapping Project → Locations → Collections → Engines → Assistants → Agents → Reasoning Engines → Data Stores → Authorizations, with a full **WCAG 2.1.1 Keyboard-Accessible Matrix View**, **`Edge Lineage`**, and **`Raw Backend Resource JSON`** inspector.

### 📚 Group 2: Knowledge & Integrations
6. **Connectors & Data Stores (`/datastores`)**: Expandable sub-tabs for **Data Stores** (`/datastores?tab=datastores`) and **Enterprise Connectors** (`/datastores?tab=connectors`, plus `/connectors` redirect):
   - **Data Stores**: Create, edit, and query search/chat stores (Digital, Layout, OCR parsing), GCS (`gs://`) batch import with partial failure reporting, browser file upload, per-store IAM (`SetDataStoreIamPolicyModal`), and live search testing.
   - **159-Connector Validation Catalog & Ops Tooling**: Interactive **Validation Checklist** tab powered by **159 connector profiles**, **1,352 validation items**, and **433 automated diagnostic probes** across 5 JSON catalog files (`node scripts/syncChecklists.mjs --check-only`), **Sync SLA Stale** monitoring, **`GCS Dead-Letter Inspector`** (with formula-safe CSV export), and **`Cloud Monitoring Alerts`** (`DataConnector Sync Failure` & `Daily Quota Threshold Breach`).
   - **BYO-MCP (`custom_mcp`) Wizard & RFC 6901 Citation Mappings**: 3-step **`+ Create BYO MCP Connector`** wizard, live JSON-RPC 2.0 `tools/list` (`Fetch Tools` / `Refresh Tools from MCP`), **4 Domain Presets & Auto-Generate from Tools** saving credential-safe metadata to **`actionConfig.actionParams`** (`mcp_server_description`, `mcp_agent_instructions`, `updateMask=action_config.action_params`), PKCE & HTTP Basic override, Agent Gateway Private Egress, and **RFC 6901 `citation_mappings`** (`items`, `uri`, `title`, `snippet`, `id`).

### 🛠️ Group 3: Build & Evaluation
7. **ADK Studio (`/builder`)**: Expandable sub-tabs for **ADK Agent (Engine)** (`/builder?tab=adk`) and **A2A Function (Cloud Run)** (`/builder?tab=a2a`): Python ADK 2.x / Cloud Run A2A generator across 10 regions, Gemini 3.x **Reasoning Depth** (`HIGH`, `MEDIUM`, `LOW`, `MINIMAL`), Managed MCPs, Code Execution (`BuiltInCodeExecutor`), Graphviz architecture tool, and 1-click Cloud Build deployment.
8. **Latency Testing Lab (`/latency-lab`)**: Expandable sub-tabs for **Latency Benchmark** (`/latency-lab?tab=benchmark`), **Skill A/B Lab** (`/latency-lab?tab=skill-ab`), and **Fan-Out Inspector** (`/latency-lab?tab=fan-out`) measuring live `:streamAssist` **`Avg End-to-End`**, **`TTFT`**, **`TTFA`**, **`TTFB`**, 3-segment waterfalls, and scoped datastore benchmarks.
9. **AI Developer Tools (`/dev-tools`)**: Govern singleton **`DevToolsConfig`** (`google/cloud/discoveryengine/v1main/dev_tools_config_service.proto`) across 6 sub-tabs (**All Policy Domains** `/dev-tools?tab=all`, **Agents & IDE** `?tab=core`, **Browser & Plugins** `?tab=governance`, **MCP Governance** `?tab=mcp`, **Models & Residency** `?tab=models`, **Telemetry & cURL** `?tab=logging`).

### 🛡️ Group 4: Security & Governance
10. **Authorizations (`/authorizations`)**: Expandable sub-tabs for **OAuth Credentials** (`/authorizations?tab=credentials`) and **Workforce Pool Validator** (`/authorizations?tab=wif-validator`), featuring inline **Google Cloud Secret Manager** secret loading, bounded tri-region agent cross-referencing (cached 90s), and active-agent dependency warnings before deletion.
11. **Agent Permissions (`/permissions`)**: Global tri-region IAM scanner distinguishing explicit vs. inherited roles across every engine, assistant, and agent, with Quick Search toolbar, Access Proposals visibility, CSV export, and standalone Python script export.
12. **Model Armor (`/model-armor`)**: Expandable sub-tabs for **Activity Logs** (`/model-armor?tab=logs`), **Policy Configuration** (`/model-armor?tab=policies`), and **Floor Settings & Tester** (`/model-armor?tab=floor_and_tester`):
    - **Exclusion Rules (`Preview`) & Gemini Synthesis**: Configure `DICTIONARY` and `REGEX` exclusions in `filterConfig.filterRuleSettings` across 5 Enterprise Formula Presets, streaming compatibility (`MATCHING_SCOPE_PARTIAL_MATCH` vs. `FULL_MATCH`), 0.5 MB payload limit checks, `dataResidencyCompliant` enforcement, and inline **Evaluate for Exclusion** (`LogEntryCard.tsx`) + **`✨ Smart Analyze with Gemini`**.
    - **Floor Settings & Live Sanitization Tester**: Manage project/regional `floorSetting` enforcement (with regional DLP residency validation) and test live `:sanitizeUserPrompt` / `:sanitizeModelResponse` APIs.
13. **App Config Audit (`/config-audit`)**: Expandable sub-tabs for **Drift & Parity Audit** (`/config-audit?tab=parity`, 5-pillar comparison), **Agent Promotion (dev → prod)** (`/config-audit?tab=promotion`, cross-project agent deployment with resource ID remapping), and **Cloud Audit Logs** (`/config-audit?tab=audit-logs`, querying `cloudaudit.googleapis.com` admin & policy trails with CSV export), plus secret-scrubbed **`Export Project as Terraform (.tf)`**.

### ⚙️ Group 5: Operations & FinOps
14. **Observability (`/observability`)**: Expandable sub-tabs for **Live Activity** (`/observability?tab=live`), **Operational Analytics** (`/observability?tab=operational`), and **Policy & Governance** (`/observability?tab=policy`), powered by Cloud Logging sinks, BigQuery (11 deployed SQL views, **`Main Tables`** zero-write query mode, `Validate Schemas & Views`, **High-Scale Acceleration (`gem_accel_user_activity`)**, **Trace Latency Percentiles `P50 / P95 ms`**, explicit Live vs. Simulated banner, and the **Agent Observability Policy Hub** with Terraform Eventarc Auto-Enabler & Agent Gateway Guidance).
15. **Quota & Cost Estimator (`/quota`)**: Expandable sub-tabs for **Quota & Capacity Simulator** (`/quota?tab=quota` — 8 editions, Pacific midnight PT reset, **Single-User Quota Limit GA** simulator, Edition Entitlements, and live Cloud Monitoring polling) and **FinOps Cloud Billing** (`/quota?tab=finops` — query real BigQuery Cloud Billing Export MTD net spend protected by a zero-cost dry-run scan estimator + `5 GiB` `maximumBytesBilled` guardrail).
16. **Licenses (`/licenses`)**: Manage Discovery Engine user seat assignments and billing allocations across **5 sub-tabs** (**User Assignments** `?tab=user_licenses` with IndexedDB cache + **`+ Assign Emails / CSV`** batch import, **Allocations (Billing)** `?tab=allocations`, **Auto-Licensing & Overage** `?tab=user_store_policy`, **Group Assignments** `?tab=group_assignments` across 4 Cloud Run regions with execution reports & HTTP 412 guard, and inline **Automated Pruner** `?tab=automated_pruner`), plus CSV / BigQuery Table export.
17. **Backup & Recovery (`/backup`)**: Granular GCS (`gs://`) JSON snapshot and selective restore across 8 resource cards (`backupSchemaValidator.ts` validation, paginated GCS, 13-field Assistant settings restore, cross-instance datastore/connector/authorization rewriting, NotebookLM `:interactSources` fallback, and disaster recovery runbook).

---

## Least-Privilege IAM Roles Reference

To enforce Google Cloud security best practices, grant users and service accounts only the roles necessary for their intended workflows:

| Feature / Module | Minimum Required IAM Roles | Purpose |
| :--- | :--- | :--- |
| **Discovery Engine / Agents / Assistants** | `roles/discoveryengine.editor` (or `roles/discoveryengine.admin`) | Manage search engines, assistants, datastores, skills, and agents |
| **Vertex AI Reasoning Engines** | `roles/aiplatform.user` | Query and inspect Vertex AI Reasoning Engines |
| **Skills Registry** | `roles/agentregistry.editor` | Upload, version, activate, and delete central Agent Registry skills |
| **Cloud Run Agent Deployments** | `roles/run.developer` + `roles/iam.serviceAccountUser` | Deploy and query containerized agents on Cloud Run |
| **Cloud Build (ADK & Redirect Deployments)** | `roles/cloudbuild.builds.editor` | Trigger automated container builds and redirect infrastructure jobs |
| **Redirect & Private Routing URL (Cloud Build SAs)** | `roles/compute.loadBalancerAdmin` + `roles/compute.networkAdmin` + `roles/dns.admin` | Granted to `{projectNumber}-compute@developer.gserviceaccount.com` and `{projectNumber}@cloudbuild.gserviceaccount.com` (and on `dnsProjectId` for cross-project DNS zones) |
| **Cloud Storage (Backups & Datastores)** | `roles/storage.objectAdmin` | Read/write snapshots, import documents, and stage build sources |
| **Observability & Analytics** | `roles/bigquery.user` + `roles/bigquery.dataViewer` | Query audit log datasets and deploy BigQuery analytics views |
| **Model Armor & Error Logs** | `roles/modelarmor.admin` + `roles/logging.viewer` | Create/`PATCH` safety templates, Exclusion Rules, and read sanitization logs |
| **Quota & Cost Estimator** | `roles/monitoring.viewer` | Query metric time-series via Cloud Monitoring API |
| **API Preflight Health Check** | `roles/serviceusage.serviceUsageConsumer` | Verify enabled APIs on project startup |
| **Comprehensive Admin (Full Access)** | `roles/discoveryengine.admin` + `roles/aiplatform.admin` + `roles/run.admin` | Full administrative control across all 17 sidebar modules |

---

## Quick Start & Local Development

### 1. Prerequisites
- **Node.js** 18+ and **npm** 9+.
- A **Google Cloud Project** with billing enabled.
- The Google Cloud SDK (`gcloud`) installed and authenticated.

### 2. Configure OAuth 2.0 Credentials
1. Navigate to **APIs & Services > Credentials** in the Google Cloud Console.
2. Click **Create Credentials > OAuth client ID**.
3. Select **Web application**.
4. Under **Authorized JavaScript origins**, add:
   - `http://localhost:5173` (Vite dev server)
   - `http://localhost:8080` (production preview)
5. Copy the generated **Client ID**.

### 3. Environment Setup
Copy `.env.example` to `.env.local` and set your Client ID:
```bash
cp .env.example .env.local
```
Or paste your Client ID in `public/config.json`:
```json
{
  "GOOGLE_CLIENT_ID": "your-client-id.apps.googleusercontent.com"
}
```

### 4. Install & Launch
```bash
npm install
npm run dev
```
Open `http://localhost:5173` in your browser.

### 5. Authentication & Preflight
Upon initial launch, you can authenticate using either:
- **Sign in with Google**: One-click OAuth login via Google Identity Services.
- **Manual Access Token**: Useful for sandboxed environments or automated testing:
  ```bash
  gcloud auth print-access-token
  ```
The Readiness Gate runs an optional 4-part **Validate APIs & Permissions** audit verifying 13 required Google Cloud APIs, Discovery Engine Service Agent bindings, 11 caller IAM permissions, and Project Feature Gates (`probeProjectEnrollment`).

---

## Production Deployment to Cloud Run

### Option A: Using Google Cloud Buildpacks (Fastest)
```bash
gcloud run deploy gemini-enterprise-manager \
  --source . \
  --project [YOUR_PROJECT_ID] \
  --region us-central1 \
  --allow-unauthenticated \
  --set-env-vars GOOGLE_CLIENT_ID="[YOUR_CLIENT_ID].apps.googleusercontent.com"
```

### Option B: Docker Container
```bash
# Build container image
docker build -t gcr.io/[YOUR_PROJECT_ID]/gemini-enterprise-manager:latest .

# Push to Container Registry / Artifact Registry
docker push gcr.io/[YOUR_PROJECT_ID]/gemini-enterprise-manager:latest

# Deploy to Cloud Run
gcloud run deploy gemini-enterprise-manager \
  --image gcr.io/[YOUR_PROJECT_ID]/gemini-enterprise-manager:latest \
  --project [YOUR_PROJECT_ID] \
  --region us-central1 \
  --allow-unauthenticated \
  --set-env-vars GOOGLE_CLIENT_ID="[YOUR_CLIENT_ID].apps.googleusercontent.com"
```

---

## Accessibility & Standards (WCAG 2.1 Compliance)

Gemini Enterprise Manager adheres to WCAG 2.1 accessibility standards:
- **Universal Focus Trapping & Modal Navigation**: Every modal, drawer, and flyout incorporates focus trapping, `<Escape>` key dismissal, `role="dialog"`, `aria-modal="true"`, and automatic focus restoration upon closing.
- **Accessible Table Sorting**: All tabular data structures utilize semantic `<button>` triggers within `<th>` elements featuring `aria-sort="ascending" | "descending" | "none"` and descriptive `aria-label` announcements.
- **Icon Controls**: 100% of icon-only buttons include descriptive `aria-label` attributes for screen readers.
- **Motion Sensitivity**: Honors `@media (prefers-reduced-motion: reduce)` by suppressing non-essential animations, transitions, and spinners.
- **Architecture Matrix Fallback (WCAG 2.1.1)**: Full keyboard-navigable tabular matrix view serving as a complete functional alternative to the interactive SVG topology graph.

---

## Verification & Testing

The codebase includes a comprehensive unit, documentation integrity, and catalog synchronization test suite:
```bash
# Type check without emitting
npx tsc --noEmit

# Verify 159-connector checklist catalog synchronization
node scripts/syncChecklists.mjs --check-only

# Run Vitest test suite (including User Guide & Sidebar integrity tests)
npx vitest run

# Production bundle build
npm run build
```

---

## License

Copyright 2024 Google LLC. Licensed under the Apache License, Version 2.0.
