# Chapter 1 — Agent Management

**Who this chapter is for** — Gemini Enterprise administrators and AI developers who need to build, deploy, register, govern, and test agents, enterprise skills, and developer tooling policies. In the left navigation (`components/Sidebar.tsx:297-390`), Gemini Enterprise Manager is organized into **5 pillars and 17 active modules**; this chapter covers the agent-lifecycle modules spanning **Apps & Agents** (`GE Agent Manager`, `Agent Runtimes`, `Skills Registry`) and **Build & Evaluation** (`ADK Studio`, `AI Developer Tools`), including their expandable sidebar sub-tabs.

**What you'll be able to do**

- Register an existing Vertex AI Agent Engine, Cloud Run A2A service, or Low-Code/Workflow agent with Gemini Enterprise, run bulk updates, and test it inline.
- Configure governance controls across agent lifecycles (`Suspend Agent`, `Reject Agent`, `Access Proposals`, SPIFFE identities, and single-user ownership transfers).
- Publish, scan, version, and promote enterprise Skills on `agentregistry.googleapis.com` (`v1` GA).
- Generate complete Python ADK or Cloud Run A2A projects in **ADK Studio**, deploy via Cloud Build, and register straight into Gemini Enterprise.
- Govern Antigravity developer agents, browser actuation allowlists, `/teamwork`/`/swarm`/`/boost` commands, MCP servers, authorized models, and audit telemetry in **AI Developer Tools**.
- Inspect, query, paginate sessions for, and safely delete deployed Vertex AI Agent Engines and Cloud Run A2A services in **Agent Runtimes**.

**Before you start**

| Requirement | Detail |
|---|---|
| Signed in | The app runs entirely in your browser using **your** OAuth access token. Every API call is made as you. |
| Project ID **and** Project Number | Both are set in the header and shared across tabs via `WorkspaceScopeContext` (`context/WorkspaceScopeContext.tsx:19-67`, persisted in `sessionStorage` key `gem-workspace-scope-v1`). **Agent Runtimes** displays the **Project Number** read-only alongside Project ID resolution. |
| A Gemini Enterprise app (engine) | Required for **GE Agent Manager**. The app reads collections using `default_collection` (`pages/AgentsPage.tsx:108-113`), and queries **all assistants** inside the selected engine (not only `default_assistant`). |
| `discoveryengine.googleapis.com` | Enabled. Backs **GE Agent Manager** and **AI Developer Tools**. |
| `aiplatform.googleapis.com` | Enabled. Backs **Agent Runtimes**, ADK deployment, and AI rewrite helpers. |
| `agentregistry.googleapis.com` | Enabled. Backs **Skills Registry** (`v1` GA). |
| `cloudbuild.googleapis.com`, `storage.googleapis.com` | Needed when using the in-app **Deploy...** workflow in **ADK Studio** (plus `run.googleapis.com` and `artifactregistry.googleapis.com` for Cloud Run targets). |
| IAM for in-app deployment | Pre-flight checks in `components/agent-catalog/AgentDeploymentModal.tsx:357-368` and `DeploymentPermissionsCard.tsx:50-101` verify roles on **both** the Cloud Build SA (`{projectNumber}@cloudbuild.gserviceaccount.com`) and Compute SA (`{projectNumber}-compute@developer.gserviceaccount.com`). **Agent Engine target:** `roles/aiplatform.user` and `roles/storage.admin`. **Cloud Run target:** `roles/run.admin`, `roles/iam.serviceAccountUser`, `roles/storage.admin`, and `roles/artifactregistry.writer`. Missing roles can be granted from the modal's **Grant Missing Permissions** button. |
| IAM for managed MCP tools | Generated agents calling Google-managed MCP endpoints need `roles/mcp.toolUser` plus the underlying data role for each service (for example `roles/bigquery.dataViewer` and `roles/bigquery.jobUser`). |
| IAM & allowlisting for AI Developer Tools | Requires `discoveryengine.devToolsConfigs.*` IAM permissions and `GOOGLE_INTERNAL` or `TRUSTED_TESTER` project enrollment on `discoveryengine.googleapis.com/v1alpha`. |

---

## At a glance

These five modules cover the full agent lifecycle — from authoring code and enterprise skill packs to policy governance, runtime operations, and end-user registration:

```mermaid
flowchart LR
  A["ADK Studio — generate ADK / A2A code"] --> B["Agent Runtimes — deployed Agent Engines & Cloud Run A2A"]
  B --> C["GE Agent Manager — register, share, test & govern"]
  C --> D["Users invoke agents in the Gemini Enterprise assistant"]
  E["Skills Registry — v1 GA SKILL.md & gs:// bundles"] -.->|Publish to GE Gallery| C
  F["AI Developer Tools — DevToolsConfig policy singleton"] -.->|Governs IDE, MCP, browser & models| A
```

| Module | Route & Sidebar Sub-Tabs | What it talks to |
|---|---|---|
| **GE Agent Manager** | `/agents` (`?tab=list` **Registered Agents**, `?tab=bulk-datasources` **Bulk Update**) | Discovery Engine `v1alpha` (`discoveryengine.googleapis.com`) & optional BigQuery adoption table |
| **Skills Registry** | `/skills` | Agent Registry `v1` GA (`agentregistry.googleapis.com`) & Discovery Engine for GE promotion |
| **ADK Studio** | `/builder` (`?tab=adk` **ADK Agent (Engine)**, `?tab=a2a` **A2A Function (Cloud Run)**) | Local browser codegen by default; GCS, Cloud Build, Vertex AI / Cloud Run, and Discovery Engine on **Deploy...** or **Register in GE...** |
| **AI Developer Tools** | `/dev-tools` (`?tab=all` **All Policy Domains**, `core` **Agents & IDE**, `governance` **Browser & Plugins**, `mcp` **MCP Governance**, `models` **Models & Residency**, `logging` **Telemetry & cURL**) | Discovery Engine `v1alpha` (`projects/{project}/locations/{location}/devToolsConfig`) |
| **Agent Runtimes** | `/runtimes` | Vertex AI Reasoning Engines (`{region}-aiplatform.googleapis.com`) & Cloud Run services |

Routes are defined in `utils/routeUtils.ts` and `components/layout/AppRoutes.tsx`, and the 5-pillar sidebar navigation is assembled in `components/Sidebar.tsx:297-390`.

---

## GE Agent Manager

### What it's for

This is the agent catalog your end users actually see inside Gemini Enterprise. Whether an agent runs on Vertex AI Agent Engine, on a Cloud Run A2A HTTP endpoint, as a No-Code/Workflow assistant inside Discovery Engine, or as an attached Skill, it becomes discoverable to users only after it is registered, enabled, and shared inside a Gemini Enterprise engine (`app`).

**GE Agent Manager** (`pages/AgentsPage.tsx`) gives administrators one place to register, inspect, bulk-edit, evaluate, share, suspend/reject, test inline, and audit agents across regions.

### The screen, explained

1. **Unified Header & Scope Bar** (`PageHeader` + embedded `ScopeBar` in `pages/AgentsPage.tsx`):
   - **Location selector** (`utils/locations.ts:36-125`): Supports all **10 canonical Gemini Enterprise locations** — 3 multi-regions (`global`, `us`, `eu`) and 7 allowlisted Data Residency (DRZ) regions (`ca`, `br`, `europe-west2`, `asia-northeast1`, `sg`, `in`, `au`).
   - **App (Engine) selector**: Lists Discovery Engine apps in the selected location **plus** **`All Regions & Engines (Fleet View)`** (`__ALL_ENGINES__`), which scans `global`, `us`, and `eu` engines concurrently and tags rows with a `[location / engineId]` origin pill (`pages/AgentsPage.tsx:244-253`).
   - **Sub-tabs (`?tab=`)** (`pages/AgentsPage.tsx:982-1039`):
     - **Registered Agents** (`?tab=list`): Main inventory table, KPI strip, filters, evaluation gate, and registration/inspection workflows.
     - **Bulk Update** (`?tab=bulk-datasources`, panel heading **Bulk Update (IAM, Settings & Datasources)**): Multi-agent panel (`components/agents/BulkAgentDatasourcesPanel.tsx`) for updating IAM/sharing/publishing, model/settings, or swapping/adding/removing connectors and data stores across many agents at once.
2. **First-run empty state**: If no Discovery Engine app exists in the selected region, **GE Agent Manager** shows a setup callout guiding you to create or select an engine.
3. **Hydration warning banner**: After loading the basic agent list across **all assistants** in the selected engine(s) (`pages/AgentsPage.tsx:435-464`), the page hydrates `:getAgentView` and `:getIamPolicy` in bounded background batches with 429 rate-limit circuit breaking (`pages/AgentsPage.tsx:506-601`). If any metadata or IAM fetch fails or pauses, a dismissible amber banner (`data-testid="agents-hydration-warning"`) warns you rather than silently dropping errors.
4. **Restore Deep Research banner**: When Google's built-in `deep_research` agent is absent from the selected engine, a quick banner lets you restore it (`components/agents/AgentList.tsx:839-861`).
5. **KPI Summary Strip (4 cards)** (`components/agents/AgentList.tsx:557-588`):
   - **Total Registered**: Total agents in scope plus the count of distinct runtime/origin entries.
   - **Enabled & Serving**: Count of `ENABLED` agents alongside how many are disabled.
   - **Published Org-Wide**: Count and percentage of agents whose sharing scope is `ALL_USERS`.
   - **Private / Draft**: Count of owner-scoped private/draft agents.
6. **Toolbar & Fleet Operations** (`components/agents/AgentList.tsx:599-836`):
   - **Search, Type Filter & State Filter**: Filter by display name/resource name, Type, or State.
   - **Multi-row Selection Actions**: Selecting checkboxes reveals **Bulk Update Selected (N)** (jumps to `?tab=bulk-datasources` pre-filtered to those agents) and **Delete Selected**.
   - **Shadow Eval Gate** (`ShadowEvalGateModal.tsx`): Upload or paste a Golden Q&A dataset (`.jsonl`, `.json`, or `.csv`) and run a non-destructive `:streamAssist` evaluation in ephemeral sessions against any non-`SKILL` agent, scoring pass rate plus TTFT, average, and P95 latency.
   - **Load 30d Adoption (BQ)** (`components/agents/AgentList.tsx:41-70, 259-370, 641-730`): Queries `{project}.{dataset}.gem_accel_user_activity` (default dataset `gemini_enterprise_logs`) via BigQuery and overlays `{N} queries · {M} users (30d)` badges — or an amber **`Zombie · 0 queries (30d)`** pill on agents with zero 30-day usage.
   - **Bulk Edit / Share / Publish** (`BulkEditSharePublishModal.tsx`): 3-step guided wizard (**1. Select Agents** → **2. Choose What to Edit** across `owner`, `sharing`, `publish`, `metadata`, `model`, `observability`, and `datasources` with CSV upload & per-agent tables → **3. Make Edits & Apply**).
   - **Columns (`N/10`)**: Toggle visibility for `Display Name`, `Status`, `Agent Owner`, `Sharing Scope`, `Agent Type`, `Origin`, `Description`, `Agent ID`, `Created On`, and `Last Modified`, with quick `All` and `Default` presets.
   - **Export / BQ Script** (`ExportAgentRegistryModal.tsx`): Export agent metadata to local CSV/JSON or generate Python/BigQuery inventory scripts.
   - **Register New Agent**: Opens the agent creation form.
7. **Agent Table Row Controls** (`components/agents/AgentList.tsx:1120-1306`):
   - **Inline Rename**: Click the pencil icon beside a custom agent's display name to rename it inline (updates both `displayName` and `lowCodeAgentDefinition.draftDisplayName`).
   - **Type Badges** (`inferLocalAgentType` in `pages/AgentsPage.tsx:466-482`):
     - `isGoogleManagedAgent` (`services/api/discovery/agents.ts:2465-2554`: `managedAgentDefinition`, `GOOGLE`/`SYSTEM` origin, `MANAGED`/`MANAGED_AGENT`/`RESEARCH_ASSISTANT_AGENT` type, or known built-in IDs like `deep_research`, `idea_generation`, `data_insights_agent`, `notebook_lm`, `core_assistant`) → **`MANAGED`** (`Google Built-in` pill).
     - `adkAgentDefinition` → **`ADK`**
     - `a2aAgentDefinition` → **`A2A`**
     - `skillAgentDefinition` → **`SKILL`**
     - `lowCodeAgentDefinition`, `workflowAgentDefinition`, `agentDesignerAgentDefinition`, `noCodeAgentDefinition`, or missing/non-`ENABLED`/`DISABLED` state → **`LOW_CODE`**
   - **Row Buttons**:
     - **Test**: Available for **any non-`SKILL` agent** (`agent.agentType !== 'SKILL'`, even if disabled). Opens an in-page **`ChatWindow` modal** (`pages/AgentsPage.tsx:1081-1103`) targeting that agent directly — you do not leave **GE Agent Manager**.
     - **View** / **View / Edit**: Opens `AgentDetails`.
     - **Protected** vs **Delete**: Google built-in (`Google Built-in`) agents have their selection checkbox disabled and display a **`Protected`** badge instead of **Delete**.

![GE Agent Manager — First-run setup and empty state when no Discovery Engine app exists in the selected region.](../assets/07-agent-manager-firstrun.png)

![GE Agent Manager — Active agent list showing registered agents, their Type, State, Owner/Sharing columns, and row actions.](../assets/08-agent-manager-list.png)

![Register New Agent — The registration form supporting both Vertex AI Agent Engine and HTTP Service (A2A) backends.](../assets/09-agent-register-form.png)

### How to: register a new agent

1. Confirm **Location** and **App** in the top **ScopeBar** (do not leave Fleet View selected when creating a single agent, or pick the target app first).
2. Click **Register New Agent**.
3. Choose the backend type in **Backend Configuration** (`components/agents/form/AgentBackendConfig.tsx`):
   - **Agent Engine (ADK / Reasoning Engine)**: Select an engine from the discovered list or paste the full Vertex AI resource name (`projects/{projectNumber}/locations/{region}/reasoningEngines/{id}`).
   - **HTTP Service / A2A (Cloud Run)**: Enter or pick a discovered Cloud Run service URI (supporting A2A Agent Card auto-fetch, optional `Invocation Authorization` for 3LO delegation, and **Enable A2UI Rich UI Extension** for `https://a2ui.org/specification/v0_9`).
4. Fill in **Display Name**, **Tool Description** (`description` shown to the Gemini Enterprise router), optional **Starter Prompts**, and **Icon** (`publicUri` or Google Fonts Material symbol).
5. Under **Tool Authorizations** (`authorizationConfig.toolAuthorizations`), attach any required OAuth authorization IDs (`projects/{projectNumber}/locations/{loc}/authorizations/{authId}`).
6. Click **Save Agent**.

### How to: view, edit, and govern an existing agent (`View / Edit`)

Clicking **View** or **View / Edit** opens `AgentDetails` (`components/agents/AgentDetails.tsx`), which now organizes every inspection and mutation control into **4 sub-tabs** (`AgentDetails.tsx:1410-1420`) plus header governance actions:

- **Header Lifecycle & Governance Buttons** (`AgentDetails.tsx:1213-1281, 2311-2385`):
  - **Suspend Agent** (shown on custom `ENABLED` agents): Prompts for a mandatory `suspensionReason` and calls `POST ...:suspendAgent`. Suspended agents display an amber reason banner.
  - **Reject Agent** (shown on custom `DISABLED` agents): Prompts for a mandatory `rejectionReason` and calls `POST ...:rejectAgent`. Rejected agents display a rose reason banner.
  - **Migrate to `authorization_config`**: Shown whenever an older agent still uses the deprecated `authorizations` array instead of `authorizationConfig.toolAuthorizations`.
- **Tab 1 — `Overview & Configuration`**:
  - Core metadata grid: `Full Resource Name`, `Agent ID`, `Status` (`Enabled`, `Disabled`, `Suspended`, `Rejected`, `Private`), `Agent Owner`, `Sharing Scope`, `Created On`, `Last Modified`, `Agent Engine`, `Tool Description`, `Authorizations` (showing both `Tool Auth` and `Invocation Auth` when `agentAuthorization` is configured), plus `Suspension Reason` / `Rejection Reason` when applicable.
  - **Agent SPIFFE Identity** card (`AgentDetails.tsx:1479-1513`): Displays `agentIdentityInfo.spiffeId`, `spiffeIdType`, and a **Copy SPIFFE ID** button when Discovery Engine has provisioned a SPIFFE workload identity.
  - For **ADK / A2A agents**: Renders an embedded `AgentForm` to edit backend settings, `agentAuthorization`, A2UI extension (`https://a2ui.org/specification/v0_9`), starter prompts, or icon, plus an A2A Agent Card copy action.
  - For **No-Code / Workflow agents**: Renders inline **Agent Identity & Starter Prompts**, **Low-Code Agent Configuration** (Model selector with a `400 MODEL_NOT_ENABLED` warning banner if the model isn't enabled on the app), and **System Instructions / Prompt** editor.
- **Tab 2 — `Connectors & Data Stores`**:
  - For **No-Code / Workflow agents**: Renders `AgentDatasourceEditor` (`components/agents/AgentDatasourceEditor.tsx`) to add, remove, or swap connector entity stores and Vertex AI data stores, toggle **Auto-deploy/publish**, **`remapEntityStoresOnSwap`**, and **Auto-claim ownership if blocked (403)**. *(Note: `AgentDatasourceEditor` executes changes directly via Discovery Engine API calls and has no cURL preview.)*
  - For **ADK / A2A agents**: Displays read-only **Accessible Data Stores** (`View Data Stores`) discovered from the agent config.
- **Tab 3 — `Sharing & IAM`**:
  - **Publishing, Sharing & Ownership Controls**:
    - **Publish Agent (Keep Private)** / **Republish Agent (Keep Scope)**
    - **Share Agent (Creator)** and **Publish & Share for User (Admin)** (`services/api/discovery/agents.ts`)
    - **3-way Sharing Scope toggle**: **All Users in App** (`ALL_USERS`), **Restricted IAM** (`RESTRICTED`), or **Private (Unshare)** (invokes `withdrawAgent` / `POST ...:withdrawAgent` for No-Code/Workflow/Skill agents, or patches `sharingConfig.scope = 'PRIVATE'`).
    - **Transfer Ownership** (`transferAgentOwner` in `services/api/discovery/agents.ts:2373-2457`): Transfers `agentOrigin` ownership to a new owner. **Important:** Gemini Enterprise restricts ownership transfer strictly to a single user principal (`user:<email>`) or WIF subject (`principal://.../subject/...`); Google Groups, domains, and service accounts are rejected.
  - **Agent IAM Policy**: Click **Get IAM Policy** (calls `GET /v1alpha/{name}:getIamPolicy` via `services/api/iam.ts:417-430`), then click **Edit Policy** to add or remove principals and roles and save (`POST ...:setIamPolicy`).
  - **Access Proposals (`AgentIamProposal`)**: Click **Load Access Proposals** to review pending end-user access requests (`listAgentIamProposals`, `services/api/discovery/agents.ts:1129-1226`), then click **Approve** or **Reject** (rejection requires a reason).
- **Tab 4 — `Raw View & JSON`**:
  - Click **Get View** (`POST ...:getAgentView`) to inspect the flattened runtime view, or view and **Copy JSON** for the full raw `Agent` resource payload.

### Field reference — registration & embedded edit form

| Field | Payload / Behavior | Notes |
|---|---|---|
| **Display Name** | `displayName` | Required. Also supports inline rename on custom rows in the list table. |
| **Tool Description** | `description` | Used by Gemini Enterprise routing to decide when to delegate prompts to this agent. Supports **AI Rewrite**. |
| **Agent Type / Backend** | `adkAgentDefinition` or `a2aAgentDefinition` | Pick **Agent Engine** or **HTTP Service / A2A**. Low-Code/Workflow and Skill agents can be edited/published/withdrawn here, while Skills are published via **Skills Registry**. |
| **Reasoning Engine Resource** | `adkAgentDefinition.provisionedReasoningEngine.reasoningEngine` | `projects/{number}/locations/{region}/reasoningEngines/{id}`. |
| **Agent Card / Invocation URL** | `a2aAgentDefinition.jsonAgentCard` | For A2A agents, fetched or constructed from Cloud Run URI (`hooks/useAgentForm.ts`). |
| **3LO Invocation Auth** | `authorizationConfig.agentAuthorization` | Dedicated per-user invocation OAuth authorization ID (separate from downstream `toolAuthorizations`). |
| **3LO Callback URL Helper** | Copies `https://vertexaisearch.cloud.google.com/validateUserId` | Shown in A2A backend config (`AgentBackendConfig.tsx:383-462`) for configuring GA OAuth 2.0 redirect URIs. |
| **Enable A2UI Rich UI Extension** | Adds `{ uri: 'https://a2ui.org/specification/v0_9' }` to `capabilities.extensions` | Enables A2UI structured card rendering for A2A agents. |
| **Tool Authorizations** | `authorizationConfig.toolAuthorizations` | Array of Authorization resource names. Replaces legacy `authorizations`. |

### Known limitations & gotchas

- **Collection still pinned to `default_collection`:** While **GE Agent Manager** now queries **all assistants** inside each selected engine (`pages/AgentsPage.tsx:435-464`), `collectionId` remains fixed to `default_collection` (`AgentsPage.tsx:108-113`).
- **Fleet View scans multi-regions only (`global`, `us`, `eu`):** When **All Regions & Engines (Fleet View)** is chosen, it aggregates engines across `global`, `us`, and `eu` (`pages/AgentsPage.tsx:244-253`); if you have engines in DRZ regions like `ca` or `europe-west2`, switch **Location** directly to that region.
- **No Dialogflow option in the registration form:** Dialogflow agents cannot be registered through `AgentForm`.
- **Single-user ownership transfer only:** `transferAgentOwner` validates that the target owner starts with `user:` or `principal://` (`agents.ts:2373-2385`). Passing `group:`, `domain:`, or `serviceAccount:` fails client-side validation.
- **`setAgentIamPolicy` throws on non-404 ETag errors:** When saving an IAM policy without a pre-fetched `etag`, `services/api/iam.ts:432-456` fetches the current policy first and re-throws any non-404 error (such as 403) instead of overwriting blindly.
- **Inline edits on No-Code agents modify draft state until published:** Use **Publish Agent** / **Republish Agent** inside **Sharing & IAM** (or **Auto-deploy/publish** in **Connectors & Data Stores**) for draft instruction or datasource changes to go live.

### Troubleshooting

| Symptom / message | Cause | Fix |
|---|---|---|
| Amber `Partial metadata hydration...` or `Paused remaining per-agent IAM ownership...` banner (`agents-hydration-warning`) | `:getAgentView` or `:getIamPolicy` hit 403/404 or 429 quota limits during background enrichment | Check IAM on individual agents or click **Refresh** after rate limits clear. |
| **Edit Policy** is disabled on **Sharing & IAM** | No IAM policy `etag` loaded yet | Click **Get IAM Policy** first. |
| `Transfer Ownership` rejects `group:` or `serviceAccount:` | Discovery Engine owner transfer accepts only individual users or WIF principals | Enter `user:name@domain.com` or `principal://.../subject/...`. |
| `400 MODEL_NOT_ENABLED` banner in Low-Code config | Selected Gemini model is disabled in your app's allowlist or region | Choose an enabled model or check **AI Developer Tools** / **Engines & Assistants**. |
| `Zombie · 0 queries (30d)` badge or BigQuery adoption query fails | `gem_accel_user_activity` has 0 rows for the agent, or dataset/IAM is missing | Verify the dataset name (default `gemini_enterprise_logs`) and `roles/bigquery.jobUser` + `dataViewer`. |
| **Test** button unavailable on a `SKILL` row | Skill agents (`agentType === 'SKILL'`) do not support direct `ChatWindow` testing from **GE Agent Manager** | Test skills inside **Engines & Assistants** / the GE end-user assistant. |

---

## Skills Registry

### What it's for

**Skills Registry** (`pages/SkillsRegistryPage.tsx`) manages enterprise Agent Skills stored in the **Google Cloud Agent Registry (`agentregistry.googleapis.com/v1`, GA)** — reusable `SKILL.md` instruction bundles and Cloud Storage `.zip` skill packages that Gemini Enterprise assistants activate semantically or via `/slash` command.

### The screen, explained

1. **Unified Header & Scope Bar** (`pages/SkillsRegistryPage.tsx:221-576`):
   - **API badge**: Displays `agentregistry.googleapis.com (v1 GA)`.
   - **Location selector**: Uses `<ScopeBar>` synced with `WorkspaceScopeContext` across all **10 `GEMINI_ENTERPRISE_LOCATIONS`** (`global`, `us`, `eu`, `ca`, `br`, `europe-west2`, `asia-northeast1`, `sg`, `in`, `au`).
   - **Header Buttons**: **🛡️ Org Scan Policy**, REST cURL toggle, **Export Skills**, **Refresh**, Cloud Console shortcut, and **+ Publish Enterprise Skill**.
2. **Org Scan Policy panel** (`pages/SkillsRegistryPage.tsx:185-217, 359-417`):
   - Clicking **🛡️ Org Scan Policy** expands a copyable Custom Organization Policy YAML generator for `custom.skillsScanningEnforcement`, letting admins switch between **Require Blocking** (`ENABLED_BLOCKING`) and **Deny Disabled Only**, complete with the `gcloud org-policies set-custom-constraint constraint.yaml` command.
3. **KPI Summary Strip (5 cards)**:
   - **Total Central Skills**
   - **🟢 Active in Catalog**
   - **🟡 Draft / Staging**
   - **🛡️ Blocking Scan**
   - **🏷️ Publishers**
4. **Filter Bar**:
   - Text search, **All Publishers**, **All Statuses**, and **All Scan Policies** (`🛡️ Blocking Scan`, `👁️ Non-Blocking Audit`, `⚪ Scan Disabled`, `✨ Google 1P Verified`).
5. **Skills Table**:
   - Displays `Skill Name & URN` (tagging MCP-synced skills with a `Data Connector MCP` badge), `Publisher`, `Status`, `Auto-Scan Policy`, `Semantic Trigger & Description`, and a single **Inspect** button in `Actions`.
6. **Export Skills Modal** (`components/assistants/ExportSkillsModal.tsx:27-92`, `utils/skillExportUtils.ts:305-390`):
   - Supports **4 export formats**:
     1. **CSV Spreadsheet** (`.csv`)
     2. **JSON Array** (`.json`)
     3. **JSON Lines (`.jsonl`)** (ready for BigQuery / SIEM ingestion)
     4. **SKILL.md Bundle** (`.md`, named `{skill_id}-SKILL.md` for single-skill export)
   - *(Note: `.zip` archive export is not implemented; exports produce `.csv`, `.json`, `.jsonl`, or `.md`.)*

![Skills Registry — Central catalog on Agent Registry v1 GA showing scan policy controls, filters, KPI cards, and Inspect workflow.](../assets/11-skills-registry.png)

### Skill display name normalization, visibility states, and attachment rules

When promoting or deploying skills into Gemini Enterprise (`utils/skillExportUtils.ts:392-494`), the app enforces strict validation and sanitization:

- **Display name normalization (`sanitizeSkillDisplayName`)**:
  - `&` is replaced with ` and `.
  - `/`, `_`, `.`, `:`, `+`, and any remaining disallowed punctuation are converted to **spaces** (not hyphens), consecutive whitespace/hyphens are collapsed, and the result is truncated to **64 characters** (`MAX_SKILL_DISPLAY_NAME_LENGTH = 64`).
- **Description length limit (`validateSkillDescription` / `sanitizeSkillDescription`)**:
  - `MAX_SKILL_DESCRIPTION_LENGTH = 1024` Unicode characters.
- **Native Gemini Enterprise attachment**:
  - Skills published or promoted to Gemini Enterprise attach via **`skillAgentDefinition`** (linking either an Agent Registry URN via `skillAgentDefinition.agentRegistrySkill` or inline instructions via `skillAgentDefinition.instruction`), **not** `workflowAgentDefinition`.

### How to: publish a new enterprise skill

1. Click **+ Publish Enterprise Skill** (`components/registry/PublishSkillModal.tsx`).
2. Optionally pick one of the **3 starter templates** (`🛡️ Brand Voice` / `corporate-brand-voice`, `💼 Sales Proposals` / `enterprise-sales-proposal`, `🚨 IT Incident SRE` / `it-incident-postmortem`), or enter:
   - **Display Name**
   - **Skill ID / Slash Command** (auto-sanitized; the GA resource preview automatically prefixes `private-` so `sales-advisor` creates `private-sales-advisor` unless already prefixed)
   - **Semantic Activation Trigger & Description**
3. Under **Skill Revision Bundle Source**, choose either:
   - **📝 Inline `SKILL.md`**: Write or paste markdown directly (subject to the **1 MB** `MAX_SCAN_SINGLE_FILE_BYTES` single-file scan cap in `services/api/registry.ts:44, 488-491`), **or**
   - **☁️ Cloud Storage ZIP (`gs://`)**: Provide an archive URI (`initialRevision.gcsSource.uri`, must start with `gs://` and end with `.zip`; max **10 MB** uncompressed when auto-scanning is enabled). *(There is no local `.zip` file uploader or Publisher Namespace text box.)*
4. Select **🛡️ Automated Security Scanning Policy** (`scanningConfig.policy`):
   - `ENABLED_BLOCKING` (default — blocks promotion if security findings are detected)
   - `ENABLED_NONBLOCKING` (logs findings without blocking)
   - `DISABLED`
5. Choose **Catalog Availability Status**: `TARGET_STATE_ACTIVE` or `TARGET_STATE_DRAFT`.
6. Click publish. `createRegistrySkill` polls the `v1` GA Long-Running Operation (`resolveRegistryOperationIfNeeded`, every 1500 ms up to 20 polls), then checks the initial revision's `scanResult` immediately and surfaces any blocking findings or scan failures in the modal.

### How to: inspect, edit `SKILL.md`, rollback revisions, or promote to Gemini Enterprise

Click **Inspect** on any row to open `RegistrySkillDetailModal` (`components/registry/RegistrySkillDetailModal.tsx`), which has **4 tabs** plus header/footer actions:

1. **Overview & Specification**:
   - View skill metadata, semantic description, and rendered/source `SKILL.md`.
   - Change the per-skill **🛡️ Automated Security Scanning Policy** (`ENABLED_BLOCKING`, `ENABLED_NONBLOCKING`, `DISABLED`) and click **Apply Policy**.
   - Click **✏️ Edit `SKILL.md`** to update **Display Name**, **Trigger Description**, and **`SKILL.md` Content** in place (including **📂 Import `.md` File**). Saving publishes a new immutable revision via `createRegistrySkillRevision` and updates `defaultRevision` unless blocked or still scanning.
2. **Revisions (`n`)**:
   - Lists paginated revisions (up to 20 pages) with scan state pills (`🛡️ Scan Clean`, `🚨 N Findings`, `⏳ Scanning...`) and an `Active Default` badge.
   - Click **Restore Revision** on any older revision (`restoreRegistrySkillRevision` in `services/api/registry.ts:321-394`) to roll back `defaultRevision` (or republish its inline/`gs://` payload).
3. **🛡️ Security Findings**:
   - Lists paginated findings (severity, `findingClass`, affected `file:lineNumber`) from `listRegistryFindings`. Viewing findings requires `roles/agentregistry.admin`.
4. **Raw JSON Spec**:
   - Inspects the raw `v1` GA JSON skill payload (and header **Export** opens `ExportSkillsModal` pre-scoped to that skill).

**Footer Promotion & Lifecycle Actions** (`RegistrySkillDetailModal.tsx`):

- Choose target **App** from discovered Gemini Enterprise engines.
- Pick attachment mode:
  - **🔗 Link Registry Skill**: Sets `skillAgentDefinition.agentRegistrySkill` to the Agent Registry skill URN.
  - **📄 Copy Inline `SKILL.md`**: Embeds instructions directly via `skillAgentDefinition.instruction`.
- Optionally check **⚡ Pre-install for all** (`defaultAgentUserData: { installed: true, disabled: false }` via `setSkillDefaultInstallForAllUsers`).
- Click **🚀 Publish to GE Gallery** (automatically handles 409 conflicts by updating the existing agent via `updateAgent`, and calls `promoteSkillToOrg`).
- Toggle **🟢 Activate in Company Catalog** / **🟡 Disable in Company Catalog** (`targetState`), or click **Delete Skill** (requires typing `Delete Skill from Registry`).

### Known limitations & gotchas

- **20-page client pagination cap:** `listRegistrySkills`, `listRegistrySkillRevisions`, and `listRegistryFindings` paginate via `nextPageToken` for up to **20 pages** (`services/api/registry.ts:145-159, 260-275, 410-425`), removing the legacy single-page cap while still bounding runaway loops at 20 pages.
- **No local `.zip` upload or `.zip` export:** Publish accepts inline `SKILL.md` (1 MB) or a `gs://...zip` URI (10 MB scanned); exports produce `.csv`, `.json`, `.jsonl`, or `.md` files only.
- **Blocking scans stage `ACTIVE` skills in `DRAFT` temporarily:** When `ENABLED_BLOCKING` is combined with `TARGET_STATE_ACTIVE`, Agent Registry keeps the skill in `STATE_DRAFT` while the LLM scanner runs and promotes it only on 0 findings.
- **Collision suffix helper is random:** If a Skill ID already exists, clicking `Use New ID ({skillId}-v2)` appends a random two-digit `-v{10..99}` suffix (`PublishSkillModal.tsx:346-352`) rather than literally `-v2`.

### Troubleshooting

| Symptom / message | Cause | Fix |
|---|---|---|
| `SKILL.md size (...) exceeds the 1 MB (1048576 bytes) single-file scanning limit` | Inline markdown > 1 MB with scanning enabled | Trim the `SKILL.md` under 1 MB, zip into GCS (`gs://`, up to 10 MB uncompressed), or adjust scanning policy. |
| Skill remains `🟡 Draft` after publishing with `TARGET_STATE_ACTIVE` | Security scan is still running (`⏳ Scanning...`) or found findings under `ENABLED_BLOCKING` | Open **Inspect → 🛡️ Security Findings** (requires `roles/agentregistry.admin`), fix flagged lines with **✏️ Edit `SKILL.md`**, or inspect scan status in **Revisions**. |
| 403 when viewing **🛡️ Security Findings** | Missing `roles/agentregistry.admin` | Grant `roles/agentregistry.admin` on the project. |
| `Failed to fetch enterprise skills from Google Cloud Agent Registry.` | `agentregistry.googleapis.com` disabled, wrong region, or missing IAM | Enable `agentregistry.googleapis.com`, verify the region in `ScopeBar`, and click **Retry**. |
| `Use New ID ({id}-v2)` creates `-v47` instead of `-v2` | Collision helper appends random 2-digit suffix | Type your desired version suffix manually. |

---

## ADK Studio

### What it's for

**ADK Studio** (`pages/AgentBuilderPage.tsx`, page title **`ADK Studio`**) is an interactive, zero-backend code generator and deployment launchpad. Everything you configure in the left pane compiles locally in your browser into runnable Python projects for either:

- **ADK Agent (Engine)** (`?tab=adk`): A Python Agent Development Kit project (`1.35.1` default, or `2.2` Antigravity preview) ready for Vertex AI Agent Engine or Cloud Run container deployment.
- **A2A Function (Cloud Run)** (`?tab=a2a`): A lightweight FastAPI/A2A HTTP wrapper (`main.py`, `Dockerfile`, `requirements.txt`, `env.yaml`) ready for Cloud Run.

### If you don't write code — read this first

1. Start from a **Quick Start Template** (`services/adkTemplates/starterTemplates.ts`: `GCP Logs Reader`, `GCP Health Monitoring Agent`, `GCP Health Monitoring Agent (API Version)`, `GCP BigQuery Expert Agent`, or `GCP Architecture Diagram Agent`) before customizing fields — picking a template resets form fields to that template's baseline.
2. Switching **ADK Agent (Engine)** / **A2A Function (Cloud Run)** or editing fields saves automatically as an in-browser draft. Clicking **Clear Draft** asks for confirmation via `window.confirm` (`hooks/useAgentBuilderState.ts:96-104`) before resetting.
3. For Vertex AI Agent Engine, pick **Deploy...** directly inside the Studio to build and deploy in Cloud Build without installing Python locally — or **Download `.zip`** to customize and run with `adk web` on your workstation.

### The screen, explained

1. **Unified Header & Controls** (`pages/AgentBuilderPage.tsx:360-403`):
   - **Segmented Mode Switch** synced with `?tab=adk|a2a`: **ADK Agent (Engine)** vs **A2A Function (Cloud Run)**.
   - **Clear Draft**: Resets all draft settings after `window.confirm` confirmation.
   - **Check Build Status**: Re-opens active Cloud Build monitoring if the modal was closed.
   - **Partial Discovery Warning (`PartialResultsBanner`)**: Appears at the top if background discovery of Vertex data stores, Cloud Run services, GCS staging buckets, or OAuth authorizations partially fails.
2. **Left Pane — Configuration**:
   - Shared region selection (`AdkBasicSettings.tsx` / `A2aConfigForm.tsx`) stays synchronized with `useWorkspaceScope().gcpRegion` across **10 GCP deployment regions (`BUILDER_GCP_REGIONS`)**: `us-central1`, `us-east1`, `us-east4`, `us-west1`, `europe-west1`, `europe-west2`, `europe-west4`, `asia-northeast1`, `asia-southeast1`, `asia-east1`.
   - **ADK mode** covers Basic Settings, Tool Composition, Security / Model Armor, and Deployment Settings.
   - **A2A mode** covers `Target Cloud Run Project` badge, `Service Name`, `Display Name`, `Provider Organization`, `Model`, `Region`, `System Instruction` (with **AI Rewrite**), `Enable Google Search Tool`, Vertex AI Search Data Store + A2A service sub-tools, `CloudRunAccessSelector`, and `Enable CORS`.
3. **Right Pane — Live Code Preview (`CodePreviewPane.tsx:186-244`)**:
   - Previews `ADK_TABS` (`agent.py`, `deploy_re.py`, `.env`, `requirements.txt`, `README.md`, optional `auth.py` and `tools.py`) or `A2A_TABS` (`main.py`, `Dockerfile`, `requirements.txt`, `env.yaml`).
   - Toolbar state rules:
     - **📋 Copy File** is **always enabled**.
     - **🔗 Register in GE...** is **always enabled**.
     - **📥 Download `.zip`** and **🚀 Deploy...** require a valid Python identifier (`^[A-Za-z_][A-Za-z0-9_]*$`) when in ADK mode.

![ADK Studio — Two-column interactive workbench with agent configuration and tool composition on the left, and live-generated Python ADK project code on the right.](../assets/12-adk-studio.png)

### Configuration reference — Basic settings & Thinking

| Setting | Notes & `HEAD` behavior |
|---|---|
| **ADK Version** | Defaults to **`1.35.1`** (`components/agent-builder/defaultAdkConfig.ts:20`), generating `google-adk[eval]>=2.3.0,<3.0.0` + `google-cloud-aiplatform[adk,agent_engines]>=1.75.0`. Selecting **`2.2`** generates `google-antigravity==0.1.3`. |
| **Agent Name** | Must be a valid Python identifier (`^[A-Za-z_][A-Za-z0-9_]*$`) to enable **Download `.zip`** and **Deploy...** in ADK mode. |
| **Model & Location** | Selecting Gemini 3.x / `3.5` / `latest` models sets `GOOGLE_CLOUD_LOCATION="global"` in `.env` while keeping `DEPLOYMENT_LOCATION` regional (`us-central1` fallback if `global`) so Agent Engine deployment still succeeds (`services/adkTemplates/deployTemplate.ts:88-98`). |
| **Thinking Config** (`AdkToolsConfig.tsx:271-308`) | When **Enable Thinking** is on: **Gemini 3.x** (`gemini-3*`, `3.5`, `3.8`, `3.1`) displays a **Reasoning Depth** dropdown (`thinkingLevel`: `HIGH`, `MEDIUM`, `LOW`, `MINIMAL`); **Gemini 2.x** displays **Token Budget** (`thinkingBudget`, `-1` for unlimited). |
| **Deployment Region** | One of the **10 `BUILDER_GCP_REGIONS`** (`AdkBasicSettings.tsx:29-40`), synced with `WorkspaceScopeContext.gcpRegion`. |

### Tool configuration & Live Model Armor guardrail

- **Built-in & Discovery Tools**: Google Search grounding, Discovery Engine Search (`VertexAiSearchTool`), sub-agent A2A calls (`A2AClientTool`), BigQuery Analytics, Python Code Execution (`enableCodeExecution`), Graphviz architecture rendering (`enableGraphvizRendering`), and Email formatting.
- **Google-Managed MCP & Custom MCP Endpoints**: Attach any of the Google-managed MCP endpoints (BigQuery, Cloud Logging, Bigtable Admin, Cloud SQL, Cloud Monitoring, Compute Engine, Firestore, GKE, Resource Manager, Spanner, Developer Knowledge, Maps Grounding) or custom HTTP MCP servers.
- **Cloud API Tools**: Toggle GCP service tools (`cloudApiToolGenerators.ts`) and configure **End-User OAuth Delegation** (`enableOAuth`, `authId`, `allowAdcFallback`).
- **Model Armor `before_model_callback` IS live** (`services/adkTemplates/agentTemplate.ts:496-589`): When a Model Armor template is configured, `agent.py` generates `model_armor_before_model_callback`, resolves the regional (`modelarmor.{loc}.rep.googleapis.com`) or global (`modelarmor.googleapis.com`) endpoint, calls `POST /v1/{template}:sanitizeUserPrompt` using `google.auth.transport.requests.AuthorizedSession`, blocks prompts matching `filterMatchState == "MATCH_FOUND"`, and **fails closed** on API errors unless `MODEL_ARMOR_FAIL_OPEN=true`.

### How to: download and run the agent yourself

1. Click **📥 Download `.zip`** (`utils/agentZipGenerator.ts:101-200`).
2. Extract the archive. In the ADK ZIP, application files live under `app/` (`app/agent.py`, `app/app.py`, `app/deploy_re.py`, `app/requirements.txt`, optional `app/auth.py` and `app/tools.py`) alongside root `.env`, `agent.py`, `Makefile`, `README.md`, `DESIGN_SPEC.md`, `tests/eval/`, `scripts/launch_local.sh`, `scripts/deploy.sh`, and CI configs when enabled.
3. Run locally with `adk web` (or `./scripts/launch_local.sh`, which fetches `gcloud auth print-access-token` and exports it to `$AUTH_ID`), or deploy via `make deploy` / `./scripts/deploy.sh` (`scripts/deploy.sh` checks both `deploy_re.py` and `app/deploy_re.py` and runs `python3 -m app.deploy_re`).

### How to: deploy without a terminal

1. Click **🚀 Deploy...** in the code pane toolbar (`AgentDeploymentModal.tsx`).
2. Verify the **Deployment IAM Readiness** card:
   - **Agent Engine target**: checks `roles/aiplatform.user` and `roles/storage.admin` on **both** `{projectNumber}@cloudbuild.gserviceaccount.com` and `{projectNumber}-compute@developer.gserviceaccount.com`.
   - **Cloud Run target**: checks `roles/run.admin`, `roles/iam.serviceAccountUser`, `roles/storage.admin`, and `roles/artifactregistry.writer` on both service accounts.
   - Click **Grant Missing Permissions** if any check reports missing bindings.
3. Pick or create a GCS staging bucket.
4. For **Cloud Run** deployments triggered via **Deploy...**, the modal automatically synthesizes a **`main.py`** FastAPI/Uvicorn entrypoint wrapping your agent with `to_a2a(agent_obj, cors_origins=["*"])`, appends `uvicorn`, `fastapi`, and `a2a-sdk>=0.0.19` to `requirements.txt`, and generates a fallback **`Dockerfile`** (`CMD ["python", "main.py"]`) if none is provided (`AgentDeploymentModal.tsx:199-219`, `components/agent-catalog/deploymentScripts.ts:82-153`).
5. Click **Start Deployment** to upload the tarball to GCS and launch Cloud Build.

### How to: register straight from the Studio

1. Click **🔗 Register in GE...** (`components/agent-builder/AgentRegisterModal.tsx`).
2. If fetching target Discovery Engine apps or existing OAuth authorizations encounters partial failures, the modal displays an amber **`⚠️ Partial Discovery Warning`** banner (`data-testid="register-modal-fetch-warning"`, `AgentRegisterModal.tsx:280-298`) instead of failing silently.
3. Select the Location, Target App, Agent Engine or A2A URL, Display Name, and Authorizations, and click **Register**.

### Known limitations & gotchas

- **ADK `2.2` `deploy_re.py` still does not deploy to Agent Engine:** Selecting `2.2` generates an Antigravity runner that executes one local `root_agent.chat(test_prompt)` turn and exits without calling `agent_engines.create` (`services/adkTemplates/adkDeployScriptTemplate.ts:21-85`). Use the default `1.35.1` version for real Agent Engine deployments.
- **Downloaded ADK `.zip` vs in-app Cloud Run `Deploy...`:** When `deploymentTarget === "cloud_run"`, clicking **📥 Download `.zip`** writes a `Dockerfile` whose `CMD` runs `gunicorn ... main:app` (`a2aTemplate.ts:347`) **without** generating `main.py` inside the ADK ZIP (`utils/agentZipGenerator.ts:136-138`), whereas clicking **🚀 Deploy...** inside the app synthesizes `main.py` (`to_a2a`) automatically. For local Docker builds from the ADK ZIP, either switch to **A2A Function (Cloud Run)** mode or write `main.py` yourself.
- **`run_connectivity_test` is still a stub:** The Network Management API tool in `cloudApiToolGenerators.ts:182-183` returns `"Not fully implemented in template."` at runtime.
- **BigQuery starter template mismatch:** `GCP BigQuery Expert Agent` (`gcp_bigquery_agent` in `starterTemplates.ts:164-192`) mentions `architecture_diagram_agent` in its system prompt while `enableGraphvizRendering` is `false` (use `GCP Architecture Diagram Agent` when Graphviz rendering is needed).
- **Custom MCP endpoints lack auth headers:** Unlike the 12 Google-managed MCP endpoints, `customMcpEndpoints` have no `header_provider` generated (`services/adkTemplates/agentTemplate.ts`).
- **"Disable ADC fallback" gates `auth.py` only:** MCP header providers and Discovery Engine search helpers still invoke `google.auth.default()` directly.
- **Tools without OAuth fail at runtime unless ADC works:** If `enableOAuth` is off, `tools.py` falls back to returning `"Error: Authentication required."` when user credentials are absent.
- **`deployment/terraform/main.tf` is a placeholder & Makefile hard-codes `us-central1`:** Terraform scaffolding in the ZIP is a single comment line, and `CLOUD_RUN_DEPLOY_REGION` in the generated `Makefile` defaults to `us-central1`.
- **Unit tests compile-check templates (`py_compile`), not runtime execution:** `tests/codegen/codegenMatrix.test.ts` proves generated Python compiles across variants; runtime execution still depends on GCP APIs and IAM.

### Troubleshooting

| Symptom / error text | Cause | Fix |
|---|---|---|
| **Download `.zip`** / **Deploy...** greyed out (note: **Copy File** stays enabled) | Agent Name is not a valid Python identifier | Start with a letter or underscore; use only letters, digits, and underscores. |
| `# {label} cannot be generated with the current settings.` | A template generator threw for an incomplete option | Fill in required sub-fields (e.g., BQ dataset ID or data store ID). |
| Deployment succeeds under ADK `2.2` but no runtime appears | ADK `2.2` `deploy_re.py` runs one local chat turn instead of deploying | Switch back to default ADK version `1.35.1`. |
| Local `docker build` from ADK ZIP (`cloud_run` target) fails on `main:app` | Downloaded ADK ZIP adds `Dockerfile` without `main.py` | Deploy via **🚀 Deploy...** (auto-generates `main.py`), or switch Studio mode to **A2A Function (Cloud Run)**. |
| `⚠️ Partial Discovery Warning` in **🔗 Register in GE...** | Discovery Engine engine/auth lookup failed in one or more locations | Check IAM permissions on `discoveryengine.googleapis.com` or enter resource names manually. |
| Model Armor blocks every prompt with error | `MODEL_ARMOR_TEMPLATE` unreachable or lacks IAM | Grant Model Armor User role to the runtime SA, verify regional/global template name, or set `MODEL_ARMOR_FAIL_OPEN=true` only if intentional. |
| `Not fully implemented in template.` at runtime | `run_connectivity_test` is a template stub | Remove the tool or implement the Connectivity Tests API call yourself. |

---

## AI Developer Tools

### What it's for

As bundled **Gemini Code Assist** entitlements sunset (ending for new subscriptions October 9, 2026 and existing subscriptions March 31, 2027), enterprise developer workflows transition to **Google Antigravity** and **AI Developer Tools** governed through the Discovery Engine `v1alpha` `DevToolsConfig` singleton (`pages/DevToolsPage.tsx`, `services/api/devTools.ts`).

**AI Developer Tools** (`/dev-tools`) provides a region-scoped policy editor and live `GET` / `PATCH` cURL generator for organization-wide developer IDE sandboxing, browser actuation allowlists, `/boost` and `/teamwork`/`/swarm` slash commands, plugins/marketplace controls, MCP server allowlists, authorized 1P/3P models, global data-residency fallbacks, and Cloud Logging audit telemetry.

### The screen, explained

1. **Unified Header, ScopeBar & Master Toggle** (`pages/DevToolsPage.tsx:616-671`):
   - **Location selector**: Embedded `ScopeBar` across all **10 `GEMINI_ENTERPRISE_LOCATIONS`**. Switching locations while edits are pending triggers a `window.confirm` discard guard (`DevToolsPage.tsx:354-372`).
   - **`devToolsEnabled` toggle**: Placed inline inside `ScopeBar` (`Enabled` / `Disabled`).
   - **Header actions**: **Hide cURL / Show cURL**, **Refresh**, **Cloud Console**, and **Save Policy**.
2. **Transition & API Readiness Banners** (`DevToolsPage.tsx:673-784`):
   - **Gemini Code Assist transition banner** (`data-testid="code-assist-sunset-banner"`).
   - **Discovery Engine `v1alpha` API Readiness** (`data-testid="devtools-enrollment-notice"`): Shows `GOOGLE_INTERNAL` or `TRUSTED_TESTER` enrollment status from `useProjectEnrollment` with a **`Re-check Enrollment`** button (`Probing...` while running).
   - **Uninitialized 404 banner** (`data-testid="devtools-uninitialized-banner"`): When `GET /v1alpha/.../devToolsConfig` returns `404`, the page loads clean defaults rather than failing, inviting you to configure policies and click **Save Policy** to initialize the singleton (`DevToolsPage.tsx:398-403`).
3. **Six URL-Synced Policy Domain Tabs (`?tab=`)** (`DevToolsPage.tsx:37-44, 786-792`):
   - **`All Policy Domains`** (`?tab=all`)
   - **`Agents & IDE`** (`?tab=core`)
   - **`Browser & Plugins`** (`?tab=governance`)
   - **`MCP Governance`** (`?tab=mcp`)
   - **`Models & Residency`** (`?tab=models`)
   - **`Telemetry & cURL`** (`?tab=logging`)
4. **Sticky Bottom Unsaved Policy Changes Bar** (`data-testid="devtools-unsaved-bar"`, `DevToolsPage.tsx:1452-1485`):
   - Whenever any toggle, dropdown, allowlist, or model chip is modified, a sticky bar appears at the bottom with **Discard** and **Save Policy**.

![AI Developer Tools — DevToolsConfig policy editor showing policy domain tabs, IDE/browser/MCP/model controls, and live v1alpha cURL preview.](../assets/27-dev-tools.png)

### Policy controls, explained

| Domain Card | API Field (`DevToolsConfig`) | Controls & Validation Rules |
|---|---|---|
| **Antigravity Agent Security** (`agentConfig`) | `sandboxModeEnabled`, `outsideWorkspaceFileAccessPolicy`, `terminalCommandAutoExecutionPolicy` | Enables restricted OS sandboxes (`sandboxModeEnabled`), outside-workspace access (`DENY`, `ALWAYS_ASK`, `NOT_ENFORCED`), and terminal auto-execution (`REQUIRE_REVIEW`, `PROCEED_IN_SANDBOX`, `NOT_ENFORCED`). |
| **Browser Actuation Policy** (`browserConfig`) | `browserEnabled`, `javascriptExecutionPolicy`, `actuationAllowedUrls` | Enables Chromium browser actuation, governs page JS injection (`DISABLED`, `REQUEST_REVIEW`, `NOT_ENFORCED`), and validates newline/comma-separated URLs via `parseAndValidateActuationUrls` (`DevToolsPage.tsx:88-152`): supports exact `https://` URLs **and** wildcard subdomains like `https://*.corp.example.com`; blocks `http://`, embedded credentials, whitespace, and malformed domains. |
| **Slash Commands & Plugins** (`featureConfig` & `pluginConfig`) | `remoteControlEnabled`, `multiagentConfig.boostCommandDisabled`, `multiagentConfig.teamworkPreviewCommandDisabled`, `pluginsDisabled`, `marketplaceDisabled` | `remoteControlEnabled` allows remote workspace attachment. Inverted toggles expose **Enable `/boost` Command** (`!boostCommandDisabled`) and **Enable `/teamwork` & `/swarm` Multi-Agent Commands** (`!teamworkPreviewCommandDisabled` — note `teamworkPreviewCommandDisabled` jointly governs both `/teamwork` and parallel `/swarm` orchestration). `pluginConfig` disables custom plugins (`pluginsDisabled`) and Marketplace installs (`marketplaceDisabled`). |
| **MCP Governance** (`mcpConfig`) | `mcpEnabled`, `mcpAllowlist` | Toggles MCP server connectivity (`mcpEnabled`) and edits `mcpAllowlist` with strict JSON-object validation (`validateMcpAllowlistJson`) plus a **Format JSON** button (`DevToolsPage.tsx:533-537, 1125-1132`) disabled whenever JSON syntax is invalid. |
| **Authorized Models & Residency** (`modelConfig` & `residencyConfig`) | `allowedModels`, `allowedThirdPartyModels`, `residencyConfig.fallbackEnabledLocationIds` | 1P model chips (`gemini-4-neon`, `gemini-4-hydrogen`, `gemini-4-carbon`, `gemini-4-argon`, `gemini-3.8-flash`, `gemini-3.5-flash`, `gemini-2.5-pro`; empty = all 1P models allowed) and 3P opt-in chips (`claude-opus-5-5`, `claude-sonnet-5-5`). Chips unsupported in the active region show an amber **`(regional limit)`** indicator (`isModelSupportedInRegion`, `DevToolsPage.tsx:1234-1256`). When viewing `global`, configure `residencyConfig.fallbackEnabledLocationIds` (`ca`, `br`, `in`, `sg`, `au`, `europe-west2`, `asia-northeast1`); `updateMask` includes `residencyConfig` only on `global` (`DevToolsPage.tsx:440-442`). |
| **Compliance Logging** (`loggingConfig`) | `metadataLoggingEnabled`, `promptAndResponseLoggingEnabled` | Controls Cloud Logging metadata audit logs and full prompt/response payload capture. |
| **Live REST / cURL Preview (`v1alpha`)** | `GET` and `PATCH` `devToolsConfig` | Displays ready-to-run `GET` and `PATCH ...?updateMask=...` commands reflecting current unsaved edits, with **`Copy GET`** and **`Copy PATCH`** buttons (`DevToolsPage.tsx:1400-1449`). |

### Known limitations & gotchas

- **Requires `v1alpha` enrollment & IAM:** Unlike GA Discovery Engine surfaces, `devToolsConfig` lives under `/v1alpha/projects/{project}/locations/{location}/devToolsConfig` and requires `GOOGLE_INTERNAL` or `TRUSTED_TESTER` allowlisting alongside `discoveryengine.devToolsConfigs.*` permissions.
- **`residencyConfig` is `global`-only:** You can only edit `residencyConfig.fallbackEnabledLocationIds` and send `residencyConfig` in `updateMask` when **Location** is set to `global`.
- **Inverted boolean wire fields:** In `featureConfig.multiagentConfig`, the API stores `boostCommandDisabled` and `teamworkPreviewCommandDisabled` (true = blocked), while the UI shows positive **Enable** toggles (`DevToolsPage.tsx:461-464`). Check the **Live REST / cURL Preview** when auditing exact JSON payloads.

### Troubleshooting

| Symptom / message | Cause | Fix |
|---|---|---|
| Amber `No DevToolsConfig singleton exists yet in {location} (404)...` banner | Policy singleton has never been initialized in this project/location | Expected on first visit: configure desired controls and click **Save Policy** to create it via `PATCH`. |
| `Invalid actuation URL(s): ... Every entry must be a valid https:// URL.` | Entry uses `http://`, whitespace, username/password, or invalid domain | Use valid `https://` URLs or `https://*.domain.tld` wildcard subdomains (`DevToolsPage.tsx:88-152`). |
| **Format JSON** and **Save Policy** disabled; `mcp-allowlist-error` visible | `mcpAllowlist` is not a valid JSON object (e.g., syntax error or JSON array) | Enter a valid JSON object `{ ... }`, then click **Format JSON** and **Save Policy**. |
| 403 / `PERMISSION_DENIED` on load or save | Missing `discoveryengine.devToolsConfigs.*` IAM or project lacks `GOOGLE_INTERNAL` / `TRUSTED_TESTER` enrollment | Check enrollment with **Re-check Enrollment**, verify Discovery Engine API is enabled, and grant required IAM roles. |
| `(regional limit)` label beside a 1P model chip | Selected region does not natively serve that model | Pick a supported model, switch location to `global`, or opt the region into `residencyConfig.fallbackEnabledLocationIds` under `global`. |

---

## Agent Runtimes

### What it's for

**Agent Runtimes** (`pages/AgentEnginesPage.tsx`) shows the actual deployed runtimes running in your GCP project: **Vertex AI Reasoning Engines (Agent Engines)** and **Cloud Run A2A Services**. Use it to verify deployments, inspect runtime specs and metrics, count and prune sessions, query engines directly without going through Discovery Engine, check dependency mappings back to **GE Agent Manager**, and safely delete unused runtimes.

### The screen, explained

1. **Unified Header & Region ScopeBar** (`pages/AgentEnginesPage.tsx:173-211`):
   - Embedded `<ScopeBar locationLabel="GCP Region">` synced with `WorkspaceScopeContext.gcpRegion` across **14 GCP regions**: `us-central1`, `us-east1`, `us-east4`, `us-south1`, `us-west1`, `northamerica-northeast1`, `europe-west1`, `europe-west2`, `europe-west3`, `europe-west4`, `asia-east1`, `asia-northeast1`, `asia-southeast1`, `australia-southeast1`.
   - Shows Project ID + read-only **Project Number**.
   - Header actions include **`Load Session Counts`**, **Refresh**, and **Cloud Console**.
2. **Table Controls (`Available Runtimes`)** (`components/agent-engines/AgentEnginesTable.tsx:188-255`):
   - Heading reads **`Available Runtimes`** with a `{filtered}/{total}` count badge.
   - Search box (`Filter runtimes by name or ID...`) plus segmented runtime type filter: **`All | Agent Engine | Cloud Run`**.
3. **Pagination, On-Demand Sessions & Surfaced Warnings** (`hooks/useAgentEngines.ts`, `services/api/vertexReasoning.ts:53-66`):
   - **Paginated Reasoning Engines**: `listAllReasoningEngines` (`pageSize=100`, up to 50 pages) fetches all engines across pages rather than stopping at a single page.
   - **On-Demand Paginated Session Counts**: Session counts are no longer fetched automatically on page mount (preventing N+1 quota bursts). Click **`Load Session Counts`** in the header to query `listAllReasoningEngineSessions` (paginated up to 50 pages with bounded concurrency and 429 circuit-breaking).
   - **Surfaced `permissionWarnings` banner** (`useAgentEngines.ts:380-443, 493-498`, `AgentEnginesTable.tsx:274-297`): Failures while scanning Discovery Engine apps/agents (used to determine which runtimes are actively bound) or 429/auth errors while loading session counts now populate the yellow warning banner (`permissionWarnings`) rather than being silently hidden.
4. **Row Actions**:
   - **Engine / Service Name**, **Type / State**, **Active GE Usage**, **Session Count** pill (once loaded), **Direct Query**, **Details / View**, and **Delete** (or batch **Delete Selected**).

![Agent Runtimes — Unified table of Vertex AI Agent Engines and Cloud Run A2A services with runtime filter, on-demand session counts, Direct Query testing, and dependency-aware delete controls.](../assets/13-agent-runtimes.png)

### How to: confirm a deployment landed

1. Open **Agent Runtimes**.
2. Set **GCP Region** to the exact deployment region (for example `us-central1`, since ADK Studio deploys `global` drafts to `us-central1`).
3. Click **Refresh** and filter using **All | Agent Engine | Cloud Run** or the search input.

### How to: inspect an engine, metrics, Agent Card, and sessions

Click a runtime row (or **Details**) to open `EngineDetails` (`components/agent-engines/EngineDetails.tsx:139-288, 445-569`):

- **Header `Agent Card` button**: Fetches the engine's A2A Agent Card (`POST ...:query` / `/a2a/v1/card` via `services/api/vertexReasoning.ts:142`) and opens `AgentCardModal`.
- **Two `<Tabs>` panels**:
  - **`Details`**: Displays resource metadata, Python/package/runtime spec, and **Active Sessions** (auto-loaded on modal open, with a **View Active Sessions** refresh button and **per-session `Delete`** opening `Confirm Session Deletion` — `EngineDetails.tsx:233-255, 506-513`).
  - **`Metrics`**: Displays runtime metrics / telemetry summaries for the Reasoning Engine.

### How to: test an engine without leaving the app

- **Vertex AI Agent Engine (`DirectQueryChatWindow.tsx`)**: Click **Direct Query** on any Agent Engine row. Streams `:streamQuery` directly against Vertex AI (`effectiveUserId` uses `oid:{userProfile.oid}` when signed in or falls back to `sessionId`, `DirectQueryChatWindow.tsx:71`), displays grounding citations, and opens `CurlCommandsModal` via the info icon (`(i)`).
- **Cloud Run service (`CloudRunQueryModal.tsx`)**: Click **Direct Query** on any Cloud Run row. For A2A-tagged services, sends JSON-RPC `method: "message/send"`, and the built-in cURL generator targets **`"${baseUri}/invoke"`** (`CloudRunQueryModal.tsx:68-86`).

### How to: terminate sessions or delete a runtime safely

- **Clear or prune sessions**: Open **Details → Active Sessions** to delete an individual session with confirmation, or use the table's clear-sessions action (which deletes paginated sessions in batches).
- **Dependency-aware Delete (`AgentEnginesModals.tsx:63-170`)**:
  - Clicking **Delete** (single row or multi-row selection) cross-checks the runtime against discovered Gemini Enterprise agents (`agentsByResource`).
  - If one or more GE agents still reference that runtime, the confirmation modal renders a red **`Active Agent Dependency Warning`** box (`data-testid="active-agent-dependency-warning"`) listing every affected agent (`[{loc} / {engine}] → {runtimeDisplayName}`), and renames the confirm button to **`Force Delete & Break N Agent(s)`** so you never orphan a production assistant agent by accident.

### Known limitations & gotchas

- **Cloud Run list error still only logs to console:** While Discovery Engine usage warnings and session-count errors are now surfaced in `permissionWarnings`, Cloud Run listing failures still warn via `console.warn` (`hooks/useAgentEngines.ts:347`), and Cloud Run A2A detection still filters services matching `AGENT_URL`, `PROVIDER_ORGANIZATION`, or `a2a` in the name (`hooks/useAgentEngines.ts:57-61`).
- **A2A Agent Card modal URL note vs query endpoint:** `AgentCardModal.tsx:177` still displays `/.well-known/agent-card.json` in help text while `services/api/vertexReasoning.ts:142` calls `/a2a/v1/card` via `:query`.
- **`DirectQueryChatWindow` vs cURL modal `user_id`:** Live browser streaming uses `oid:{oid}` (`DirectQueryChatWindow.tsx:71`) when profile OID is available, whereas `CurlCommandsModal.tsx:76` prints `"user_id": "{sessionId}"`.

### Troubleshooting

| Symptom / error text | Cause | Fix |
|---|---|---|
| Yellow `permissionWarnings` banner above `Available Runtimes` | GE app/agent enumeration failed or session polling hit 429/403 | Check Discovery Engine IAM (`roles/discoveryengine.viewer`), or wait for quota recovery and re-click **Load Session Counts**. |
| **`Active Agent Dependency Warning`** box & **`Force Delete & Break N Agent(s)`** button | One or more registered Gemini Enterprise agents still point to this runtime | Delete or repoint the listed GE agents in **GE Agent Manager** first, or force-delete intentionally. |
| Missing Cloud Run A2A service in table | Service lacks `AGENT_URL`/`PROVIDER_ORGANIZATION` env vars and `"a2a"` in its name, or Cloud Run list failed in DevTools console | Rename/env-tag the service or paste its URL manually when registering in **GE Agent Manager**. |
| `Reasoning Engine Stream API Error: {status} - {text}` | Direct Query returned 403/404 | Verify `roles/aiplatform.user` and matching GCP region. |
| `Operation timed out after 300s waiting for completion...` | Delete LRO exceeded 60 polls | Wait briefly and click **Refresh**. |

---

## Pages in this group that are not in the sidebar

Several legacy standalone pages from earlier versions have been consolidated into unified modules (`components/layout/AppRoutes.tsx:83-94`, `App.tsx:94-107`, `utils/routeUtils.ts:56-72`):

| Legacy URL / Hash | Current behavior |
|---|---|
| `#/a2a-tester`, `#/cloud-run`, `#/dialogflow`, `#/mcp-servers` | All four now redirect (`<Navigate to="/runtimes" replace />`) to **Agent Runtimes** (`/runtimes`). *(Note: clicking **Test A2A Endpoint** on a Cloud Run node inside **Architecture** (`components/architecture/DetailsPanel.tsx:182`) still navigates via `Page.A2A_TESTER`, which lands on **Agent Runtimes**.)* |
| `#/vanity-urls`, `/domains`, `/custom-domains` | Redirect to **Engines & Assistants** customize tab (`/assistant?tab=customize`). |
| `/catalog`, `/connectors`, `/v_*` | Redirect to **GE Agent Manager** (`/agents`), **Connectors & Data Stores** (`/datastores?tab=connectors`), and **Observability** (`/observability?view=*`) respectively. |
| **`#/chat`** (`Page.CHAT`) | **Only** non-sidebar route that renders a page component directly — renders `AssistantPage` (`components/layout/AppRoutes.tsx:92-93`). |

---

## End-to-end: build, deploy, register, grant, test

This is the complete verified path from zero code to an agent serving users inside Gemini Enterprise:

```mermaid
flowchart TD
  subgraph S1["1. ADK Studio (/builder)"]
    A1["Pick template or enter Agent Name (Python identifier)"] --> A2["Choose Model, Thinking / Reasoning Depth & System Instruction"]
    A2 --> A3["Attach MCP / Search / API tools, OAuth & Model Armor"]
    A3 --> A4{"Deploy method?"}
    A4 -->|In-app Cloud Build| A5["Click Deploy... → Grant Missing Permissions → pick GCS bucket"]
    A4 -->|Local workstation| A6["Click Download .zip → unzip → make install → make deploy"]
  end

  A5 --> B1["Cloud Build deploys Vertex AI Agent Engine (or auto-wraps Cloud Run main.py)"]
  A6 --> B1

  subgraph S2["2. Agent Runtimes (/runtimes)"]
    B1 --> B2["Select deploy GCP Region → Refresh → confirm runtime row"]
    B2 --> B3["Click Direct Query to verify runtime works standalone"]
  end

  subgraph S3["3. GE Agent Manager (/agents)"]
    B3 --> C1["Select Location & App (or use ADK Studio Register in GE...)"]
    C1 --> C2["Click Register New Agent → bind Runtime + Auth IDs → Save Agent"]
    C2 --> C3["View / Edit → Sharing & IAM → Get IAM Policy → Edit Policy (add users/groups)"]
    C3 --> C4["Optionally run Shadow Eval Gate, then click Test (ChatWindow) inline"]
  end
```

> [!TIP]
> After verifying an agent end-to-end, use **Load 30d Adoption (BQ)** in **GE Agent Manager** to spot unused (`Zombie`) agents and **AI Developer Tools** (`/dev-tools`) to standardize org-wide IDE sandboxing, MCP allowlists, and authorized models across engineering teams.

---

## Chapter troubleshooting index

### GE Agent Manager

| Error / symptom | Cause | Fix |
|---|---|---|
| Amber `agents-hydration-warning` banner | `:getAgentView` or `:getIamPolicy` hit 403/404 or 429 circuit breaker | Check IAM permissions on individual agents and click **Refresh**. |
| Empty agent list | Selected engine/location has no assistants in `default_collection`, or wrong region | Switch **Location** (e.g., `us`, `eu`, DRZ region) or choose **Fleet View** (multi-regions). |
| `The 'agent.authorizations' field is deprecated...` | Legacy `authorizations` array on agent | Click **Migrate to `authorization_config`** in `View / Edit`. |
| **Edit Policy** button disabled | No IAM `etag` fetched yet | Click **Get IAM Policy** (uses `GET`). |
| `setAgentIamPolicy` fails after editing policy | `setAgentIamPolicy` re-throws non-404 ETag errors (such as 403) | Ensure `roles/discoveryengine.admin` / IAM policy admin permissions on the agent. |
| `Transfer Ownership` rejects group or service account | Owner transfer accepts single `user:` or WIF `principal://.../subject/...` only | Enter a single user email (`user:name@domain.com`). |
| `400 MODEL_NOT_ENABLED` in Low-Code config | Configured Gemini model disabled in app/region | Pick an enabled model. |
| `Zombie · 0 queries (30d)` badge or BQ adoption error | Zero queries in `gem_accel_user_activity` over 30d or missing dataset/IAM | Verify dataset (`gemini_enterprise_logs`) and BigQuery Viewer/Job User IAM. |

### Skills Registry

| Error / symptom | Cause | Fix |
|---|---|---|
| `SKILL.md size (...) exceeds the 1 MB (1048576 bytes) single-file scanning limit` | Inline markdown > 1 MB with scanning active | Keep inline `SKILL.md` under 1 MB or upload a `gs://...zip` bundle (up to 10 MB uncompressed). |
| Skill stays `🟡 Draft` after choosing `TARGET_STATE_ACTIVE` | Blocking scan still pending or flagged security findings | Open **Inspect → 🛡️ Security Findings** and resolve findings via **✏️ Edit `SKILL.md`**. |
| 403 on **🛡️ Security Findings** tab | Missing `roles/agentregistry.admin` | Grant `roles/agentregistry.admin`. |
| `Use New ID ({id}-v2)` picks `-v{NN}` | Random 2-digit suffix helper | Enter a deterministic Skill ID manually. |
| Promotion fails on missing engine | No GE engine in selected region | Create/select an app in the matching region. |

### ADK Studio

| Error / symptom | Cause | Fix |
|---|---|---|
| **Download `.zip`** / **Deploy...** disabled (**Copy File** stays active) | Invalid Python identifier in Agent Name | Match `^[A-Za-z_][A-Za-z0-9_]*$`. |
| `# {label} cannot be generated with the current settings.` | Missing required tool sub-field | Complete required fields (e.g., BQ dataset ID, data store ID). |
| Deploy "succeeds" but no engine exists | Selected ADK `2.2` | Use default `1.35.1`. |
| Downloaded ZIP `cloud_run` Dockerfile fails on `main:app` | Downloaded ADK ZIP excludes `main.py` | Use **🚀 Deploy...** (auto-generates `main.py`), or switch Studio mode to **A2A Function (Cloud Run)**. |
| `⚠️ Partial Discovery Warning` in **Register in GE...** | Discovery Engine app/auth fetch failed in a location | Check Discovery Engine IAM or enter IDs manually. |
| `Not fully implemented in template.` at runtime | `run_connectivity_test` stub | Remove or implement the tool. |
| `Error: Authentication required.` at runtime | Tools enabled without OAuth or ADC | Enable **End-User OAuth Delegation** or run with valid ADC. |

### AI Developer Tools

| Error / symptom | Cause | Fix |
|---|---|---|
| `No DevToolsConfig singleton exists yet in {location} (404)...` | Singleton not created yet in this location | Configure settings and click **Save Policy** to initialize. |
| `Invalid actuation URL(s): ...` | Non-HTTPS URL, credentials, spaces, or invalid hostname | Use `https://` URLs or `https://*.domain.tld` wildcard subdomains. |
| **Format JSON** / **Save Policy** disabled under MCP | `mcpAllowlist` is invalid JSON or non-object JSON | Fix to a valid JSON object `{ ... }`. |
| `(regional limit)` badge on 1P model chip | Model not natively served in selected location | Use `global` + `residencyConfig.fallbackEnabledLocationIds` or pick a regionally available model. |
| 403 / un-enrolled readiness notice | Missing `discoveryengine.devToolsConfigs.*` IAM or `GOOGLE_INTERNAL`/`TRUSTED_TESTER` allowlist | Grant IAM roles, verify project allowlisting, and click **Re-check Enrollment**. |

### Agent Runtimes

| Error / symptom | Cause | Fix |
|---|---|---|
| Yellow `permissionWarnings` banner | GE agent scan or session count polling hit 403/429 | Fix Discovery Engine / Vertex AI IAM or retry **Load Session Counts** after quota recovery. |
| **`Active Agent Dependency Warning`** & **`Force Delete & Break N Agent(s)`** | Registered GE agents still depend on this runtime | Delete/repoint dependent agents in **GE Agent Manager** before deleting. |
| Cloud Run service missing from table | Lacks `AGENT_URL`/`PROVIDER_ORGANIZATION`/`a2a` naming, or list call failed in browser console | Tag/name the service or paste URI directly in **GE Agent Manager**. |
| `Reasoning Engine Stream API Error: {status} - {text}` | Direct Query failed (403 IAM or 404 region/ID) | Verify `roles/aiplatform.user` and matching region. |
| `Operation timed out after 300s waiting for completion...` | Delete LRO exceeded 60 polls | Wait and click **Refresh**. |
