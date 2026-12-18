# License Broker Integration Design (`wdufrin/Gemini-Enterprise-Manager`)

## At a Glance

* **Goal:** Bring cross-organization Gemini Enterprise seat sharing into **Gemini Enterprise Manager (GEM)** so a central Buyer (`Org-1`) can safely lend and reclaim prepaid seats for external or isolated Recipient projects (`Org-2`).
* **Why It Matters:** Google Cloud's raw licensing API lets a Billing Admin push seats without recipient consent, hides target user activity across organizations, and limits seat reclamation to once per Pacific Standard Time (`PST`) day per pool. The **License Broker** adds a recipient approval gate, privacy-safe usage counts (zero employee emails / `PII`), and an automatic daily reclamation queue.
* **How It Fits Together:** GEM stays a lightweight static web app (`SPA`, Single-Page Application) with zero billing credentials. Each Buyer Billing Account (`BA-1`) runs its own small Cloud Run **License Broker** backed by Firestore and Secret Manager, while each Recipient (`Org-2` / `BA-2`) deploys an isolated daily **Reaper** job via exported Terraform.
* **Security & Privacy:** Buyers authenticate with Google OAuth verified directly against `BA-1` Identity and Access Management (`IAM`); Recipients only see a single approval link signed with a Hash-based Message Authentication Code (`HMAC`); daily scheduled drains use OpenID Connect (`OIDC`) tokens; no employee emails ever leave `Org-2`.
* **What "Done" Looks Like:** One unified repository containing the Python Broker & Reaper (`broker/`), Buyer & Target Terraform modules (`broker/terraform/`), the 7th `License Broker` tab in GEM, and passing TypeScript, Python, and Terraform checks in CI.

---

## Visual Overview: Architecture, Deployment & Event Flows

### Architecture & Trust Boundaries

Each box below is a separate security boundary. `Org-1` never gets IAM permissions inside `Org-2`, and `Org-2` never logs into `Org-1`'s GEM console.

```mermaid
flowchart TB
    subgraph Org1Browser["Buyer Browser (Org-1)"]
        GEM["GEM Static Web App (Nginx SPA) - License Broker Tab"]
    end

    subgraph Org1Host["Buyer Host Project (Org-1 / BA-1)"]
        Broker["License Broker (Cloud Run Python Service)"]
        FS["Named Firestore DB (ge-license-broker)"]
        SM["Secret Manager (BROKER_SIGNING_SECRET)"]
        Sched["Cloud Scheduler (00:05 PST Daily Drain)"]
        BALC["Discovery Engine License Pools (BA-1 Standard & Plus)"]

        Broker -->|"Atomic Transactions"| FS
        Broker -->|"Master HMAC Key"| SM
        Sched -->|"OIDC ID Token (Scheduler SA)"| Broker
        Broker -->|":distribute / :retract (Broker SA)"| BALC
    end

    subgraph Org2Target["Isolated Recipient Target Project (Org-2 / BA-2)"]
        RecAdmin["Recipient IT Admin (No GEM Access, No Org-1 IAM)"]
        Reaper["Daily Idle-Seat Reaper (23:00 PST Cloud Run Job)"]
        US["Target UserStore & LicenseConfig (3-Perm Custom Role)"]

        RecAdmin -->|"Scoped HMAC /approve Link"| Broker
        Reaper -->|"Unassign Idle >= 30d"| US
        Reaper -->|"Per-Project HMAC Zero-PII Counts"| Broker
        BALC -.->|"Prepaid Seats (After Approval)"| US
    end

    GEM -->|"HTTPS + OAuth Bearer + Strict CORS"| Broker
```

### Deployment Topology

GEM acts as the single source of truth for code and Terraform bundles, while keeping privileged Billing Admin (`roles/billing.admin`) setup strictly inside Terraform applied by an admin—never inside Cloud Build.

```mermaid
flowchart TB
    subgraph Repo["Single Repo: Gemini-Enterprise-Manager"]
        GEMCode["GEM React SPA + Nginx Dockerfile"]
        BrokerCode["broker/ Python Service & Stdlib Reaper"]
        BuyerTF["broker/terraform/buyer_broker/"]
        TargetTF["broker/terraform/target_project/"]
    end

    subgraph Org1Deploy["Org-1 Deployment (Buyer)"]
        GEMRun["GEM Cloud Run Service (Stateless Nginx, Zero Billing IAM)"]
        TFApply1["Buyer Billing Admin runs terraform apply"]
        CloudBuild["Optional GEM Cloud Build Image Update (Never Grants billing.admin)"]
        BrokerInfra["Broker SA + Scheduler SA + Firestore + Secret Manager + Cloud Run + Scheduler"]

        TFApply1 -->|"Provisions IAM, DB, Secrets & Scheduler"| BrokerInfra
        CloudBuild -->|"Updates Container Image Only"| BrokerInfra
    end

    subgraph Org2Deploy["Org-2 Deployment (Recipient Handoff)"]
        ExportZip["GEM Exports Target .zip (Terraform + Stdlib Reaper + tfvars)"]
        TFApply2["Recipient Admin runs terraform apply in Org-2"]
        TargetInfra["Isolated Project + 3-Perm Custom Role + Reaper Job + 23:00 PST Scheduler"]

        ExportZip -->|"Out-of-Band Handoff (Zero Cross-Org IAM)"| TFApply2
        TFApply2 --> TargetInfra
    end

    GEMCode -->|"Standard Container Build"| GEMRun
    BuyerTF -->|"Exported .zip from GEM"| TFApply1
    BrokerCode --> CloudBuild
    TargetTF --> ExportZip
    BrokerCode -->|"reaper.py + discovery_engine_client.py"| ExportZip
```

### Event Flow 1: Two-Party Seat Handshake

No seats move until the Recipient explicitly approves the scoped link. The Broker claims the one-time nonce atomically in Firestore **before** calling Discovery Engine so retries can never double-distribute seats.

```mermaid
sequenceDiagram
    participant Buyer as Buyer Admin (GEM)
    participant Broker as License Broker (Cloud Run)
    participant DB as Named Firestore DB
    participant Rec as Recipient Admin (Org-2)
    participant DE as Discovery Engine (BA-1)

    Buyer->>Broker: POST /api/allocations (OAuth Bearer + pool, project, seats)
    Note over Broker: Verify BA-1 billing.accounts.update (:testIamPermissions)
    Broker->>DB: Save pendingSeats + random approvalNonce
    Broker-->>Buyer: 201 Created (scoped /approve URL + derived heartbeatSecret)

    Buyer-->>Rec: Send scoped /approve link + Org-2 Terraform bundle
    Rec->>Broker: GET /approve (loads Recipient-only page)
    Rec->>Broker: GET /api/allocations/{id}/approval (X-Approval-Token header)
    Broker-->>Rec: 200 OK (single allocation summary only)

    Rec->>Broker: POST /api/allocations/{id}/decide (APPROVE + approvalToken)
    Broker->>DB: Tx 1 - Verify HMAC & atomically claim/clear approvalNonce
    Broker->>DE: POST :distributeLicenseConfig (outside transaction)
    DE-->>Broker: Active LicenseConfig + updated licenseCount
    Broker->>DB: Finalize allocatedSeats, licenseConfigName, status=ACTIVE
    Broker-->>Rec: 200 OK (status=ACTIVE)
```

### Event Flow 2: Nightly Idle-Seat Reap & PST Retraction Drain

At `23:00 PST`, each `Org-2` project releases idle seats locally and posts integer-only counts. After midnight (`00:05 PST`), Cloud Scheduler triggers the Broker to coalesce queued retractions and respect Discovery Engine's `1/PST-day` limit independently per pool (`BALC`, Billing Account License Config).

```mermaid
sequenceDiagram
    participant Reaper as Org-2 Reaper Job (23:00 PST)
    participant US as Org-2 UserStore
    participant Broker as License Broker (Cloud Run)
    participant DB as Named Firestore DB
    participant Buyer as Buyer Admin (GEM)
    participant Sched as Cloud Scheduler (00:05 PST)
    participant DE as Discovery Engine (BA-1)

    Reaper->>US: List assigned seats & unassign users idle >= 30 days
    Reaper->>Broker: POST /api/telemetry/heartbeat (Per-Project HMAC, integer counts only)
    Note over Broker: Rejects any PII keys (400) & verifies projectNumber ownership (403)
    Broker->>DB: Update assignedSeats, active30dSeats, lastHeartbeatAt
    Broker-->>Reaper: 200 OK (accepted, reclaimableSeats)

    Buyer->>Broker: POST /api/retractions/enqueue (OAuth Bearer, allocationId, seats)
    Broker->>DB: Insert retraction_queue item (status=QUEUED)
    Broker-->>Buyer: 201 Created (queueId)

    Sched->>Broker: POST /api/retractions/process-daily (OIDC ID Token)
    Broker->>DB: Load QUEUED & QUEUED_NEXT_PST_DAY items grouped by pool & allocation
    Broker->>DE: POST :retractLicenseConfig (coalesced per allocation, 1/PST-day per pool)
    alt Pool PST slot available
        DE-->>Broker: Updated LicenseConfig (remaining seats)
        Broker->>DB: Mark items COMPLETED & update allocatedSeats
    else Pool daily PST limit reached (400)
        DE-->>Broker: 400 once per PST day
        Broker->>DB: Mark remaining pool items QUEUED_NEXT_PST_DAY
    end
    Broker-->>Sched: 200 OK (executed, deferred, failed summary)
```

---

## 1. Overview & Architectural Principles

This document locks the architecture, security invariants, storage schema, environment variables, and REST API contract for integrating the standalone License Broker directly into **Gemini Enterprise Manager (GEM)** under `broker/`.

### Core Boundaries
1. **Stateless GEM SPA (`Org-1`):** GEM remains a static React SPA served by Nginx on Cloud Run with zero billing-admin credentials and no embedded Python runtime.
2. **External Single-`BA-1` License Broker (`Org-1`):** One Cloud Run Python service per Buyer Billing Account (`BA-1`), managing multiple `BillingAccountLicenseConfig` pools (`Standard`, `Plus`, etc.) on that billing account with named Firestore persistence and app-layer auth.
3. **Isolated Target Project (`Org-2`):** Recipient organizations never log into GEM and never grant `Org-1` IAM inside `Org-2`. Recipients approve seat transfers via a scoped HMAC `/approve` URL on the Broker and run a least-privilege (3-permission) daily idle-seat Reaper Cloud Run Job in `Org-2`.
4. **No Silent Mock Fallback (`GEMINI.md`):** `DEMO_MODE` is strictly opt-in (`DEMO_MODE=false` default). When enabled, `/api/overview` returns `demoMode: true` and GEM renders a persistent amber warning banner. Live API failures never fall back to simulated data.

---

## 2. Key Simplification Decisions

| Area | Decision | Why |
| :--- | :--- | :--- |
| **Python Dependencies** | Pin 3 packages in `broker/requirements.txt` (`google-cloud-firestore`, `google-auth`, `requests`) for the Broker container. Keep `reaper.py` and `discovery_engine_client.py` **100% stdlib-only**. Lazy-import GCP SDKs behind thin interfaces. | Avoids brittle hand-rolled Firestore transaction / Google OIDC JWT crypto while keeping `Org-2` Reaper zero-dep and allowing `python3 -m unittest` to run locally without `pip`. |
| **Single Buyer UI** | Remove Buyer controls from Broker static assets. Serve only a minimal Recipient approval page (`broker/static/approve.html`) at `GET /approve`. | Eliminates dual Buyer UIs; GEM is the sole Buyer console. |
| **Flat 2-Collection Firestore** | Two top-level collections (`allocations`, `retraction_queue`) in a named Firestore DB (`ge-license-broker`) with deterministic allocation IDs (`{balcId}__{projectNumber}__{location}`). | Eliminates subcollections and auto-increment counter docs; enforces native multi-pool uniqueness in both Firestore and SQLite. |
| **Zero Secrets Stored in DB** | Derive per-project heartbeat keys deterministically (`whsec_` + `HMAC-SHA256(BROKER_SIGNING_SECRET, "heartbeat:" + projectNumber)[:32]`) and derive approval tokens from `BROKER_SIGNING_SECRET` + an `approvalNonce` stored on pending allocations. | No secret material stored at rest in Firestore/SQLite; compromising one `Org-2` project's key cannot spoof another project; approving/rejecting clears `approvalNonce` atomically to prevent replay. |
| **No Terraform Cycle on Cloud Run URI** | `OIDC_AUDIENCE` is optional. When unset, the Broker derives expected OIDC audience from the GFE-validated `Host` header (`https://{Host}`, `http://` only for localhost), never from spoofable `X-Forwarded-Host`. | Cloud Run v2 cannot reference its own `.uri` inside its own `env` block; `Host`-based derivation avoids circular TF dependencies while preventing audience spoofing. |
| **Zero Template Duplication in GEM** | GEM imports `broker/terraform/**/*.tf?raw` and `broker/*.py?raw` directly via Vite `?raw` imports and packages `.zip` bundles with `JSZip`, generating only validated `terraform.tfvars` + `README.md` (and a tiny stdlib-only Reaper `Dockerfile` for `Org-2`). | Single source of truth for Terraform and Python; zero drift between `broker/` and GEM exports. |
| **Two-SA Buyer Terraform** | Provision `ge-license-broker` SA (`roles/billing.admin` on `BA-1`, `serviceUsageConsumer`, `datastore.user`, `secretAccessor`) and a separate `ge-license-broker-scheduler` SA (`roles/run.invoker` only). | Scheduler SA has zero billing, database, or secret permissions. |

---

## 3. Repository Layout

```text
broker/
├── auth.py                      # Buyer OAuth (:testIamPermissions), CORS, OIDC, derived HMACs
├── broker_server.py             # ThreadingHTTPServer, routing, BrokerStore state machine
├── demo_mode.py                 # Opt-in DEMO_MODE=true multi-pool (Standard + Plus) doubles
├── discovery_engine_client.py   # Stdlib-only Discovery Engine REST client (metadata + ADC fallback)
├── reaper.py                    # Stdlib-only Org-2 idle-seat reaper + zero-PII HMAC heartbeat
├── storage.py                   # BrokerRepository protocol + FirestoreRepository + SqliteRepository
├── static/
│   └── approve.html             # Minimal standalone Recipient-only /approve page
├── requirements.txt             # Pinned prod deps (google-cloud-firestore, google-auth, requests)
├── Dockerfile                   # Non-root Python 3.12 container (Broker default; Reaper override)
├── README.md                    # Local dev & Cloud Run runbook
├── test_broker.py               # Comprehensive stdlib unittest suite
└── terraform/
    ├── buyer_broker/            # Buyer Org-1 Terraform (SAs, BA-1 IAM, named Firestore, Secret, Cloud Run, Scheduler)
    │   ├── main.tf
    │   ├── variables.tf
    │   ├── outputs.tf
    │   └── README.md
    └── target_project/          # Recipient Org-2 Terraform (isolated project, 3-perm role, Reaper Job + Scheduler)
        ├── main.tf
        ├── variables.tf
        ├── outputs.tf
        └── README.md

services/api/licenseBroker.ts    # Typed HTTPS Broker client (validated via urlSecurity.ts)
hooks/useLicenseBroker.ts        # Broker connection state, overview polling, mutations
components/license/broker/       # GEM 7th tab ("License Broker"): Manage Seats + Setup & Downloads
```

---

## 4. Security, Auth & CORS Matrix

### Route Isolation
| Route | Caller | Auth Mechanism |
| :--- | :--- | :--- |
| `GET /healthz` | Local / container probes | Public (`200 {"ok": true}`). **Note:** Google Front End (GFE) reserves external `/healthz` on Cloud Run `.run.app` URLs (`404`); use `GET /` for external liveness checks |
| `GET /` | Browsers / curl / external liveness | Public minimal notice directing Buyers to GEM and Recipients to `/approve?id=...#token=...` (`200`) |
| `GET /approve` | Recipient Admin (`Org-2`) | Public static HTML (`static/approve.html`) served with strict `Content-Security-Policy` (`frame-ancestors 'none'`), `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`; reads `#token=` from URL fragment (never sent over HTTP), caches `(id, token)` in tab-scoped `sessionStorage` until decision completes, and fetches data via `X-Approval-Token` |
| `GET /seats`, `GET /api/client/seats?project={projectNumber}` | Recipient (`Org-2`) | Read-only client "Your seats" view. Public static HTML (`static/seats.html`) plus a per-IP rate-limited data route that requires a client Google sign-in token in `Authorization: Bearer`, checked for view access to that one project (its own setting `CLIENT_VIEW_REQUIRED_PERMISSION`, default `resourcemanager.projects.get`; no admin-email match); failed sign-ins count against the failed-auth limit; returns counts, pool names, and dates only, with no approval token, accept link, or allocation ID; one uniform `403` for every refusal. Refuses everyone when client sign-in is off or not configured. See [LICENSE_BROKER_CLIENT_SEATS.md](LICENSE_BROKER_CLIENT_SEATS.md) |
| `GET /api/allocations/{id}/approval` | Recipient Admin (`Org-2`) | Prechecks strict `allocation_id` pattern (blocking `%2F`/`%5C`/`..` traversal) and 32-hex `X-Approval-Token` header before touching storage; per-IP rate limited (`429`); constant-time HMAC verification against current or `BROKER_SIGNING_SECRET_PREVIOUS` + `approvalExpiresAt` check; returns ONLY that single allocation's safe summary including `poolDisplayName` and `approvalExpiresAt` (uniform `403` for bad format, missing, non-pending, expired, or wrong token) |
| `POST /api/allocations/{id}/decide` | Recipient Admin (`Org-2`) | Same strict `allocation_id` + 32-hex `approvalToken` precheck, expiry check, dual-secret verification, per-IP rate limit (`429`), and uniform `403`; atomically claims/clears `approvalNonce` & `approvalExpiresAt` and records `decidedAt` in a transaction before calling `:distributeLicenseConfig` outside the transaction |
| `POST /api/allocations/{id}/cancel` | Buyer Admin via GEM | Buyer OAuth + strict `allocation_id` check; atomically cancels a pending offer (`CANCELLED` if unallocated, `ACTIVE` if top-up), clears `approvalNonce`/`approvalExpiresAt`, and records `decidedAt` |
| `POST /api/telemetry/heartbeat` | Target Reaper (`Org-2`) | Per-IP rate limited (`429`); `X-Broker-Heartbeat-Signature` verified with per-project derived `heartbeatSecret` (current or previous signing secret); enforces timezone-aware ISO-8601 `reportedAt` freshness (`HEARTBEAT_MAX_AGE_SECONDS=900s`, max 300s future skew) and strict monotonicity (`reportedAt > lastHeartbeatAt`); enforces `allocation.projectNumber == payload.projectNumber` on `licenseConfig` match (`403` on mismatch); rejects forbidden PII keys recursively (`400`) |
| `GET /api/overview`, `POST /api/allocations`, `GET /api/allocations/{id}/handoff`, `POST /api/retractions/enqueue` | Buyer Admin via GEM | `Authorization: Bearer <Google OAuth token>` verified via `POST cloudbilling.googleapis.com/v1/billingAccounts/{BA-1}:testIamPermissions` requiring `REQUIRED_BILLING_PERMISSION` (default `billing.accounts.update`; fail-closed unless email/domain allowlist is set when overridden) + per-IP rate limit on failed auth attempts (`429`) + strict `ALLOWED_ORIGINS` CORS; records verified caller email on `stagedBy` / `enqueuedBy` |
| `POST /api/retractions/process-daily` | Cloud Scheduler **or** Buyer Admin | Google OIDC ID token (`google.oauth2.id_token.verify_oauth2_token`) verifying `email_verified is True`, `email == SCHEDULER_SERVICE_ACCOUNT`, and audience (`OIDC_AUDIENCE` or `https://{Host}`), **or** Buyer OAuth verification above (rejected JWTs never fall through to Cloud Billing API) |
| `OPTIONS /api/*` | Browser preflight | Strict `ALLOWED_ORIGINS` exact-match check (`204` if allowed, `403` otherwise) |

### Key Security Invariants
1. **Buyer OAuth Verification, Fail-Closed Override & No Secret/Token Logging:** Buyer tokens are checked against `cloudbilling.googleapis.com/v1/billingAccounts/{BILLING_ACCOUNT_ID}:testIamPermissions` (passing `X-Goog-User-Project: <QUOTA_PROJECT_NUMBER>`) for `REQUIRED_BILLING_PERMISSION` (strict default `["billing.accounts.update"]`, granted to `roles/billing.admin`). **Fail-closed rule:** startup raises `ValueError` if `REQUIRED_BILLING_PERMISSION != "billing.accounts.update"` unless `ALLOWED_BUYER_EMAILS` or `ALLOWED_BUYER_DOMAINS` is non-empty. Only verified `"ok"` tokens are cached in memory for 60 seconds keyed by `sha256(token)` (invalid floods cannot evict valid buyers); raw tokens are never logged or persisted. Approval links place the token in the URL **fragment** (`/approve?id=<id>#token=<token>`) rather than the query string because browsers never send `#fragment` over HTTP—preventing token leakage into Cloud Run GFE `httpRequest.requestUrl` access logs, proxies, and server logs. Request access logs also strip query strings, and unhandled errors return generic `500 {"error": "Internal server error."}` (no raw SDK errors).
2. **Strict CORS, Input Validation & HTTP Bounds:** If an `Origin` header is present, it must match an entry in `ALLOWED_ORIGINS` (exact match, trailing slash stripped) OR match the Broker's own host (lowercased `https://{Host}`, or `http://{Host}` on `localhost`/`127.0.0.1`) for same-origin `/approve` requests. Disallowed origins receive `403` with no `Access-Control-Allow-Origin` header. Raw URL path segments reject `%2F`/`%5C`/`..` before `unquote` and enforce `^[A-Za-z0-9][A-Za-z0-9._-]{0,127}__\d{1,20}__(global|us|eu)$` on `allocationId`. The HTTP handler enforces a 15s socket timeout, rejects chunked transfer encoding (`400`), drains oversized bodies cleanly to return `413` + `Connection: close`, and caps string/seat lengths (`recipientName` 200, `recipientAdminEmail` 254, `reason` 500, `seatCount` 1,000,000).
3. **Explicit Broker Trust & Re-Auth in GEM (`urlSecurity.ts`):** Because `mayReceiveGoogleCredentials` intentionally restricts automatic credential attachment to `*.googleapis.com`, GEM validates the user-entered Broker URL via `buildValidatedUrl()` (HTTPS-only, no embedded credentials) and requires an explicit user **Connect** confirmation displaying the exact target hostname before sending the OAuth bearer token. On `HTTP 401` (or missing token), `licenseBroker.ts` triggers GEM's `notifyAuthExpired()` re-auth prompt.
4. **Zero-PII Telemetry Boundary:** `/api/telemetry/heartbeat` recursively rejects payloads containing any key in `{"userPrincipal", "userLicenses", "emails", "users", "email", "userId", "userEmail", "principal"}` (case-insensitive) with HTTP `400`.
5. **Cloud Build IAM Separation:** GEM's optional Setup & Export Cloud Build flow only builds/updates the Broker container image on a pre-provisioned SA after preflight permission checks in the host project. It never grants `roles/billing.admin` to Cloud Build or creates billing-account bindings.

---

## 5. Environment Variable Contract

### Buyer Broker Cloud Run Service (`broker_server.py`)
| Variable | Required (Prod) | Default | Notes |
| :--- | :--- | :--- | :--- |
| `PORT` | No | `8080` | Cloud Run HTTP port |
| `BILLING_ACCOUNT_ID` | **Yes** | — | Single Buyer `BA-1` ID (e.g. `012345-6789AB-CDEF01`) |
| `QUOTA_PROJECT_NUMBER` | **Yes** | — | Host project number (`data.google_project.host.number` in TF) |
| `BROKER_SIGNING_SECRET` | **Yes** | — | Master HMAC secret from Secret Manager (`ge-broker-signing-secret`) |
| `BROKER_SIGNING_SECRET_PREVIOUS` | No | `""` | Optional previous signing secret (mounted from `ge-broker-signing-secret-previous` when `enable_previous_signing_secret = true`) for zero-downtime key rotation |
| `APPROVAL_LINK_TTL_DAYS` | No | `"7"` | Expiry window (`1..90` days) for pending Recipient approval links |
| `HEARTBEAT_MAX_AGE_SECONDS` | No | `"900"` | Max age (`>= 60` seconds) for `reportedAt` timestamp replay protection on Reaper heartbeats |
| `SENDER_DISPLAY_NAME` | No | `""` | Name shown to clients as who their seats are from on `/seats` (max 100 characters; empty shows `Your partner`). Use an organization or team name, not an email or billing account ID |
| `CLIENT_VIEW_REQUIRED_PERMISSION` | No | `"resourcemanager.projects.get"` | IAM permission a signed-in person needs on the client project to view `/seats`. Separate from `RECIPIENT_REQUIRED_PERMISSION` (who may accept) |
| `RATE_LIMIT_PUBLIC_PER_MINUTE` | No | `"30"` | Per-instance client-IP sliding-window limit on `/approval`, `/decide`, `/api/client/seats`, `/api/telemetry/heartbeat` (`429` + `Retry-After`) |
| `RATE_LIMIT_AUTH_FAILURES_PER_MINUTE` | No | `"20"` | Per-instance client-IP sliding-window limit on failed Buyer/Scheduler auth attempts (`429` + `Retry-After`) |
| `ALLOWED_ORIGINS` | **Yes** | `""` | Comma-separated exact HTTPS origins (e.g. `https://gem.example.com`) |
| `FIRESTORE_DATABASE` | **Yes** | `""` | Named Firestore DB (`ge-license-broker` in TF). Empty falls back to SQLite for local/CI tests |
| `FIRESTORE_PROJECT_ID` | No | `GOOGLE_CLOUD_PROJECT` | GCP project hosting the named Firestore DB (`var.host_project_id` in TF) |
| `SCHEDULER_SERVICE_ACCOUNT` | **Yes** | `""` | Scheduler SA email allowed to invoke `/api/retractions/process-daily` via OIDC |
| `OIDC_AUDIENCE` | No | `""` | Optional explicit OIDC audience override (defaults to `https://{Host}`; never trusts spoofable `X-Forwarded-Host`) |
| `REQUIRED_BILLING_PERMISSION` | No | `"billing.accounts.update"` | Optional `:testIamPermissions` permission checked on `BA-1` (strict default `billing.accounts.update`; **fail-closed:** Broker refuses startup if overridden without `ALLOWED_BUYER_EMAILS` or `ALLOWED_BUYER_DOMAINS`) |
| `ALLOWED_BUYER_EMAILS` | No | `""` | Optional comma-separated allowed Buyer emails |
| `ALLOWED_BUYER_DOMAINS` | No | `""` | Optional comma-separated allowed Buyer Workspace domains |
| `DEMO_MODE` | No | `"false"` | Strictly opt-in (`"true"` simulates Standard + Plus pools, derives distributions from the repository, persists demo PST metadata in `demo_pools` in the same Firestore/SQLite DB, and sets `demoMode: true`) |
| `DEMO_POOL_SEATS` | No | `"100"` | Seats per simulated pool when `DEMO_MODE=true` |
| `BROKER_DB_PATH` | No | `"/tmp/ge_license_broker.db"` | SQLite path used only when `FIRESTORE_DATABASE` is unset |

### Target Project Reaper Cloud Run Job (`reaper.py`)
| Variable | Required | Default | Notes |
| :--- | :--- | :--- | :--- |
| `TARGET_PROJECT_NUMBER` | **Yes** | — | Numeric target project number in `Org-2` |
| `GE_LOCATION` | No | `"global"` | `global`, `us`, or `eu` |
| `LICENSE_CONFIG_NAME` | No | `""` | Full `projects/{num}/locations/{loc}/licenseConfigs/{id}` to scope reaping & multi-pool heartbeats |
| `BROKER_URL` | No | `""` | Buyer Broker base HTTPS URL; omit to disable outbound heartbeats |
| `WEBHOOK_HMAC_SECRET` | No | `""` | Per-project derived `heartbeatSecret` (`whsec_...`) from Secret Manager `ge-broker-heartbeat-hmac` |
| `IDLE_DAYS_THRESHOLD` | No | `"30"` | Inactivity window before unassigning seats |
| `OFFBOARD_ALL` | No | `"false"` | Set `"true"` to unassign all seats during project offboarding |
| `DEMO_MODE` | No | `"false"` | Opt-in simulated UserStore double for preview testing |

---

## 6. Storage Schema (Named Firestore DB & SQLite Parity)

Named Firestore database: `FIRESTORE_DATABASE` (default `ge-license-broker`, `FIRESTORE_NATIVE` mode). Two flat collections with identical logical fields in SQLite (`storage.py`):

### Collection `allocations`
Document ID: `{balcId}__{projectNumber}__{location}` (URL-safe, enforces uniqueness per `(balcName, projectNumber, location)`).

| Field | Type | Notes |
| :--- | :--- | :--- |
| `id` | `string` | Same as document ID (`{balcId}__{projectNumber}__{location}`) |
| `balcName` | `string` | `billingAccounts/{ba}/billingAccountLicenseConfigs/{balcId}` |
| `balcId` | `string` | Pool UUID extracted from `balcName` |
| `recipientName` | `string` | Display name of recipient org/BU |
| `projectNumber` | `string` | Target numeric GCP project number (`^\d{1,20}$`) |
| `location` | `string` | `global` \| `us` \| `eu` |
| `recipientAdminEmail` | `string` | Recipient approver email (governance metadata) |
| `licenseConfigName` | `string` | Target `LicenseConfig` resource name once distributed, else `""` |
| `allocatedSeats` | `int` | Current seats distributed to target project |
| `pendingSeats` | `int` | Staged seats awaiting Recipient approval (`0` when none pending) |
| `approvalNonce` | `string` | Random 16-hex nonce for current staged request; cleared to `""` on decide/cancel |
| `approvalExpiresAt` | `string` | UTC ISO-8601 expiry (`now + APPROVAL_LINK_TTL_DAYS`) or `""` when not pending |
| `stagedBy` | `string` | Verified Buyer email that last staged seats (when available), else `""` |
| `decidedAt` | `string` | UTC ISO-8601 timestamp when Recipient decided or Buyer cancelled, else `""` |
| `assignedSeats` | `int` | Last reported assigned seat count from Reaper heartbeat (`null` in `/api/overview` when `lastHeartbeatAt == ""`) |
| `active30dSeats` | `int` | Last reported active-in-30d count from Reaper heartbeat (`null` in `/api/overview` when `lastHeartbeatAt == ""`) |
| `lastHeartbeatAt` | `string` | UTC ISO-8601 timestamp (`...Z`) or `""` |
| `status` | `string` | `PENDING_APPROVAL` \| `ACTIVE` \| `REJECTED` \| `CANCELLED` \| `WITHDRAWN` |
| `createdAt` | `string` | UTC ISO-8601 timestamp (`...Z`) |

### Collection `retraction_queue`
Document ID: `ret_{uuid4().hex[:12]}`.

| Field | Type | Notes |
| :--- | :--- | :--- |
| `id` | `string` | Same as document ID (`ret_...`) |
| `balcName` | `string` | Pool resource name (PST 1/day limit is tracked independently per `balcName`) |
| `allocationId` | `string` | Foreign key to `allocations/{id}` |
| `seatsToRetract` | `int` | Seats requested for partial/full retraction |
| `fullRetract` | `bool` | Whether to withdraw all seats on the child `LicenseConfig` |
| `reason` | `string` | Short operational note |
| `enqueuedBy` | `string` | Verified Buyer email that enqueued the return (when available), else `""` |
| `status` | `string` | `QUEUED` \| `QUEUED_NEXT_PST_DAY` \| `IN_PROGRESS` \| `COMPLETED` \| `FAILED` |
| `detail` | `string` | Latest execution/deferral/error summary |
| `createdAt` | `string` | UTC ISO-8601 timestamp (`...Z`) |
| `claimedAt` | `string` | UTC ISO-8601 timestamp when atomically claimed `IN_PROGRESS` (10m stale-claim recovery) |
| `executedAt` | `string` | UTC ISO-8601 timestamp (`...Z`) or `""` |

### Transactional Rules
* `stage_allocation` (top-up safe): When staging additional seats on an existing allocation (`ACTIVE`), updates ONLY `pendingSeats`, `recipientAdminEmail`, `approvalNonce`, `approvalExpiresAt`, and `stagedBy`, preserving `allocatedSeats`, `licenseConfigName`, `status`, and heartbeat counts.
* `decide_allocation` (no external RPC inside Firestore transaction):
  1. **Transaction 1 (claim):** Atomically verifies `pendingSeats > 0`, `approvalNonce != ""`, non-expired `approvalExpiresAt`, and constant-time HMAC (against current or `BROKER_SIGNING_SECRET_PREVIOUS`), then claims/clears `pendingSeats = 0`, `approvalNonce = ""`, `approvalExpiresAt = ""`, and records `decidedAt` (on `REJECT`, keeps `status = "ACTIVE"` if `allocatedSeats > 0`, else sets `"REJECTED"`).
  2. **External RPC (approve only, outside transaction):** Invokes `:distributeLicenseConfig` once so Firestore transaction retries can never double-distribute seats.
  3. **Finalize / Rollback:** Persists `allocatedSeats`, `licenseConfigName`, and `status = "ACTIVE"`. If `:distributeLicenseConfig` fails, restores `pendingSeats`, `approvalNonce`, and `approvalExpiresAt` and returns the upstream error (`502`/`400`).
* `enqueue_retraction`: Executes atomically via `enqueue_retraction_tx` (capacity check counting `QUEUED`, `QUEUED_NEXT_PST_DAY`, and `IN_PROGRESS` rows + insert in one transaction).
* `drain_retraction_queue`: Atomically transitions pending (`QUEUED`, `QUEUED_NEXT_PST_DAY`, or stale `IN_PROGRESS` > 10m) items to `IN_PROGRESS` via `claim_retractions` before calling `:retractLicenseConfig`, preventing concurrent drains from double-retracting or overwriting each other. Tracks `pst_slot_exhausted` **independently per `balcName`**, coalesces same-allocation items into one `:retractLicenseConfig` call, commits each completed allocation atomically via `commit_retraction_execution`, marks failing allocations `FAILED` without aborting other pools, and defers remaining allocations on an exhausted pool to `QUEUED_NEXT_PST_DAY`.
* **Practice Mode (`DEMO_MODE=true`) persistence:** `DemoDiscoveryEngineClient` derives live `distributions` and `LicenseConfig` views directly from `allocations` in the configured `BrokerRepository` and stores simulated PST retraction timestamps in a `demo_pools` collection/table in the same Named Firestore DB (or SQLite), surviving Cloud Run cold starts and restarts without ephemeral `/tmp` state.

---

## 7. Locked JSON REST API Contract (camelCase)

All error responses return `{"error": "<message>"}` with canonical status codes (`400`, `401`, `403`, `404`, `502`).

### `GET /healthz` (`200`)
```json
{ "ok": true }
```

### `GET /api/overview` (Buyer OAuth, `200`)
Never includes `approvalToken`, `approvalNonce`, or `heartbeatSecret`. When an allocation has never received a Reaper heartbeat (`lastHeartbeatAt === ""`), `assignedSeats`, `active30dSeats`, and `reclaimableSeats` are returned as `null` (and excluded from `active30dAcrossTargets` / `reclaimableAcrossTargets` so unreported seats are never falsely displayed as unused).
```json
{
  "demoMode": false,
  "billingAccountId": "012345-6789AB-CDEF01",
  "pools": [
    {
      "billingAccountId": "012345-6789AB-CDEF01",
      "balcName": "billingAccounts/012345-6789AB-CDEF01/billingAccountLicenseConfigs/<balcId>",
      "balcId": "<balcId>",
      "displayName": "Gemini Enterprise Standard",
      "totalSeats": 100,
      "distributedSeats": 40,
      "availableSeats": 60,
      "active30dAcrossTargets": 28,
      "reclaimableAcrossTargets": 10,
      "currentPstDate": "2026-12-14",
      "retractionSlotAvailableToday": true,
      "retractionOverrideActive": false
    }
  ],
  "allocations": [
    {
      "id": "<balcId>__123456789012__global",
      "balcName": "billingAccounts/.../billingAccountLicenseConfigs/<balcId>",
      "balcId": "<balcId>",
      "recipientName": "Org-2 Subsidiary",
      "projectNumber": "123456789012",
      "location": "global",
      "recipientAdminEmail": "admin@org2.example",
      "licenseConfigName": "projects/123456789012/locations/global/licenseConfigs/<lcId>",
      "allocatedSeats": 40,
      "pendingSeats": 0,
      "assignedSeats": 30,
      "active30dSeats": 28,
      "reclaimableSeats": 10,
      "lastHeartbeatAt": "2026-12-14T07:00:00Z",
      "status": "ACTIVE",
      "createdAt": "2026-12-01T18:00:00Z"
    }
  ],
  "retractionQueue": [
    {
      "id": "ret_a1b2c3d4e5f6",
      "balcName": "billingAccounts/.../billingAccountLicenseConfigs/<balcId>",
      "allocationId": "<balcId>__123456789012__global",
      "recipientName": "Org-2 Subsidiary",
      "projectNumber": "123456789012",
      "location": "global",
      "seatsToRetract": 10,
      "fullRetract": false,
      "reason": "Reclaim unassigned seats",
      "status": "QUEUED",
      "detail": "Awaiting daily PST drain",
      "createdAt": "2026-12-14T10:00:00Z",
      "executedAt": ""
    }
  ]
}
```

### `POST /api/allocations` (Buyer OAuth, `201`)
* **Request:** `{"balcName": "...", "recipientName": "...", "projectNumber": "123456789012", "location": "global", "seatCount": 25, "recipientAdminEmail": ""}` (`balcName` may be omitted only if `BA-1` has exactly 1 pool; `recipientAdminEmail` is optional).
* **Response (`201`):**
```json
{
  "allocationId": "<balcId>__123456789012__global",
  "balcName": "...",
  "status": "PENDING_APPROVAL",
  "pendingSeats": 25,
  "approvalToken": "<32-hex>",
  "approvalPath": "/approve?id=<allocationId>#token=<32-hex>",
  "approvalUrl": "https://<broker-host>/approve?id=<allocationId>#token=<32-hex>",
  "approvalExpiresAt": "2026-12-23T01:00:00Z",
  "heartbeatSecret": "whsec_<32-hex>"
}
```

### `POST /api/allocations/{id}/cancel` (Buyer OAuth, `200`)
* **Request:** `{}`
* **Response (`200`):** `{"allocationId": "...", "status": "CANCELLED" | "ACTIVE", "cancelledSeats": 25}` (`"ACTIVE"` when cancelling a top-up on an already-allocated client; `400` if no pending offer; `404` if not found).

### `GET /api/allocations/{id}/handoff` (Buyer OAuth, `200`)
Returns on-demand handoff values for GEM without persisting secrets in `localStorage` (`approvalToken`/`approvalPath`/`approvalUrl`/`approvalExpiresAt` are `""` when `pendingSeats === 0`):
```json
{
  "allocationId": "<allocationId>",
  "balcName": "...",
  "projectNumber": "123456789012",
  "location": "global",
  "recipientName": "Org-2 Subsidiary",
  "licenseConfigName": "...",
  "status": "PENDING_APPROVAL",
  "pendingSeats": 25,
  "approvalToken": "<32-hex-or-empty>",
  "approvalPath": "/approve?id=...#token=...",
  "approvalUrl": "https://<broker-host>/approve?id=...#token=...",
  "approvalExpiresAt": "2026-12-23T01:00:00Z",
  "heartbeatSecret": "whsec_<32-hex>"
}
```

### `GET /api/allocations/{id}/approval` (Scoped HMAC via `X-Approval-Token` header, `200`)
* **Header:** `X-Approval-Token: <32-hex>` (`static/approve.html` reads `#token=` from `window.location.hash`, caches it in tab-scoped `sessionStorage` for reload resilience, and sends it only via header).
```json
{
  "allocationId": "<allocationId>",
  "balcName": "...",
  "poolDisplayName": "Gemini Enterprise Standard",
  "recipientName": "Org-2 Subsidiary",
  "projectNumber": "123456789012",
  "location": "global",
  "recipientAdminEmail": "admin@org2.example",
  "allocatedSeats": 0,
  "pendingSeats": 25,
  "approvalExpiresAt": "2026-12-23T01:00:00Z",
  "status": "PENDING_APPROVAL",
  "demoMode": false
}
```

### `POST /api/allocations/{id}/decide` (Scoped HMAC, `200`)
* **Request:** `{"approvalToken": "<32-hex>", "decision": "APPROVE" | "REJECT"}`
* **Response (`200`):** `{"allocationId": "...", "status": "ACTIVE" | "REJECTED", "licenseConfig": {...}}` (`licenseConfig` present on approve; rejecting a top-up preserves `"ACTIVE"` when `allocatedSeats > 0`).

### `POST /api/telemetry/heartbeat` (Derived per-project HMAC, `200`)
* **Header:** `X-Broker-Heartbeat-Signature: <hex-hmac-sha256>`
* **Request:** `{"projectNumber": "123456789012", "location": "global", "licenseConfig": "...", "assignedSeats": 18, "active30dSeats": 16, "reapedIdleSeats": 2, "reportedAt": "2026-12-14T07:00:00Z"}`
* **Matching & Isolation:** Matches by `licenseConfig` when non-empty and **must verify `allocation.projectNumber == payload.projectNumber`** (`403` on mismatch, preventing cross-project telemetry spoofing); falls back to `(projectNumber, location)` if unambiguous (`400` if multiple pools share `(projectNumber, location)` and `licenseConfig` is omitted).
* **Response (`200`):** `{"accepted": true, "allocationId": "<allocationId>", "reclaimableSeats": 7}`

### `POST /api/retractions/enqueue` (Buyer OAuth, `201`)
* **Request:** `{"allocationId": "...", "seatsToRetract": 10, "fullRetract": false, "reason": "Reclaim unassigned seats"}`
* **Response (`201`):** `{"queueId": "ret_...", "allocationId": "...", "balcName": "...", "status": "QUEUED", "seatsToRetract": 10}`

### `POST /api/retractions/process-daily` (OIDC Scheduler or Buyer OAuth, `200`)
* **Request:** `{}` or `{"balcName": "..."}`
* **Response (`200`):** `{"executed": [...], "deferred": [...], "failed": [...]}` where each executed item includes `balcName`, `allocationId`, `recipientName`, `retractedSeats`, `remainingSeats`, `licenseConfigState`, `coalescedIds`, each deferred item includes `balcName`, `allocationId`, `recipientName`, `coalescedIds`, and each failed item includes `balcName`, `allocationId`, `recipientName`, `error`, `coalescedIds` (failing allocations are marked `FAILED` without aborting healthy pools in the same drain).

---

## 8. GEM Frontend Integration

* **7th Licenses Tab (`license_broker` / `License Broker`):** Heading **Share Licenses Across Projects**; wired in `pages/LicensePage.tsx` (hiding the User Assignments `PageHeader` Refresh button on this tab), `hooks/useLicenseManagement.ts`, `components/Sidebar.tsx`, `components/Breadcrumbs.tsx`, and `components/CommandPaletteModal.tsx`.
* **Two Sub-Views (`SegmentedControl`):**
  1. **Manage Seats (default):** Shared billing-account selector, validated **Broker Service URL** with 1-click **Find in Project** Cloud Run discovery (`us-central1`, `us-east1`, `europe-west1`, `asia-east1`; never auto-connects) and explicit **Security check** trust confirmation before **Connect** (collapses to a 1-line connected status bar once connected), persistent amber **Practice Mode (Demo Data)** banner whenever `overview.demoMode === true`, multi-pool filter + 5 plain-English KPI cards, **Send Seats to a Team or Client** form (optional admin email) + **Ready to Send** handoff banner (**Copy Link**, **Copy Invite Email** with `#token=` fragment URL and `approvalExpiresAt` date, **Optional: Auto-Cleanup Kit**), **Teams & Clients Using Your Seats** table (renders `Not reported` when no usage report has arrived; **Share Link** on active pending rows vs **Link expired** + **Create New Link** on expired pending rows vs **Cleanup Kit** on active rows; **Cancel offer** behind `CANCEL` modal confirmation; **Return Seats...** / **Take Back (N)** with editable quantity input), **Scheduled Seat Returns** (hidden until non-empty; `RETURN` / `PROCESS` modal confirmations; auto-refreshes on tab focus while offers are pending), and plain-English HTTP `429` rate-limit feedback.
  2. **Setup & Downloads:** Progressive disclosure with essential fields upfront and collapsible **Advanced Settings** drawers (auto-opening if a hidden field fails validation): (a) **Step 1: Set Up Your Broker (One-Time)** Terraform `.zip` bundle exporter + optional preflight-checked **Update Broker Image via Cloud Build** drawer (never granting `roles/billing.admin`), and (b) **Step 2: Optional Auto-Cleanup Kit for a Client** Terraform + stdlib Reaper `.zip` bundle exporter.
* **PST-Slot Conflict Warning (`AllocationsTab.tsx`):** Reads the per-billing-account Broker URL mapping from `localStorage` and displays a **Managed by License Broker** warning banner with a **Go to License Broker** shortcut whenever a Broker is configured for the active billing account.

---

## 9. Deployment Options (Sandbox / DRS vs. Terraform) & CI Gates

### Sandbox / DRS-Restricted Deployment vs. `buyer_broker/` Terraform
* **Terraform module (`broker/terraform/buyer_broker/`):** Supports `var.max_instances` (default `5`), Cloud Scheduler `retry_config`, `var.invoker_iam_disabled` (`bool`, default `false`, `hashicorp/google >= 6.38.0`) for Domain Restricted Sharing orgs (gating `public_invoker` off via `allow_unauthenticated && !invoker_iam_disabled`), Firestore PITR + delete protection + weekly backup schedule (`2419200s`), Cloud Monitoring alert policies for Scheduler execution errors (`logging.googleapis.com/log_entry_count`) and Cloud Run `5xx` responses, optional secondary Secret Manager secret (`ge-broker-signing-secret-previous`) for zero-downtime key rotation, and all rate-limit/TTL/replay env vars. `.github/dependabot.yml` tracks weekly `pip` (`/broker`) and `docker` (`/broker`, `/`) updates.
* **Sandbox / DRS-restricted test deployment (`your-broker-host-project`, `us-central1`):** In test environments that enforce Domain Restricted Sharing (`--no-invoker-iam-check` instead of `allUsers`) and restrict `roles/billing.admin` on `BA-1`, the Broker can be provisioned via `gcloud` with `DEMO_MODE=true`, `REQUIRED_BILLING_PERMISSION=billing.resourceAssociations.create`, `ALLOWED_BUYER_EMAILS=admin@example.com`, and no `roles/billing.admin` binding on the Broker SA.

### Unified CI & Verification Gates (`.github/workflows/ci.yml`)
1. **`verify` (existing):** `npm run lint`, `npm run typecheck`, `npm run test:run`, `npm run build` *(last verified via Cloud Build on Fix Batch 1: `122/122` files / `1558 passed`; Hardening Batch 2's 7 frontend files are pending GitHub Actions CI)*.
2. **`codegen-import` (existing):** Preserved unchanged.
3. **`broker-python` (new):** Python 3.12, installs `broker/requirements.txt`, runs `python3 -m unittest discover -s broker -p 'test_*.py' -v` *(verified locally on Hardening Batch 2: `23/23` tests PASS, 0 warnings)*.
4. **`broker-terraform` (new):** `terraform fmt -check -recursive`, `terraform init -backend=false`, and `terraform validate` on both `broker/terraform/buyer_broker/` and `broker/terraform/target_project/` *(last verified via Cloud Build on Fix Batch 1; Hardening Batch 2's Terraform durability/alert/env-var additions are pending GitHub Actions CI)*.

---

## 10. Not Yet Verified & Remaining Production Hardening

Hardening Batch 2 implemented in-process per-IP rate limiting (`429`), heartbeat `reportedAt` freshness & monotonicity replay protection, 7-day approval link expiry (`approvalExpiresAt`), zero-downtime dual-secret rotation (`BROKER_SIGNING_SECRET_PREVIOUS`), Buyer pending-offer cancellation (`POST /api/allocations/{id}/cancel`), actor audit fields (`stagedBy`, `enqueuedBy`, `decidedAt`), atomic `IN_PROGRESS` drain claiming + transactional enqueue, Firestore PITR/delete-protection/weekly backups, Cloud Monitoring alerts, and Dependabot.

The following items remain **explicitly not yet verified or implemented** and must be completed before customer rollout with real prepaid licenses:

* **Hardening Batch 2 TypeScript & Terraform CI:** The 7 frontend files and `buyer_broker/` Terraform additions from Hardening Batch 2 have passed static code review and Python `unittest` (`23/23`), but `tsc`/`vitest`/`vite build` and `terraform fmt -check`/`init`/`validate` have **not yet been executed** on them (will run in GitHub Actions once pushed).
* **Real Discovery Engine API calls:** All live tests so far ran under `DEMO_MODE=true`. None of the 5 real Discovery Engine endpoints (`list_pool_configs`, `distribute_seats`, `retract_seats`, `list_user_licenses`, `batch_update_user_licenses`), `fullRetract`, or real PST rate-limit error text have been executed against a live prepaid `BillingAccountLicenseConfig`.
* **Client-side Reaper in a real second org (`Org-2`):** `broker/terraform/target_project/` and `reaper.py` have never been applied or run against a real `Org-2` `UserStore` with assigned users or cross-org Artifact Registry mirroring.
* **Terraform `plan` / `apply` & live v4/v5 redeploy:** `terraform plan`/`apply` has not yet been executed against a real GCP project, and Fix Batch 1 + Hardening Batch 2 have not yet been redeployed or re-probed live.
* **Edge rate limiting (Cloud Armor / LB) & production WSGI server:** The built-in `IpRateLimiter` is per-instance (in memory); publicly reachable `--no-invoker-iam-check` deployments still need edge rate limiting (Cloud Armor or an HTTPS LB + IAP) and migration from stdlib `ThreadingHTTPServer` to `gunicorn` before broad public exposure.
* **Out-of-band Console reconciliation & base-image digest pinning:** Direct seat changes made in GEM's `Allocations (Billing)` tab or Cloud Console are not yet auto-reconciled back into Firestore allocation rows; Docker base image tags (`python:3.12-slim`, `node:22-alpine`, `nginx:alpine`) are not yet pinned by multi-arch digest.

---

## 11. Client Google Sign-In on `/approve`

The Recipient routes (`GET /api/allocations/{id}/approval` and `POST /api/allocations/{id}/decide`) now require, in addition to the scoped approval link, a Google sign-in from the `recipientAdminEmail` the Buyer entered, on an account that holds `RECIPIENT_REQUIRED_PERMISSION` on the target project. `recipientAdminEmail` is therefore mandatory, and allocations gain a `decidedBy` field (Google-verified email) next to `decidedAt`. This is on by default (`REQUIRE_RECIPIENT_SIGNIN=true`) and supersedes the "Recipients only see a single approval link" statements above. Full details, settings, setup steps, and what is not yet verified: [LICENSE_BROKER_CLIENT_SIGNIN.md](LICENSE_BROKER_CLIENT_SIGNIN.md).
