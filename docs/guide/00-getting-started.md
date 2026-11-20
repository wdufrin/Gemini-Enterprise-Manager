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
![Step 1 — Control Plane Readiness Gate displaying the 3-step stepper, Google OAuth Sign-In, and CLI Access Token input.](../assets/01-signin-welcome.png)
<!-- slide -->
![Step 1 (Advanced) — Expanding 'Advanced: Configure OAuth Client ID' lets custom host deployments override the bundled OAuth Client ID in browser localStorage.](../assets/02-signin-advanced-oauth.png)
<!-- slide -->
![Step 2 — Split-screen GCP Project Context with Token Verified pill, Enter Application button, and Preflight Readiness Diagnostics pane.](../assets/03-onboarding-step2.png)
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

![The Pre-Flight Validation panel showing Project Visibility & Allowlist Feature Gates alongside Discovery Engine Service Agent, User Access permissions, and Required Google Cloud APIs.](../assets/04-preflight-all-checks.png)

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
![Step 1 — Switching on 'cURL Request History' in the sidebar footer displays the last 50 outgoing REST calls with method color badges and the 'All / No GET' filter.](../assets/10b-curl-sidebar.png)
<!-- slide -->
![Step 2 — Clicking any captured entry opens the split-pane API Details dialog with a ready-to-run cURL command on the left and the redacted Live Backend Response (GCP Result) with HTTP status and latency on the right.](../assets/10-curl-debugger.png)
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
