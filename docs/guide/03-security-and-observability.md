# Chapter 3 — Security & Access

**Who this chapter is for** — Administrators and security auditors who decide *what an agent may do on a user's behalf*, *who may invoke an agent*, *what content is allowed through*, and *what telemetry is recorded*.

> [!NOTE]
> **Sidebar layout (`v0.1120.405`):** In `components/Sidebar.tsx:349-389`, the first three modules in this chapter — **Authorizations**, **Agent Permissions**, and **Model Armor** — live under **Security & Governance** (alongside **App Config Audit**, covered in Chapter 4). **Observability** lives under **Operations & FinOps**, because BigQuery sink analytics and OpenTelemetry governance serve both telemetry monitoring and operational cost management.

**What you'll be able to do**

- Create, inspect, load secrets into, edit, and safely delete Discovery Engine **Authorization** resources (`/authorizations?tab=credentials` and `?tab=wif-validator`), and understand client secret handling and bounded dependency scans.
- Audit explicit and inherited Cloud IAM bindings per agent across `global`, `us`, and `eu` on **Agent Permissions** (`/permissions`), export exact role IDs via the standalone Python script, and understand ETag protection on writes.
- Investigate Model Armor logs, tune **Exclusion Rules (`Preview`)** inline (including Vertex AI Gemini synthesis), create regional or global templates, configure project **Floor Settings**, and test live prompts/responses under **Model Armor** (`/model-armor?tab=logs`, `?tab=policies`, `?tab=floor_and_tester`).
- Monitor BigQuery Log Router sinks on **Observability** (`/observability?tab=live`, `?tab=operational`, `?tab=policy`), accelerate high-scale dashboards (`gem_accel_user_activity`), inspect `P50 / P95 ms` trace latencies, query **Operational Analytics** with zero BigQuery writes via `Main Tables`, and govern agent OpenTelemetry coverage.

**Before you start**

| Prerequisite | Detail |
|---|---|
| Active GCP Project ID / Number | Set once in the top header project bar (`App.tsx:708-712`, `components/HeaderProjectInput.tsx`) or during onboarding; persists across all tabs. |
| Enabled APIs | Required baseline: `discoveryengine.googleapis.com`, `cloudresourcemanager.googleapis.com`, `iam.googleapis.com`, `modelarmor.googleapis.com`, `logging.googleapis.com`, `bigquery.googleapis.com`. Optional enhancements: `secretmanager.googleapis.com` (**Load from Secret Manager** on Authorizations) and `aiplatform.googleapis.com` (**`✨ Smart Analyze with Gemini`** on Model Armor). |
| Browser-direct auth | This app has **no backend**. Every call goes straight from your browser to `*.googleapis.com` using your signed-in OAuth bearer token (`services/api/core.ts:170-220`). Turn on **Settings & Debug → cURL Request History** (`components/Sidebar.tsx:498-518`) in the sidebar to inspect the last 50 outgoing calls (`context/GlobalDebugContext.tsx:52,62-97`). |
| Existing resources | At least one Discovery Engine engine ("app") with an assistant. Observability additionally requires a Cloud Logging **Log Router sink** writing to BigQuery (or a Log Analytics `_AllLogs` linked dataset). |
| IAM | See [Least-privilege IAM roles for this chapter](#least-privilege-iam-roles-for-this-chapter). |

---

## At a glance

Four modules covering four layers of security, access, safety filtering, and telemetry:

```mermaid
graph TD
    A["Authorizations<br/>(what an agent may do AS the user)"] --> E["Agent / Assistant"]
    B["Agent Permissions<br/>(who may invoke the agent) — READ ONLY"] -.audits.-> E
    C["Model Armor<br/>(prompts, responses &amp; floor guardrails)"] --> E
    E --> D["Observability<br/>(what was recorded &amp; latency)"]
    C -.writes SanitizeOperation logs.-> L["Cloud Logging"]
    E -.writes user_activity + gen_ai telemetry.-> L
    L --> D
```

| Module | Sidebar Group | Reads | Writes | Backing APIs |
|---|---|---|---|---|
| **Authorizations** | Security & Governance | Yes | **Yes** — create / patch / delete OAuth configs; reads Secret Manager versions on demand | Discovery Engine `v1alpha`, Secret Manager `v1`, IAM Workforce Pools (`WorkforcePoolValidator`) |
| **Agent Permissions** | Security & Governance | Yes | **No** — read-only audit & CSV/Python export | Cloud Resource Manager `v1` + Discovery Engine `v1alpha` |
| **Model Armor** | Security & Governance | Yes | **Yes** — create/clone templates, `PATCH` exclusion rules & metadata, update `floorSetting`, bind templates to assistants, run `:sanitizeUserPrompt` / `:sanitizeModelResponse`, optional Gemini clause synthesis | Model Armor `v1` (global + regional `rep.googleapis.com`), Discovery Engine `v1alpha`, Cloud Logging `v2`, Vertex AI `v1` (optional) |
| **Observability** | Operations & FinOps | Yes | **Conditional** — zero-write in `Main Tables` mode; optional `CREATE/DROP VIEW` (`v_*`), opt-in `gem_accel_user_activity` materialization, and Option 2 agent `observabilityConfig` bulk `PATCH` | Cloud Logging `v2`, BigQuery `v2`, Discovery Engine `v1alpha` |

---

## Authorizations

### What it's for

A Discovery Engine **Authorization** (`serverSideOauth2`) stores an OAuth 2.0 client configuration so an agent can act *as the signed-in end user* against an external API (Google Workspace, Jira, ServiceNow, Salesforce, Microsoft Graph). It stores the client recipe — Client ID, Client Secret, Authorization URI, and Token URI — rather than per-user tokens; Gemini Enterprise conducts the end-user consent flow on first use and injects the resulting access token into the agent's tool context.

One Authorization can be shared across many agents. Deleting one that is still bound breaks tool execution for every referencing agent.

### The screen, explained

**Header & ScopeBar** (`pages/AuthorizationsPage.tsx:554-588`):
- Uses the unified **`PageHeader`** (title `Authorizations`, subtitle, **`Refresh`**, **`Cloud Console`**, and **`+ Create Authorization`**; switches to **`← Back to List`** in form mode).
- Includes an embedded **`ScopeBar`** **`Region`** selector listing all 10 `GEMINI_ENTERPRISE_LOCATIONS` (`global`, `us`, `eu`, `ca`, `br`, `europe-west2`, `asia-northeast1`, `sg`, `in`, `au` from `utils/locations.ts:36-121`). Selecting a region sets the creation region and filters the visible table (`pages/AuthorizationsPage.tsx:513-521`); the background fetch always checks `Array.from(new Set(['global', 'us', 'eu', region]))` (`pages/AuthorizationsPage.tsx:165`).

**Sub-tabs** (`pages/AuthorizationsPage.tsx:591-604`, synced via `?tab=`):

| Sub-tab | Route | Contents |
|---|---|---|
| **OAuth Credentials** | `/authorizations?tab=credentials` | Filterable table of discovered authorizations with live agent-dependency scan and CRUD actions. Shows filtered item count badge. |
| **Workforce Pool Validator** | `/authorizations?tab=wif-validator` | Standalone `WorkforcePoolValidator` (`components/tools/WorkforcePoolValidator.tsx`) to verify `locations/{loc}/workforcePools/{pool_id}` existence/access for 3P IdP setups. |

**Authorization Resources toolbar & table** (`components/authorizations/AuthList.tsx:104-419`):
- **Inline search filter**: Filters rows client-side by Authorization ID, Client ID, or Authorization URI (`Filter by Authorization ID, Client ID, or URI...`, `lines 112-129`), with an `×` button and `Clear Filter` empty state (`lines 222-235`).
- **`Columns` visibility menu**: Toggleable checkboxes for `Auth ID`, `Region`, `Client ID`, `Used By Agent`, and `Actions` (`lines 146-184`).
- **`Delete Selected`**: Appears when one or more row checkboxes are ticked (`lines 133-143`).
- **`Create New Authorization`**: Opens `AuthForm` in create mode (`lines 186-192`).
- **One-click `Copy full Client ID`**: Inside the `Client ID` cell, copies the full un-truncated OAuth Client ID to clipboard (`lines 334-349`).
- **Empty state**: When no resources exist in the selected region, displays `"No authorizations found for the provided project number."` with a **`+ Register First OAuth Authorization`** button (`lines 195-221`).

> [!TIP]
> **Bounded Usage Scan (`default_collection`, Quota Guard, 90s Cache):** To populate **Used By Agent**, `AuthorizationsPage.tsx:185-289` walks `default_collection` only (deliberately skipping `DataConnector` collections, which never host App Engines) across `global`, `us`, `eu`, and the selected regional location. Concurrent calls are capped at `DEFAULT_BACKGROUND_CONCURRENCY = 2` via `mapWithQuotaLimit` (`utils/quotaGuard.ts:26,201-239`) with `AbortController` cleanup, `429`/`401` short-circuiting, and a **90-second** in-memory cache (`getOrLoadProjectAgentsUsage`, `PROJECT_AGENTS_USAGE_TTL_MS = 90_000`, `utils/quotaGuard.ts:29`, bypassed when you click **Refresh**). It matches both legacy `agent.authorizations` and modern `agent.authorizationConfig.toolAuthorizations` (`pages/AuthorizationsPage.tsx:310-315`). Any region/engine/assistant/agent error surfaces in `PartialResultsBanner` with its HTTP status.

![The Authorizations screen in v0.1120.405 under Security & Governance. PageHeader displays Refresh, Cloud Console, and + Create Authorization alongside an embedded Region ScopeBar set to global — Global Multi-Region. Beneath the OAuth Credentials (3) and Workforce Pool Validator sub-tabs, the Authorization Resources table shows the inline Search Filter, Columns visibility toggle, Create New Authorization button, and three global credentials (jira-oauth-prod, servicenow-oauth-prod, mcp-gateway-oauth) with Used By Agent status and View / ADK Code / Edit / Delete actions.](../assets/20-authorizations.png)

### How to: create an Authorization

First register an OAuth web application client with your identity provider (`https://vertexaisearch.cloud.google.com/oauth-redirect` as Authorized Redirect URI for Google or Microsoft Entra ID).

1. Click **`+ Create Authorization`** (or **`Create New Authorization`**). All identity fields start empty (`authId: ''`, `oauthClientId: ''`, `oauthClientSecret: ''` in `components/authorizations/AuthForm.tsx:33-43`).
2. Enter **Authorization ID** (a unique short ID such as `gmail-delegation`; full paths are stripped to the last segment, `line 383`).
3. Pick **Provider**: **Google** or **Microsoft Entra ID** (and **Tenant ID** for Microsoft, which sets `https://login.microsoftonline.com/<tenant>/oauth2/v2.0/token`).
4. Enter **OAuth 2.0 Client ID**.
5. For **OAuth 2.0 Client Secret**, either type/paste it directly into the masked password input (`line 483`) **or** click **`Load from Secret Manager`** (`lines 74-120,470-556`):
   - Opens an inline picker listing secrets in the active project via `listSecrets` (`GET https://secretmanager.googleapis.com/v1/projects/{project}/secrets?pageSize=100`, `services/api/secretManager.ts:88-99`).
   - Select a secret and click **`Use Latest Version`** to call `accessSecretVersion` (`GET https://secretmanager.googleapis.com/v1/.../versions/latest:access`, `services/api/secretManager.ts:105-131`), decode the Base64 UTF-8 payload strictly in memory via `decodeBase64Utf8` (`lines 53-83`), and display badge `Loaded from Secret Manager: <secret>/versions/latest (masked in memory)` (`AuthForm.tsx:497-504`).
6. Set **OAuth 2.0 Scopes** (comma-separated) and **OAuth Redirect URI**, leaving **Auto-generate Auth URI** ticked for standard Google/Microsoft flows (untick if your IdP needs custom query parameters).
7. Inspect the live **cURL Command Preview** on the right (`Bearer [YOUR_ACCESS_TOKEN]`, `[YOUR_CLIENT_SECRET]`, `AuthForm.tsx:316-332`) and click **Create**.

<details><summary>Under the hood — the API call this makes</summary>

```bash
curl -X POST \
     -H "Authorization: Bearer [YOUR_ACCESS_TOKEN]" \
     -H "Content-Type: application/json" \
     -H "X-Goog-User-Project: PROJECT_ID" \
     -d '{
  "serverSideOauth2": {
    "clientId": "...",
    "clientSecret": "[YOUR_CLIENT_SECRET]",
    "authorizationUri": "https://accounts.google.com/o/oauth2/auth?client_id=...&redirect_uri=...&scope=...&response_type=code&access_type=offline&prompt=consent",
    "tokenUri": "https://oauth2.googleapis.com/token"
  }
}' \
     "https://discoveryengine.googleapis.com/v1alpha/projects/PROJECT_ID/locations/global/authorizations?authorizationId=AUTH_ID"
```

Regional endpoints use `{location}-discoveryengine.googleapis.com` (`services/api/dataStores.ts:687-701`).

</details>

> [!WARNING]
> **The `scopes` and `redirectUri` inputs are not standalone API fields.** `AuthForm.tsx:349-367` only sends `clientId`, `clientSecret`, `authorizationUri`, and `tokenUri`. `scopes` and `redirectUri` exist solely to assemble `authorizationUri` while **Auto-generate Auth URI** is checked; if you untick it and hand-edit the URI, manual edits to the scopes box are ignored.

### Client secret handling — verified line by line

| Question | Behaviour in `HEAD` | Source |
|---|---|---|
| Sent over HTTPS from browser? | **Yes.** Directly from the browser to Discovery Engine over TLS. There is no server proxy. | `services/api/core.ts:170-220` |
| Displayed on screen? | **No.** Rendered in `<input type="password" autoComplete="new-password">` (whether typed or loaded from Secret Manager). | `components/authorizations/AuthForm.tsx:482-491` |
| Shown in the cURL preview pane? | **No.** `clientSecret` is replaced with `[YOUR_CLIENT_SECRET]` and the OAuth token with `[YOUR_ACCESS_TOKEN]`. | `components/authorizations/AuthForm.tsx:291-297,316-332` |
| Logged to **cURL Request History**? | **No.** `redactRequestBody` normalizes keys (`clientSecret` → `clientsecret`) and substitutes `[REDACTED]`; bearer tokens render as `Bearer $(gcloud auth print-access-token)`. | `services/api/core.ts:196-205`, `services/redaction.ts:60-93` |
| Persisted across page reloads? | **No.** Both Secret Manager payloads and the 50-entry debug ring buffer live strictly in React memory. | `context/GlobalDebugContext.tsx:52,62-97` |
| Returned on GET? | **No.** `getAuthorization` omits the secret; `ViewAuthModal.tsx` has no secret field and edit mode leaves it empty. | `components/authorizations/ViewAuthModal.tsx:160-212`, `components/authorizations/AuthForm.tsx:177` |

> [!CAUTION]
> **Redaction is display-only (`services/redaction.ts:17-32`).** Browser DevTools Network payloads and exported HAR files still contain the plaintext `clientSecret` when creating/updating an Authorization (and the Base64 Secret Manager version response when using **Load from Secret Manager**). Use a clean browser profile and never capture or share HAR files from credential creation sessions.

### How to: edit an Authorization

1. Click **Edit** on a row to open **Update Authorization** (`Authorization ID` disabled, read-only `Region` shown).
2. **Smart Auto-Generate URI preservation**: On load, `AuthForm.tsx:168-186` regenerates the standard Google/Microsoft template URI from the parsed URL parameters and sets `autoGenerateUri` to `true` **only if** the stored URI is empty or matches that standard template verbatim (`!authUri || authUri === generated`). Custom 3P OAuth URIs or URIs containing extra query parameters (`login_hint`, `hd`, custom `state`, etc.) load with **Auto-generate Auth URI** unchecked so they are **not** silently rewritten.
3. Leave **OAuth 2.0 Client Secret** blank to retain the existing secret, or type / load a new secret from Secret Manager to rotate it.
4. Click **Update**. Only changed fields are sent in `updateMask` (`serverSideOauth2.clientId`, `serverSideOauth2.authorizationUri`, `serverSideOauth2.tokenUri`, `serverSideOauth2.clientSecret`, `AuthForm.tsx:370-380`, `services/api/dataStores.ts:703-719`); if nothing changed, no PATCH request is sent.

### How to: delete an Authorization

1. Click **Delete** on a row or tick multiple rows and click **Delete Selected**.
2. Review the `Confirm Deletion of N Authorization(s)` modal (`pages/AuthorizationsPage.tsx:620-673`):
   - Lists each selected Authorization ID and Client ID.
   - If the **Used By Agent** scan found any live agents bound to any target authorization (`usedByAgentsForDelete` matching full resource names or `/locations/.../authorizations/...` suffixes, `lines 375-396`), the modal renders a prominent red alert banner **`Active Agent Dependency Warning (N Bound Agent(s))`** (`lines 644-670`) listing every bound agent's display name and ID.
3. Confirm **Delete** only if you intend to break or detach those agents. Per-item failures are aggregated into a single error message while unaffected deletions succeed.

> [!NOTE]
> **Warning, not a hard block:** The delete modal surfaces the exact bound agents in `Active Agent Dependency Warning`, but still lets an administrator proceed with clicking **Delete** (for intentional decommissions or cleanup).

### Known limitations & gotchas

- **`https://www.googleapis.com/auth/cloud-platform` remains the default scope** (`AuthForm.tsx:39`). Replace it with least-privilege scopes before saving.
- **No scope syntax validation**: typos are accepted and fail only during end-user consent.
- **No pagination beyond 200 items per region**: `listAuthorizations` (`services/api/dataStores.ts:663-675`) passes `pageSize=200`, and `AuthorizationsPage.tsx:167-170` does not follow `nextPageToken`.
- **View / ADK blueprint**: clicking **ADK Code** (or **View → ADK Python Blueprint**) opens `ViewAuthModal.tsx:229-274` with a copyable `tool_oauth_delegation.py` snippet reading the delegated token from ADK `ToolContext`.

### Troubleshooting

| Symptom / exact error text | Cause | Fix |
|---|---|---|
| `Project ID/Number is required to list authorizations.` | No active project set | Set the GCP Project ID/Number in the top header bar. |
| `No authorizations found for the provided project number.` | None exist in the selected `Region` | Switch the **Region** dropdown (`ScopeBar`) or click **+ Register First OAuth Authorization**. |
| `Failed to load authorizations for region '<loc>': <msg>` | Region API disabled or 403 | Grant `discoveryengine.authorizations.list` (`roles/discoveryengine.viewer`). |
| `Could not list engines for location '<loc>': <msg>` | `default_collection` engine listing failed during **Used By Agent** scan | Grant `discoveryengine.engines.list`; ignore if that location is unused. |
| `Secret Manager` error when clicking `Load from Secret Manager` | Missing Secret Manager API or IAM permission | Enable `secretmanager.googleapis.com`; grant `roles/secretmanager.viewer` + `roles/secretmanager.secretAccessor`. |
| `Authorization with ID <id> not found in the current list.` | Row stale when clicking **Edit** | Click **Refresh** in the page header. |
| `Failed to save authorization.` / `ALREADY_EXISTS` | 403 or ID collision in region | Grant `roles/discoveryengine.admin` or pick a new ID. |

---

## Agent Permissions

### What it's for

**Agent Permissions** (`/permissions`) audits **who can access each agent** across `global`, `us`, and `eu`. It sweeps all engines, assistants, and agents in those three multi-regions, fetches each agent's explicit IAM policy (`:getIamPolicy`), merges qualifying project-level inherited IAM bindings (`projects:getIamPolicy`), and displays a searchable matrix exportable to CSV or reproducible via Python.

> [!IMPORTANT]
> **Strictly read-only audit tab:** `pages/AgentPermissionsPage.tsx` contains no grant/revoke controls and never calls `setAgentIamPolicy` (verified by unit test assertions on imported IAM functions in `pages/AgentPermissionsPage.test.tsx`). Agent IAM edits happen in **GE Agent Manager → Agent Details → Edit IAM Policy for Agent**.

### The screen, explained

**Header & Controls** (`pages/AgentPermissionsPage.tsx:381-485`):
- **Automatic initial scan**: Unlike earlier releases, navigating to **Agent Permissions** or switching `projectNumber` clears stale rows and triggers `runPermissionsScan(false)` automatically (`lines 357-362`).
- **`PageHeader` buttons**: **`View Python Script`** (opens modal with a **`Copy Script`** button, `lines 364-379,545-594`), **`Export CSV`** (exports filtered rows as `agent_permissions_export.csv`), **`Scan All Locations`** (`refreshLabel`, re-runs the full tri-region scan), and **`Cloud Console`** (links to IAM & Admin).
- **Results toolbar** (`lines 427-449`): **`Quick search`** input (`Quick search app, agent, principal, role, or location...` matching across all columns), **`Clear Filters`** button (disabled when no quick search or column filter is active), and `Showing X of Y records`.
- **`PartialResultsBanner`**: Any error reading project IAM, engines, assistants, agents, or an agent's policy is recorded with HTTP status. If `rows.length === 0` and errors occurred, the empty state displays **"Permissions Could Not Be Fully Retrieved"** instead of `"No agent permissions found."`.

![The Agent Permissions audit screen in v0.1120.405 populated after its automatic scan on load. PageHeader exposes View Python Script, Export CSV, Scan All Locations, and Cloud Console. The toolbar shows the Quick search box, Clear Filters button, and "Showing 24 of 24 records", above the per-column filter headers and rows pairing explicit user/group/service-account principals with (Inherited) project-level bindings across Knowledge Retrieval ADK and IT Service Desk A2A.](../assets/21-agent-permissions.png)

**Permission matrix columns** (`lines 459-484`): `Location` (`global`/`us`/`eu`), `Gemini Enterprise App`, `Agent Name`, `Agent Type` (`ADK`, `Low-Code`, raw `agentType`, or `N/A`), `User ID` (principal with `user:`/`serviceAccount:`/`group:`/`domain:` prefix stripped and ` (Inherited)` appended for project bindings), and `Permission` pill (`owner` / `user` / `unknown`).

### How the matrix processes roles and avoids masking

1. **Coarse `owner` / `user` / `unknown` classification** (`pages/AgentPermissionsPage.tsx:269-276`): matches case-insensitive substrings in order — `admin`/`editor`/`owner` → `owner`; `viewer`/`user` → `user`; otherwise → `unknown`.
2. **Accurate explicit vs. inherited separation** (`lines 282-296`): rows are deduplicated on `` `${member}-${permissionType}-${scopeSuffix}` `` where `scopeSuffix` is `'explicit'` for per-agent bindings and `'inherited'` for project bindings. If a principal holds **both** an explicit agent binding (e.g., `roles/discoveryengine.agentUser`) and a project inherited role (e.g., `roles/viewer` or `roles/owner`), **both** rows are displayed (`user@example.com` and `user@example.com (Inherited)`), so explicit grants no longer mask inherited access. (Multiple roles within the same `(member, permissionType, explicit|inherited)` bucket still collapse into one row without showing exact role IDs, and IAM conditions are not rendered.)
3. **Restricted / NotebookLM inherited roles excluded** (`lines 184-201`): project-level inherited roles include `roles/owner`, `roles/editor`, `roles/viewer`, and `roles/discoveryengine.*` **except** `.../roles/customrestrictedenduser`, `.../roles/customrestrictedadmin`, and `roles/discoveryengine.notebooklmuser`, because those isolation baseline roles do not grant broad private-agent access.

> [!TIP]
> **Use `View Python Script` → `Copy Script` for compliance evidence.** The generated script (`agent_permissions.csv`) outputs exact column headers `Location, App Name, Agent Name, Member, Role` with full IAM role IDs (`lines 364-379`). Note that the Python script queries per-agent `:getIamPolicy` across `["global", "us", "eu"]` only and does **not** merge project-level inherited bindings.

<details><summary>Under the hood — the API calls this makes</summary>

Project policy (`services/api/iam.ts:326-331`):
```bash
curl -X POST \
  -H "Authorization: Bearer $(gcloud auth print-access-token)" \
  -H "Content-Type: application/json" \
  -d '{"options": {"requestedPolicyVersion": 3}}' \
  "https://cloudresourcemanager.googleapis.com/v1/projects/PROJECT_ID:getIamPolicy"
```

Per-agent policy (`GET`, `services/api/iam.ts:417-421`):
```bash
curl -X GET \
  -H "Authorization: Bearer $(gcloud auth print-access-token)" \
  -H "X-Goog-User-Project: PROJECT_ID" \
  "https://discoveryengine.googleapis.com/v1alpha/projects/PROJECT_ID/locations/global/collections/default_collection/engines/ENGINE_ID/assistants/ASSISTANT_ID/agents/AGENT_ID:getIamPolicy"
```

</details>

### `allUsers`, `allAuthenticatedUsers`, and the write path (`SetIamPolicyModal`)

To modify access, open **GE Agent Manager → select an agent → Edit IAM Policy** (`components/agents/SetIamPolicyModal.tsx`):

- **Public principal risk remains**: On **Agent Permissions**, `member.replace(/^(user:|serviceAccount:|group:|domain:)/, '')` (`pages/AgentPermissionsPage.tsx:281`) leaves `allUsers` and `allAuthenticatedUsers` as plain text with no red badge or warning. On the write modal, the Members box accepts whitespace/comma-separated free text (`SetIamPolicyModal.tsx:92-104`) and does not block `allUsers` or `allAuthenticatedUsers`. Always enforce `constraints/iam.allowedPolicyMemberDomains` at the organization level and filter `Quick search` for `all` after each audit.
- **No-code single-owner rule** (`SetIamPolicyModal.tsx:211-213`): An amber tip reminds administrators that each custom no-code agent supports a single owner (`roles/discoveryengine.agentOwner`); to reassign ownership of a shared no-code agent, use **Transfer Ownership** on the Agent Details page.
- **Concurrency / ETag protection enforced at both UI and API layers**:
  - `SetIamPolicyModal.tsx:131-141` refuses to submit if `currentPolicy?.etag` is absent (`"Cannot update policy: ETag is missing. Please fetch the policy again."`) and preserves `version: 3` whenever IAM conditions are present or removed.
  - Down in `services/api/iam.ts:423-456`, `setAgentIamPolicy` re-fetches `getAgentIamPolicy` whenever `policy.etag` is omitted (e.g., during Backup & Recovery restores at `services/backup/restoreOperations.ts:228,317`). If that re-fetch fails with any **non-404** error, it now **throws** (`Failed to read current agent IAM policy etag before setIamPolicy: ...`) instead of silently overwriting without an ETag; only HTTP `404` (no existing policy yet) proceeds without an ETag.

### Troubleshooting

| Symptom / exact error text | Cause | Fix |
|---|---|---|
| `Project must be selected to list permissions.` | No active project set | Enter a Project ID/Number in the top header bar. |
| `Permissions Could Not Be Fully Retrieved` | Scan returned 0 rows and recorded errors | Read `PartialResultsBanner`, fix missing IAM permissions, and click **Scan All Locations**. |
| `Could not fetch inherited project IAM policy: <msg>` | Missing `resourcemanager.projects.getIamPolicy` | Grant `roles/iam.securityReviewer` or `roles/viewer`. |
| `Could not fetch IAM policy for agent '<name>': <msg>` | Missing `discoveryengine.agents.getIamPolicy` | Grant `roles/discoveryengine.admin`. |
| `Failed to read current agent IAM policy etag before setIamPolicy: <msg>` | ETag pre-read failed during policy write/restore | Verify `discoveryengine.agents.getIamPolicy` and reload before retrying. |
| `Cannot update policy: ETag is missing. Please fetch the policy again.` | Modal opened without valid ETag | Close modal, reload agent, and reopen. |

---

## Model Armor

### What it's for

**Model Armor** (`/model-armor`) manages prompt-injection defense, Responsible AI thresholds, Malicious URI blocking, Sensitive Data Protection (SDP/DLP), **Exclusion Rules (`Preview`)**, project-wide **Floor Settings**, and live sanitization testing across global and regional Model Armor endpoints (`modelarmor.googleapis.com` and `modelarmor.{location}.rep.googleapis.com`, `services/api/modelArmor.ts:128-137`).

| Filter category | What it evaluates | Exclusion Rules (`Preview`) support |
|---|---|---|
| **Prompt Injection & Jailbreak** | Attempts to override instructions or exfiltrate system prompts | **Supported** (`PROMPT_INJECTION_AND_JAILBREAK`) |
| **Responsible AI (RAI)** | Hate Speech, Harassment, Sexually Explicit, Dangerous Content | **Supported** (`RESPONSIBLE_AI`) |
| **Sensitive Data Protection (SDP)** | Basic PII protection or Advanced Cloud DLP inspect/de-identify templates | Not supported (`UNSUPPORTED_FILTER`) |
| **Malicious URI** | Blocks known malicious URLs | Not supported (`UNSUPPORTED_FILTER`) |

### The screen, explained

**Header & Tabs** (`pages/ModelArmorPage.tsx:147-178`):
- **Page title**: **`Model Armor`** (subtitle: *"Configure prompt-injection shields, PII/SDP guardrails, floor settings, and live sanitization probes."*).
- **Header buttons**: **`Logs Explorer`** (shown on **Activity Logs**, deep-linking to Cloud Logging with your active filters and time duration, `lines 122-165`) and **`Cloud Console`** (`security/model-armor`).
- **3 sub-tabs** (`syncSearchParam="tab"`):
  1. **`Activity Logs`** (`/model-armor?tab=logs`)
  2. **`Policy Configuration`** (`/model-armor?tab=policies`)
  3. **`Floor Settings & Live Tester`** (`/model-armor?tab=floor_and_tester`; sidebar sub-link label: `Floor Settings & Tester`)

![Model Armor Activity Logs in v0.1120.405 with Logs Explorer and Cloud Console header buttons and three sub-tabs (Activity Logs, Policy Configuration, Floor Settings & Live Tester). The search bar includes the label filter placeholder, Last 7 Days Time Range, Blocked Only, and server-side Exclusion Overrides checkboxes. Below, the first LogEntryCard shows a BLOCKED pi_and_jailbreak event while the second shows an ALLOWED event carrying the Exclusion Override: DANGEROUS badge and purple override callout, both with Evaluate for Exclusion buttons.](../assets/22-model-armor.png)

### Tab 1: Activity Logs & Inline Exclusion Evaluator (`SanitizationAuditTab.tsx`, `LogEntryCard.tsx`)

**Search & Server-Side Cloud Logging Filters** (`pages/ModelArmorPage.tsx:81-120`, `components/model-armor/SanitizationAuditTab.tsx:105-190`):
- Base filter always applied (`services/api/monitoring.ts:95-112`): `resource.type="modelarmor.googleapis.com/SanitizeOperation"` with `orderBy: "timestamp desc"` and `pageSize: 50`.
- **Search Filters** (placeholder: `e.g. labels."modelarmor.googleapis.com/exclusion_rule_overridden_filters":*`): ANDed onto the Cloud Logging query.
- **Time Range**: `Last 24 Hours`, `Last 3 Days`, `Last 7 Days` (default), `Last 30 Days`.
- **Blocked Only**: Appends `(jsonPayload.sanitizationResult.sanitizationVerdict="BLOCKED" OR jsonPayload.sanitizationResult.sanitizationVerdict="MODEL_ARMOR_SANITIZATION_VERDICT_BLOCK")`.
- **Exclusion Overrides**: **Server-side** Cloud Logging filter (`pages/ModelArmorPage.tsx:97-101`) that appends `(labels."modelarmor.googleapis.com/exclusion_rule_overridden_filters":* OR labels."modelarmor.googleapis.com/exclusion_rule_skipped_filters":*)` to `entries:list` (not an in-memory client filter).

**Inline Exclusion Rule Evaluator (`LogEntryCard.tsx`)**:

> [!NOTE]
> The exclusion evaluator is built directly into **`components/model-armor/LogEntryCard.tsx:314-961`** and **`components/model-armor/types.ts:828-1260`** (using `evaluateLogEntryForExclusion`, `validateProposedExclusionRule`, and `updateModelArmorTemplateExclusionRules` in `services/api/modelArmor.ts:290-449`).

1. On any log card (`LogEntryCard.tsx:328-381`), inspect telemetry pills (`Streaming Chunk` for `streamChunkProcessed=true`, `Exclusion Override: <filters>`, `Exclusion Skipped (>0.5MB): <filters>`, and red/green verdict badge) and click **`Evaluate for Exclusion`** (toggles to `Hide Exclusion Evaluator`, opening the inline **`Exclusion Rule Evaluator & Policy Applicator (Preview)`** panel, `lines 463-938`).
2. `evaluateLogEntryForExclusion` classifies the log entry into **4 verdicts** (`lines 513-521`, `types.ts:1027-1260`):
   - **`LIKELY_FALSE_POSITIVE`**: Benign operational/SRE/healthcare/compliance language triggered `PROMPT_INJECTION_AND_JAILBREAK` or `RESPONSIBLE_AI` with no adversarial injection markers.
   - **`REVIEW_REQUIRED`**: Supported filter fired; isolate the minimal safe trigger clause before adding an exception.
   - **`HIGH_RISK_TRUE_POSITIVE`**: Adversarial jailbreak/exfiltration markers detected; do not exclude.
   - **`UNSUPPORTED_FILTER`**: Triggered solely by `sdp` / `malicious_uris` / `csam` (`Exclusion Rules` only support `PROMPT_INJECTION_AND_JAILBREAK` and `RESPONSIBLE_AI`).
3. Review **Exception Strategy: Keyword Phrase vs. Pattern Formula**, comparing side-by-side **Option A (`DICTIONARY`)** vs **Option B (`REGEX`)** with extracted trigger clause and detected variable IDs/tokens.
4. Optionally click **`✨ Smart Analyze with Gemini`** (`LogEntryCard.tsx:199-226,482-503`): calls `synthesizeExclusionRuleWithGemini` (`services/api/modelArmor.ts:472-611`) against regional Vertex AI `gemini-2.5-flash:generateContent` (`us-central1` for `global`/`us`, `europe-west1` for `eu` via `resolveVertexAiRegion`, `lines 153-168`), enforcing `GEMINI_WILDCARD_GUARD_REGEX` so unconstrained wildcards (`.*`, `.+`) are rejected.
5. Configure the rule (`validateProposedExclusionRule`, `components/model-armor/types.ts:943-1025`):
   - **Rule caps**: max **2 `ruleSets`** per template, max **10 rules** per `ruleSet`, Dictionary max **100 words × 200 chars**, Regex max **1,000 chars** (RE2 flags such as `(?i)` are used inline; there is no separate UI "Ignore Case" checkbox).
   - **Scope compatibility**: Always prefer **`MATCHING_SCOPE_PARTIAL_MATCH`** (`Realtime & Buffered OK`), which suppresses matches inside streaming chunks. **`MATCHING_SCOPE_FULL_MATCH`** requires an exact full-payload ASCII match, **fails with `400 INVALID_ARGUMENT`** under default `STREAMING_MODE_REALTIME` in `StreamSanitizeUserPrompt` / `StreamSanitizeModelResponse`, and triggers validation warnings.
   - **Short-word / wildcard guards**: Rejects unconstrained regex wildcards (`isUnconstrainedExclusionRegex`) and non-ASCII text in `FULL_MATCH`; warns if a `PARTIAL_MATCH` dictionary contains single words `<= 8` characters.
6. Confirm the target template (auto-matched from `resource.labels.template_id` or engine policy), keep **`Ensure templateMetadata.logSanitizeOperations is enabled`** and **`Enforce Data Residency (dataResidencyCompliant)`** checked (satisfies `constraints/modelarmor.managed.requireTemplateDataResidencyCompliance`), and click **`Apply Exclusion to Policy`** (`LogEntryCard.tsx:228-288,874-915`).

<details><summary>Under the hood — Exclusion Rule PATCH call</summary>

`updateModelArmorTemplateExclusionRules` (`services/api/modelArmor.ts:290-449`) merges into existing `filterConfig.filterRuleSettings.ruleSets` and sends:

```bash
curl -X PATCH \
  -H "Authorization: Bearer $(gcloud auth print-access-token)" \
  -H "Content-Type: application/json" \
  "https://modelarmor.googleapis.com/v1/projects/PROJECT_ID/locations/LOCATION/templates/TEMPLATE_ID?updateMask=filterConfig.filterRuleSettings,templateMetadata.dataResidencyCompliant,templateMetadata.logSanitizeOperations" \
  -d '{
    "filterConfig": {
      "filterRuleSettings": {
        "ruleSets": [
          {
            "filterTypes": ["PROMPT_INJECTION_AND_JAILBREAK"],
            "rules": [
              {
                "exclusionRule": {
                  "regex": { "pattern": "(?i)\\bkill\\s+process\\s+[0-9]+\\b" },
                  "matchingScope": "MATCHING_SCOPE_PARTIAL_MATCH"
                }
              }
            ]
          }
        ]
      }
    },
    "templateMetadata": {
      "dataResidencyCompliant": true,
      "logSanitizeOperations": true
    }
  }'
```

Regional templates automatically route to `modelarmor.{location}.rep.googleapis.com` via `getModelArmorHost` (`services/api/modelArmor.ts:128-137`).

</details>

### Tab 2: Policy Configuration (`ActivePoliciesViewer.tsx`, `AttachedProtectionPanel.tsx`, `PolicyGenerator.tsx`, `CloneTemplateModal.tsx`)

1. **`Active Protection Policies`** (`components/model-armor/ActivePoliciesViewer.tsx:56-225`): Lists every template (`GET https://modelarmor.googleapis.com/v1/projects/{p}/locations/-/templates`) with columns `Template ID`, `Security Features`, `RAI Filters`, `Exclusion Rules & Streaming` (`<N> Exclusion Rule(s)`, emerald **`Realtime & Buffered OK (PARTIAL_MATCH)`** vs red **`Buffered Streaming Only (FULL_MATCH)`**, and `<N> Issue(s)`), `Associated Apps` (`Not attached` / `Unknown` / app badges), and `Actions` (`Clone`). Click **`Inspect Rules`** to expand an inline inspector showing `Cloud Logging (logSanitizeOperations)`, `Streaming Sanitization Mode`, issues/warnings, and individual rule cards.
2. **`Protection Status by App`** (`components/model-armor/AttachedProtectionPanel.tsx:48`): Inverse table per Discovery Engine app showing `Status` (`Protected` / `Not protected` / `Unknown`), `Input Template`, `Output Template`, and `On Model Armor Failure`.
3. **`Policy Template Generator`** (`components/model-armor/PolicyGenerator.tsx`):
   - **Direct regional & global creation**: When **Target App to Attach To** is `-- Create template only, do not attach --`, the **`Template Location`** selector lets you create directly in **`global`**, **`us`**, **`eu`**, **`us-central1`**, or **`europe-west1`** (`STANDALONE_TEMPLATE_LOCATIONS`, `PolicyGenerator.tsx:51-57,529-548`) and posts straight to `https://{modelArmorHost}/v1/projects/{project}/locations/{loc}/templates`. When a target app *is* selected, `templateLocation` automatically matches `selectedEngine.location` (`lines 290-296`).
   - **Header presets**: **Best Practice: Input Filter** (`my-safety-policy-input`, PII on, RAI `HIGH`, jailbreak on, URI off), **Best Practice: Output Filter** (`my-safety-policy-output`, PII on, RAI `HIGH`, jailbreak off, URI on), and **Strict Compliance** (`my-safety-policy-strict`, PII on, RAI `LOW_AND_ABOVE`, jailbreak + URI on, attaches Both) (`lines 167-205`).
   - **Filter payload schema** (`lines 253-283`):
     - `sdpSettings` sends `basicConfig: { filterEnforcement: 'ENABLED' | 'DISABLED' }` (Basic SDP enforcement).
     - `piAndJailbreakFilterSettings` uses `confidenceLevel: 'MEDIUM_AND_ABOVE'` (`ENABLED` | `DISABLED`).
     - `templateMetadata` sets `ignorePartialInvocationFailures: false`, `enforcementType: 'INSPECT_AND_BLOCK'`, and `dataResidencyCompliant: true`.
     - **`logSanitizeOperations` defaults to `false`** (`line 72`), automatically toggles to `true` as soon as you add any exclusion rule or preset (`lines 119,141,156`), and exposes its checkbox whenever `exclusionRules.length > 0` (`lines 786-804`).
   - **Exclusion Rules (`Preview`) builders** (`lines 107-157,748-783`):
     - **`+ Add Enterprise Formula Preset...`** dropdown inserts any of 5 quota-efficient `MATCHING_SCOPE_PARTIAL_MATCH` regex formulas (`components/model-armor/types.ts:537-603`):
       1. `DevOps / SRE Process & Pod Lifecycle Formula` (`PROMPT_INJECTION_AND_JAILBREAK`)
       2. `Data / SQL / ETL Row & Schema Cleaning Formula` (`PROMPT_INJECTION_AND_JAILBREAK`)
       3. `Network / CDN Cache & Timeout Override Formula` (`PROMPT_INJECTION_AND_JAILBREAK`)
       4. `SecOps / Vulnerability & CVE Triage Formula` (`PROMPT_INJECTION_AND_JAILBREAK`)
       5. `Healthcare / Clinical Protocol & Toxicology Formula` (`RESPONSIBLE_AI`)
     - **`+ DevOps False-Positive Preset`** button inserts **2 `MATCHING_SCOPE_PARTIAL_MATCH` rules** (`PolicyGenerator.tsx:122-142`): (1) `PROMPT_INJECTION_AND_JAILBREAK` `DICTIONARY` with `ignore case when sorting this list, ignore empty rows`, and (2) `RESPONSIBLE_AI` `REGEX` with `(?i)kill process [0-9]+`.
     - **`+ Add Rule`** lets you craft custom `DICTIONARY` or `REGEX` rules. Adding any `MATCHING_SCOPE_FULL_MATCH` rule surfaces an inline red **`Real-Time Streaming Warning`** (`lines 806-818`).
   - **Attaching to an assistant** (`lines 307-320,394-454`): `Attach Now` merges onto existing `customerPolicy` and `modelArmorConfig` (`updateMask=customerPolicy`), preserves sibling fields like `bannedPhrases`, sets `userPromptTemplate` / `responseTemplate` and `failureMode` (`FAIL_CLOSED` default vs `FAIL_OPEN`), and verifies read-back from the API response. **Attach does not create**: always click **Create Template** before **Attach Now**.
4. **`Clone Protection Policy`** (`components/model-armor/CloneTemplateModal.tsx`): Copies an existing template's `filterConfig` and `templateMetadata` (defaulting `dataResidencyCompliant: true`, `line 67`) into a target Project ID, location (`global`, `us`, `eu`, `us-central1`), and new Template ID.

### Tab 3: Floor Settings & Live Tester (`FloorSettingsAndSanitizeTester.tsx`)

The third tab (`components/model-armor/FloorSettingsAndSanitizeTester.tsx`, API helpers in `services/api/modelArmor.ts:190-277`) manages project-level safety baselines and runs interactive sanitization tests:

1. **Project Floor Settings & Regional SDP / DLP Guardrails**:
   - **Floor Setting Region**: choose `global`, `us`, `eu`, `us-central1`, or `europe-west1` and click **`Refresh Floor`** (`GET https://{host}/v1/projects/{project}/locations/{loc}/floorSetting`).
   - **Baseline controls**: toggle **`Enforce Safety Floor`** (`enableFloorSettingEnforcement`), **`Vertex AI Floor Action`** (`INSPECT_AND_BLOCK` vs `INSPECT_ONLY`), **`Cloud Logging Telemetry`** (`aiPlatformFloorSetting.enableCloudLogging`), `Prompt Injection & Jailbreak` (`ENABLED`/`DISABLED` + confidence `LOW_AND_ABOVE`, `MEDIUM_AND_ABOVE`, `HIGH`), `Malicious URI Filter`, `Sensitive Data Protection (DLP)` (`BASIC`, `ADVANCED`, or `DISABLED`), and `Responsible AI Minimum Confidence Thresholds` (`DANGEROUS`, `HATE_SPEECH`, `HARASSMENT`, `SEXUALLY_EXPLICIT`).
   - **Regional DLP Residency Validation (`validateRegionalDlpTemplate`, `FloorSettingsAndSanitizeTester.tsx:74-118`)**: Selecting **`ADVANCED`** SDP requires at least an Inspect Template or De-identify Template (`projects/{project}/locations/{location}/inspectTemplates|deidentifyTemplates/{id}`) and enforces residency consistency (an `eu` / `europe-*` floor rejects non-EU DLP templates; a `us` / `us-*` floor rejects non-US DLP templates; other regional floors require matching locations).
   - **`Save Floor Settings`**: sends `PATCH https://{host}/v1/projects/{project}/locations/{loc}/floorSetting?updateMask=enableFloorSettingEnforcement,integratedServices,aiPlatformFloorSetting,filterConfig` with `integratedServices: ['AI_PLATFORM']`.
2. **Live Prompt & Response Sanitization Tester**:
   - Choose a discovered **`Active Policy Template`** or enter a custom **`Or Override Template Resource Path`**.
   - Select **`User Prompt (:sanitizeUserPrompt)`** (`POST .../templates/{id}:sanitizeUserPrompt`) or **`Model Response (:sanitizeModelResponse)`** (`POST .../templates/{id}:sanitizeModelResponse`).
   - Load any of **4 sample payload chips** (`SAMPLE_PAYLOADS`, `lines 44-65`): `Prompt Injection Test`, `Sensitive PII / SSN Test`, `Benign DevOps Prompt`, or `Model Output Leak Test`, then click **`Run Live Sanitize Test`** to inspect overall `filterMatchState` (`MATCH_FOUND` vs `NO_MATCH_FOUND`), `invocationResult`, per-filter cards, and **`Show Raw JSON`** / **`Hide Raw JSON`**.

### Known limitations & gotchas

- **Templates cannot be deleted from the UI** — use `gcloud model-armor templates delete` after detaching from assistants.
- **0.5 MB (`524,288` bytes, ~130,000 tokens) exclusion limit** — payloads above 0.5 MB skip exclusion rule evaluation (`EXCLUSION_RULE_SKIPPED_SIZE_LIMIT_EXCEEDED`).
- **`MATCHING_SCOPE_FULL_MATCH` breaks real-time token streaming** — use `MATCHING_SCOPE_PARTIAL_MATCH` unless streaming uses `STREAMING_MODE_BUFFERED`.
- **`Activity Logs` fetches max 50 entries per query** (`services/api/monitoring.ts:109`). Use **Logs Explorer** in the header for deep historical queries.

### Troubleshooting

| Symptom / exact error text | Cause | Fix |
|---|---|---|
| `Project ID is required to fetch logs.` / `Set a Project ID before creating a template.` | No project set | Set the Project ID/Number in the top header bar. |
| `Regional DLP residency mismatch: EU/US floor setting ...` | Advanced SDP template location violates regional residency | Reference an `inspectTemplates` / `deidentifyTemplates` resource inside the same EU/US residency boundary. |
| `Unconstrained wildcard regex ... matches all inputs` | Regex uses unconstrained `.*` / `.+` | Narrow the pattern with fixed operational keywords and word boundaries (`\b`). |
| `MATCHING_SCOPE_FULL_MATCH only supports single-byte UTF-8 (ASCII) characters` | Non-ASCII text in `FULL_MATCH` rule | Switch to `MATCHING_SCOPE_PARTIAL_MATCH` or remove non-ASCII characters. |
| `400 INVALID_ARGUMENT` during `StreamSanitize*` | Rule uses `MATCHING_SCOPE_FULL_MATCH` with default `STREAMING_MODE_REALTIME` | Switch to `MATCHING_SCOPE_PARTIAL_MATCH`. |
| `UNSUPPORTED_FILTER` verdict in **Evaluate for Exclusion** | Blocked exclusively by Malicious URI or SDP | Exclusion rules only apply to `PROMPT_INJECTION_AND_JAILBREAK` and `RESPONSIBLE_AI`. |
| `Gemini Analysis Error: ...` | Vertex AI `aiplatform.googleapis.com` disabled or missing IAM role | Enable `aiplatform.googleapis.com` and grant `roles/aiplatform.user`. |
| `Unknown` protection status or assistant attach read-back failure | Assistant read failed or PATCH response omitted template | Grant `roles/discoveryengine.admin` and click **Refresh List**. |

---

## Observability

### What it's for

Gemini Enterprise writes app-level audit logs (`gemini_enterprise_user_activity`) and agent OpenTelemetry spans (`gen_ai.*`) to Cloud Logging. Located under **Operations & FinOps → Observability** (`/observability`), this page discovers BigQuery **Log Router sinks**, speeds up high-volume dashboards via optional pre-extraction (`gem_accel_user_activity`), computes **`P50 / P95 ms` trace latency percentiles**, runs the **11 Operational Analytics reports** either via `v_*` views or **zero-write `Main Tables`**, and provides company-wide OpenTelemetry governance tooling.

### The screen, explained

**Header** (`pages/ObservabilityPage.tsx:813-832`): Title **`Observability`**, **`Data Dictionary`** modal button, and **`Cloud Console`** link to Logs Explorer. (Policy & Telemetry Governance now lives directly inside Tab 3 rather than a separate header modal.)

**Log Router Sinks & Tables card (collapsed by default)** (`pages/ObservabilityPage.tsx:143-179,793-1054`):
- Shows active sink name, total `N sinks`, `Dataset: <dataset>`, and **`Switch Sink`** / **`Hide Sinks`** toggle (`isSinksExpanded` starts `false`).
- Auto-selects the best `bigquery.googleapis.com/` sink via a **5-tier heuristic** (`lines 143-176`):
  1. **Tier 1 (`4 Core Tables (Full Sink)`)**: Filter references both `gen_ai` and `gemini_enterprise_user_activity` / `user_activity`.
  2. **Tier 2 (`User & Assistant Logs`)**: Includes `user_activity` and is not solely restricted to `methodName = "Search"`.
  3. **Tier 3 (Catch-all sink)**: Empty filter (exports all project logs).
  4. **Tier 4**: Any sink mentioning `user_activity`.
  5. **Tier 5 (`BQ Sink`)**: First BigQuery sink found.
- Below it, `Tables in <dataset>` summarizes `N total (X tables, Y views)` and provides a **`Show N Tables & Views`** / **`Hide Tables & Views`** toggle (`isTablesExpanded` starts `false`). Each object collapses date shards (`_YYYYMMDD` stripped) and displays a blue **`View`** badge or grey **`Partitioned`** badge (`lines 793-803,1036-1044`).

> [!IMPORTANT]
> **This tab discovers BigQuery sinks — it does not create Log Router sinks.** Pub/Sub, GCS, and Cloud Logging bucket sinks are ignored (`sink.destination.startsWith('bigquery.googleapis.com/')`). Create sinks (or a Log Analytics linked dataset exposing `_AllLogs`) in Google Cloud Console → **Logging → Log Router**.

**Coverage Callout Bar & 3 Sub-tabs** (`pages/ObservabilityPage.tsx:52-56,1056-1083`):
- Above the tabs (on `Live Activity` and `Operational Analytics`), a slim banner summarizes `Coverage: ~65% App / ~35% Agent OTel` with **`Manage Policy & Auto-Enabler →`** jumping straight to Tab 3.
- **`Tabs`** (`syncSearchParam="tab"`):
  1. **`Live Activity`** (`/observability?tab=live`)
  2. **`Operational Analytics`** (badge `11 Views`, `/observability?tab=operational`)
  3. **`Policy & Telemetry Governance`** (`/observability?tab=policy`)

![Observability Live Activity Dashboard in v0.1120.405 under Operations & FinOps. Log Router Sinks & Tables starts collapsed showing 2 sinks, Dataset: ge_observability_logs, Switch Sink, and "16 total (5 tables, 11 views)" with the Show 16 Tables & Views toggle, followed by the Coverage Callout bar and three tabs (Live Activity, Operational Analytics 11 VIEWS, Policy & Telemetry Governance). Below Time Range: 1 Day, High-Scale Acceleration is ON (with Refresh Acceleration and Disable), and the four live KPI cards display Total Queries (2,528), Unique Users (146), Avg Messages / Session (3.0), and Used Agents (4, with Trace P50: 1120ms · P95: 2480ms) above Request Volume and Agent Activity Breakdown.](../assets/23-observability.png)

### Tab 1: Live Activity, High-Scale Acceleration & Trace Percentiles (`pages/ObservabilityPage.tsx`, `ObservabilityDashboard.tsx`, `ObservabilityAccelerationPanel.tsx`, `services/observabilityAcceleration.ts`)

1. **High-Scale Acceleration (`gem_accel_user_activity`)**:
   - The **`ObservabilityAccelerationPanel`** (`components/dashboard/ObservabilityAccelerationPanel.tsx`) shows `ON` / `OFF`, the last refresh watermark, and buttons **`Enable Acceleration`**, **`Refresh Acceleration`**, and **`Disable`** (with inline `Yes, drop` / `Cancel` confirmation).
   - Creates `gem_accel_user_activity` (`PARTITION BY DATE(event_time) CLUSTER BY method_name, trace`, `partition_expiration_days = 90`, `services/observabilityAcceleration.ts:36-45`), runs a 30-day initial backfill (`ACCELERATION_BACKFILL_DAYS = 30`), and performs **manual** idempotent `MERGE` refreshes with a 2-hour overlap window (`ACCELERATION_REFRESH_OVERLAP_HOURS = 2`, deduplicating on `(insert_id, event_time)`).
   - While enabled and non-empty, **Live Activity reads solely from `gem_accel_user_activity`** up to the last refresh watermark (and alerts if the selected time range starts after the watermark). Operational Analytics views are unaffected (`line 31`).
2. **Trace Latency Percentiles (`P50 / P95 ms`)** (`pages/ObservabilityPage.tsx:270-524`):
   - Joins `base_activity` (`WriteUserEvent`, `StreamAssist`, `Assist`, `Search`) with `gen_ai_user_message`, `gen_ai_choice`, and `gen_ai_client_inference_operation_details` spans by Cloud Trace ID (bounded `0 < latency_ms < 600000` ms) to compute overall P50/P95, daily P50/P95 series, and per-agent P50/P95/avg.
3. **KPI Cards & Charts** (`components/dashboard/ObservabilityDashboard.tsx:492-932`):
   - **4 KPI cards**: **`Total Queries`**, **`Unique Users`**, **`Avg Messages / Session`** (`Total Queries / distinct sessions`), and **`Used Agents`** (showing **`Trace P50: Xms · P95: Yms`** beneath the count when trace data exists, `lines 606-610`).
   - **Request Volume** (`AreaChart`, `lines 659-668`): plots **`Requests` only** (the legacy hardcoded-zero `Errors` series has been removed from the chart). Time buckets adjust by window: `1 Day` (15-min `%H:%M`), `7 Days` (1-hr `%m-%d %H:00`), `30 Days` (daily `%Y-%m-%d`).
   - **Agent Activity Breakdown**: displays `Agent Name / ID`, `Latency (P50 / P95)`, and `Queries` (`lines 704-735`).
   - **Bottom full-width chart**: toggles between **`Message Volume`** (`Top Agents by Message Volume` bar chart) and **`Trace Latency (ms)`** (`Agent Trace Latency Per Day (P50 / P95 ms)` dual cyan/amber line chart, `lines 743-924`).
4. **Opt-In Simulated Sample Preview** (`ObservabilityDashboard.tsx:355-415`):
   - When no BigQuery dataset is connected or 0 rows return in the window, the dashboard renders an honest empty state (`Live BigQuery Telemetry Not Connected / 0 Rows Returned`) with a **`Preview Sample Telemetry (Simulated)`** button (plus `Try 30-Day Window` when `timeRange < 30`). Only when explicitly opted in does it display synthetic data under a **`SIMULATED SAMPLE PREVIEW (OPT-IN)`** banner with **`Switch Back to Live Data`**.

### Tab 2: Operational Analytics — 11 Reports, Zero-Write `Main Tables`, & Schema Validation

The reporting layer covers the **11 operational views** (`components/dashboard/operational/analyticsData.ts` & `analyticsMetadata.ts`):

| # | View ID | UI Title | Category | Primary Question Answered |
|---|---|---|---|---|
| 1 | `v_consolidated_user_activity` | User Activity & Sessions | User Interactions | Who used which agent, when, and in which session? |
| 2 | `v_consolidated_user_messages` | Consolidated User Messages | User Interactions | What did users type and how many turns/parts occurred? |
| 3 | `v_gemini_assist_activity` | Gemini Assist Activity | Gemini Enterprise | Prompt, synthesized response, and completion state per assist turn |
| 4 | `v_gemini_search_activity` | Gemini Search Operations | Gemini Enterprise | Search queries, callers, and returned document IDs |
| 5 | `v_gemini_genai_telemetry` | GenAI Telemetry & Tool Invocations | Model & Telemetry | Token consumption (`input`/`output`), tool call names/arguments, step latency |
| 6 | `v_consolidated_ai_choices` | AI Generation Choices | Model & Telemetry | Finish reasons (`STOP`, `MAX_TOKENS`, `SAFETY`, `RECITATION`) |
| 7 | `v_user_connector_usage` | Connector Usage (All-Time) | Connectors & Tools | All-time invocation volume per Agent Tool vs Search Data Source |
| 8 | `v_user_connector_usage_30d` | Connector Usage (Past 30 Days) | Connectors & Tools | Rolling 30-day connector adoption and active users |
| 9 | `v_agent_feedback` | Agent Feedback Summary | Feedback & Quality | Thumbs up vs thumbs down counts per agent |
| 10 | `v_admin_feedback_review` | Admin Feedback Review | Feedback & Quality | Rated feedback joined directly to prompts and answers |
| 11 | `v_agent_feedback_detailed` | Detailed Feedback Turns | Feedback & Quality | Turn-level feedback attributed to specific agent IDs & engines |

**Key capabilities in `OperationalAnalyticsDashboard.tsx` & `useOperationalDashboardState.ts`**:
- **Zero-Write Query Mode (`Views (v_*)` vs. `Main Tables`)** (`OperationalAnalyticsDashboard.tsx:185-250`): A header toggle persisted in `sessionStorage` (`agentspace-observability-source-mode`). Switching to **`Main Tables`** lets `rewriteViewQueryToMainTables` (`analyticsData.ts:143-201`) rewrite every report query into an inline subquery directly over the base Cloud Logging sink tables with automatic **30-day partition pruning** (`DEFAULT_PARTITION_PRUNING_DAYS = 30`). This runs live analytics with **zero `CREATE VIEW` / `bigquery.dataEditor` permissions**! Overview queries also enforce `OPERATIONAL_LOOKBACK_DAYS = 30` with `OPERATIONAL_QUERY_CONCURRENCY = 3` (`useOperationalDashboardState.ts:39-45`).
- **`Validate Schemas & Views`** (`OperationalAnalyticsDashboard.tsx:252-274`, `useOperationalDashboardState.ts:1105-1246`, shown in `Views (v_*)` mode): Audits `INFORMATION_SCHEMA.COLUMNS` (`timestamp`, `jsonPayload`, `trace`, `insertId` on base log tables), `INFORMATION_SCHEMA.VIEWS` (flagging empty `FROM (SELECT 1) WHERE FALSE` placeholder stubs), and executes `SELECT * FROM ... LIMIT 0` probes across every deployed view, offering per-issue **`Repair / Upgrade View`**.
- **`Repair All Views`** (`OperationalAnalyticsDashboard.tsx:535-559`): Rebuilds all broken views with wildcard retry (`toggleWildcardInDdl`) and placeholder schema fallback for newly created sinks with no shards yet.
- **Unprovisioned / Missing View Fallback** (`useOperationalDashboardState.ts:1433-1461`): In `Views (v_*)` mode when views or sink datasets are not deployed, unprovisioned cards still show `FALLBACK_SNAPSHOT` demo rows labeled `MOCK` with a **`Demo / Unprovisioned Telemetry Notice`** banner — switch to `Main Tables` (when sink tables exist) or deploy views before reporting metrics.
- **`Data Dictionary` modal** (`ObservabilityDataDictionaryModal.tsx:222-256`): Three searchable tabs: **`Views & Tables (12)`** (11 views + `Live Activity Query`), **`KPIs & Charts (22)`** (8 KPI definitions + 14 chart definitions), and **`Source Tables Matrix (8)`**.
- **Drop-button asymmetry & DDL caveats** (`ViewControlHeader.tsx:307-355`, `views/helpers.ts:86-126`): Healthy views prompt `Drop view? [Yes] [Cancel]` on **Drop View**, whereas a broken view's small **`Drop`** button fires `DROP VIEW IF EXISTS` **without confirmation**. Clicking **Recreate View** / **Repair All Views** runs `CREATE OR REPLACE VIEW`, overwriting manual edits. When `_AllLogs` is absent from the active dataset, views depending on it fall back to `` `<projectId>.ge_analytics_link._AllLogs` ``; multi-shard sinks use per-shard `UNION ALL` with `PARSE_JSON(TO_JSON_STRING(jsonPayload))`. Legacy view aliases (`v_user_activity`, `v_genai_telemetry`, etc.) are automatically recognized and mapped.

### Tab 3: Policy & Telemetry Governance (`AgentObservabilityPolicyModal.tsx`)

Accessible via the **`Policy & Telemetry Governance`** tab (`/observability?tab=policy`) or the Coverage Callout button, this hub embeds **4 inline sub-tabs** (`components/dashboard/operational/AgentObservabilityPolicyModal.tsx:518-554`):

1. **`1. Coverage Gap (App vs Agent)`** (`Critical`): Documents Google Cloud's two-tier logging boundary — Tier 1 App/Engine (`~65%`, `gemini_enterprise_user_activity`) is active by default once App logging is enabled, whereas Tier 2 Agent OTel traces (`~35%` blindspot, `gen_ai.*` spans) default to `observabilityConfig.observabilityEnabled = false` on every newly created no-code agent.
2. **`Option 1: Eventarc Auto-Enabler`** (`Best Practice`): Generates two copy-ready deployment files (`lines 276-462`):
   - **Terraform Manifest (`eventarc_agent_observability.tf`)**: Provisions service account `ge-agent-observability-enforcer` (`roles/discoveryengine.admin`, `roles/eventarc.eventReceiver`), a source bucket, and a Gen 2 Cloud Function (`python311`, `on_agent_created`) triggered via Cloud Audit Logs matching **`serviceName = "discoveryengine.googleapis.com"`** and **`methodName = "google.cloud.discoveryengine.v1alpha.AgentService.CreateAgent"` ONLY** (does not trigger on `UpdateAgent`, and does not generate standalone `requirements.txt` / `gcloud functions deploy` commands).
   - **Cloud Function (`main.py`)**: Extracts `protoPayload.resourceName`, resolves the regional or global Discovery Engine endpoint, and sends `PATCH /v1alpha/{resource_name}?updateMask=observabilityConfig` setting `observabilityEnabled: True`, `sensitiveLoggingEnabled`, and optional `userPrincipalLoggingEnabled` / `artifactGcsBucket`.
3. **`Option 2: Bulk Sweep in Manager`** (`Interactive`):
   - Scans engines and enriches agents across any of the 10 `GEMINI_ENTERPRISE_LOCATION_IDS` (`lines 103-188,800-839`).
   - Configuration options (`lines 841-885`): **`Include Sensitive Prompts`** (`sensitiveLoggingEnabled`), **`Log User IAM Principal when Sensitive Logging is Off (Preview)`** (`userPrincipalLoggingEnabled`), and **`Artifact GCS Bucket URI (Optional — Preview)`** (`artifactGcsBucket`, validated client-side by `validateArtifactGcsBucket` to require `gs://` format). *(Note: `bulkEnforceAgentsObservability` in `services/api/discovery/agents.ts:712-781` currently patches `observabilityEnabled` and `sensitiveLoggingEnabled` in-console, whereas Option 1's generated `main.py` includes `userPrincipalLoggingEnabled` and `artifactGcsBucket` directly.)*
   - Compliance table badges (`lines 1040-1120`): **`Google-Managed (Exempt)`** (`isGoogleManagedAgent`, automatically excluded from compliance denominators and sweeps) and **`Legacy Schema`** / **`OFF (Legacy Blocked)`** (deprecated `agent.authorizations` schema rejected by in-place updates; must be re-created with `authorizationConfig`).
4. **`Option 3: Agent Gateway Governance`** (`Strategic`): Explains publishing agents to **Agent Registry** and routing invocations through **Agent Gateway** for proxy-level OpenTelemetry and centralized policy enforcement, quoting the Cloud Console warning banner and outlining the 3-phase rollout (Option 1 immediate → Option 2 backlog sweep → Option 3 Agent Gateway).

### BigQuery polling & cost guardrails

- **Query polling ceiling (`services/api/bigquery.ts:233-319`)**: `runBigQueryQuery` waits up to `BIGQUERY_QUERY_TIMEOUT_MS = 30000` (30s) on `jobs.query` and then performs up to **`BIGQUERY_MAX_POLLS = 57`** `jobs.getQueryResults` polls of `BIGQUERY_POLL_TIMEOUT_MS = 10000` (10s each) — roughly **10 minutes total** (`30s + 57 × 10s`), throwing `BigQuery job <jobId> did not complete after 57 polling attempts.` if exceeded. (`useOperationalDashboardState.ts:287-331` wraps `runBigQueryQuery` with a defensive `20 × 1s` fallback poll emitting `BigQuery query timed out after multiple polling attempts.` if an operation remains incomplete.)
- **FinOps vs. Observability cost controls**: `dryRunBigQueryQuery` (`services/api/bigquery.ts:325-344`) and **`maximumBytesBilled = 5 GiB`** (`5,368,709,120` bytes) are used by **FinOps Cloud Billing** under **Operations & FinOps → Quota & Cost Estimator** (`components/dashboard/CostsUI.tsx:1460-1551`), **not** by Observability queries. Observability controls scan costs using opt-in **High-Scale Acceleration (`gem_accel_user_activity`)**, **30-day partition pruning** (`OPERATIONAL_LOOKBACK_DAYS = 30`, `DEFAULT_PARTITION_PRUNING_DAYS = 30`), shard `_YYYYMMDD` pruning, and bounded **`OPERATIONAL_QUERY_CONCURRENCY = 3`**. Set user-level BigQuery daily custom quotas and table expiration on large estates.

### Troubleshooting

| Symptom / exact error text | Cause | Fix |
|---|---|---|
| `No BigQuery log sinks found.` | No sink destination starts with `bigquery.googleapis.com/` | Create a BigQuery sink in **Logging → Log Router**. |
| `BigQuery job <jobId> did not complete after 57 polling attempts.` | Query exceeded ~10 min ceiling (`bigquery.ts:300`) | Enable **High-Scale Acceleration**, reduce `Time Range`, or partition/cluster sink tables. |
| `BigQuery query timed out after multiple polling attempts.` | Fallback poll limit exceeded in `useOperationalDashboardState.ts:326` | Validate sink shards/views and retry. |
| `Failed to create view: Not found: Dataset ...ge_analytics_link` | `_AllLogs` absent from active dataset (`views/helpers.ts:125`) | Switch to a dataset with `_AllLogs` or create Log Router sinks with standard `discoveryengine_*` tables. |
| `Artifact GCS Bucket URI must start with "gs://"...` | Invalid GCS URI in Policy Option 2 | Enter a valid `gs://<bucket-name>` URI or leave blank. |
| `Legacy Schema: Created with deprecated 'agent.authorizations' field...` | Deprecated schema blocks in-place `PATCH` | Export JSON, recreate agent with `authorizationConfig`, and retire legacy agent. |
| `Demo / Unprovisioned Telemetry Notice: ... FALLBACK_SNAPSHOT` | Views or sink dataset missing in `Views (v_*)` mode | Toggle **`Main Tables`** (zero-write) or deploy views; do not cite `MOCK` figures. |

---

## Least-privilege IAM roles for this chapter

Grant at the **project** level unless noted. Roles marked *(read-only)* require zero mutating permissions.

| Module / Action | Permission needed | Predefined role (exact ID) |
|---|---|---|
| Authorizations — list & read | `discoveryengine.authorizations.list`, `.get`, agent/engine read | `roles/discoveryengine.viewer` *(read-only)* |
| Authorizations — create / update / delete | `discoveryengine.authorizations.create`, `.update`, `.delete` | `roles/discoveryengine.admin` |
| Authorizations — **Load from Secret Manager** | `secretmanager.secrets.list`, `secretmanager.versions.access` | `roles/secretmanager.viewer` + `roles/secretmanager.secretAccessor` |
| Agent Permissions — inherited project roles | `resourcemanager.projects.getIamPolicy` | `roles/iam.securityReviewer` *(read-only)* or `roles/viewer` |
| Agent Permissions — per-agent IAM policy | `discoveryengine.agents.getIamPolicy` | `roles/discoveryengine.admin` |
| Edit IAM Policy / Option 2 telemetry sweep | `discoveryengine.agents.setIamPolicy`, `discoveryengine.agents.update` | `roles/discoveryengine.admin` |
| Model Armor — list & view templates | `modelarmor.templates.list`, `modelarmor.templates.get` | `roles/modelarmor.viewer` *(read-only)* |
| Model Armor — create / clone / `PATCH` exclusions | `modelarmor.templates.create`, `modelarmor.templates.update` | `roles/modelarmor.editor` or `roles/modelarmor.admin` |
| Model Armor — Floor Settings get / update | `modelarmor.floorSettings.get`, `modelarmor.floorSettings.update` | `roles/modelarmor.admin` |
| Model Armor — Live Sanitize Tester | `modelarmor.templates.use` | `roles/modelarmor.user` or `roles/modelarmor.admin` |
| Model Armor — **`✨ Smart Analyze with Gemini`** | `aiplatform.endpoints.predict` | `roles/aiplatform.user` *(optional)* |
| Model Armor — attach template to assistant | `discoveryengine.assistants.update` | `roles/discoveryengine.admin` |
| Model Armor & Observability — Cloud Logging reads | `logging.logEntries.list`, `logging.sinks.list`, `.get` | `roles/logging.viewer` *(read-only)* |
| Observability — zero-write **`Main Tables`** analytics | `bigquery.jobs.create`, `bigquery.tables.list/.get/.getData` | `roles/bigquery.jobUser` (project) + `roles/bigquery.dataViewer` + `roles/bigquery.metadataViewer` (dataset) *(zero-write)* |
| Observability — create/drop `v_*` views or **`gem_accel_user_activity`** | `bigquery.tables.create`, `.update`, `.delete` | `roles/bigquery.dataEditor` (dataset) |

> [!TIP]
> **Two minimal role bundles:**
> - **Zero-write Security & Telemetry Auditor:** `roles/discoveryengine.viewer`, `roles/iam.securityReviewer`, `roles/modelarmor.viewer`, `roles/logging.viewer`, `roles/bigquery.jobUser` (project), plus `roles/bigquery.dataViewer` + `roles/bigquery.metadataViewer` (log dataset). Use **`Main Tables`** mode on Operational Analytics — all 11 reports work with zero BigQuery write privileges.
> - **Platform Administrator:** add `roles/discoveryengine.admin`, `roles/modelarmor.admin`, `roles/bigquery.dataEditor` (dataset), and optionally `roles/secretmanager.secretAccessor` + `roles/aiplatform.user`.

---

## Where Model Armor and logging sit in a user request

```mermaid
sequenceDiagram
    autonumber
    actor U as End user
    participant GE as "Gemini Enterprise (Assistant)"
    participant MAin as "Model Armor (userPromptTemplate + Floor)"
    participant M as "Gemini model"
    participant T as "Agent tool"
    participant TP as "Third-party API (via Authorization)"
    participant MAout as "Model Armor (responseTemplate + Floor)"
    participant CL as "Cloud Logging"
    participant BQ as "BigQuery sink dataset"

    U->>GE: Prompt
    GE->>GE: "IAM check: caller on agent policy?"
    Note over GE: "Audited on Agent Permissions"
    GE->>MAin: "Inspect prompt (+ Exclusion Rules <= 0.5 MB)"
    MAin-->>CL: "SanitizeOperation log (Activity Logs tab)"
    alt "Blocked (INSPECT_AND_BLOCK)"
        MAin-->>GE: "BLOCKED"
        GE-->>U: "Refusal"
    else "Allowed or PII redacted"
        MAin-->>GE: "Sanitized prompt"
        GE->>M: "Inference request"
        opt "Tool call"
            M->>T: "Invoke tool"
            T->>TP: "Call with delegated user token"
            Note over T,TP: "Minted from Authorization (serverSideOauth2)"
            TP-->>T: "Result"
            T-->>M: "Tool result"
        end
        M-->>GE: "Draft answer"
        GE->>MAout: "Inspect response"
        MAout-->>CL: "SanitizeOperation log"
        alt "Blocked"
            MAout-->>GE: "BLOCKED"
            GE-->>U: "Refusal"
        else "Allowed"
            MAout-->>GE: "Final answer"
            GE-->>U: "Answer"
        end
    end
    GE-->>CL: "gemini_enterprise_user_activity + gen_ai OTel spans (if enabled)"
    CL-->>BQ: "Log Router sink (1-3 min)"
    BQ-->>BQ: "11 v_* views / Main Tables (30d pruned) / gem_accel_user_activity"
```

---

## Chapter troubleshooting index

| Error string (verbatim) | Module | Cause | Fix |
|---|---|---|---|
| `Project ID/Number is required to list authorizations.` | Authorizations | No active project | Set project in top header bar. |
| `No authorizations found for the provided project number.` | Authorizations | None in selected `Region` | Switch **Region** dropdown or create one. |
| `Failed to load authorizations for region '<loc>': <msg>` | Authorizations | Region API off or 403 | Grant `discoveryengine.authorizations.list`. |
| `Could not list engines for location '<loc>': <msg>` | Authorizations | Engine scan failed in `default_collection` | Grant `discoveryengine.engines.list`; ignore unused regions. |
| `Secret Manager version ... returned an empty or missing payload.data.` | Authorizations | Empty secret version or decode failure | Add valid UTF-8 secret version in Secret Manager. |
| `Authorization with ID <id> not found in the current list.` | Authorizations | Stale row | Click **Refresh**. |
| `Authorization ID cannot be empty.` / `Failed to save authorization.` | Authorizations | Blank ID, 403, or `ALREADY_EXISTS` | Provide unique ID; grant `roles/discoveryengine.admin`. |
| `Project must be selected to list permissions.` | Agent Permissions | No active project | Enter project in top header bar. |
| `Permissions Could Not Be Fully Retrieved` | Agent Permissions | One or more API calls failed | Read `PartialResultsBanner` and re-scan. |
| `Could not fetch inherited project IAM policy: <msg>` | Agent Permissions | Missing `resourcemanager.projects.getIamPolicy` | Grant `roles/iam.securityReviewer`. |
| `Could not fetch IAM policy for agent '<name>': <msg>` | Agent Permissions | Missing `discoveryengine.agents.getIamPolicy` | Grant `roles/discoveryengine.admin`. |
| `Failed to read current agent IAM policy etag before setIamPolicy: <msg>` | Agent Permissions / Backup | Non-404 error reading policy ETag | Grant `discoveryengine.agents.getIamPolicy`; retry. |
| `Cannot update policy: ETag is missing. Please fetch the policy again.` | GE Agent Manager | Stale policy modal state | Reload agent and reopen modal. |
| `Project ID is required to fetch logs.` / `Failed to fetch violation logs.` | Model Armor | Missing project or `logging.logEntries.list` | Set project; enable Logging API; grant `roles/logging.viewer`. |
| `Regional DLP residency mismatch: ...` | Model Armor | `ADVANCED` SDP template crosses EU/US boundary | Reference DLP template inside matching location/residency. |
| `Filter type "..." is not supported by Model Armor exclusion rules.` | Model Armor | Rule targets URI or SDP | Only `PROMPT_INJECTION_AND_JAILBREAK` and `RESPONSIBLE_AI` support exclusions. |
| `Unconstrained wildcard regex ...` / `Rejected unsafe wildcard regex ...` | Model Armor | Broad `.*` / `.+` pattern | Narrow regex with keywords and `\b` boundaries. |
| `The API accepted the update but its response does not show this template attached.` | Model Armor | PATCH response read-back mismatch | Treat app as unprotected; click **Refresh List**. |
| `Could not list apps in "<loc>": <msg>` | Model Armor | Engine listing failed during policy scan | Ignore if region unused; grant Discovery Engine viewer. |
| `No BigQuery log sinks found.` | Observability | No sink destination starts with `bigquery.googleapis.com/` | Create BigQuery sink in **Logging → Log Router**. |
| `Failed to fetch BigQuery tables: <msg>` | Observability | Missing dataset permissions | Grant `roles/bigquery.metadataViewer`. |
| `BigQuery job <jobId> did not complete after 57 polling attempts.` | Observability | Query exceeded ~10 min ceiling | Enable `gem_accel_user_activity` or narrow `Time Range`. |
| `BigQuery query timed out after multiple polling attempts.` | Observability | Fallback poll exceeded in `useOperationalDashboardState.ts` | Retry or reduce scan scope. |
| `Failed to create view: ...` / `Failed to repair views: ...` | Observability | Missing write access or `_AllLogs` / `ge_analytics_link` missing | Grant `roles/bigquery.dataEditor` or use **`Main Tables`** mode. |
| `Artifact GCS Bucket URI must start with "gs://"...` | Observability | Invalid bucket path in Option 2 | Supply valid `gs://...` bucket URI. |
| `Legacy Schema: Created with deprecated 'agent.authorizations' field...` | Observability | Deprecated immutable schema blocks telemetry `PATCH` | Export JSON, recreate agent with `authorizationConfig`, retire old agent. |
