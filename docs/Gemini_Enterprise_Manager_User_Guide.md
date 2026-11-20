# Gemini Enterprise Manager — Administrator & Engineer User Guide (`v0.1120.405`)
**Target Platform:** Google Cloud Gemini Enterprise (Discovery Engine, Vertex AI & Agent Registry Console)  
**Target Audience:** IT & Workspace Administrators through Cloud DevOps & Security Engineers

---

## How to Use This Guide

This guide is designed for two distinct reader profiles who share the same administration console:

- **For IT & Workspace Administrators:** Every section opens with a plain-English explanation of what the module does, what each badge and control means, step-by-step **How to** workflows, and candid **Known limitations & gotchas**.
- **For Cloud & DevOps Engineers:** Every workflow includes collapsible **`<details><summary>Under the hood — the API call this makes</summary>`** blocks containing exact HTTP methods, REST paths, headers, `updateMask` parameters, and copy-pasteable `gcloud` / `curl` commands verified against the TypeScript codebase.

---

## Master Table of Contents

- **[Chapter 0 — Getting Started, Authentication, and the Global Console](#chapter-0--getting-started-authentication-and-the-global-console)**
  - [Running the console (`npm run dev`, `vite preview :8080`, Docker, Cloud Run)](#running-the-console)
  - [Signing in (Google OAuth SSO, Manual Bearer Token & Silent Token Renewal)](#signing-in)
  - [Pre-flight validation (Feature Gates, Service Agent, User Access & 13 Required APIs)](#pre-flight-validation)
  - [The global console chrome (5 Sidebar Groups, 17 Modules, 12 Expandable Sub-Menus, ScopeBar & Command Palette)](#the-global-console-chrome)
  - [cURL Request History (Retroactive 50-Call Buffer, Live Backend Response & PII Redaction)](#curl-request-history--the-live-api--response-debugger)
  - [Glossary of Gemini Enterprise terms](#glossary)
  - [Decision Matrix: "Which tab do I need?"](#which-tab-do-i-need)
- **[Chapter 1 — Agent Management](#chapter-1--agent-management)**
  - [GE Agent Manager (Multi-Region Fleet View, Shadow Eval Gate, 30d Adoption, Bulk Wizard, SPIFFE & Access Proposals)](#ge-agent-manager)
  - [Skills Registry (`agentregistry.googleapis.com` v1 GA, Org Scan Policy, Security Findings, Edit/Restore & Export)](#skills-registry)
  - [ADK Studio (Python ADK 2.x, Live Model Armor Callback, Gemini 3 Reasoning Depth & Cloud Run A2A Deploy)](#adk-studio)
  - [AI Developer Tools (Antigravity `DevToolsConfig` Sandbox, Browser Actuation, MCP Allowlist & Model Residency)](#ai-developer-tools)
  - [Agent Runtimes (Vertex AI Reasoning Engines, Cloud Run A2A Services & Active Session Management)](#agent-runtimes)
  - [End-to-End Walkthrough: Build → Deploy → Register → Grant → Test](#end-to-end-build-deploy-register-grant-test)
- **[Chapter 2 — Knowledge, Resources, and Testing](#chapter-2--knowledge-resources-and-testing)**
  - [Connectors & Data Stores (RAG Stores, 159-Connector Catalog, BYO-MCP `actionParams` & RFC 6901 Citations, Dead-Letter Inspector & Cloud Monitoring Alerts)](#connectors--data-stores)
  - [Quota & Cost Estimator (8 Editions, Single-User Quota Limit GA & FinOps Cloud Billing BigQuery Export)](#quota--cost-estimator)
  - [Engines & Assistants (5-Pillar Best-Practices Evaluator, BYOMCP Advisor, Query-Routing Skills, Domains & Vanity URLs + Terraform Export & Playground)](#engines--assistants)
  - [Architecture (Interactive React Flow Lineage Graph & Accessible WCAG Table)](#architecture)
  - [Latency Testing Lab (Live `:streamAssist` TTFB/TTFT/TTFA Waterfall, Fan-Out Inspector & Skill A/B Lab)](#latency-testing-lab)
- **[Chapter 3 — Security & Access](#chapter-3--security--access)**
  - [Authorizations (3LO OAuth Credentials, Secret Manager Loader, Dependency Guard & Workforce Pool Validator)](#authorizations)
  - [Agent Permissions (Tri-Region IAM Scanner, Explicit vs. Inherited Deduplication & Python Export)](#agent-permissions)
  - [Model Armor (Content Safety Guardrails, Floor Settings & Live Tester, Exclusion Rule Evaluator & Smart Gemini Analysis)](#model-armor)
  - [Observability (BigQuery Log Sinks, High-Scale Acceleration `gem_accel_user_activity`, Trace P50/P95 & OTel Governance)](#observability)
- **[Chapter 4 — System Operations & Appendices](#chapter-4--system-backup--recovery-app-config-audit-and-licenses)**
  - [Backup & Recovery (GCS Snapshots, Schema Validation, Cross-Project Rewrite & NotebookLM/Chat Archive Restore)](#backup--recovery)
  - [App Config Audit (5-Pillar Drift Parity, Cross-Project Agent Promotion dev → prod, Terraform Export & Cloud Audit Logs)](#app-config-audit)
  - [Licenses (User Assignments, Billing Allocations, Auto-Licensing & Overage Policy, Group Sync & Automated Pruner)](#licenses)
  - **[Appendix A — Error Message Index](#appendix-a--error-message-index)**
  - **[Appendix B — Complete IAM & API Prerequisites Matrix (with copy-paste setup scripts)](#appendix-b--complete-iam--api-prerequisites-matrix)**

---

# Chapter 0 — Getting Started, Authentication, and the Global Console

**Who this chapter is for** — Everyone. Read this before any other chapter. It covers what the
application actually is, how to get it running, how to sign in, and every control that stays on
screen no matter which tab you are looking at.

**What you'll be able to do**

- Explain, to your security team, exactly where your credentials go when you use this tool.
- Start the console locally (`npm run dev`) or as a container (Docker / Cloud Run).
- Sign in with Google SSO **or** with a pasted `gcloud` access token — and recover when it expires.
- Run the pre-flight Readiness Gate, read all four diagnostic panels (including Project Feature Gates), and fix every failure it reports.
- Navigate the **5 sidebar groups**, **17 active modules**, and expandable sub-tabs, and manage the shared GCP project and `ScopeBar` location/app context.
- Turn on **`cURL Request History`** and hand a reproducible `curl` command + live response payload to Google Cloud Support.

**Before you start**

| Requirement | Detail | Why |
|---|---|---|
| Node.js | `>=18.0.0` (declared in `package.json:5-7`); the Docker build image is `node:22-alpine` | Vite 8 will not run on older Node |
| A Google Cloud project | Billing enabled | Every screen is scoped to one project |
| Google Cloud SDK (`gcloud`) | Only needed for the pasted-token path and for manual remediation | `gcloud auth print-access-token` |
| Baseline IAM (read-only tour) | `roles/viewer` + `roles/serviceusage.serviceUsageConsumer` | Lets pre-flight list enabled APIs |
| Baseline IAM (normal admin work) | `roles/discoveryengine.admin` **or** `roles/discoveryengine.editor` | The three *critical* permissions the app checks are all `discoveryengine.engines.*` |
| IAM to self-remediate | `roles/serviceusage.serviceUsageAdmin` (enable APIs) and `roles/resourcemanager.projectIamAdmin` (grant the service agent) | Without these the fix buttons will fail with 403 |
| A modern browser | Chrome/Edge/Firefox, third-party script loading allowed | The page loads `accounts.google.com/gsi/client` and `apis.google.com/js/api.js` from `index.html:9,40` |

---

## At a glance

### What this application IS

Gemini Enterprise Manager is a **static single-page web app**. There is no backend. There is no
server that holds your data. When you click **Refresh**, your *browser* makes an HTTPS call
straight to `discoveryengine.googleapis.com` (or `aiplatform`, `run`, `bigquery`, `logging`,
`serviceusage`, `cloudresourcemanager`, `iam`, `modelarmor`, `dialogflow`, `storage`,
`cloudbilling`, `monitoring`, `agentregistry`) carrying **your** OAuth bearer token.

That design is the whole value proposition and the whole risk, so be clear about both:

- Everything you can do in this tool, you could already do with `curl`. It grants you **zero**
  extra permission. If IAM says no, the app shows you the 403.
- Conversely, the app applies **no policy of its own**. There is no approval workflow, no audit
  trail beyond Google Cloud Audit Logs, and no "are you sure" gate except the ones individual
  screens implement. Your IAM role *is* the security model.

### What this application is NOT

| It is not… | Because… |
|---|---|
| A Google-supported product | It is an Apache-2.0 sample console. `README.md` calls it "production-grade"; treat that as aspirational, not a support commitment. |
| A multi-tenant server | Nothing is stored server-side. Your project ID and token live in your browser tab only. |
| A replacement for the Cloud Console | It exposes `v1alpha` Discovery Engine surfaces the Console does not, and omits plenty the Console has. Most screens carry a **Cloud Console** link for exactly this reason. |
| Safe to expose publicly without thought | The README's Cloud Run recipes use `--allow-unauthenticated`. See the warning below. |

### Where your credentials actually go

```mermaid
flowchart LR
  U["You (browser tab)"] -->|"1 - Sign in with Google, or paste a gcloud token"| T["Access token (ya29....)"]
  T --> M["React Memory (heap only - zero storage)"]
  T --> G["gapi client (in-page)"]
  G -->|"2 - HTTPS + Authorization: Bearer ...."| API["*.googleapis.com"]
  API -->|"3 - JSON, or 401/403"| G
  G --> UI["Screen renders"]
  X["App's own web server (nginx / vite)"] -. "never sees the token" .-> T
  P["sessionStorage: userProfile & project only"] -. "no tokens or secrets" .-> UI
```

1. The token is obtained in your browser.
2. It is held **strictly in transient JavaScript memory (React heap)**. Neither `sessionStorage`,
   `localStorage`, nor `IndexedDB` ever stores an access token. On startup, any legacy
   `agentspace-accessToken` key is defensively purged from browser storage.
3. It is handed to the Google API JavaScript client, which attaches it to every outbound call
   directly to `*.googleapis.com`.
4. The web server that served the HTML never receives, proxies, or logs the token.

> [!NOTE]
> **Zero-Storage Security Posture:** Because the token is never written to browser storage, malicious
> browser extensions, shared-origin scripts, and DevTools storage inspectors find zero credentials at
> rest. When the tab closes, the token is instantly garbage-collected from RAM. On page reload (`F5`),
> the application seamlessly obtains a fresh token in ~150ms via Google Identity Services silent
> refresh (`prompt: ''`).

> [!NOTE]
> The SSO path requests the scope `https://www.googleapis.com/auth/cloud-platform` plus
> `userinfo.profile` and `userinfo.email` (`App.tsx:331-334`).
> `cloud-platform` is the broadest Google Cloud scope there is — it is "everything your IAM roles
> allow". To ensure safety in enterprise environments, always log in with scoped IAM roles (see
> Appendix B) rather than `roles/owner`.

---

## Running the console

### What it's for

You need a copy of the app running somewhere your browser can reach, on an origin your OAuth
client trusts. Two supported shapes: a local dev server, or a container.

### How to: run it locally

1. Open a terminal in the repository root.
2. Run `npm install`.
3. Run `npm run dev`.
4. Open `http://localhost:5173`.

Expected result: the dark **Welcome to Gemini Enterprise Manager** Readiness Gate screen.

Other scripts (`package.json:8-21`):
`npm run build` (production bundle into `dist/`), `npm run preview` and `npm start`
(both serve `dist/` on port **8080** via `vite.config.ts:325-329`), `npm run typecheck`, `npm run lint`, `npm run test:run`, and `npm run sync-checklists`.

> [!WARNING]
> **Authorize exact local ports as OAuth JavaScript origins:** `npm run dev` serves on
> **`http://localhost:5173`**, while `npm run preview` and `npm start` both bind **`0.0.0.0:8080`**
> (`http://localhost:8080`). Authorize every origin you use in your OAuth client, or Google Sign-In
> will fail with an origin mismatch error.

### How to: run it in Docker (and Cloud Run)

1. `docker build -t gemini-enterprise-manager .`
2. `docker run -p 8080:8080 -e GOOGLE_CLIENT_ID="<your-id>.apps.googleusercontent.com" gemini-enterprise-manager`
3. Open `http://localhost:8080`.

The `Dockerfile` is a two-stage build: `node:22-alpine` runs `npm ci && npm run build`, then
`nginx:alpine` serves `dist/` on port 8080 using `nginx.conf`.
At container start, `docker-entrypoint.sh` writes `/usr/share/nginx/html/config.json` from the
`GOOGLE_CLIENT_ID` environment variable and echoes what it wrote to the container log.

### Field reference — configuration

| Setting | Where it is read | Scope | Required? | What happens if unset |
|---|---|---|---|---|
| `custom-google-client-id` | `localStorage`, set by the UI (`App.tsx:128-132`) | Per browser | No | Falls through to the next source |
| `VITE_GOOGLE_CLIENT_ID` | `.env.local`, read at **build** time (`App.tsx:134-138`) | Baked into the bundle | No | Falls through |
| `GOOGLE_CLIENT_ID` | Container env → `config.json` at **runtime** | Per deployment | No | Entrypoint writes `""`, app falls through |
| `/config.json` | Fetched at page load (`App.tsx:140-151`) | Per deployment | No | Falls through |
| `DEFAULT_GOOGLE_CLIENT_ID` | Hardcoded constant (`AuthWelcomeScreen.tsx:28-29`) | Last resort | — | Used |

Precedence, highest first: **localStorage → `VITE_GOOGLE_CLIENT_ID` → `/config.json` → hardcoded default.**

### Known limitations & gotchas

- **A client ID is shipped in the repo.** `public/config.json` contains
  `180054373655-2b600fnjissdmll4ipj2ndhr0i2h03fj.apps.googleusercontent.com`, matching the
  fallback `DEFAULT_GOOGLE_CLIENT_ID` (`AuthWelcomeScreen.tsx:28-29`). It only works for origins its owner has authorized, so on
  your own host SSO will fail until you supply your own. That is not a leak (OAuth client IDs are
  public), but it does mean *"Sign in with Google does nothing"* is the expected first-run symptom
  on a custom domain.
- **Docker ignores `VITE_GOOGLE_CLIENT_ID`.** The Dockerfile passes no build arg, so the only
  container-time knob is `GOOGLE_CLIENT_ID` → `config.json`.
- **`.env.example` documents `VITE_GOOGLE_CLIENT_ID`.** Check `vite.config.ts` for dev/preview behavior: it syncs `docs/assets/` into `public/docs/assets/`, serves an SSRF-hardened same-origin **`/api/mcp-proxy`** middleware (`isSafeExternalHttpsUrl`) for browser BYO-MCP `tools/list` & `tools/call` requests, and pins `vite preview` to port **8080**.
- **Nginx CSP permits HTTPS upstreams (`nginx.conf:17`).** `connect-src 'self' https:;` permits outbound HTTPS calls to Google Cloud APIs (`*.googleapis.com`) and Cloud Run (`*.run.app`) endpoints from container builds. Note that browser BYO-MCP discovery against servers lacking CORS headers relies on the Vite `/api/mcp-proxy` middleware in `npm run dev` / `npm run preview`.

---

## Signing in

### What it's for

Two ways to prove who you are. Both end in the same place: a short-lived OAuth 2.0 **access token**
that the app puts in an `Authorization: Bearer` header.

### The screen, explained

The welcome screen (`components/auth/AuthWelcomeScreen.tsx`) opens with a persistent top bar (`Gemini Enterprise` · `Control Plane Readiness Gate`), a 3-Step Horizontal Readiness Stepper (`Step 01 · Identity & Credentials`, `Step 02 · Target GCP Project`, `Step 03 · API & Service Readiness`), and the sign-in card:

| Region | Control | Notes |
|---|---|---|
| Top Bar | **Gemini Enterprise** + `Control Plane Readiness Gate` | Displays active identity pill + `Switch Account / Sign Out` once authenticated |
| Stepper | **Step 01 – Step 03** | Tracks Identity, Target GCP Project, and Optional Preflight state |
| Panel 1 | **Sign In with Google** → **Sign in with Google** button | Disabled while GIS initializes |
| Divider | `Or use CLI Access Token` | — |
| Panel 2 | **Manual Access Token**: read-only `gcloud auth print-access-token` box with **Copy**, then a masked token input and **Set Token** | **Copy** copies the CLI command, not a token |
| Panel 2 footer | **▶ Advanced: Configure OAuth Client ID** | Collapsed by default; reveals a Custom OAuth Client ID input and **Clear** button |
| Status | Spinners: *Initializing Google API Client… Please wait.* / *Validating access token permissions…* | — |
| Errors | Red `role="alert"` banner with `gapiError` text | — |

Once the token initializes, the screen transitions to a two-column split layout (`lg:grid-cols-12`):
- **Left column (`GCP Project Context`)**: Displays a **`Token Verified`** badge, **Project ID / Number** input + **Set**, primary blue **`Enter Application →`** button stacked above **`Validate APIs & Permissions`**, and an in-memory security note.
- **Right column (`Preflight Readiness Diagnostics`)**: Prompts you to run preflight validation or enter directly, and renders `ApiValidationPanel` once diagnostics run.

````carousel
![Step 1 — Control Plane Readiness Gate displaying the 3-step stepper, Google OAuth Sign-In, and CLI Access Token input.](./assets/01-signin-welcome.png)
<!-- slide -->
![Step 1 (Advanced) — Expanding 'Advanced: Configure OAuth Client ID' lets custom host deployments override the bundled OAuth Client ID in browser localStorage.](./assets/02-signin-advanced-oauth.png)
<!-- slide -->
![Step 2 — Split-screen GCP Project Context with Token Verified pill, Enter Application button, and Preflight Readiness Diagnostics pane.](./assets/03-onboarding-step2.png)
````

### How to: sign in with Google (recommended)

1. Click **Sign in with Google**.
2. In the Google popup, choose your account and approve the consent screen.
3. Wait for the **GCP Project Context** split view showing the **`Token Verified`** badge and your signed-in account pill in the top bar.

Expected result: your name, email, and avatar appear in the top-right header once inside the console. Under the hood the app calls `https://www.googleapis.com/oauth2/v3/userinfo` (`App.tsx:348-362`); if that call fails, sign-in still succeeds and only logs a console warning.

### How to: get and paste an access token (no prior CLI experience needed)

Use this when SSO is blocked by policy, when you are on a locked-down network, or when you need to
act as a service account via `--impersonate-service-account`.

An access token is a long random string that means *"the bearer of this string is allowed to act as
me, for the next hour."* Google's access tokens start with the characters **`ya29.`** — that prefix
is just Google's marker for "this is an OAuth 2.0 access token". It is not a password and it cannot
be renewed; it simply expires.

1. Open a terminal. If you do not have one, open
   [Cloud Shell](https://console.cloud.google.com/) — the `>_` icon in the top-right of the Google
   Cloud Console. Cloud Shell is a terminal in your browser and already has `gcloud` installed.
2. If you are on your own machine and have never used `gcloud`, run `gcloud auth login` first and
   follow the browser prompt. In Cloud Shell you can skip this.
3. Run exactly this:
   ```bash
   gcloud auth print-access-token
   ```
4. One long line is printed, starting `ya29.`. Select the whole line and copy it. Do not include
   spaces or line breaks.
5. Back in Gemini Enterprise Manager, paste it into the **Paste GCP Access Token** field.
6. Press **Enter** or click **Set Token**.

Expected result: the top bar shows `CLI Access Token Active` and the split view displays the **`Token Verified`** badge.

> [!CAUTION]
> That string is a live credential for the next hour. Do not paste it into chat, a ticket, an email,
> or a screenshot. If you ever do, run `gcloud auth revoke` immediately.

<details>
<summary>Under the hood — what "Set Token" actually does</summary>

`handleSetAccessToken` stores the token in React heap memory (actively purging any legacy `agentspace-accessToken` from `sessionStorage`), then calls `initGapiClient(token)` (`App.tsx:287-309`). `initGapiClient` loads `https://apis.google.com/js/api.js`, loads the `client` module with a 30-second timeout, enables CORS, and calls `gapi.client.init` with nine discovery documents — `discoveryengine` v1alpha and v1beta, `aiplatform` v1beta1, `cloudresourcemanager` v1, `logging` v2, `run` v2, `storage` v1, `serviceusage` v1, `dialogflow` v3 (`services/gapiService.ts:63-141`).

**"Token Verified" only proves discovery documents initialized.** A token's real scopes and IAM permissions are checked only when actual Google Cloud API requests execute (or when you click **Validate APIs & Permissions**).
</details>

### How to: use your own OAuth Client ID

Required whenever you host the app on anything other than an origin the built-in client ID trusts.

1. In the Google Cloud Console go to **APIs & Services → Credentials**.
2. **Create Credentials → OAuth client ID → Web application**.
3. Under **Authorized JavaScript origins**, add the exact origin you will browse to, including port
   (for example `http://localhost:5173` or `https://gem.example.com`).
4. Copy the generated Client ID.
5. On the welcome screen, click **▶ Advanced: Configure OAuth Client ID** and paste it.

Expected result: the value is saved to `localStorage` under `custom-google-client-id` and takes
effect immediately. A red **Clear** button appears next to the field; clicking it removes the
override and falls back to `/config.json`, then to `DEFAULT_GOOGLE_CLIENT_ID` (`AuthWelcomeScreen.tsx:260-341`).

> [!NOTE]
> The field saves on **every keystroke**. While you are part-way through pasting, the app is
> briefly configured with a truncated client ID. Harmless, but it explains transient
> "Sign-in failed" errors if you click too fast.

### Token lifetime, proactive renewal, and the Session Expired modal

Google access tokens last roughly **one hour**. The app treats `expires_in` as 3600 seconds when
the response omits it (`App.tsx:343-344`).

```mermaid
flowchart TD
  subgraph Proactive["Proactive Renewal (Background Interval)"]
    P1["Interval checks tokenExpiryRef every 60s"] --> P2{"Within 5 minutes of expiring?"}
    P2 -->|Yes| P3["Silent renewal: requestAccessToken(prompt: '', hint: userEmail)"]
    P3 -->|Success| P4["Fresh token in React memory, tokenExpiryRef bumped +3600s"]
  end

  subgraph Reactive["Reactive Fallback (401 Handler)"]
    A["API call returns 401 / UNAUTHENTICATED"] --> B["notifyAuthExpired() - debounced 2s"]
    B --> C{"Signed in via Google SSO?"}
    C -->|Yes| D["renewTokenSilently()"]
    D -->|Succeeds| P4
    D -->|Fails| F["Show 'Session Expired' modal"]
    C -->|"No - pasted token"| F
  end

  F --> G["Re-authenticate with Google"]
  F --> H["Or paste a fresh token"]
  F --> I["Or 'Dismiss (keep editing)'"]
```

The **Session Expired** modal (`components/layout/AppModals.tsx:101-213`) is an amber-bordered dialog reading
*"Re-authenticate to continue without losing your current work or page state."* It offers
**Re-authenticate with Google** (only when an SSO token client exists), a paste field with the
placeholder `Paste GCP Bearer token (gcloud auth print-access-token)` and an
**Update Token & Continue** button, and a quiet **Dismiss (keep editing)** link.

> [!IMPORTANT]
> **Dismiss (keep editing)** does not fix anything. It closes the dialog so you can copy your
> unsaved form data somewhere safe. Every subsequent API call will still fail until you supply a
> fresh token.

### Known limitations & gotchas

- **Proactive renewal prevents mid-session expirations.** A background timer evaluates `tokenExpiryRef`
  every 60 seconds and triggers silent renewal whenever a token is within 5 minutes of expiring (`App.tsx:423-434`).
  Admins actively using the console rarely encounter 401 interruptions.
- **On page reload (`F5`), Google SSO sessions restore automatically.** Because Google session cookies
  remain active on `accounts.google.com`, the app silently requests a fresh access token on mount
  via `prompt: ''` in ~150ms without displaying login modals (`App.tsx:366-384`).
- **Manual-token users have pure ephemeral tokens.** Manual pasted tokens (`gcloud auth`) live solely
  in React component heap memory. If the tab is closed or reloaded, the token is instantly wiped,
  prompting re-entry or 1-click Google Sign-In.
- **A failed in-flight write is not retried after re-auth.** If a write call hit a 401 before a token
  refreshed, that specific call was rejected. Redo it once re-authenticated.
- **Sign Out is client-side only.** It clears state, React memory, and profile metadata
  (`App.tsx:210-225`)
  but does **not** revoke the token at Google. The token remains valid at Google until its 1-hour
  expiry. To revoke immediately, run `gcloud auth revoke` or use your Google Account third-party access page.
- **Sign Out preserves project selection.** `agentspace-projectId` and `agentspace-projectNumber`
  survive in `sessionStorage` so the next login immediately remembers your working project.

### Troubleshooting

| Symptom / exact error text | Cause | Fix |
|---|---|---|
| `Google Identity Services script not loaded. Refresh or check network connectivity.` | `accounts.google.com/gsi/client` was blocked | Allow the domain; disable the blocking extension; reload |
| `Google Identity Services client is not initialized. Please check your OAuth Client ID.` | Clicked **Sign in with Google** before GIS finished loading, or the client ID is malformed | Wait a moment and retry; re-check the Advanced client-ID field |
| `Sign-in failed: <error>` | GIS returned an error — usually `idpiframe_initialization_failed` or an unauthorized origin | Add your exact origin (including port) to Authorized JavaScript origins |
| `Failed to initialize Google Sign-In client: <message>` | `initTokenClient` threw | Almost always a malformed client ID |
| `Token configuration failed: Timed out loading the gapi "client" module.` | `apis.google.com` unreachable within 30s | Network/proxy issue |
| `Token configuration failed: Failed to load the gapi "client" module.` | Same, hard failure | Same |
| `Cannot enter application. Ensure the API client is initialized and a project is set.` | Clicked **Enter Application** with no project | Fill in **Project ID / Number** first |
| Green banner, but every screen 401s | The "validation" never tested the token | Get a fresh token |

---

## Pre-flight validation

### What it's for

Before you waste an afternoon debugging a broken agent, this panel answers four questions about
your project: *Which Discovery Engine visibility gates (`GOOGLE_INTERNAL`, `TRUSTED_TESTER`, `NLME_API_USER`, `agentregistry`) is this project enrolled in? Does the Google-managed robot account have the role it needs? Do **you** have the permissions to do the work? Are the 13 core Google Cloud APIs enabled?*

Click **Validate APIs & Permissions** on the welcome screen (note that **Feature Gates** also runs automatically as soon as you set a project!). All four checks execute in parallel via `runPreflightValidation` (`services/api/project.ts:609-630`).

### The screen, explained

Results appear in `components/auth/ApiValidationPanel.tsx` under **five** sub-tabs:
**All Checks** (default), **Feature Gates**, **Service Agent**, **User Access**, and **APIs (n/13)**.

![The Pre-Flight Validation panel showing Project Visibility & Allowlist Feature Gates alongside Discovery Engine Service Agent, User Access permissions, and Required Google Cloud APIs.](./assets/04-preflight-all-checks.png)

### Check 1 — Project Visibility & Allowlist Feature Gates

Calls `probeProjectEnrollment` (`services/api/project.ts`) to detect producer visibility labels (`GOOGLE_INTERNAL`, `TRUSTED_TESTER`, `NLME_API_USER / SPARK_PREVIEW`) plus `agentregistry.googleapis.com` enablement. This controls which preview/allowlisted controls are surfaced inside the console (for example `AI Developer Tools`, NotebookLM backup extraction, and internal-only engine toggles) and stays accessible afterward from the top-bar badge (`Project Feature Gates`).

### Check 2 — Discovery Engine Service Agent

A *service agent* is a robot account Google creates for you, named
`service-<PROJECT_NUMBER>@gcp-sa-discoveryengine.iam.gserviceaccount.com`. Discovery Engine uses it
to crawl your data stores and run your agents. If it lacks its role, indexing and agent execution
fail with errors that look like your fault but are not.

| Badge | Meaning | What to do |
|---|---|---|
| 🟢 **Service Agent Authorized** | `roles/discoveryengine.serviceAgent` is bound | Nothing. Every role found on that member is listed as a chip. |
| ⚠️ **IAM Inspection Scoped** | You are not allowed to read the project IAM policy, so the check is inconclusive | Ask an admin to confirm, or get `roles/resourcemanager.projectIamViewer` |
| ❌ **Missing Service Agent Role** | Policy read OK, role absent | Click **+ Grant Discovery Engine Service Agent Role** |

The grant button calls `generateServiceIdentity` first (creating the robot account if it does not
exist yet), then read-modify-writes the project IAM policy to add **two** roles:
`roles/discoveryengine.serviceAgent` and `roles/aiplatform.user`
(`App.tsx`, `services/api/project.ts`).

> [!CAUTION]
> The grant performs a full-policy read-modify-write **without an etag precondition**
> (`services/api/iam.ts`). If another administrator or a Terraform run modifies
> the project IAM policy in the same window, their change can be silently overwritten. Avoid
> clicking this during a concurrent IAM deployment.

**Manual equivalent** (for anyone without `roles/resourcemanager.projectIamAdmin`, to hand to
someone who has it):

```bash
PROJECT_ID=my-project
PROJECT_NUMBER=$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')
SA="service-${PROJECT_NUMBER}@gcp-sa-discoveryengine.iam.gserviceaccount.com"

# Create the service identity if it does not exist yet
gcloud beta services identity create \
  --service=discoveryengine.googleapis.com --project="$PROJECT_ID"

gcloud projects add-iam-policy-binding "$PROJECT_ID" \
  --member="serviceAccount:${SA}" --role="roles/discoveryengine.serviceAgent"

gcloud projects add-iam-policy-binding "$PROJECT_ID" \
  --member="serviceAccount:${SA}" --role="roles/aiplatform.user"
```

> [!NOTE]
> The code also tracks recommended roles for the service agent (`roles/aiplatform.user`,
> `roles/storage.objectViewer`, `roles/bigquery.dataViewer` in `services/api/project.ts`)
> — verify `storage.objectViewer` / `bigquery.dataViewer` yourself if your data stores read
> directly from GCS or BigQuery.

### Check 3 — Caller / User Permissions Audit

Calls `projects:testIamPermissions` with **11** permissions and reports
`<granted> of <total> Permissions Verified` plus a 2×2 category grid
(`services/api/project.ts`). Click **▼ View All Granular Permissions Tested** for the per-permission list.

| # | Permission | Category | What it unlocks | Recommended role | Critical? |
|---|---|---|---|---|---|
| 1 | `discoveryengine.engines.get` | Discovery Engine Admin | View Assistants & App Engines | `roles/discoveryengine.admin` | **Yes** |
| 2 | `discoveryengine.engines.update` | Discovery Engine Admin | Modify Assistant & Feature Configuration | `roles/discoveryengine.admin` | **Yes** |
| 3 | `discoveryengine.engines.list` | Discovery Engine Admin | List all Assistants & App Engines | `roles/discoveryengine.admin` | **Yes** |
| 4 | `discoveryengine.dataStores.get` | Discovery Engine Admin | View and query DataStores | `roles/discoveryengine.admin` | No |
| 5 | `discoveryengine.assistants.get` | Discovery Engine Admin | View Assistant chat configs & prompt chips | `roles/discoveryengine.admin` | No |
| 6 | `resourcemanager.projects.get` | IAM & Security | Get project metadata & number | `roles/viewer` | No |
| 7 | `resourcemanager.projects.getIamPolicy` | IAM & Security | Audit project IAM policy & service agents | `roles/resourcemanager.projectIamAdmin` | No |
| 8 | `resourcemanager.projects.setIamPolicy` | IAM & Security | Assign roles to service agents & users | `roles/resourcemanager.projectIamAdmin` | No |
| 9 | `serviceusage.services.list` | Service Management | Check enabled Google Cloud APIs | `roles/serviceusage.serviceUsageViewer` | No |
| 10 | `serviceusage.services.enable` | Service Management | 1-click enable required Google APIs | `roles/serviceusage.serviceUsageAdmin` | No |
| 11 | `aiplatform.reasoningEngines.list` | Vertex AI / Reasoning | List Vertex AI Agent Engines | `roles/aiplatform.user` | No |

Missing any of the three **critical** permissions produces a yellow box:
*"Missing Core Discovery Engine Privileges … Request `roles/discoveryengine.admin` or
`roles/discoveryengine.editor` from your project administrator."*

If the `testIamPermissions` call itself fails, you get a grey notice instead:
*"Could not test project IAM permissions: `<error>`. If you only have resource-scoped access, you
can still proceed into the app."*

> [!WARNING]
> **11 permissions is not full coverage.** Storage, BigQuery, Cloud Run, Cloud Build, Logging,
> Monitoring, Model Armor, Agent Registry, Secret Manager, and Compute Engine permissions are checked on demand in their respective tabs rather than up front. A green
> "11 of 11 Permissions Verified" badge does **not** guarantee every tab will succeed without additional roles.

**Manual equivalent:**

```bash
gcloud projects get-iam-policy my-project \
  --flatten="bindings[].members" \
  --filter="bindings.members:user:you@example.com" \
  --format="table(bindings.role)"
```

### Check 4 — Required Google Cloud APIs

The panel header reads **Required Google Cloud APIs (n of 13 Enabled)** (`services/api/project.ts:58-75`):

| # | API | Needed by |
|---|---|---|
| 1 | `discoveryengine.googleapis.com` | Everything Gemini Enterprise: engines, assistants, agents, data stores, authorizations, licenses |
| 2 | `aiplatform.googleapis.com` | Agent Runtimes (Reasoning Engines), ADK Studio deployments |
| 3 | `run.googleapis.com` | Cloud Run–hosted agents, A2A services, license pruner & group sync jobs |
| 4 | `cloudbuild.googleapis.com` | ADK Studio builds, vanity-URL redirect builds, pruner deployment |
| 5 | `storage.googleapis.com` | Backup & Recovery snapshots, `gs://` document import, skill packages |
| 6 | `bigquery.googleapis.com` | Observability analytics & FinOps Cloud Billing export |
| 7 | `logging.googleapis.com` | Model Armor audit logs, Cloud Audit Logs (Admin Trail), Log Router sinks |
| 8 | `cloudbilling.googleapis.com` | Billing account licenses, Quota & Cost Estimator auto-fill |
| 9 | `cloudresourcemanager.googleapis.com` | Project ID ↔ number resolution, IAM policy |
| 10 | `iam.googleapis.com` | Service accounts, custom roles (Terraform export), workload/workforce identity pools |
| 11 | `serviceusage.googleapis.com` | This check itself, and the bulk-enable button |
| 12 | `dialogflow.googleapis.com` | Dialogflow CX agent inspection (when inspecting CX runtimes) |
| 13 | `modelarmor.googleapis.com` | Model Armor templates, floor settings, and live sanitization tester |

Enabled APIs render green with a tick. Disabled ones render red with a checkbox and a
**[View in Console]** link to `console.cloud.google.com/apis/library/<api>?project=<n>`.

> [!WARNING]
> **Seven additional Google Cloud APIs used by specialized tabs are outside this 13-API checklist**
> (though `agentregistry.googleapis.com` is probed separately under **Feature Gates**):
> `agentregistry.googleapis.com` (Skills Registry), `monitoring.googleapis.com` (Quota time series & Connector Alerts),
> `compute.googleapis.com` & `dns.googleapis.com` (Domains & Vanity URLs), `cloudscheduler.googleapis.com` (scheduled license pruner & group sync),
> `secretmanager.googleapis.com` (Authorizations secret loader), and `cloudidentity.googleapis.com` (Group License sync). Enable them if you use those workflows.

### How to: enable missing APIs in bulk

1. Open the **APIs** sub-tab (or stay on **All Checks**).
2. Tick each disabled API, or use the **Select All** checkbox.
3. Click **Enable *n* Selected API(s)** (yellow button).
4. Watch the **API Enablement Log** panel below.

Expected result: log lines *"Starting to enable N API(s)…"*, *"Enablement operation started: …"*,
repeated *"Polling for operation status…"* every 3 seconds, then
*"API enablement successful! Re-validating…"*, after which validation re-runs automatically.

<details>
<summary>Under the hood — the API calls</summary>

```bash
# Check
curl -X GET \
  "https://serviceusage.googleapis.com/v1/projects/PROJECT/services?filter=state:ENABLED&pageSize=200" \
  -H "Authorization: Bearer $(gcloud auth print-access-token)"

# Enable
curl -X POST \
  "https://serviceusage.googleapis.com/v1/projects/PROJECT/services:batchEnable" \
  -H "Authorization: Bearer $(gcloud auth print-access-token)" \
  -H "Content-Type: application/json" \
  -d '{"serviceIds":["discoveryengine.googleapis.com","aiplatform.googleapis.com"]}'
```

Or simply: `gcloud services enable discoveryengine.googleapis.com aiplatform.googleapis.com --project=my-project`
</details>

### Known limitations & gotchas

- **`pageSize=200` on `validateEnabledApis`.** In projects with more than 200 enabled services, enabled APIs beyond page 1 may appear unchecked (`services/api/project.ts:75-82`). Clicking enable on an already-enabled API is harmless.
- **No timeout on batch-enable polling.** If Google Cloud Service Usage stalls on a long-running operation, reload the page to reset the spinner.
- **You can re-open pre-flight later or skip it up front.** **Enter Application** only requires a project to be set; inside the console, click the top-bar **Feature Gates** badge (`Google Internal` / `Trusted Tester` / `Customer Tier`) or sign out to re-verify.

### Troubleshooting

| Symptom / exact error text | Cause | Fix |
|---|---|---|
| `Validation check failed: <msg>. Ensure the Service Usage API is enabled.` | `serviceusage.googleapis.com` off, or you lack `serviceusage.services.list` | `gcloud services enable serviceusage.googleapis.com`, or get `roles/serviceusage.serviceUsageViewer` |
| `Failed to grant Service Agent role: <msg>. You need roles/resourcemanager.projectIamAdmin or Project Owner privileges.` | Cannot `setIamPolicy` | Use the manual `gcloud` block above |
| `API enablement failed: <msg>` | Missing `serviceusage.services.enable`, or billing disabled | Get `roles/serviceusage.serviceUsageAdmin`; confirm billing |
| `Operation failed: <message>` | The long-running batch-enable operation returned an error | Read the message; usually an org policy blocking a service |
| ⚠️ **IAM Inspection Scoped** | Cannot read project IAM policy | Inconclusive, not a failure — verify out of band |

---

## The global console chrome

Everything in this section is present on **every** module inside the control plane.

### The sidebar — 5 lifecycle pillars, 17 modules, 12 expandable sub-menus

Verified against `components/Sidebar.tsx:297-390` and the `Page` enum at `types.ts`:

| Group | Modules (exact label) | Route(s) & Expandable Sub-Menus (35 total sub-links) |
|---|---|---|
| **Apps & Agents** | `Engines & Assistants` · `GE Agent Manager` · `Agent Runtimes` · `Skills Registry` · `Architecture` | `/assistant` (`All Engines & Apps`, `Domains & Vanity URLs`) · `/agents` (`Registered Agents`, `Bulk Update`) · `/runtimes` · `/skills` · `/architecture` |
| **Knowledge & Integrations** | `Connectors & Data Stores` | `/datastores` (`Data Stores`, `Enterprise Connectors`) |
| **Build & Evaluation** | `ADK Studio` · `Latency Testing Lab` · `AI Developer Tools` | `/builder` (`ADK Agent (Engine)`, `A2A Function (Cloud Run)`) · `/latency-lab` (`Latency Benchmark`, `Skill A/B Lab`, `Fan-Out Inspector`) · `/dev-tools` (`All Policy Domains`, `Agents & IDE`, `Browser & Plugins`, `MCP Governance`, `Models & Residency`, `Telemetry & cURL`) |
| **Security & Governance** | `Authorizations` · `Agent Permissions` · `Model Armor` · `App Config Audit` | `/authorizations` (`OAuth Credentials`, `Workforce Pool Validator`) · `/permissions` · `/model-armor` (`Activity Logs`, `Policy Configuration`, `Floor Settings & Tester`) · `/config-audit` (`Drift & Parity Audit`, `Agent Promotion (dev → prod)`, `Cloud Audit Logs`) |
| **Operations & FinOps** | `Observability` · `Quota & Cost Estimator` · `Licenses` · `Backup & Recovery` | `/observability` (`Live Activity`, `Operational Analytics`, `Policy & Governance`) · `/quota` (`Quota & Capacity Simulator`, `FinOps Cloud Billing`) · `/licenses` (`User Assignments`, `Allocations (Billing)`, `Auto-Licensing & Overage`, `Group Assignments`, `Automated Pruner`) · `/backup` |
| **Settings & Debug** (footer, expanded only) | `cURL Request History` toggle + live request log | — |

Other sidebar behavior:

- **Expandable sub-tab menus:** Clicking any parent module with sub-tabs (or clicking its right chevron) expands its deep-link sub-items directly inside the sidebar (`Sidebar.tsx`) and highlights the active sub-tab synchronized with `?tab=` / `?view=` query params.
- **Hover-revealed ⓘ button:** Each row reveals an **ⓘ** button on hover/focus (*"Show API commands for `<tab>`"*). See the cURL section below.
- **Responsive rail & footer:** **Collapse Navigation** at the bottom shrinks the desktop rail (`lg:w-60 xl:w-64` → `lg:w-16`), showing icons with tooltips (**Settings & Debug** hides while collapsed). Mobile viewports render a slide-out drawer plus footer `Feedback` / `Sign Out` controls (`sm:hidden`); desktop keeps `Feedback` in the top header.
- **Version badge:** The header badge under the app title displays `Control Plane • v0.1120.405` (auto-updated on release).

### Legacy redirects & hidden `Page` enum routes

Five `Page` enum values have no standalone sidebar item (`components/layout/AppRoutes.tsx:83-93`): `#/a2a-tester`, `#/cloud-run`, `#/dialogflow`, and `#/mcp-servers` all consolidate into `/runtimes` (`Agent Runtimes` — `#/mcp-servers` and `#/a2a-tester` route cleanly rather than stranding users on deprecated views), while `#/chat` renders `<AssistantPage />` directly. Legacy aliases in `App.tsx` redirect seamlessly: `/catalog` → `/agents`, `/connectors` → `/datastores?tab=connectors`, `/vanity-urls` · `/domains` · `/custom-domains` → `/assistant?tab=customize`, and `/v_*` → `/observability?view=*`.

### Header: breadcrumbs, project selector, and Feature Gates badge

**Breadcrumbs** (`components/Breadcrumbs.tsx`) always start with **`Control Plane`**, followed by the active module label and current sub-tab or open resource name (for example `Control Plane › Engines & Assistants › Domains & Vanity URLs`).

**Project selector** (`components/HeaderProjectInput.tsx`) shows `Project: my-project (123456789012)`. To change it:

1. Click the project chip.
2. Type either a **project ID** (`my-project`) or a **project number** (`123456789012`).
3. Press **Enter** or click **Set**.

Immediately next to the project chip sits the interactive **Project Feature Gates** badge (`Google Internal` / `Trusted Tester` / `Customer Tier`), which opens a live breakdown of producer visibility probes for the active project (`components/layout/AppHeader` / `ProjectEnrollmentContext.tsx`). Switching to manual token auth in the profile menu shows `Token Active` alongside a `Reset Token` control.

**Project ID vs project number.** Both name the same project. Typing an ID calls `GET https://cloudresourcemanager.googleapis.com/v1/projects/<id>` to resolve its numeric number, caching both in `sessionStorage` (`agentspace-projectId`, `agentspace-projectNumber`) and re-rendering every tab immediately.

### Global workspace scope (`WorkspaceScopeContext` & `ScopeBar`)

Unlike earlier versions where every page managed its own region/app independently, the console now maintains a shared session scope in `context/WorkspaceScopeContext.tsx` (persisted to `sessionStorage` under `gem-workspace-scope-v1`) rendered via `components/layout/ScopeBar.tsx` inside `<PageHeader>` across 11 modules and hooks:

- **10 supported Discovery Engine locations (`utils/locations.ts`):** `global`, `us`, `eu`, `ca`, `br`, `europe-west2`, `asia-northeast1`, `sg`, `in`, and `au`.
- Changing **Location** or **Gemini Enterprise App** on one Discovery Engine module updates the shared scope so navigating between `Engines & Assistants`, `GE Agent Manager`, `Connectors & Data Stores`, `Authorizations`, `Licenses`, `Backup & Recovery`, `Latency Testing Lab`, and `AI Developer Tools` keeps your working region and app in sync, with race-safe generation guards discarding stale regional responses.
- Vertex AI / Cloud Run modules (`ADK Studio`, `Agent Runtimes`) scope independently to regional GCP compute zones (10–14 GCP regions).

### Command Palette (`Jump to... ⌘K`), Feedback, and the built-in User Guide (`Docs`)

- **Quick Switcher / Command Palette (`Jump to... ⌘K`)**: Opens `components/CommandPaletteModal.tsx` with **27** instant keyboard targets — all 17 sidebar modules, **6 high-traffic sub-tab deep-links** (including `Domains & Vanity URLs`, `FinOps Cloud Billing`, `Before vs. After Skill A/B Lab`, `Cloud Audit Logs`, `Workforce Pool Validator`, `Agent Promotion (dev → prod)`), and **4 Quick Actions** (`Open Playground`, `Open Docs`, `Send Feedback`, `Toggle cURL Capture`).
- **Report Issue or Feedback**: Clicking **Feedback** in the header opens `components/FeedbackModal.tsx` to file a PII-sanitized GitHub issue with version (`v0.1120.405`) and environment diagnostics.
- **Docs button (`UserGuideModal.tsx`)**: Opens the interactive **Gemini Enterprise Manager — Administrator & Engineer Guide** rendering all 5 modular chapters (`docs/guide/00-getting-started.md` through `04-system-and-appendices.md`) with full-text search, category filters, `Open <Tab>` deep links, image lightbox zoom, and 1-click **Offline .md** download (`getMasterGuideMarkdown()`).

### Cloud Console button & accessible `InfoTooltip`

- **`components/CloudConsoleButton.tsx`** renders inside `<PageHeader>` across all **17** active modules, deep-linking directly to the matching Google Cloud Console page (with project/location/engine context when set).
- **`components/InfoTooltip.tsx`** is keyboard and screen-reader accessible (`role="button"`, `tabIndex={0}`, `aria-expanded`, `Enter` / `Space` / click toggle, and `Escape` to dismiss), so field explanations are reachable without a mouse.

### Error boundary

`components/ErrorBoundary.tsx` wraps both the whole app and each individual page (`AppRoutes.tsx`). When a render-phase crash happens, the panel shows *"Something went wrong in `<tab name>`"*, the raw error message, and three buttons: **Try again**, **Reload application**, and **Show technical details** (React component stack). Navigating to another tab resets the boundary automatically.

> [!IMPORTANT]
> React error boundaries catch **render-phase** errors only. Failures inside click handlers,
> `async` callbacks and unhandled promise rejections are handled directly by each hook/page and
> surface as inline red/amber banners or toasts.

---

## `cURL Request History` — the live API & response debugger

### What it's for

Every call through `gapiRequest` is recorded with both the outbound reproducible `curl` command **and** the live redacted JSON response from Google Cloud, HTTP status badge, and round-trip latency in milliseconds (`context/GlobalDebugContext.tsx`, `components/CurlDetailsModal.tsx`, `services/api/core.ts`).

- **Non-engineers** see what every button actually did — which Google service, HTTP status (`HTTP 200`, `403`, `429`), latency (`ms`), and returned JSON payload.
- **Engineers and support tickets** get a ready-to-run `curl` command plus the live response / error message side by side.

### How to inspect captured calls

Because `GlobalDebugContext` **always buffers the last 50 outgoing `gapiRequest` calls in the background**, flipping **`cURL Request History`** on in the sidebar (`SETTINGS & DEBUG`) reveals recent API traffic **retroactively** — even calls that ran before you flipped the switch (`context/GlobalDebugContext.tsx:63-98`):

1. Make sure the sidebar is **expanded** (the `SETTINGS & DEBUG` section hides when collapsed).
2. Scroll to **SETTINGS & DEBUG** at the bottom of the sidebar and switch **`cURL Request History`** on (or press `⌘K` → **Toggle cURL Capture**).
3. Inspect the **History (n)** list (newest first, capped at 50 calls). Use the **All / No GET** filter to isolate write calls (`POST` / `PATCH` / `DELETE`), or click **CLEAR** to reset.
4. Click any row to open the split-pane **API Details: `<METHOD> <resource>`** modal showing **Outbound API Request (Source)** on the left and **Live Backend Response (GCP Result)** on the right (`components/CurlDetailsModal.tsx:146-312`).

Reading the history list:

| Badge colour | Method | Plain English |
|---|---|---|
| Blue | `GET` | Reading. Changes nothing. |
| Green | `POST` | Creating something, or invoking an action. |
| Yellow | `PATCH` | Modifying an existing thing. |
| Red | `DELETE` | Removing something. |

````carousel
![Step 1 — Switching on 'cURL Request History' in the sidebar footer displays the last 50 outgoing REST calls with method color badges and the 'All / No GET' filter.](./assets/10b-curl-sidebar.png)
<!-- slide -->
![Step 2 — Clicking any captured entry opens the split-pane API Details dialog with a ready-to-run cURL command on the left and the redacted Live Backend Response (GCP Result) with HTTP status and latency on the right.](./assets/10-curl-debugger.png)
````

### How to: hand a reproducible cURL to Google Cloud Support

1. Open **History** under **cURL Request History** in the sidebar footer.
2. Reproduce the action if it hasn't just run, and switch the filter to **No GET** if diagnosing a save or delete.
3. Click the failing request in **History**.
4. Copy **both** the `curl` command (**Copy**) and the **Live Backend Response / Error Banner** (**Copy Response**) to paste directly into your support ticket (`$(gcloud auth print-access-token)` ensures reviewers supply their own token).

### The per-tab ⓘ API reference

Separate from live capture: the hover/focus **ⓘ** button on every sidebar row opens **API Commands for `<tab>`** (`components/CurlInfoModal.tsx`) — a curated set of static `curl` templates across all **22** `Page` entries and **13** specialized sub-operation keys (including individual Backup/Restore scopes, Architecture scan, License Pruner/Group Sync, and Config Audit checks).

### Token & payload redaction — what is protected

- **Bearer tokens are never written into copied cURLs.** `Authorization` is replaced with `Bearer $(gcloud auth print-access-token)` (`services/api/core.ts`).
- **Both request and response JSON bodies are scrubbed** (`services/redaction.ts`, `services/api/core.ts:314,353`) before storage: 33 exact key names (`clientSecret`, `refreshToken`, `password`, `privateKey`, `apiKey`, `jwt`, `token`, `credential`, …), 10 key substrings, and 5 value patterns (`Bearer …`, `ya29.…`, `AIza…`, PEM keys, JWTs) fail closed to `[REDACTED]`.
- Known non-secret fields (`tokenUri`, `authorizationEndpoint`, `nextPageToken`, `authorizations`) stay readable.

> [!WARNING]
> Resource names (`projects/...`, `engineId`, `dataStoreId`), IAM emails, `gs://` paths, and non-secret prompts remain visible in request/response previews, and your browser DevTools **Network** tab is never redacted. Scrub screenshots before sharing externally.

### Known limitations & traffic protection

- **Passive recorder only:** Flipping **`cURL Request History`** on does not pause or prompt before sending requests (`CurlConfirmationModal.tsx` remains unwired).
- **50-entry in-memory ring buffer:** Old entries roll off after 50 calls and clear on reload.
- **`quotaGuard` & global concurrency limits:** Background scans run with `DEFAULT_BACKGROUND_CONCURRENCY = 2`, 90s/120s TTL caches, and automatic 429/401 circuit-breaking (`utils/quotaGuard.ts`), while `globalApiLimiter` caps foreground concurrency at 6 (`services/api/core.ts`). Automatic 429/503 retries (up to 3 attempts) appear as separate rows in History.
- **Shell quoting:** `generateCurlCommand` escapes single quotes only (`services/api/core.ts`). Bodies containing complex multi-line escapes may need manual adjustment in bash/zsh.

---

## Glossary

| Term | Plain English | Where you'll see it |
|---|---|---|
| **Gemini Enterprise** | Google's enterprise product for search, RAG, and AI agents over company data. | App title; Cloud Console "Gemini Enterprise" section |
| **Discovery Engine** | The Google Cloud API name behind Gemini Enterprise. | `discoveryengine.googleapis.com` in cURL requests |
| **Engine / App** | A deployed Gemini Enterprise application containing data stores, assistant config, and registered agents. | **Engines & Assistants**; **ScopeBar** `Gemini Enterprise App` picker |
| **Assistant** | The conversational persona inside an Engine: instructions, Model Armor policy, grounding, and starter prompts. | **Engines & Assistants** |
| **Data Store** | An indexed collection of content (GCS, BigQuery, websites, or 3P SaaS) searched by an Assistant. | **Connectors & Data Stores** |
| **Agent** | An ADK, A2A, Low-Code, Managed, or Skill capability attached to an Assistant. | **GE Agent Manager** |
| **ADK** | *Agent Development Kit*: Google's Python framework (`google-adk >= 2.3.0`) for building agent orchestrators. | **ADK Studio** |
| **Agent Engine / Reasoning Engine** | Vertex AI's managed runtime hosting deployed ADK agents (`reasoningEngines`). | **Agent Runtimes** |
| **A2A** | *Agent-to-Agent*: JSON-RPC protocol enabling multi-agent delegation across Cloud Run / Agent Engine. | **ADK Studio** (`A2A Function`), **Agent Runtimes** |
| **MCP** | *Model Context Protocol*: standard for exposing external tools & BYO-MCP connectors. | **Connectors & Data Stores**, **AI Developer Tools** |
| **Skill / Agent Registry** | Central reusable `SKILL.md` capability catalog with security scanning (`agentregistry.googleapis.com` v1 GA). | **Skills Registry** |
| **AI Developer Tools** | Enterprise Antigravity IDE, browser actuation, MCP allowlist, and model residency governance (`DevToolsConfig`). | **AI Developer Tools** |
| **Authorization / OAuth resource** | Saved 3LO OAuth 2.0 or WIF config allowing agents/tools to act on a user's behalf in SaaS systems. | **Authorizations** |
| **`default_collection`** | The default container grouping Engines and Data Stores in a project and location. | Most Discovery Engine resource paths |
| **Location / region** | Data-residency boundary across 10 Discovery Engine locations (`global`, `us`, `eu`, `ca`, `br`, `europe-west2`, `asia-northeast1`, `sg`, `in`, `au`). | Shared **ScopeBar** Location dropdown |
| **IAM permission / role** | Atomic permission (`discoveryengine.engines.update`) vs bundled role (`roles/discoveryengine.admin`). | Pre-Flight **User Access**; **Agent Permissions** |
| **Service agent** | Google-managed robot account (`service-<PROJECT_NUMBER>@gcp-sa-discoveryengine.iam.gserviceaccount.com`). | Pre-Flight **Service Agent** |

---

## Which tab do I need?

| I want to… | Go to | Pillar |
|---|---|---|
| Configure assistant instructions, web grounding, or chat in Playground | **Engines & Assistants** | Apps & Agents |
| Run the 5-pillar Assistant Configuration Evaluator or BYOMCP Advisor | **Engines & Assistants** | Apps & Agents |
| Provision custom domains, HTTP 302 redirects, Terraform, or PSC (`dnsProjectId`) | **Engines & Assistants** (`Domains & Vanity URLs`) | Apps & Agents |
| List, inspect, suspend, reject, bulk-edit, or shadow-eval registered agents | **GE Agent Manager** | Apps & Agents |
| Inspect Vertex AI Reasoning Engines, Cloud Run A2A runtimes, and sessions | **Agent Runtimes** | Apps & Agents |
| Publish, scan, edit, roll back, or export `SKILL.md` skills (`v1` GA) | **Skills Registry** | Apps & Agents |
| Visualize cross-region App → Assistant → Agent → Runtime → DataStore lineage | **Architecture** | Apps & Agents |
| Manage RAG Data Stores or inspect/clone/repair SaaS & BYO-MCP Connectors | **Connectors & Data Stores** | Knowledge & Integrations |
| Generate/deploy ADK Agent Engine or A2A Cloud Run blueprints (`agent.py`) | **ADK Studio** | Build & Evaluation |
| Benchmark live `:streamAssist` TTFT/TTFA latency, fan-out, and Skill A/B gains | **Latency Testing Lab** | Build & Evaluation |
| Govern Antigravity sandbox, browser actuation URLs, MCP allowlists, & models | **AI Developer Tools** | Build & Evaluation |
| Manage 3LO OAuth credentials (with Secret Manager) & Workforce Pools | **Authorizations** | Security & Governance |
| Audit or update per-agent Cloud IAM / RBAC bindings across regions | **Agent Permissions** | Security & Governance |
| Review Model Armor logs, exclusion rules, floor settings, & live sanitization tester | **Model Armor** | Security & Governance |
| Compare dev↔prod parity, promote agents, export `.tf`, or query Cloud Audit Logs | **App Config Audit** | Security & Governance |
| Monitor BigQuery log sinks, request/latency P50/P95 KPIs, & OTel governance | **Observability** | Operations & FinOps |
| Estimate pooled/per-user edition quotas or query FinOps Cloud Billing spend | **Quota & Cost Estimator** | Operations & FinOps |
| Assign/CSV-onboard user seats, manage allocations, overage policy, & auto-pruner | **Licenses** | Operations & FinOps |
| Export/restore Discovery resources, Assistants, Agents, Notebooks, & Chat archives | **Backup & Recovery** | Operations & FinOps |
| Inspect the last 50 live REST requests + redacted responses as `curl` | **cURL Request History** (sidebar footer) | Settings & Debug |

---

## Chapter troubleshooting index

| Error text / symptom | Source | Cause | Fix |
|---|---|---|---|
| `Google Identity Services script not loaded. Refresh or check network connectivity.` | `App.tsx` | GIS script blocked | Allow `accounts.google.com`; reload |
| `Google Identity Services client is not initialized. Please check your OAuth Client ID.` | `App.tsx` | Clicked too early, or bad client ID | Wait, retry, verify client ID |
| `Sign-in failed: <error>` | `App.tsx` | GIS rejected the request | Add exact origin to Authorized JavaScript origins |
| `Timed out loading the gapi "client" module.` | `services/gapiService.ts` | 30s timeout hit | Check network/proxy access to `apis.google.com` |
| `GAPI client has not been initialized. Call initGapiClient first.` | `services/gapiService.ts` | An API call fired before sign-in | Reload and sign in again |
| `Cannot enter application. Ensure the API client is initialized and a project is set.` | `App.tsx` | No project set | Enter a project ID or number |
| `Failed to resolve Project ID` (red inline tooltip) | `components/HeaderProjectInput.tsx` | Bad ID, or missing `resourcemanager.projects.get` | Check spelling; request `roles/viewer` |
| `Validation check failed: <msg>. Ensure the Service Usage API is enabled.` | `App.tsx` | Service Usage off or not permitted | `gcloud services enable serviceusage.googleapis.com` |
| `Failed to grant Service Agent role: <msg>. You need roles/resourcemanager.projectIamAdmin or Project Owner privileges.` | `App.tsx` | Cannot `setIamPolicy` | Use the manual `gcloud` block above |
| `Insufficient permissions to inspect project IAM policy (roles/resourcemanager.projectIamViewer or roles/owner required).` | `services/api/project.ts` | Cannot read IAM policy | Inconclusive; verify out of band |
| `Could not test project IAM permissions: <msg>. If you only have resource-scoped access, you can still proceed into the app.` | `services/api/project.ts` | `testIamPermissions` failed | Informational; you may continue |
| `Session Expired` modal appears | `components/layout/AppModals.tsx` | A call returned 401 and silent renewal failed or was unavailable | Re-authenticate, or paste a fresh token |
| `Something went wrong in <tab>` | `components/ErrorBoundary.tsx` | A page crashed while rendering | Click **Try again**; if it repeats, inspect **Show technical details** |
| `API request exceeded retry budget` | `services/api/core.ts:359` | 4 attempts all hit 429/503 | Wait; check quota in **Quota & Cost Estimator** |
| `No specific API command examples are available for "<name>".` | `components/CurlInfoModal.tsx` | Unmapped template key | Expected for unmapped keys |
| Live `fetch` fails inside Cloud Run/MCP proxy in preview/Docker | `vite.config.ts` / `server.js` | Preview server CSP or missing `/api/mcp-proxy` | Run `npm start` (`:8080`) or verify `connect-src` in `nginx.conf` |

---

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

![GE Agent Manager — First-run setup and empty state when no Discovery Engine app exists in the selected region.](./assets/07-agent-manager-firstrun.png)

![GE Agent Manager — Active agent list showing registered agents, their Type, State, Owner/Sharing columns, and row actions.](./assets/08-agent-manager-list.png)

![Register New Agent — The registration form supporting both Vertex AI Agent Engine and HTTP Service (A2A) backends.](./assets/09-agent-register-form.png)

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

![Skills Registry — Central catalog on Agent Registry v1 GA showing scan policy controls, filters, KPI cards, and Inspect workflow.](./assets/11-skills-registry.png)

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

![ADK Studio — Two-column interactive workbench with agent configuration and tool composition on the left, and live-generated Python ADK project code on the right.](./assets/12-adk-studio.png)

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

![AI Developer Tools — DevToolsConfig policy editor showing policy domain tabs, IDE/browser/MCP/model controls, and live v1alpha cURL preview.](./assets/27-dev-tools.png)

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

![Agent Runtimes — Unified table of Vertex AI Agent Engines and Cloud Run A2A services with runtime filter, on-demand session counts, Direct Query testing, and dependency-aware delete controls.](./assets/13-agent-runtimes.png)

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

---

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

![Connectors & Data Stores — The Data Stores sub-tab showing the Location and Collection ScopeBar, search filter, IAM and CRUD controls, and indexed data store table.](./assets/14-data-stores.png)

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

![Connectors sub-tab — Enterprise Connectors table showing collection statuses, Sync SLA monitoring, associated apps, BYO-MCP creation, dead-letter inspection, and alerting controls.](./assets/15-connectors.png)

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

![Quota & Cost Estimator — Quota & Capacity Simulator showing edition selection, GA single-user limit multiplier, and live Pacific-midnight Cloud Monitoring cards.](./assets/16-quota-cost.png)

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

![FinOps Cloud Billing (BigQuery) — Querying real month-to-date net spend, gross cost, and credits from Cloud Billing BigQuery export with a 5 GiB scan guardrail.](./assets/30-finops-billing.png)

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
![Engines & Assistants — Discovery Engine applications table with column customization, per-row Evaluate button, and Playground launcher.](./assets/17-engines-assistants.png)
<!-- slide -->
![Assistant Detail & Configuration — Live header with 5 quick actions (Playground, Latency Lab, Evaluate Config, Backup Usage Logging, Backup Analytics) and the Overview engine/assistant editors.](./assets/18-assistant-detail.png)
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

![Domains & Vanity URLs — Configuring 302 branded portal redirects, cross-project dnsProjectId, Cloud Build IAM pre-flight grants, Terraform main.tf export, and Private PSC routing.](./assets/29-domains-vanity-urls.png)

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

![Architecture Topology Canvas — Interactive node graph grouped by resource layer with edge lineage inspection, WCAG table toggle, and raw backend JSON inspection.](./assets/19-architecture.png)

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

![Latency Testing Lab — Live :streamAssist waterfall benchmarking, Engine Telemetry Pill Strip, and Before/After Skill A/B comparison workspace.](./assets/28-latency-lab.png)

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

---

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

![The Authorizations screen in v0.1120.405 under Security & Governance. PageHeader displays Refresh, Cloud Console, and + Create Authorization alongside an embedded Region ScopeBar set to global — Global Multi-Region. Beneath the OAuth Credentials (3) and Workforce Pool Validator sub-tabs, the Authorization Resources table shows the inline Search Filter, Columns visibility toggle, Create New Authorization button, and three global credentials (jira-oauth-prod, servicenow-oauth-prod, mcp-gateway-oauth) with Used By Agent status and View / ADK Code / Edit / Delete actions.](./assets/20-authorizations.png)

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

![The Agent Permissions audit screen in v0.1120.405 populated after its automatic scan on load. PageHeader exposes View Python Script, Export CSV, Scan All Locations, and Cloud Console. The toolbar shows the Quick search box, Clear Filters button, and "Showing 24 of 24 records", above the per-column filter headers and rows pairing explicit user/group/service-account principals with (Inherited) project-level bindings across Knowledge Retrieval ADK and IT Service Desk A2A.](./assets/21-agent-permissions.png)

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

![Model Armor Activity Logs in v0.1120.405 with Logs Explorer and Cloud Console header buttons and three sub-tabs (Activity Logs, Policy Configuration, Floor Settings & Live Tester). The search bar includes the label filter placeholder, Last 7 Days Time Range, Blocked Only, and server-side Exclusion Overrides checkboxes. Below, the first LogEntryCard shows a BLOCKED pi_and_jailbreak event while the second shows an ALLOWED event carrying the Exclusion Override: DANGEROUS badge and purple override callout, both with Evaluate for Exclusion buttons.](./assets/22-model-armor.png)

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

![Observability Live Activity Dashboard in v0.1120.405 under Operations & FinOps. Log Router Sinks & Tables starts collapsed showing 2 sinks, Dataset: ge_observability_logs, Switch Sink, and "16 total (5 tables, 11 views)" with the Show 16 Tables & Views toggle, followed by the Coverage Callout bar and three tabs (Live Activity, Operational Analytics 11 VIEWS, Policy & Telemetry Governance). Below Time Range: 1 Day, High-Scale Acceleration is ON (with Refresh Acceleration and Disable), and the four live KPI cards display Total Queries (2,528), Unique Users (146), Avg Messages / Session (3.0), and Used Agents (4, with Trace P50: 1120ms · P95: 2480ms) above Request Volume and Agent Activity Breakdown.](./assets/23-observability.png)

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

---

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

![Backup & Recovery — Configuration header with target GCS bucket selector, Discovery/Agent Engine location pickers, and the eight independent resource backup/restore cards.](./assets/24-backup-recovery.png)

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
![App Config Audit (Setup) — Drift, IaC & Governance header with Export Project as Terraform (.tf), three sub-tabs, and Baseline vs. Target environment selectors.](./assets/25b-config-audit-setup.png)
<!-- slide -->
![App Config Audit (Results) — Completed parity audit displaying overall Parity Readiness score, Matched / Configuration Drift / Missing in Target counters, pillar filter pills, and remediation matrix.](./assets/25-config-audit.png)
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

![Cloud Audit Logs (Admin Trail) — Query filters for GCP Project, Time Window, GCP Service, Principal Email, RPC Method, View LQL Filter toggle, Export CSV, and live Admin Activity / IAM Policy audit rows.](./assets/31-cloud-audit-logs.png)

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

![Licenses Management — Embedded Location/User Store scope bar, all 5 sub-tabs, Total Licenses Used KPI card, location-scoped IndexedDB cache status, + Assign Emails / CSV button, and per-user table.](./assets/26-licenses.png)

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
