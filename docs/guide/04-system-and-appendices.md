# Chapter 4 — System: Backup & Recovery, App Config Audit, and Licenses

**Who this chapter is for** — Administrators who have to move a Gemini Enterprise app between
projects, prove that two environments match before a cutover, promote agents from dev to prod,
inspect Cloud Audit Logs, or control who holds a paid seat.

**What you'll be able to do**

- Export your Gemini Enterprise configuration to a Cloud Storage bucket, and restore it into the
  same project or another one.
- Know precisely which resources are captured by each backup card — and which are still omitted.
- Run a 5-pillar parity audit between a source and a destination app, export source infrastructure
  to Terraform (`.tf`), promote registered agents cross-project (`dev → prod`), and inspect live
  `cloudaudit.googleapis.com` admin & IAM policy trails.
- Manage user seats (`+ Assign Emails / CSV`, bulk revoke/delete/assign with typed confirmation,
  BigQuery/CSV export, interactive Billing Account `Distribute`/`Retract`, Auto-Licensing &
  Project Overage Policy, multi-region Group License Assignments, and the inline Automated License
  Pruner).
- Look up any console error message or required GCP API/IAM role in Appendices A and B.

**Before you start**

| Requirement | Detail |
|---|---|
| Signed in | You must be signed in with Google. The app requests `https://www.googleapis.com/auth/cloud-platform`, `https://www.googleapis.com/auth/userinfo.profile`, and `https://www.googleapis.com/auth/userinfo.email` — see `App.tsx:331-334`. |
| Core IAM roles | `roles/discoveryengine.admin` on **both** the source and destination projects for restores, agent promotion, and licence management (or `roles/discoveryengine.viewer` for read-only parity audits). |
| Storage roles | `roles/storage.admin` (or `roles/storage.objectAdmin` + `storage.buckets.list`) on the project that owns the backup bucket. |
| Agent Engine restore | `roles/aiplatform.user` on the target project. |
| Audit Logs & Terraform | `roles/logging.viewer` (or `roles/logging.privateLogViewer`) for **Cloud Audit Logs**; `roles/iam.roleViewer` to include custom IAM roles in Terraform `.tf` exports. |
| Billing & BigQuery | `roles/billing.viewer` on the **billing account** for Allocations; `roles/bigquery.jobUser` + `roles/bigquery.dataEditor` to export licence rosters directly to BigQuery. |
| Auto-pruner / Group deploy | `roles/run.admin`, `roles/cloudscheduler.admin`, `roles/iam.serviceAccountUser`, `roles/serviceusage.serviceUsageAdmin`, plus `roles/cloudbuild.builds.editor` (or download the ZIP and deploy locally with `deploy.sh`). See [Appendix B](#appendix-b--complete-iam--api-prerequisites-matrix). |
| Enabled APIs | Startup validates 13 core APIs; full Chapter 4 functionality also uses `agentregistry`, `cloudscheduler`, `secretmanager`, `cloudidentity`, and `monitoring`. See [Appendix B](#appendix-b--complete-iam--api-prerequisites-matrix). |
| A GCS bucket | Backups are written to a bucket **you already own**. Backup & Recovery never creates one for you. |

> [!IMPORTANT]
> Almost every workflow in this chapter touches **live Google Cloud resources**. Within **App
> Config Audit**, Tab 1 (**Environment Drift & Parity Audit**, plus Terraform `.tf` export) and
> Tab 3 (**Cloud Audit Logs**) are read-only, **whereas Tab 2 (Cross-Project Agent Promotion)
> executes live `createAgent` / `updateAgent` writes in your target project**. Backup restores,
> bucket deletes, and Licenses mutations can create, overwrite, revoke, or delete live resources.
> Read **Known limitations & gotchas** for each tool before running it in production.

---

## At a glance

In the current navigation (`components/Sidebar.tsx:349-389`), **App Config Audit** sits in **Security & Governance**, while **Licenses** and **Backup & Recovery** sit in **Operations & FinOps** (alongside **Observability** and **Quota & Cost Estimator**). You typically sequence them like this during an environment cutover:

```mermaid
flowchart LR
  A["Backup & Recovery<br/>(Operations & FinOps:<br/>export baseline to GCS)"] --> B["Backup & Recovery<br/>(restore Stores, Auths,<br/>Engines & Assistant)"]
  B --> C["App Config Audit<br/>(Security & Governance:<br/>5-pillar Parity + Agent Promotion)"]
  C --> D["Licenses<br/>(Operations & FinOps:<br/>assign or sync seats)"]
  C --> E["App Config Audit<br/>(Cloud Audit Logs & .tf export)"]
  C -. "drift found" .-> B
```

| Console Tab & Group | Mutates anything? | What it touches |
|---|---|---|
| **Backup & Recovery** (**Operations & FinOps**) | Yes — restore creates/updates resources; GCS Delete removes objects permanently | Discovery Engine, Vertex AI Agent Engines, NotebookLM, Cloud Storage |
| **App Config Audit** (**Security & Governance**) | **Tab 1 & Tab 3: Read-only.** **Tab 2 (`Agent Promotion`): Yes — creates or updates target agents** | Discovery Engine (`engines`, `assistants`, `agents`, `dataStores`, `authorizations`, `userStores`), Agent Registry (`skills`), Cloud IAM custom roles (`.tf` export), Cloud Logging (`cloudaudit.googleapis.com`) |
| **Licenses** (**Operations & FinOps**) | Yes — Assign, Revoke, Delete, Prune, Billing `Distribute`/`Retract`, `UserStore`/`Overage` policy patches, Cloud Run/Scheduler deploy | Discovery Engine `userStores` & `projectOverageConfig`, Cloud Billing `licenseConfigs`, BigQuery export, Cloud Run, Cloud Scheduler, Cloud Build, Cloud Identity |

---

## Backup & Recovery

### What it's for

**Backup & Recovery** (`Operations & FinOps → Backup & Recovery`) exports your Gemini Enterprise configuration out of a Google Cloud project into JSON files in a Cloud Storage bucket, and restores them into the same project or another one. It is how you clone a working setup into a new environment or keep a snapshot before a risky change.

It is a **configuration** backup, not a document-corpus backup. It captures engine, assistant, agent, data store schema/config, and authorization definitions, plus per-user NotebookLM/session exports — not your underlying indexed search corpus.

### The screen, explained

The page is structured in five bands — see `pages/BackupPage.tsx`:

1. **Page header** (`pages/BackupPage.tsx:149-168`) — includes a dynamic **Cloud Console** button linking directly to `https://console.cloud.google.com/storage/browser/<bucket>?project=<projectId|projectNumber>` when a bucket is selected (or to GCS Browser when none is selected).
2. **Resource Discovery Warnings banner** (`pages/BackupPage.tsx:170-194`) — dismissible amber banner surfaced automatically whenever background bucket, backup-file, Discovery Engine app, or Vertex AI Agent Engine discovery calls fail (instead of leaving dropdowns silently blank).
3. **Configuration header (`BackupConfigHeader`)** (`components/backup/BackupConfigHeader.tsx`) — **5 fields** (`Target Location (Discovery)`, `Target Gemini Enterprise App`, `Agent Engine Location`, `Target Agent Engine`, `Backup Bucket (GCS)`). Project ID and Project Number live in the global top bar (`WorkspaceScopeContext`) and sync into Backup & Recovery automatically.
4. **Metadata Scope Notice** (`pages/BackupPage.tsx:199-214`) — standing banner reminding you that configuration metadata, not indexed documents, is backed up.
5. **Eight backup/restore cards + Live Log Console** (`pages/BackupPage.tsx:55-120`, `components/backup/BackupLogConsole.tsx`) — each card shares `components/backup/BackupRestoreCard.tsx`, with live step-by-step output below (cleared at the start of every new run).

Every card exposes identical controls (`components/backup/BackupRestoreCard.tsx`):

| Control | Behaviour |
|---|---|
| **Backup** | Runs the export to GCS. Button label switches to **Backing up to GCS...** while in flight. |
| **-- Select Backup File --** | Paginated dropdown of matching backup objects in the selected bucket, filtered by filename prefix/substring. |
| **Restore** | Enabled once a file is selected. Runs schema validation, then opens either a selective item picker or confirmation modal (except **Chat History**, which opens the offline Archive Viewer). |
| **Download** | Downloads the selected JSON object locally via raw `fetch()`. |
| **Delete** | Permanently deletes the selected GCS object after you type the exact filename in a confirmation modal. |
| ⓘ | Displays the equivalent REST `curl` examples (for backup and restore), including both **Single Agent Engine** `Backup:ReasoningEngine` and `Restore:ReasoningEngine` commands (`components/curl/systemCurlCommands.ts:519-526`). |

![Backup & Recovery — Configuration header with target GCS bucket selector, Discovery/Agent Engine location pickers, and the eight independent resource backup/restore cards.](../assets/24-backup-recovery.png)

### What is actually backed up

All eight cards are configured in `pages/BackupPage.tsx:55-120` and implemented in `services/backup/backupOperations.ts`:

| Card | Scope badge | What the export really contains | GCS filename prefix / match |
|---|---|---|---|
| **All Discovery Resources** | `Global` | Filtered `/default_collection`, paginated **engines** (hydrated via `getEngine`), paginated **data stores** (`services/backup/backupOperations.ts:97-112`), filtered `/default_assistant` (hydrated via `getAssistant`), and paginated **agents** (`services/backup/backupOperations.ts:159-175`). | `agentspace-discovery-backup` |
| **Single Agent Engine** | `Global` | One Vertex AI Reasoning (Agent) Engine definition from the selected **Agent Engine Location** (9 supported regions). | contains `-reasoning-engine-` |
| **Single Assistant** | `Global` | Full `default_assistant` configuration object + all attached **agents** + each agent's **IAM policy**. | contains `-assistant-` |
| **Agents** | `Global` | Attached agent definitions under `default_assistant` + each agent's **IAM policy**. | contains `-agents-` |
| **Data Stores** | `Global` | Paginated data store **configuration objects only** (schema, industry vertical, solution types, content config) — **not indexed documents**. | `agentspace-data-stores-backup` |
| **Authorizations** | `Global` | OAuth 2.0 authorization configs. **Client secrets are never returned by Google's API** and are absent from the JSON. | `agentspace-authorizations-backup` |
| **NotebookLMs** | `User Specific` | Notebooks belonging to the signed-in user, including full inline text/Markdown or `:interactSources` fallback extraction (`services/backup/backupOperations.ts:407-450`). | `agentspace-notebooklm-backup` |
| **Chat History** | `User Specific` | Discovery Engine sessions and Vertex AI Reasoning Engine sessions/events for the signed-in user. | `agentspace-chat-history-backup` |

> [!WARNING]
> **"All Discovery Resources" now includes Data Stores and Agents, but still does not include everything.**
> Verified at `services/backup/backupOperations.ts:58-196`: it captures collections, engines,
> data stores, assistants, and agents, **but still omits**:
> - **Authorizations** (use the **Authorizations** card),
> - **Per-agent IAM policies** (only the **Single Assistant** and **Agents** cards fetch `getAgentIamPolicy`),
> - **Single Agent Engine** (Vertex AI Reasoning Engines),
> - **NotebookLMs** and **Chat History** (user-specific).

### What is NOT backed up

- **Indexed search documents, embeddings, or connector sync payloads.** Data store *definitions* are captured; the indexed corpus is not.
- **OAuth client secrets** on Authorizations. Google omits `clientSecret` on reads, so restores prompt for or re-enter secrets.
- **Licence assignments and billing allocations.** Use **Licenses → Export Data** (CSV or BigQuery).
- **Project-level IAM policy, Model Armor templates, Observability views, Cloud Audit logs, or Cloud Run deployments.**
- **Non-default collections or assistants.** Queries filter strictly to `default_collection` and `default_assistant` (`hooks/useBackupOperations.ts:168-169`).
- **Other users' NotebookLMs and Chat History.** Those two cards are scoped to the currently signed-in OAuth user (`User Specific`).

### How to: back up a resource type

1. Ensure your active **Project ID** and **Project Number** are set in the top console header.
2. In **Backup & Recovery**, select **Target Location (Discovery)** (10 Discovery Engine locations) and **Target Gemini Enterprise App** (or **Agent Engine Location** and **Target Agent Engine** for **Single Agent Engine**).
3. Select a **Backup Bucket (GCS)** from the dropdown. If a warning banner appears above, resolve the listed Storage/Discovery/Vertex IAM or API error.
4. Click **Backup** on the desired card and watch the log console below.

**Expected result:** A timestamped JSON file written at the root of the GCS bucket (e.g., `agentspace-discovery-backup-2026-03-14T09-12-04-517Z.json`) containing `type`, `createdAt`, and `sourceConfig` wrapper fields (`services/backup/backupOperations.ts`).

<details>
<summary>Under the hood — API calls, GCS pagination, and NotebookLM extraction</summary>

- **GCS listing pagination (`services/api/cloudStorage.ts:21-59`):** Both `listBuckets` and `listGcsObjects` loop on `nextPageToken` until exhausted, removing the legacy 1,000-object limit.
- **All Discovery Resources (`services/backup/backupOperations.ts:58-196`):** Lists `collections` (filtered to `/default_collection`), paginates `engines` and hydrates each via `getEngine`, paginates `dataStores`, lists/hydrates `/default_assistant`, and paginates `agents`.
- **NotebookLM `:interactSources` fallback (`services/backup/backupOperations.ts:407-450`, `services/api/notebooks.ts:83-179`):** Prefers inline text (`content`, `text`, `markdownString`, `plainText`, or `extractTextFromTailwindDoc(...)`). When inline text is absent on non-Drive/YouTube/Web sources, calls `POST .../notebooks/{id}:interactSources` (if `GOOGLE_INTERNAL` / `NLME_API_USER` / `SPARK_PREVIEW` enrollment is active). Note that `uploadFileToGcs` and `downloadGcsObject` (`services/api/cloudStorage.ts:88,138`) still use raw `fetch()`.

</details>

### How to: restore a backup into a project

> [!CAUTION]
> Restore writes into whatever project is selected in the top header and the 5-field **Backup
> & Recovery** configuration bar — which may not be the project the backup originated from.
> Always inspect the confirmation modal before typing the target Project ID.

1. Set the top header **Project ID / Number** and the **Backup & Recovery** configuration bar to the **destination** environment.
2. On the card you are restoring, choose a file from **-- Select Backup File --** and click **Restore**.
3. `components/backup/backupSchemaValidator.ts:17-143` validates `obj.type`, required arrays/objects, and agent `iamPolicy.bindings` (`role` + `members[]`) before proceeding, throwing `Invalid backup schema for <section>:` if malformed.
4. For **All Discovery Resources**, **Single Assistant**, **Agents**, **Data Stores**, and **Authorizations**, a **Restore Selection** modal (`components/backup/RestoreSelectionModal.tsx`) opens so you can cherry-pick individual items. Disabled items show the exact block reason (e.g., `ADK` and `A2A` agents are disabled on cross-instance **Agents** card restores with `"Cross-instance RESTORE is only supported for Low-Code agents."` — use **App Config Audit → Cross-Project Agent Promotion** for ADK/A2A cross-project promotion).
5. In the confirmation modal, type the **destination Project ID** and click **Restore into `<project>`**.

**Expected result:** A summary log line (`restored=..., skipped=..., failed=...`). All failed creates or IAM updates now surface `RestoreIncompleteError` (`services/backup/restoreOutcome.ts:92-119`, `hooks/useBackupOperations.ts:680-682,803-815,882-895`) with a red error banner and per-resource failure lines — including on the **Agents** card.

```mermaid
flowchart TD
  A["Click Restore"] --> B["Download JSON from GCS"]
  B --> C{"validateBackupSchema<br/>valid structure & type?"}
  C -- "No" --> X["Abort with: Invalid backup schema for ..."]
  C -- "Chat History" --> CH["Open ChatHistoryArchiveViewer<br/>(read-only offline explorer)"]
  C -- "Yes (other cards)" --> D{"Selective restore<br/>supported?"}
  D -- "Yes" --> E["Restore Selection modal<br/>(ADK/A2A disabled cross-instance on Agents)"]
  D -- "No" --> F["Typed Target Project ID Confirmation"]
  E --> F
  F --> G["Rewrite project/location refs<br/>(preserving regional Vertex AI locations)"]
  G --> H{"Single Assistant?"}
  H -- "Yes" --> H1["PATCH 13 assistant fields via updateAssistant<br/>before creating selected agents"]
  H -- "No" --> I["Create resources / apply IAM"]
  H1 --> I
  I --> J{"Authorization conflict?<br/>('is used by another agent')"}
  J -- "Yes" --> K["Auto-clone Auth (prompt clientSecret)<br/>& retry createAgent"]
  J -- "No" --> L{"any failures?"}
  K --> L
  L -- "Yes" --> M["Red banner + RestoreIncompleteError"]
  L -- "No" --> N["Green completion summary"]
```

<details>
<summary>Under the hood — Single Assistant restore, cross-project rewriting, and auth conflict auto-clone</summary>

- **Single Assistant 13-field restore (`hooks/useBackupOperations.ts:65-126,468-605`):** `buildAssistantRestorePayloadAndMask` writes `displayName`, `description`, `generationConfig`, `customerPolicy`, `styleAndFormattingInstructions`, `googleSearchGroundingEnabled`, `webGroundingType`, `defaultWebGroundingToggleOff`, `vertexAiAgentConfigs`, `enabledActions`, `enabledTools`, `enableEndUserAgentCreation`, and `disableLocationContext` via `api.updateAssistant` before restoring attached agents (and even if the assistant has zero agents).
- **Cross-project reference rewriting (`services/backup/restoreOperations.ts:117-206`):** Rewrites `authorizationConfig.toolAuthorizations`, legacy `authorizations`, `dataStoreSpecs.specs[].dataStore`, `dataConnectors[].name`, and `provisionedReasoningEngine.reasoningEngine`. Vertex AI paths preserve regional endpoints via `isRegionalVertexLocation` (`services/backup/restoreOperations.ts:41-47,194-200`) so `us-central1` / `europe-west1` are never clobbered with `global`, `us`, or `eu`.
- **Authorization conflict auto-clone (`services/backup/restoreOperations.ts:238-331`):** When `createAgent` fails with `'is used by another agent'`, the restorer reads the existing authorization, prompts you for the client secret via `ClientSecretPrompt`, creates `${originalAgentId}-${Date.now().slice(-4)}`, rebinds the agent payload, and retries `createAgent`.

</details>

### How to: inspect Chat History backups (`ChatHistoryArchiveViewer`)

Discovery Engine's `sessions.create` endpoint drops model turns and Vertex AI Reasoning Engine exposes no session import API (`hooks/useChatArchiveRestore.ts`). Clicking **Restore** on **Chat History** therefore opens **ChatHistoryArchiveViewer** (`components/backup/ChatHistoryArchiveViewer.tsx`) directly — a client-side archive explorer where you can:

- Filter sessions by free-text keyword, user principal, app/engine, or date range.
- Render full multi-turn transcripts and inspect raw session JSON.
- Avoid accidental data loss: **no API write is attempted against live sessions**.

### Field reference

Defined in `components/backup/BackupConfigHeader.tsx` and `utils/locations.ts:22-121`:

| Field | What to enter | Required | Options / Default |
|---|---|---|---|
| **Target Location (Discovery)** | Discovery Engine location of the app. | Yes | Dropdown (10 `GEMINI_ENTERPRISE_LOCATIONS`): `global`, `us`, `eu`, `ca`, `br`, `europe-west2`, `asia-northeast1`, `sg`, `in`, `au`. Default `global`. |
| **Target Gemini Enterprise App** | Engine / app ID in the target project. | Yes | Dropdown populated from the active project + location, synced with global workspace scope. |
| **Agent Engine Location** | Vertex AI region for Agent Engines. | Only for **Single Agent Engine** | Dropdown (9 `AGENT_ENGINE_REGIONS`): `us-central1`, `us-east1`, `us-east4`, `us-west1`, `europe-west1`, `europe-west2`, `europe-west4`, `asia-northeast1`, `asia-east1`. |
| **Target Agent Engine** | Reasoning Engine instance in that region. | Only for **Single Agent Engine** | Dropdown populated by listing Reasoning Engines in the chosen region. |
| **Backup Bucket (GCS)** | Existing GCS bucket storing backup JSON files. | Yes | Dropdown populated with full `nextPageToken` pagination. Files are stored at the bucket root. |

*(Target Project ID and Project Number are inherited from the global top header bar.)*

### Known limitations & gotchas

1. **Restoring Agents, NotebookLMs, and Agent Engines always creates new copies.** Only collections, engines, data stores, and authorizations skip `ALREADY_EXISTS` safely; running an Agents, NotebookLM, or Agent Engine restore twice creates duplicate instances.
2. **ADK and A2A agents are blocked on cross-instance restores on the `Agents` card.** `hooks/useBackupOperations.ts:665-671` disables them in the item picker (`Cross-instance RESTORE is only supported for Low-Code agents.`). Use **App Config Audit → Cross-Project Agent Promotion** to promote ADK/A2A/Low-Code agents with ID remapping.
3. **NotebookLM metadata-only sources cannot be re-imported.** If a backed-up NotebookLM source only has metadata (no extracted text/Markdown and no `:interactSources` body), restore skips that source with a warning (`services/backup/restoreOperations.ts:609-742`).
4. **Raw GCS upload/download and direct `getGcsObjectContent` calls bypass `gapiRequest`.** `uploadFileToGcs` and `downloadGcsObject` (`services/api/cloudStorage.ts:88,138`) use raw `fetch()`, and `getGcsObjectContent` (`services/api/cloudStorage.ts:61-76`) calls `gapi.client.request()` directly. An expired token during Upload/Download shows a raw `401` rather than opening the **Session Expired** modal.
5. **Only `default_collection` and `default_assistant` are visible** (`hooks/useBackupOperations.ts:168-169`).
6. **Chat History backup still degrades to summary stubs silently** when an individual `getDiscoverySession` or `getReasoningEngineSession` fetch fails (`services/backup/backupOperations.ts:542-544,570-577`).
7. **The log console wipes on every new operation** and **LRO poll limits apply** (`300s` = `60 × 5s` for Discovery Engine engines; `600s` = `60 × 10s` or 5 consecutive poll failures for Vertex AI Agent Engines, `services/backup/restoreOperations.ts:54-68,490-516`).

### Troubleshooting

| Symptom / exact error text | Cause | Fix |
|---|---|---|
| Amber **Resource Discovery Warnings** banner lists bucket/app/engine errors | Storage, Discovery Engine, or Vertex AI list failed during header load. | Read the named error in the banner (usually disabled API or missing `storage.buckets.list`, `discoveryengine.engines.list`, or `aiplatform.reasoningEngines.list`). |
| `Invalid backup schema for <section>: ...` | JSON fails `validateBackupSchema` (`components/backup/backupSchemaValidator.ts`) — wrong card, truncated JSON, or bad `iamPolicy.bindings`. | Pick a file matching the card or inspect the JSON structure locally. |
| `Restore of <section> did not complete: N of M resource(s) failed.` (`RestoreIncompleteError`) | One or more resources (or agent IAM bindings) failed during restore. | Inspect the per-resource failure lines in the log console (commonly missing target DataStore/Authorization, or missing target IAM). |
| `<Resource> operation timed out after 300s` | Discovery Engine LRO exceeded `60 × 5s` poll budget. | Check the Cloud Console operation status before re-running (re-running agents creates duplicates). |
| `Agent Engine restore timed out after 600s` | Vertex AI Reasoning Engine deployment exceeded `60 × 10s`. | Check Vertex AI Agent Engines in Cloud Console before retrying. |
| `Lost contact with the Agent Engine restore operation after N consecutive polling failures` | Five consecutive poll requests failed. | Verify network stability and `aiplatform.googleapis.com` permissions. |
| `GCS Upload Failed: <status>` / `Failed to download object: <status>` | Raw `fetch()` upload or download failed. | `401`: refresh & re-authenticate; `403`: grant `roles/storage.objectAdmin` on bucket. |
| **Chat History → Restore** opens an archive dialog instead of creating sessions | Intentional design: Discovery/Vertex APIs do not support lossless transcript import. | Search, review, or inspect raw JSON in **ChatHistoryArchiveViewer**. |

---

## App Config Audit

### What it's for

Located under **Security & Governance → App Config Audit** (page heading **App Configuration Audit**, badges **Drift, IaC & Governance** and **Enterprise Cutover Suite** — `pages/ConfigAuditPage.tsx:555-570`), this page has evolved into a three-tab governance and cutover workbench:

1. **Environment Drift & Parity Audit (`?tab=parity`)** — **Read-only** 5-pillar comparison of Baseline (Source) vs. Target (Destination) across Engines & Model Armor policies, Grounding DataStores, Registered Agents & Registry Skills, Authorizations, and Active License counts — plus **`Export Project as Terraform (.tf)`**.
2. **Cross-Project Agent Promotion (dev → prod) (`?tab=promotion`)** — **Actively mutates the destination project** via `createAgent` / `updateAgent`, rewriting DataStore, Connector Collection, Authorization, and ReasoningEngine resource references across environments.
3. **Cloud Audit Logs (Admin Trail) (`?tab=audit-logs`)** — **Read-only** live query workbench over `cloudaudit.googleapis.com` (`ADMIN` and `IAM POLICY` streams) across Discovery Engine, Model Armor, Agent Registry, and Vertex AI.

### The screen, explained

At the top (`pages/ConfigAuditPage.tsx:555-657`), **PageHeader** displays **`Export Project as Terraform (.tf)`** (whenever **Source Environment** has a Project ID/Number on Tab 1) plus **`Export Report (.md)`** and **`Export JSON`** once an audit completes. Immediately below are the three sub-tabs synced via `?tab=` (`parity`, `promotion`, `audit-logs`).

````carousel
![App Config Audit (Setup) — Drift, IaC & Governance header with Export Project as Terraform (.tf), three sub-tabs, and Baseline vs. Target environment selectors.](../assets/25b-config-audit-setup.png)
<!-- slide -->
![App Config Audit (Results) — Completed parity audit displaying overall Parity Readiness score, Matched / Configuration Drift / Missing in Target counters, pillar filter pills, and remediation matrix.](../assets/25-config-audit.png)
````

### What parity checks run — the complete 5-pillar rule catalogue

Checks are defined in `services/configAuditService.ts:150-960` with statuses `MATCH`, `DRIFT`, `MISSING_IN_TARGET`, `INFO`, and `UNKNOWN`:

#### Pillar 1 — Engine, IdP, Model Armor & Grounding (progress `15%` → `28%`)

| Check ID | What it compares | Severity if different | Remediation |
|---|---|---|---|
| `src-engine-inaccessible` / `tgt-engine-inaccessible` | Readability of baseline and destination engines | `UNKNOWN` | Grant `roles/discoveryengine.viewer` (or higher) on both projects. |
| `engine-solution-type` | Engine `solutionType` | `DRIFT` | Recreate destination engine with matching solution type. |
| `engine-search-tier` | `searchEngineConfig.searchTier` | `DRIFT` | Update destination search tier to match cost/quality expectations. |
| `engine-idp-mode` | Workforce Identity Federation / 3P IdP vs Google Identity | `DRIFT` | Align destination Identity Provider configuration. |
| `engine-widget-cid` | Embedded widget `configId` / client ID | `DRIFT` | Align widget settings so embedded sites point at the right config. |
| `location-alignment` | Source region vs destination region | `DRIFT` | Confirm cross-region difference is intentional. |
| `assistant-discovery-error` | Whether `default_assistant` could be fetched on either side | `UNKNOWN` | Grant `discoveryengine.assistants.get` on both projects. |
| `assistant-customer-policy` | `customerPolicy.modelArmorConfig` (`userPromptTemplate`, `responseTemplate`, `failureMode`) and `bannedPhrases` | `MISSING_IN_TARGET` (when source enforces Model Armor and target does not) or `DRIFT` | Attach matching Model Armor template & policy on the destination assistant. |
| `assistant-grounding-flags` | `googleSearchGroundingEnabled`, `webGroundingType`, `defaultWebGroundingToggleOff` | `DRIFT` | Match grounding toggles under **Engines & Assistants**. |

#### Pillar 2 — Grounding DataStores (progress `45%`)

| Check ID | What it compares | Severity | Remediation |
|---|---|---|---|
| `src-datastores-error` / `tgt-datastores-error` | Whether `dataStores` list could be read | `UNKNOWN` | Grant `discoveryengine.dataStores.list`. |
| `no-source-datastores` | Source has zero data stores | `INFO` | Informational. |
| `ds-<id>` | Matches by exact DataStore ID or lowercase `displayName` | `MISSING_IN_TARGET` if absent; `DRIFT` if matched by name under a different ID; else `MATCH` | Restore or recreate missing DataStore and re-index corpus. |

#### Pillar 3 — Registered Agents & Registry Skills (progress `65%`)

| Check ID | What it compares | Severity | Remediation |
|---|---|---|---|
| `src-agents-error` / `tgt-agents-error` | Whether registered agents under `default_assistant` could be read | `UNKNOWN` | Grant `discoveryengine.agents.list`. |
| `no-source-agents` | Source assistant has zero registered agents | `INFO` | Informational. |
| `agent-<id>` | Registered agent presence, agent type (`ADK`, `A2A`, `Low-Code`, `Dialogflow`), and lifecycle state | `MISSING_IN_TARGET` if absent; `DRIFT` if state/type differs; else `MATCH` | Promote the agent using **Tab 2: Cross-Project Agent Promotion**. |
| `src-skills-error` / `tgt-skills-error` | Whether Agent Registry (`agentregistry.googleapis.com/v1`) skills could be read | `UNKNOWN` | Enable `agentregistry.googleapis.com` and grant `roles/agentregistry.viewer`. |
| `no-source-skills` | Source project has no Agent Registry skills | `INFO` | Informational. |
| `skill-<id>` | Presence + `scanningConfig.policy` alignment + `DISABLED` detection (`api.listRegistrySkills` paginates up to 20 pages, `services/api/registry.ts:139-160`) | `MISSING_IN_TARGET` if absent; `DRIFT` if scanning policy differs or `DISABLED` | Register missing skill or enable security scanning policy. |
| `tgt-skill-scan-disabled-<id>` | Target-only Agent Registry skill whose auto-scan policy is `DISABLED` | `DRIFT` | Enable `ENABLED_BLOCKING` or `ENABLED_NONBLOCKING` on target skill. |

#### Pillar 4 — Authorizations (progress `80%`)

| Check ID | What it compares | Severity | Remediation |
|---|---|---|---|
| `src-auths-error` / `tgt-auths-error` | Whether project authorizations could be read | `UNKNOWN` | Grant `discoveryengine.authorizations.list`. |
| `auth-<id>` | Matches by authorization ID or OAuth `clientId` | `MISSING_IN_TARGET` if absent; `DRIFT` if matched by `clientId` under a different ID; else `MATCH` | Recreate authorization and supply its client secret. |

#### Pillar 5 — Licenses & Quotas (progress `95%`)

| Check ID | What it compares | Severity | Remediation |
|---|---|---|---|
| `license-stats-error` | Whether `licenseConfigsUsageStats` could be read | `UNKNOWN` | Grant `discoveryengine.userStores.list` / `licenseConfigs.list`. |
| `license-stats-active` | Active licence counts (`usedLicenseCount ?? assignedCount ?? activeCount`, `services/configAuditService.ts:893-924`) | `DRIFT` (`WARNING`) if source > `0` and target is `0`; else `INFO` | Assign seats in target via **Operations & FinOps → Licenses**. |

*(The earlier bug where Pillar 5 always reported `0 Assigned Users` is fixed.)*

### How the score is calculated

```text
score = max(0, 100 - 15 * (MISSING_IN_TARGET count) - 5 * (DRIFT count))
```

If `actionableChecks === 0` (`score === null`), the verdict is **Unable to assess** (grey); missing either Engine sets score to `0` (`services/configAuditService.ts:953-960`): `90–100` → **Ready for Cutover**, `70–89` → **Minor Remediations Recommended**, `<70` → **Blockers Detected in Target**.

After running **Run Parity Audit**, filter the matrix with pillar chips (`All (N)` or any pillar name), the status dropdown (`All Statuses`, `Differences Only`, `Matches Only` — `pages/ConfigAuditPage.tsx:950-953`), and the `Search audit items...` box. Click any row to expand Diagnostic Details and Recommended Cutover Remediation.

### How to: export source infrastructure as Terraform (`.tf`)

Implemented in `services/configAuditService.ts:1268-1314` and `utils/terraformExporter.ts:665-977`:

1. On **Environment Drift & Parity Audit**, populate **Source Environment (Baseline)** (Project ID/Number and Region Location).
2. Click **`Export Project as Terraform (.tf)`** in the page header.
3. The console discovers:
   - Discovery Engine Apps (`google_discovery_engine_search_engine` / `google_discovery_engine_chat_engine`)
   - Grounding DataStores (`google_discovery_engine_data_store`)
   - Non-deleted project Custom IAM Roles (`google_project_iam_custom_role` from `iam.googleapis.com/v1/projects/{p}/roles?view=FULL`)
   - Assistants, Registered Agents, and OAuth Authorizations emitted as an embedded `local_file` declarative JSON bundle (`gemini-enterprise-declarative-bundle.json`, `file_permission = "0600"`) with OAuth secrets scrubbed to `clientSecret: "REPLACE_WITH_SECRET_MANAGER_VALUE"`.
4. All emitted HCL strings escape `${` and `%{` interpolation sequences via `escapeHclString`. Click **Copy HCL** or **Download .tf** (`<project>-main.tf`).

> [!NOTE]
> If the caller lacks `iam.roles.list`, custom IAM role discovery is silently skipped and the
> remaining infrastructure is still exported (`services/configAuditService.ts:1298-1300`).

### How to: promote agents across projects (`dev → prod`)

Implemented in `pages/ConfigAuditPage.tsx:470-553,1166-1441` and `services/configAuditService.ts:1050-1262`:

1. Open the **Cross-Project Agent Promotion (dev → prod)** sub-tab (`?tab=promotion`).
2. Fill **Source Environment (e.g. dev / staging)** and **Target Environment (e.g. prod)**.
3. Click **Load Source Agents** to inspect agents under `{sourceEngine}/assistants/default_assistant`, then tick the agents to promote and click **Preview JSON** on any row to inspect its transformed payload live.
4. Under **2. Optional Resource ID Remapping**, project IDs/numbers and Discovery Engine locations are rewritten automatically; enter optional `src=tgt` (or `src->tgt`) lines for **DataStore ID Map**, **Connector Collection Map**, **Authorization ID Map**, and **ReasoningEngine ID Map** (supports nested `lowCodeAgentDefinition` tool references too). Leave **Target Reasoning Engine Region (Optional)** blank to preserve the source Vertex AI region, and toggle **Update in-place if matching agent exists in Target** as desired.
5. Inspect **3. Rewritten Target Payload Preview**, then click **Promote N Selected Agent(s) to `<target>`**.
6. Review and confirm inside the **Confirm Cross-Project Agent Promotion** modal (`pages/ConfigAuditPage.tsx:470-553`). Per-agent outcomes report `[CREATED]`, `[UPDATED]`, or `[FAILED]`.

### Cloud Audit Logs (Admin Trail)

The **Cloud Audit Logs (Admin Trail)** sub-tab (`?tab=audit-logs`, `components/audit/AdminAuditTrailPanel.tsx`, `services/api/auditLogs.ts`) provides a live read-only governance audit viewer without leaving the console.

![Cloud Audit Logs (Admin Trail) — Query filters for GCP Project, Time Window, GCP Service, Principal Email, RPC Method, View LQL Filter toggle, Export CSV, and live Admin Activity / IAM Policy audit rows.](../assets/31-cloud-audit-logs.png)

- **Queries:** Calls `POST https://logging.googleapis.com/v2/entries:list` across `logs/cloudaudit.googleapis.com%2Factivity` (`ADMIN`) and `logs/cloudaudit.googleapis.com%2Fpolicy` (`IAM POLICY`) for four monitored services: `discoveryengine.googleapis.com`, `modelarmor.googleapis.com`, `agentregistry.googleapis.com`, and `aiplatform.googleapis.com` (`pageSize=100`, with **Load More Entries** pagination).
- **Filter controls:** **GCP Project ID / Number**, **Time Window** (`Last 24 Hours`, `Last 7 Days`, `Last 30 Days`), **GCP Service** (`All Governance Services` or one service), **Principal Email**, **RPC Method Filter**, plus client-side resource/keyword search.
- **Inspection & Export:** Click any entry row to expand **`protoPayload.request`**, **`protoPayload.response`**, **IAM Policy Delta / Bindings Diff**, and **`Copy protoPayload JSON`**. Click **`View LQL Filter`** to copy the generated Cloud Logging query into Cloud Console, or **`Export CSV (N)`** to download an RFC-4180 CSV (`gemini-enterprise-audit-trail-<project>-<window>.csv`) with spreadsheet formula-injection neutralization.
- **Permissions:** Missing `logging.logEntries.list` displays an explicit HTTP 403 remediation card recommending `roles/logging.viewer` or `roles/logging.privateLogViewer`.

### Field reference (`ProjectEngineSelector`)

Both Tab 1 and Tab 2 share `components/common/ProjectEngineSelector.tsx`:

| Field | What to enter | Required | Options / Notes |
|---|---|---|---|
| **Project ID or Number** | Source or Target GCP project | Yes | Accepts project ID string or numeric project number. |
| **Region Location** | Discovery Engine multi-region / region | Yes | All 10 `GEMINI_ENTERPRISE_LOCATIONS`: `global`, `us`, `eu`, `ca`, `br`, `europe-west2`, `asia-northeast1`, `sg`, `in`, `au`. |
| **Gemini Enterprise App ID** | Engine / app ID | Yes | Toggle between `Select from list` and `Enter manually`. |

### Known limitations & gotchas

1. **DataStores and Registered Agents are single-page (`pageSize=100`).** `services/configAuditService.ts` fetches up to 100 DataStores (`L436,455`) and 100 Registered Agents without pagination loops. (Agent Registry **Skills** *are* paginated up to 20 pages in `services/api/registry.ts:139-160`.)
2. **IdP detection includes a name substring heuristic.** `services/configAuditService.ts:138` still treats `engine.name?.includes('wif')` alongside structured IdP metadata.
3. **Only `default_collection` and `default_assistant` are inspected.**
4. **Pillar 5 checks licence seat counts, not Cloud Monitoring quota limits.**

### Troubleshooting

| Symptom / exact error text | Cause | Fix |
|---|---|---|
| Score shows **Unable to assess** (`UNKNOWN` rows) | Missing read permissions on baseline or target project. | Grant `roles/discoveryengine.viewer` (plus `roles/agentregistry.viewer` for Skills) on both projects. |
| `assistant-customer-policy` flags `MISSING_IN_TARGET` | Baseline assistant attaches a Model Armor template/banned phrases, but target has none. | Attach the matching Model Armor template under **Apps & Agents → Engines & Assistants**. |
| `tgt-skill-scan-disabled-<id>` flags `DRIFT` | A skill in Target Registry has `scanningConfig.policy = DISABLED`. | Enable scanning (`ENABLED_BLOCKING` / `ENABLED_NONBLOCKING`) in **Skills Registry**. |
| Cloud Audit Logs shows HTTP 403 IAM banner | Caller lacks `logging.logEntries.list` on the queried project. | Grant `roles/logging.viewer` (or `roles/logging.privateLogViewer`). |
| Terraform `.tf` omits custom IAM roles | Caller lacks `iam.roles.list` (skipped silently). | Grant `roles/iam.roleViewer` and re-export. |

---

## Licenses

### What it's for

Located under **Operations & FinOps → Licenses** (`pages/LicensePage.tsx`), this tab gives administrators end-to-end control over paid Gemini Enterprise seats: inspecting current licence holders, pre-provisioning net-new emails by CSV, bulk revoking/deleting/reassigning, exporting rosters to CSV or BigQuery, managing Billing Account seat pools, configuring auto-licensing & project overage policies, and deploying automated Group Licensing and Scheduled Pruner Cloud Run services.

### Where the numbers come from

> [!IMPORTANT]
> **User Assignments** reads the **Discovery Engine User Store** (`GET .../userStores/{store}/userLicenses?pageSize=1000`), not Google Workspace Admin SDK or Cloud Identity. Someone in Cloud Identity without a licence assignment record will not appear until assigned (either via **+ Assign Emails / CSV**, auto-register, or Group Licensing).

Fetched rosters are cached in browser IndexedDB (`GeminiLicenseCache` / `user_licenses`) keyed by **`"${projectNumber}:${normalizedLocation}:${userStoreId}"`** (`services/licenseCache.ts:55-64`, preventing cross-location collisions) with a **15-minute TTL** (`DEFAULT_LICENSE_CACHE_TTL_MS = 15 * 60 * 1000`). Use **Sync Now** or **Refresh List** before destructive operations.

### The screen, explained

`pages/LicensePage.tsx` renders `PageHeader` (with **Refresh** and **Cloud Console** buttons) plus an embedded **ScopeBar** for **Location** (all 10 `GEMINI_ENTERPRISE_LOCATIONS`, synced globally via `WorkspaceScopeContext`) and **User Store ID** (`default_user_store`), followed by **five URL-synced sub-tabs** (`?tab=...`):

| Tab (`?tab=`) | Purpose |
|---|---|
| **User Assignments** (`user_licenses`) | Main user table, filtering, `+ Assign Emails / CSV`, bulk Assign/Revoke/Delete, `Export Data` (CSV or BigQuery), and `Prune Inactive`. |
| **Allocation Management (Billing Account)** (`allocations`) | Billing-account subscription seat pools, interactive `Distribute` and `Retract`, permission warning banner, and `DEACTIVATING` grace-period tracking. |
| **Auto-Licensing & Overage Policy** (`user_store_policy`) | `UserStore` auto-register & tier assignment rules, plus `ProjectOverageConfig` prepay wallet eligibility & per-tier PAYG toggles. |
| **Group License Assignments** (`group_assignments`) | Multi-region (4 Cloud Run regions) deployment, on-demand triggers, Execution Reports, and HTTP 412 safety guard for Google Group seat syncing. |
| **Automated License Pruner** (`automated_pruner`) | Inline deployment and configuration panel for the scheduled Cloud Run Service + Cloud Scheduler HTTP OIDC pruner (plus manual prune shortcut). |

![Licenses Management — Embedded Location/User Store scope bar, all 5 sub-tabs, Total Licenses Used KPI card, location-scoped IndexedDB cache status, + Assign Emails / CSV button, and per-user table.](../assets/26-licenses.png)

### Tab 1: User Assignments — assign, CSV import, revoke, delete, export & prune

- **Action bar** (`components/license/UserLicensesTab.tsx`): `Select Target License...` (`Revoke License`, `Delete Users`, `Apply: <displayName> (Exp: YYYY-MM-DD)`), `Apply (N)`, **`+ Assign Emails / CSV`**, `Refresh List`, `Export Data`, `Prune Inactive`, `Setup Auto-Pruner` (navigates directly to Tab 5).
- **Revoke vs. Delete:**
  - **Revoke License** (`deleteUnassignedUserLicenses: false`): removes seat assignment; retains the `UNASSIGNED` user record and history.
  - **Delete Users** (`deleteUnassignedUserLicenses: true`): removes the unassigned user record from the User Store.
- **FIXED — Typed confirmation on ALL bulk actions:** Assigning (`Apply: <license>`), **Revoke License**, and **Delete Users** all open `DestructiveConfirmModal` (`components/DestructiveConfirmModal.tsx:90`, `hooks/useLicenseManagement.ts:588-591`, `components/license/LicenseModals.tsx:219-278`) and require typing exact uppercase **`ASSIGN`**, **`REVOKE`**, or **`DELETE`** (with an optional **Export Selected Users (CSV)** safety backup button).
- **`+ Assign Emails / CSV` (`components/license/BulkAssignCsvModal.tsx`):** Pre-provisions net-new users before first login in batches of `100` (`BULK_ASSIGN_CHUNK_SIZE`). Supports pasting emails/CSVs or uploading `.csv`/`.txt`, auto-detects email columns (`email`, `user_principal`, `upn`, etc.), validates and deduplicates emails, checks live seat headroom via `evaluateSeatCapacity` (blocking submission if `exceedsCapacity` with a red shortfall notice), and requires typing uppercase **`ASSIGN`**.
- **`Export Data` (`components/license/ExportLicenseModal.tsx`):** Exports filtered or full rosters to **CSV** (`gemini_licenses_<project>_<YYYY-MM-DD>.csv`) or directly into a **BigQuery Table** (creates dataset/table with a 7-column schema and streams rows in chunks of 500).
- **Prune Inactive (`components/license/PruneLicensesModal.tsx`):** Client-side dry-run filter by `Inactive threshold (Days)` + `Include never-logged-in users`, CSV dry-run export, case-insensitive `PRUNE` keyword confirmation, and revocation. **FIXED:** pruned users now flip in-place to `UNASSIGNED` in both React state and IndexedDB (`hooks/useLicenseManagement.ts:498-506`).

<details>
<summary>Under the hood — `:batchUpdateUserLicenses` and `updateMask` object quirk</summary>

```http
POST https://discoveryengine.googleapis.com/v1/projects/{p}/locations/{loc}/userStores/{store}:batchUpdateUserLicenses
Content-Type: application/json

{
  "inlineSource": {
    "userLicenses": [ { "userPrincipal": "user@example.com", "licenseConfig": "..." } ],
    "updateMask": { "paths": ["userPrincipal", "licenseConfig"] }
  },
  "deleteUnassignedUserLicenses": false
}
```

Verified in `services/api/licenses.ts:59,80-88,108`:
- **Revoke** and **Delete** send `"updateMask": { "paths": ["userPrincipal", "licenseConfig"] }` (JSON object form, not comma-delimited string).
- **Assign** (`Apply: <license>` and `+ Assign Emails / CSV`) still **omits `updateMask`** intentionally (`services/api/licenses.ts:80`), because sending `updateMask` causes the Discovery Engine API to reset the assignment to `NO_LICENSE`.

</details>

### Tab 2: Allocation Management (Billing Account)

Reads billing-account-level `billingAccountLicenseConfigs` (`components/license/AllocationsTab.tsx`), requiring `roles/billing.viewer` / `billing.accounts.get` on the **billing account**:

- **Explicit Permission Banner (`AllocationsTab.tsx:130-150`):** When `testBillingAccountPermissions` lacks `billing.accounts.get`, the tab renders an explicit **`Permission Required`** card rather than failing blank.
- **Interactive `Distribute` & `Retract` (`DistributeLicenseModal.tsx`, `RetractLicenseModal.tsx`):**
  - **Distribute** (`:distributeLicenseConfig`): allocate available seats from the billing pool into a project (appending to an existing `LicenseConfig` or spawning a new batch).
  - **Retract** (`:retractLicenseConfig`): reclaim unused project seats back to the billing pool, displaying live usage/available counts and an inline per-user revoke helper. **Note Google Cloud's backend rate limit:** retraction is restricted to **once per day** per billing account subscription configuration.
- **Deactivating subscriptions:** Displays an amber **`DEACTIVATING · 7-Day Grace Period`** badge (`AllocationsTab.tsx:168-176`).

### Tab 3: Auto-Licensing & Overage Policy

Implemented in `components/license/UserStoreConfigTab.tsx` and `services/api/licenses.ts:257-338`:

1. **UserStore Auto-Licensing Policy (`GET`/`PATCH .../userStores/{userStoreId}`):** Toggle **`enableLicenseAutoRegister`** and **`enableExpiredLicenseAutoUpdate`**, choose **`defaultLicenseConfig`**, and configure `GOOGLE_INTERNAL`-tagged **`licenseAutoRegisterAllowedGroups`** plus ordered **`licenseAssignmentTierRules`** (validated by `validateLicenseAssignmentTierRules` for unique `subscriptionTier` and non-empty `licenseConfig`).
2. **Project Overage & PAYG Configuration (`GET`/`PATCH .../projectOverageConfig?checkBillingAccountEligibility=true`):** Displays the live `prepayWalletRequired` status badge (**Prepay Wallet Required**, **Postpaid Billing Eligible (No Prepay Wallet Required)**, or **Wallet Eligibility Unverified**) and toggles per-tier `priorityPaygEnabled` flags (`GEMINI_ENTERPRISE`, `GEMINI_ENTERPRISE_PLUS`, `GEMINI_ENTERPRISE_EMERGING`, `SUBSCRIPTION_TIER_CONSUMPTION_ONLY`, plus custom tier entry).

### Tab 4: Group License Assignments

Implemented in `components/license/GroupAssignmentsTab.tsx`, `GroupLicenseDeploymentModal.tsx`, `hooks/useGroupLicensing.ts`, `services/api/cloudRun.ts`, and `components/license/main.py.template`:

- **4 Supported Cloud Run Regions (`hooks/useGroupLicensing.ts:25-30`):** Scans and deploys across `us-central1`, `us-east1`, `europe-west1`, and `asia-east1` (no longer locked to `us-central1`).
- **Architecture:** Deploys paired Cloud Run services — **`group-licensing-adder-<location>`** (daily `0 4 * * *`) and **`group-licensing-cleanup-<location>`** (every 6h `0 */6 * * *`) — triggered by Cloud Scheduler HTTP OIDC jobs (`trigger-group-licensing-*`, `attemptDeadline: 1800s`, `max-instances=1`, `concurrency=1`, default `--ingress=internal`, optional Direct VPC Egress / VPC Connector), reading `entitlements.json` from GCS and resolving Cloud Identity groups (`cloudidentity.googleapis.com` — the service account `license-grouper-sa` is added directly as a member of target Google Groups, requiring **no Google Workspace Admin** privileges). Includes a **Manual Setup Guide (Console & CLI)** and `.zip` download for restricted Cloud Build environments.
- **Execution Reports & HTTP 412 Safety Guard (`GroupAssignmentsTab.tsx:327-599`, `services/api/cloudRun.ts:222-607`, `components/license/main.py.template:1003-1004`):** Clicking **Run** or **Report** reads `GROUP_LICENSING_REPORT_JSON:` logs to display Groups Scanned, Entitled Users, Newly Assigned / Revoked, LRO batch writes, end-state verification, seat shortfalls, and raw execution logs. Cleanup enforces `MAX_REVOCATION_PERCENT=5` and `MIN_REVOCATION_ALLOWANCE=50`; exceeding the safety threshold aborts cleanly with **`SAFETY ABORTED (HTTP 412)`** and makes zero changes.

### Tab 5: Automated License Pruner

Rendered directly as Tab 5 (`pages/LicensePage.tsx:43`, `components/license/PrunerDeploymentModal.tsx`, `hooks/usePrunerDeployment.ts`, `components/license/pruner/prunerTemplates.ts`) with a quick button to open **Prune Inactive Users Now**:

- **Architecture:** Deploys a **Cloud Run Service** (`prune-licenses-<location>`, Flask + Gunicorn, `--no-allow-unauthenticated`) across the 4 supported regions (`us-central1`, `us-east1`, `europe-west1`, `asia-east1`), invoked via **Cloud Scheduler HTTP POST with OIDC** (`prune-licenses-<location>-daily`, `0 3 * * *`).
- **Custom Service Account check:** Under Advanced Settings, supply an existing custom Service Account email and click **Check Permissions** (`usePrunerDeployment.ts:124-164`) to verify `roles/discoveryengine.admin`, `roles/logging.logWriter`, and `roles/serviceusage.serviceUsageConsumer` before downloading or deploying (skips project IAM mutation steps in `deploy.sh` when satisfied).

> [!CAUTION]
> **Two important differences in the Automated License Pruner:**
> 1. **The deployed Cloud Run pruner deletes rather than revokes:** `main.py` (`components/license/pruner/prunerTemplates.ts:152`) sends `"deleteUnassignedUserLicenses": True`, which deletes unassigned user records rather than leaving them `UNASSIGNED` like the interactive **Prune Inactive** modal does.
> 2. **In-app Cloud Build deploy still requires broad project IAM roles** on `<projectNumber>@cloudbuild.gserviceaccount.com` (`hooks/usePrunerDeployment.ts:273-295`). In locked-down environments, choose **Download .zip** and run `deploy.sh` from Cloud Shell or CI.

### Field reference

| Control / Field | Behaviour / Requirement | Notes |
|---|---|---|
| **Location** & **User Store ID** (`ScopeBar`) | Scopes API calls and IndexedDB key | Supports all 10 `GEMINI_ENTERPRISE_LOCATIONS`; default store `default_user_store`. |
| **User Principal** / **License Config** filters | Case-insensitive substring match | Filter current loaded roster client-side. |
| **State** / Date filter | `All States`, `ASSIGNED`, `UNASSIGNED`; date `>`, `<`, `=` | Applies to **Last Login**. |
| Bulk **Assign / Revoke / Delete** modal | Case-sensitive `ASSIGN`, `REVOKE`, `DELETE` | Enforced via `components/DestructiveConfirmModal.tsx:90`. |
| **Prune Inactive** confirmation | Case-insensitive `PRUNE` | Dry-run table is computed client-side; zero writes until confirmed. |

### Known limitations & gotchas

1. **15-minute location-scoped cache.** Always **Sync Now** before bulk changes; switching Location now switches cache partition cleanly.
2. **Bulk operations execute in non-transactional chunks of `100`.** If chunk 4 fails, chunks 1–3 are already persisted; click **Refresh List** to see partial results.
3. **Billing Account `Retract` is rate-limited to once per day** per billing subscription configuration by Google Cloud.
4. **Automated Pruner deletes records (`deleteUnassignedUserLicenses: True`)** whereas interactive **Prune Inactive** only revokes (`false`).
5. **Background dropdown probes in `hooks/useLicenseManagement.ts:296,326,364,396` still log to console** without a visible banner if `listLicenseConfigs` or `listBillingAccounts` fails.

### Troubleshooting

| Symptom / exact error text | Cause | Fix |
|---|---|---|
| **Permission Required** banner on **Allocations** | Missing `billing.accounts.get` (`roles/billing.viewer`) on the billing account. | Grant `roles/billing.viewer` on the **billing account**, not just the project. |
| CSV assign blocked with capacity shortfall error | Selected/valid emails exceed available seats in target `LicenseConfig`. | Choose a config with more free seats, distribute more seats from **Allocations**, or trim the email list. |
| `SAFETY ABORTED (HTTP 412)` in Group Licensing Report | Scheduled cleanup exceeded `MAX_REVOCATION_PERCENT=5` and `MIN_REVOCATION_ALLOWANCE=50`. | Verify group membership in Cloud Identity before overriding `MAX_REVOCATION_PERCENT` on the Cloud Run service. |
| Cloud Run / Scheduler deploy fails on `actAs` or Org Policy | Caller lacks `roles/iam.serviceAccountUser` or hit `run.allowedIngress` / `run.allowedVPCEgress`. | Apply the exact `gcloud iam service-accounts add-iam-policy-binding` or `--ingress=internal` / VPC fix printed by `utils/errors.ts:42-108`. |
| Licence assignment via custom script no-ops | Script sent `updateMask` on Assign. | Omit `updateMask` when assigning; send `"updateMask": { "paths": ["userPrincipal", "licenseConfig"] }` only on Revoke/Delete (`services/api/licenses.ts:59,80-88,108`). |

---

## Chapter troubleshooting index

Every key error string or condition surfaced across Chapter 4 and shared app layers:

| Error text (verbatim or pattern) | Surfaced by | Cause | Fix |
|---|---|---|---|
| `Invalid backup schema for <section>: ...` | Backup restore (`components/backup/backupSchemaValidator.ts`) | Wrong card or invalid JSON / IAM bindings schema. | Select matching backup file or fix JSON schema. |
| `Restore of <section> did not complete: N of M resource(s) failed.` | Backup restore (`services/backup/restoreOutcome.ts`) | One or more creates or agent IAM updates failed. | Inspect per-resource failure lines in the log console. |
| `Cross-instance RESTORE is only supported for Low-Code agents.` | Backup **Agents** picker (`hooks/useBackupOperations.ts:665-671`) | Selected `ADK` or `A2A` agent across different project/app. | Use **App Config Audit → Cross-Project Agent Promotion**. |
| `<Resource> operation timed out after 300s` | Backup restore | Discovery Engine LRO exceeded `60 × 5s` poll limit. | Verify operation state in Cloud Console before retrying. |
| `Agent Engine restore timed out after 600s` | Backup restore | Vertex AI LRO exceeded `60 × 10s` poll limit. | Verify Reasoning Engine status in Vertex AI Console. |
| `Lost contact with the Agent Engine restore operation after N consecutive polling failures` | Backup restore | 5 consecutive poll errors (`services/backup/restoreOperations.ts:54-68`). | Check network and `aiplatform` permissions. |
| `GCS Upload Failed: <status> - <body>` / `Failed to download object: <status> - <body>` | Backup upload / download | Raw `fetch()` failed (`services/api/cloudStorage.ts:88,138`). | `401`: reload & sign in; `403`: Storage IAM; `404`: missing bucket/object. |
| `Unable to assess` (`UNKNOWN` rows) | Config Audit | Every check returned permission or API failure. | Grant read IAM (`roles/discoveryengine.viewer`, `roles/agentregistry.viewer`) on both projects. |
| HTTP 403 `logging.logEntries.list` banner | Cloud Audit Logs | Missing Cloud Logging read role on project. | Grant `roles/logging.viewer` (or `roles/logging.privateLogViewer`). |
| `Permission Required` card | Licenses **Allocations** | Missing `billing.accounts.get` on billing account. | Grant `roles/billing.viewer` on the billing account. |
| `SAFETY ABORTED (HTTP 412)` | Group License Assignments | Cleanup revocation count exceeded safety guard (`>5%` and `>50` users). | Audit Cloud Identity group membership before adjusting service thresholds. |
| `permission to act as service account ... — GCP IAM Fix` | Cloud Run / Scheduler deploy | Missing `roles/iam.serviceAccountUser` (`utils/errors.ts:42-70`). | Run the printed `gcloud iam service-accounts add-iam-policy-binding` command. |
| `GCP Org Policy Fix: ... run.allowedIngress / run.allowedVPCEgress` | Cloud Run / Group deploy | Org Policy requires internal ingress or VPC egress (`utils/errors.ts:72-108`). | Use `--ingress=internal` and Direct VPC Egress / VPC Connector. |
| `Session Expired` modal | Anywhere (`gapiRequest`) | OAuth token expired and silent renewal failed. | Click **Re-authenticate with Google**. |
| `GAPI client has not been initialized. Call initGapiClient first.` | Early load | `apis.google.com/js/api.js` blocked or timed out. | Reload; allow `apis.google.com`. |

---

## Appendix A — Error message index

This appendix is guide-wide and applies across every console tab.

### How errors flow through the app

Almost every Google Cloud REST request passes through **`gapiRequest`** (`services/api/core.ts:170-361`) and optional background throttling in **`utils/quotaGuard.ts`**:

```mermaid
flowchart TD
  A["UI calls API function"] --> B{"Background scan?"}
  B -- "Yes" --> Q["utils/quotaGuard.ts<br/>(DEFAULT_BACKGROUND_CONCURRENCY = 2,<br/>TTL cache + 429/401 circuit breaker)"]
  B -- "No" --> G["globalApiLimiter in core.ts<br/>(max 6 concurrent)"]
  Q --> G
  G --> C{"HTTP status"}
  C -- "2xx" --> D["Redact logs & return JSON"]
  C -- "429 / 503 / RESOURCE_EXHAUSTED" --> E["Exponential backoff retry<br/>up to MAX_API_RETRIES = 3"]
  E --> G
  C -- "401 / UNAUTHENTICATED" --> F["notifyAuthExpired()<br/>(debounced 2000ms)"]
  F --> H["Silent token refresh or<br/>Session Expired modal"]
  C -- "Other" --> I["throw GapiError<br/>(status, code, message, details)"]
```

Key operational facts verified in `services/api/core.ts`, `utils/quotaGuard.ts`, `services/redaction.ts`, and `utils/errors.ts`:

- **Foreground & background concurrency isolation:** `globalApiLimiter` caps active `gapiRequest` calls at **`6`** (`services/api/core.ts:165`), while background metadata scans use **`DEFAULT_BACKGROUND_CONCURRENCY = 2`** (`utils/quotaGuard.ts:26`) with in-memory TTL caches (`AGENT_METADATA_TTL_MS = 120_000` for `:getIamPolicy` / `:getView`, `PROJECT_AGENTS_USAGE_TTL_MS = 90_000` for project agent scans) and immediate circuit-breaking on `429` / `RESOURCE_EXHAUSTED` / `401` / `UNAUTHENTICATED` (`isQuotaOrAuthExhaustedError`, `utils/quotaGuard.ts:48-73`) so foreground clicks are never starved.
- **Automatic retries:** `gapiRequest` retries `429`, `503`, and `RESOURCE_EXHAUSTED` up to **`MAX_API_RETRIES = 3`** (`services/api/core.ts:167,283-296`) with `2^(attempt+1)*1000 + jitter(0..500)` ms backoff.
- **Display-only secret redaction:** Before writing requests or errors to the cURL / debug history (`services/api/core.ts:202,314,316,353`), `services/redaction.ts` masks Bearer tokens, API keys, and OAuth client secrets.
- **`status: 0` means no HTTP response arrived** — network drop, DNS, corporate proxy block, or CORS rejection (never a GCP IAM error).
- **Rich deployment remediation hints:** `utils/errors.ts:42-108` enriches Cloud Run / Scheduler `actAs` (`roles/iam.serviceAccountUser`) and Org Policy (`constraints/run.allowedIngress`, `constraints/run.allowedVPCEgress`) errors with ready-to-run `gcloud` remediation text.

#### Calls that bypass `gapiRequest` (raw `fetch()` or direct `client.request()`)

The following verified call sites bypass `gapiRequest` concurrency limits, automatic `429/503` retries, and automatic `Session Expired` (`notifyAuthExpired()`) handling:

| Bypass path | Location in codebase | Consequence |
|---|---|---|
| **GCS raw backup upload & download** | `services/api/cloudStorage.ts:88` (`uploadFileToGcs`), `L138` (`downloadGcsObject`) + `L68` (`getGcsObjectContent` via `gapi.client.request`) | No retry; expired tokens surface raw `401` instead of **Session Expired**. |
| **Streaming inference (`:streamAssist`, `:streamQuery`, `:streamGenerateContent`)** | `services/api/vertexReasoning.ts:214,261,299` | Uses `fetch()` directly for Server-Sent Events / streaming chunks. |
| **MCP server invocation & CORS proxy** | `services/api/mcp.ts:96,111,132,206,322` | Direct Google MCP (`text/plain`), 3-tier BYOMCP fallback, and `/api/mcp-proxy`. |
| **A2A Agent Card & JSON-RPC invocation** | `services/api/a2a.ts:51,102` | `fetch()` directly (only attaches Google Bearer token to verified Google-hosted origins). |
| **Dialogflow CX intent detection** | `services/api/dialogflow.ts:56` | Direct `fetch()`. |
| **WIF OIDC / STS exchange & direct DataStore query** | `services/api/dataStores.ts:525,565,603` | Fetches OIDC discovery, `sts.googleapis.com/v1/token`, and queries using the exchanged STS token. |
| **Discovery Engine session create (explicit token)** | `services/api/discovery/operations.ts:143` | Uses `fetch()` only when called with an explicit token override (e.g., WIF tester). |
| **Cloud Build GCS log fallback & direct Cloud Run query** | `services/api/cloudBuild.ts:119`, `components/agent-engines/CloudRunQueryModal.tsx:208` | Raw `fetch()` to Cloud Build log object or Cloud Run URL. |
| **App config, userinfo, and public GitHub samples** | `App.tsx:140,349`, `services/sampleService.ts`, `services/githubApiCache.ts` | `/config.json`, `oauth2/v3/userinfo`, and `api.github.com`. |

### Telling 401 from 403 — and the three different causes of 403

These two status codes look similar and require completely different fixes:

| You see | It means | How to confirm | Fix |
|---|---|---|---|
| **401** | *We don't know who you are.* Your OAuth token expired or was never sent. | Usually triggers the **Session Expired** modal automatically on `gapiRequest` paths. | Click **Re-authenticate with Google** (or reload & sign in on raw `fetch()` paths). |
| **403** | *We know who you are, and you're not allowed.* | Read the response body in the banner or DevTools → Network. | Match against the three causes below. |

| Clue in 403 error text | Real cause | Fix |
|---|---|---|
| `PERMISSION_DENIED` naming a permission (e.g., `discoveryengine.engines.list`, `logging.logEntries.list`) | **Missing IAM role** on that resource. | Grant the matching role from [Appendix B](#appendix-b--complete-iam--api-prerequisites-matrix). |
| `SERVICE_DISABLED` / `has not been used in project` | **Google Cloud API is turned off** in the target project. | Enable the API (one-click in startup preflight or via `gcloud services enable`). |
| Permission denied on a **billing account** or **organization** | **Wrong IAM surface** (project role cannot authorize billing/org actions). | Grant `roles/billing.viewer` on the Billing Account or update Org Policy constraints. |

### Silent failures vs. fixed defenses

Previously silent failure modes across the console have mostly been fixed, with a few narrow exceptions still present in `HEAD`:

| Area | Current Status (`v0.1120.405`) | Details |
|---|---|---|
| **Agent IAM `getAgentIamPolicy` overwrite protection** | **FIXED** | `services/api/iam.ts:431-453` now propagates non-404 `getAgentIamPolicy` errors instead of writing an etag-less `setAgentIamPolicy`. |
| **Backup bucket/object/app/engine dropdown errors** | **FIXED** | `hooks/useBackupOperations.ts:276,313,351,387` & `pages/BackupPage.tsx:170-194` surface errors in the **Resource Discovery Warnings** banner. |
| **Agents backup partial restore failures** | **FIXED** | `RestoreIncompleteError` raises a red error banner (`hooks/useBackupOperations.ts:680-682,803-815,882-895`). |
| **Bulk license Assign confirmation & Post-prune state** | **FIXED** | Assign requires uppercase `ASSIGN` (`useLicenseManagement.ts:588-591`); pruned users flip in-place to `UNASSIGNED` (`L498-506`). |
| **Allocations tab billing permission errors & Config Audit Pillar 5** | **FIXED** | `AllocationsTab.tsx:130-150` displays **Permission Required**; Config Audit Pillar 5 reads `usedLicenseCount` (`configAuditService.ts:893-924`). |
| **Remaining console-only / quiet paths** | **Open caveats** | 1) `hooks/useLicenseManagement.ts:296,326,364,396` logs `listLicenseConfigs` / `listBillingAccounts` / project lookup probe errors to console.<br/>2) `services/backup/backupOperations.ts:542-544,570-577` falls back to summary session stubs if individual session fetch fails.<br/>3) `services/configAuditService.ts:1298-1300` skips custom IAM roles in Terraform export if `iam.roles.list` fails.<br/>4) `services/api/project.ts:188-190` calls `setProjectIamPolicy` without an etag precondition on the 1-click Service Agent grant. |

### Full error index

| Error text or HTTP code | Where it appears | What it actually means | Fix, in order of likelihood |
|---|---|---|---|
| **HTTP 400** / `INVALID_ARGUMENT` | Create / Update / Restore / Promote | Malformed body, wrong region/location, invalid ID, or incompatible payload. | 1. Match Location/Region selectors to resource origin. 2. Check IDs and `src=tgt` remapping lines. 3. On license Assign, verify `updateMask` is omitted. |
| **HTTP 401** / `UNAUTHENTICATED` | Anywhere | OAuth token expired (~1h TTL) or invalid. | Click **Re-authenticate with Google**; reload if hit on a raw `fetch()` download/upload/stream. |
| **HTTP 403** / `PERMISSION_DENIED` | Anywhere | Missing IAM role, disabled API (`SERVICE_DISABLED`), or Billing/Org surface mismatch. | Check DevTools → Network response text and apply the 3-way 403 table above. |
| **HTTP 404** / `NOT_FOUND` | Get / List / Restore / Audit | Resource missing in that Project + Location (usually wrong multi-region). | Verify top header Project ID/Number and Location (`global` vs `us` vs `eu` vs concrete region). |
| **HTTP 409** / `ALREADY_EXISTS` | Restore / Create / Auth clone | Resource ID already exists. Collections, Engines, DataStores, and Auths count this as **skipped** during Backup restore. | Normal on re-runs; for Agents/NotebookLMs, duplicate IDs are generated or enable **Update in-place** in Agent Promotion. |
| **HTTP 412** / `FAILED_PRECONDITION` | Group Licensing Cleanup, Cloud Run Org Policy | Triggered `SAFETY ABORTED (HTTP 412)` guard (`>5%` and `>50` revocations) or `constraints/run.allowedIngress`/`allowedVPCEgress`. | Verify Cloud Identity groups or configure `--ingress=internal` / VPC egress (`utils/errors.ts:72-108`). |
| **HTTP 429** / `RESOURCE_EXHAUSTED` | Bulk actions, audits | Quota or rate limit hit even after 3 exponential retries. | Wait 60s, reduce batch size, or verify background circuit breaker didn't trip on rapid project switching. |
| **HTTP 500 / 503** | Anywhere | Google backend transient (`503` retried 3x; `500` not retried). | Retry; check Cloud Status Dashboard with raw response body. |
| `status: 0` / CORS blocked | Anywhere | Network/proxy/ad-blocker/disabled regional endpoint blocked the response before HTTP headers arrived. | Verify API enablement, check proxy/CORS rules, test without extensions. |
| `Invalid backup schema for <section>: ...` | Backup restore | Backup JSON failed `validateBackupSchema` (`components/backup/backupSchemaValidator.ts`). | Pick a file matching the card. |
| `Restore of <section> did not complete: ...` | Backup restore | Partial/total resource create failure (`RestoreIncompleteError`). | Read per-resource error lines in Backup Log Console. |
| `Unknown API Error` / `An unknown error occurred.` | Anywhere | Unparseable non-JSON error body (`utils/errors.ts:16-31`). | Inspect raw response in DevTools → Network. |

---

## Appendix B — Complete IAM & API prerequisites matrix

This appendix is guide-wide.

### The 4 startup preflight checks & 13 core validated APIs

On project load, `runComprehensiveProjectValidation` (`services/api/project.ts:609-630`) runs **4 parallel/ordered startup checks**, surfaced in **`components/auth/ApiValidationPanel.tsx:135-144`** under five filter pills (**`All Checks`**, **`Feature Gates`**, **`Service Agent`**, **`User Access`**, **`APIs (n/13)`**):

1. **Feature Gates / Project Enrollment (`probeProjectEnrollment`, `services/api/project.ts:393-607`)** — read-only capability probes for `GOOGLE_INTERNAL`, `TRUSTED_TESTER` / `ASSISTANT_USER`, `NLME_API_USER` / `SPARK_PREVIEW`, and `agentregistry.googleapis.com` availability.
2. **Discovery Engine Service Agent (`checkDiscoveryEngineServiceAgent`, `services/api/project.ts:116-178`)** — checks `service-<PROJECT_NUMBER>@gcp-sa-discoveryengine.iam.gserviceaccount.com` for `roles/discoveryengine.serviceAgent` (and recommended data access roles).
3. **Caller / User Permissions Audit (`validateUserPermissions`, `services/api/project.ts:220-360`)** — evaluates **11 IAM permissions** (3 marked critical).
4. **13 Core Required APIs (`validateEnabledApis`, `services/api/project.ts:58-95`)**:

| Core API (startup-validated) | Why the app needs it |
|---|---|
| `discoveryengine.googleapis.com` | Engines, assistants, agents, data stores, authorizations, licences, overage & user stores. |
| `aiplatform.googleapis.com` | Vertex AI Agent (Reasoning) Engines, sessions, evals, backup & restore. |
| `run.googleapis.com` | Cloud Run agents, Group License Assignments services, Automated License Pruner service. |
| `cloudbuild.googleapis.com` | Cloud Build container builds and Redirect / Private Routing deployment pipelines. |
| `storage.googleapis.com` | Backup & Recovery buckets/objects, Cloud Build staging, Group Licensing `entitlements.json`. |
| `bigquery.googleapis.com` | Observability SQL analytics views and **Licenses → Export Data → BigQuery Table**. |
| `logging.googleapis.com` | Observability activity logs, Model Armor violation logs, Group Licensing Execution Reports, **Cloud Audit Logs**. |
| `cloudbilling.googleapis.com` | **Allocation Management (Billing Account)** and **Quota & Cost Estimator → FinOps Cloud Billing**. |
| `cloudresourcemanager.googleapis.com` | Project metadata, project number resolution, project IAM audit/updates. |
| `iam.googleapis.com` | Service account checks, custom role inspection (`Terraform .tf` export), WIF/role bindings. |
| `serviceusage.googleapis.com` | Detecting enabled APIs and 1-click **Enable API** actions. |
| `dialogflow.googleapis.com` | Dialogflow CX / Conversational Agents integration. |
| `modelarmor.googleapis.com` | Model Armor templates, Exclusion Rules (`Preview`), floor settings, and sanitization tester. |

#### Additional Google Cloud APIs & hosts NOT in the 13-API startup check

Failures here surface at runtime rather than in the `APIs (n/13)` startup pill:

| Host / API | Used by |
|---|---|
| `agentregistry.googleapis.com` (`v1` GA) | **Skills Registry**, **Config Audit (Pillar 3 Skills)**, MCP tool discovery (`probed in Feature Gates`). |
| `cloudscheduler.googleapis.com` | **Licenses → Group License Assignments** & **Automated License Pruner** OIDC HTTP cron triggers. |
| `secretmanager.googleapis.com` | **Secret Manager** client (`services/api/secretManager.ts`) listing/resolving OAuth or connector secrets in memory. |
| `cloudidentity.googleapis.com` | **Group License Assignments** Cloud Run worker resolving Google Group memberships without Workspace Admin. |
| `monitoring.googleapis.com` | **Quota & Cost Estimator** usage metrics and **Cloud Monitoring Alert Policies** (`services/api/alertPolicies.ts`). |
| `compute.googleapis.com`, `dns.googleapis.com` | **Engines & Assistants → Domains & Vanity URLs** Load Balancer, PSC, and Cloud DNS provisioning (including cross-project `dnsProjectId`). |
| `cloudaudit.googleapis.com` (`%2Factivity`, `%2Fpolicy`) | Queried via `logging.googleapis.com/v2/entries:list` in **App Config Audit → Cloud Audit Logs**. |
| `<location>-discoveryengine.googleapis.com`, `<location>-aiplatform.googleapis.com`, `<region>-run.googleapis.com`, `<location>-dialogflow.googleapis.com` | Regional API hosts for all non-`global` Discovery locations, Vertex AI regions, Cloud Run regions, and Dialogflow regions. |
| `modelarmor.<location>.rep.googleapis.com` | Regional Model Armor endpoints (`services/api/modelArmor.ts:128-137`). |
| `sts.googleapis.com`, `oauth2.googleapis.com`, `www.googleapis.com` | WIF/OIDC token exchange and user profile info. |
| `api.github.com` | **ADK Studio** public sample browser (`google/adk-samples`). |

### Role → what it unlocks → what breaks without it

| Role | What it unlocks | Tabs / actions that break without it |
|---|---|---|
| `roles/discoveryengine.admin` *(or `roles/discoveryengine.editor`)* | Full CRUD on engines, assistants, agents, data stores, authorizations, licences, overage & user stores. | GE Agent Manager, Engines & Assistants, Connectors & Data Stores, Authorizations, Backup & Recovery, Licenses, Agent Promotion. |
| `roles/discoveryengine.viewer` | Read-only Discovery Engine inspection. | Read-only **App Config Audit (Tab 1 Parity)** and read-only browsing. |
| `roles/agentregistry.admin` / `roles/agentregistry.viewer` | Publish/update/delete skills & security scans (`admin`), or read skills & audit Pillar 3 (`viewer`). | **Skills Registry** and **Config Audit** Skills pillar (`MISSING_IN_TARGET` / `UNKNOWN`). |
| `roles/aiplatform.user` | List, deploy, query, back up, and restore Vertex AI Reasoning Engines. | **Agent Runtimes**, **ADK Studio**, **Backup & Recovery → Single Agent Engine**. |
| `roles/storage.admin` *(or `roles/storage.objectAdmin` + `buckets.list`)* | GCS bucket listing and backup/build ZIP upload, download, delete. | **Backup & Recovery** and Cloud Build staging. |
| `roles/modelarmor.admin` *(or `roles/modelarmor.editor` / `roles/modelarmor.viewer`)* | Create/update/delete Model Armor templates, Exclusion Rules (`Preview`), floor settings & sanitization tests. | **Model Armor** policy management & tester. |
| `roles/logging.viewer` + `roles/logging.privateLogViewer` | Read Admin Activity, Policy, Model Armor, and Data Access logs. | **Observability**, **Model Armor → Activity Logs**, **Group Licensing Execution Reports**, **Cloud Audit Logs (Admin Trail)**. |
| `roles/logging.configWriter` | Create/update Cloud Logging sinks for Observability routing. | **Observability** log sink setup. |
| `roles/monitoring.viewer` + `roles/monitoring.alertPolicyEditor` | Read quota/utilization series and create/edit Cloud Monitoring alert policies. | **Quota & Cost Estimator** charts and **Alert Policies** panel. |
| `roles/bigquery.dataViewer`, `roles/bigquery.jobUser`, `roles/bigquery.dataEditor` | Run analytics queries, read tables, and create/update tables & views. | **Observability** SQL views and **Licenses → Export Data → BigQuery Table**. |
| `roles/secretmanager.viewer` + `roles/secretmanager.secretAccessor` | List Secret Manager secrets and decode `latest` versions in memory. | Secret Manager integration for OAuth / connector credentials. |
| `roles/iam.roleViewer` *(or `roles/iam.roleAdmin`)* | Read project custom IAM roles (`iam.roles.list` / `get`). | **App Config Audit → Export Project as Terraform (.tf)** custom role generation. |
| `roles/viewer` | Read project metadata and project number (`resourcemanager.projects.get`). | Auto-resolving Project Number in top header. |
| `roles/resourcemanager.projectIamAdmin` *(or `roles/iam.securityReviewer` for read-only)* | Read/update project IAM policies. | **Agent Permissions**, 1-click Service Agent grant, **Grant Cloud Build IAM Roles**. |
| `roles/serviceusage.serviceUsageAdmin` *(or `serviceUsageViewer`)* | Check enabled APIs and click **Enable API**. | Startup `APIs (n/13)` pill and 1-click enablement. |
| `roles/run.admin`, `roles/cloudscheduler.admin`, `roles/cloudbuild.builds.editor`, `roles/iam.serviceAccountUser` | Build, deploy, and schedule Cloud Run agents, Group Licensing, and Auto-Pruner. | **ADK Studio**, **Licenses (Tabs 4 & 5)**, **Engines & Assistants → Domains & Vanity URLs** (`also needs roles/compute.loadBalancerAdmin, roles/compute.networkAdmin, roles/dns.admin`). |
| `roles/billing.viewer` **(on Billing Account)** | Read billing seat allocations and Cloud Billing cost data. | **Licenses → Allocation Management** and **FinOps Cloud Billing** auto-fill. |

### The 11 permissions `validateUserPermissions` probes

Checked in `services/api/project.ts:220-360` (the 3 marked **Critical** trigger the main setup warning banner):

| Permission | Category | Purpose | Recommended role | Critical |
|---|---|---|---|---|
| `discoveryengine.engines.get` | Discovery Engine Admin | View Assistants & App Engines | `roles/discoveryengine.admin` | ✅ |
| `discoveryengine.engines.update` | Discovery Engine Admin | Modify Assistant & Feature Config | `roles/discoveryengine.admin` | ✅ |
| `discoveryengine.engines.list` | Discovery Engine Admin | List all Assistants & App Engines | `roles/discoveryengine.admin` | ✅ |
| `discoveryengine.dataStores.get` | Discovery Engine Admin | View and query DataStores | `roles/discoveryengine.admin` | |
| `discoveryengine.assistants.get` | Discovery Engine Admin | View Assistant chat configs & prompt chips | `roles/discoveryengine.admin` | |
| `resourcemanager.projects.get` | IAM & Security | Get project metadata & number | `roles/viewer` | |
| `resourcemanager.projects.getIamPolicy` | IAM & Security | Audit project IAM policy & service agents | `roles/resourcemanager.projectIamAdmin` | |
| `resourcemanager.projects.setIamPolicy` | IAM & Security | Assign roles to service agents & users | `roles/resourcemanager.projectIamAdmin` | |
| `serviceusage.services.list` | Service Management | Check enabled Google Cloud APIs | `roles/serviceusage.serviceUsageViewer` | |
| `serviceusage.services.enable` | Service Management | 1-click enable required Google APIs | `roles/serviceusage.serviceUsageAdmin` | |
| `aiplatform.reasoningEngines.list` | Vertex AI / Reasoning | List Vertex AI Agent Engines | `roles/aiplatform.user` | |

### Discovery Engine & Cloud Build service agents

| Service Account / Identity | Required Roles | Used By |
|---|---|---|
| `service-<PROJECT_NUMBER>@gcp-sa-discoveryengine.iam.gserviceaccount.com` | `roles/discoveryengine.serviceAgent` (plus recommended `roles/aiplatform.user`, `roles/storage.objectViewer`, `roles/bigquery.dataViewer`) | Discovery Engine ingestion, connectors, Reasoning Engine invocations |
| `<PROJECT_NUMBER>-compute@developer.gserviceaccount.com` and `<PROJECT_NUMBER>@cloudbuild.gserviceaccount.com` | `roles/compute.loadBalancerAdmin`, `roles/compute.networkAdmin`, `roles/dns.admin` (plus `roles/dns.admin` on host `dnsProjectId` if cross-project) | **Domains & Vanity URLs** (`Deploy Redirect & Private Routing URL` — 1-click **Grant Cloud Build IAM Roles**) |

### Copy-paste: grant a colleague full admin of this tool

Run as Project Owner (adjust or omit `roles/resourcemanager.projectIamAdmin` if day-to-day admins should not modify project IAM):

```bash
# --- EDIT THESE TWO LINES ---
export PROJECT_ID="your-project-id"
export ADMIN="user:colleague@example.com"   # or serviceAccount:... or group:...
# ----------------------------

gcloud config set project "$PROJECT_ID"

# 1. Enable all 13 startup-validated APIs plus Chapter 1-4 extended APIs.
gcloud services enable \
  discoveryengine.googleapis.com \
  aiplatform.googleapis.com \
  run.googleapis.com \
  cloudbuild.googleapis.com \
  storage.googleapis.com \
  bigquery.googleapis.com \
  logging.googleapis.com \
  cloudbilling.googleapis.com \
  cloudresourcemanager.googleapis.com \
  iam.googleapis.com \
  serviceusage.googleapis.com \
  dialogflow.googleapis.com \
  modelarmor.googleapis.com \
  agentregistry.googleapis.com \
  cloudscheduler.googleapis.com \
  secretmanager.googleapis.com \
  cloudidentity.googleapis.com \
  monitoring.googleapis.com \
  --project="$PROJECT_ID"

# 2. Grant the full console admin role set.
for ROLE in \
  roles/discoveryengine.admin \
  roles/agentregistry.admin \
  roles/aiplatform.user \
  roles/modelarmor.admin \
  roles/storage.admin \
  roles/run.admin \
  roles/cloudbuild.builds.editor \
  roles/cloudscheduler.admin \
  roles/iam.serviceAccountUser \
  roles/iam.roleViewer \
  roles/logging.viewer \
  roles/logging.privateLogViewer \
  roles/logging.configWriter \
  roles/monitoring.viewer \
  roles/monitoring.alertPolicyEditor \
  roles/bigquery.jobUser \
  roles/bigquery.dataEditor \
  roles/secretmanager.viewer \
  roles/secretmanager.secretAccessor \
  roles/serviceusage.serviceUsageAdmin \
  roles/resourcemanager.projectIamAdmin \
  roles/viewer
do
  gcloud projects add-iam-policy-binding "$PROJECT_ID" \
    --member="$ADMIN" \
    --role="$ROLE" \
    --condition=None
done

# 3. Grant the Discovery Engine Service Agent access to backend resources.
PROJECT_NUMBER="$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')"
SA="serviceAccount:service-${PROJECT_NUMBER}@gcp-sa-discoveryengine.iam.gserviceaccount.com"
for ROLE in \
  roles/discoveryengine.serviceAgent \
  roles/aiplatform.user \
  roles/storage.objectViewer \
  roles/bigquery.dataViewer
do
  gcloud projects add-iam-policy-binding "$PROJECT_ID" \
    --member="$SA" --role="$ROLE" --condition=None
done
```

Billing-account access is a separate IAM surface:

```bash
export BILLING_ACCOUNT_ID="XXXXXX-XXXXXX-XXXXXX"
gcloud billing accounts add-iam-policy-binding "$BILLING_ACCOUNT_ID" \
  --member="$ADMIN" --role="roles/billing.viewer"
```

### Copy-paste: grant a read-only auditor

Enough to run **App Config Audit (Tab 1 Parity)**, inspect **Cloud Audit Logs**, export **Terraform (.tf)**, browse every console tab, and download backups — with zero mutation rights:

```bash
# --- EDIT THESE TWO LINES ---
export PROJECT_ID="your-project-id"
export AUDITOR="user:auditor@example.com"
# ----------------------------

for ROLE in \
  roles/discoveryengine.viewer \
  roles/agentregistry.viewer \
  roles/modelarmor.viewer \
  roles/viewer \
  roles/iam.securityReviewer \
  roles/iam.roleViewer \
  roles/serviceusage.serviceUsageViewer \
  roles/logging.viewer \
  roles/logging.privateLogViewer \
  roles/monitoring.viewer \
  roles/bigquery.jobUser \
  roles/bigquery.dataViewer \
  roles/storage.objectViewer
do
  gcloud projects add-iam-policy-binding "$PROJECT_ID" \
    --member="$AUDITOR" \
    --role="$ROLE" \
    --condition=None
done
```

### System IAM & 17-Tab Topology Map

```mermaid
flowchart LR
  subgraph L1["1. User OAuth Scopes (Browser Session)"]
    S1["cloud-platform<br/>userinfo.profile<br/>userinfo.email"]
  end

  subgraph L2["2. Target GCP Project IAM (Admin Identity)"]
    S2["discoveryengine.admin & agentregistry.admin<br/>aiplatform.user & modelarmor.admin<br/>storage.admin & secretmanager.*<br/>run.admin, cloudscheduler.admin & iam.serviceAccountUser<br/>logging.* & monitoring.* & bigquery.*<br/>resourcemanager.projectIamAdmin"]
  end

  subgraph L3["3. Cloud Billing Account IAM"]
    S3["roles/billing.viewer<br/>(Granted on Billing Account, not Project)"]
  end

  subgraph L4["4. Discovery Engine Service Agent"]
    S4["service-PROJECT_NUMBER@gcp-sa-discoveryengine<br/>roles/discoveryengine.serviceAgent + aiplatform.user"]
  end

  subgraph TABS["All 17 Console Tabs across 5 Sidebar Groups"]
    G1["Apps & Agents (5):<br/>Engines & Assistants, GE Agent Manager,<br/>Agent Runtimes, Skills Registry, Architecture"]
    G2["Knowledge & Integrations (1):<br/>Connectors & Data Stores"]
    G3["Build & Evaluation (3):<br/>ADK Studio, Latency Testing Lab, AI Developer Tools"]
    G4["Security & Governance (4):<br/>Authorizations, Agent Permissions,<br/>Model Armor, App Config Audit"]
    G5["Operations & FinOps (4):<br/>Observability, Quota & Cost Estimator,<br/>Licenses, Backup & Recovery"]
  end

  S1 -->|"Authenticates API requests"| TABS
  S2 -->|"Authorizes CRUD, audits, deploys & exports"| G1
  S2 --> G2
  S2 --> G3
  S2 --> G4
  S2 --> G5
  S3 -->|"Authorizes seat pools & FinOps billing"| G5
  S4 -->|"Enables backend indexing, RAG & tool execution"| G1
  S4 --> G2
```
