# Gemini Enterprise License Broker (`broker/`)

Self-hosted Cloud Run Python backend and Org-2 idle-seat Reaper for cross-project and cross-billing-account Gemini Enterprise seat governance, integrated with **Gemini Enterprise Manager (GEM)**.

See [docs/LICENSE_BROKER_DESIGN.md](../docs/LICENSE_BROKER_DESIGN.md) for the full architecture, security invariants, storage schema, and REST API contract.

**Client Google sign-in:** the `/approve` page requires the client to sign in with Google as the admin email the sender entered, on an account that is an administrator of the target project. This is on by default and needs a one-time OAuth client ID set up by hand. See [docs/LICENSE_BROKER_CLIENT_SIGNIN.md](../docs/LICENSE_BROKER_CLIENT_SIGNIN.md). For the local demo below, add `export REQUIRE_RECIPIENT_SIGNIN="false"` to use the secret link alone.

## Components

| File | Purpose | Dependencies |
| :--- | :--- | :--- |
| `broker_server.py` | Cloud Run HTTP service (`ThreadingHTTPServer`) + multi-pool `BrokerStore` state machine | `storage.py`, `auth.py`, `discovery_engine_client.py` |
| `storage.py` | `BrokerRepository` protocol with `FirestoreRepository` (Named Firestore DB in prod) and `SqliteRepository` (local/CI tests) | Lazy `google-cloud-firestore` (prod only) |
| `auth.py` | Buyer OAuth `:testIamPermissions` verifier (60s SHA-256 cache), strict `ALLOWED_ORIGINS` CORS, Scheduler OIDC verifier, derived per-project HMACs, recursive PII guard | Lazy `google-auth` + `requests` (OIDC prod only) |
| `discovery_engine_client.py` | Discovery Engine licensing REST client (metadata server + `gcloud` ADC fallback) | **100% Python stdlib** |
| `reaper.py` | Org-2 daily idle-seat unassigner + optional zero-PII HMAC heartbeat | **100% Python stdlib** |
| `demo_mode.py` | Strictly opt-in (`DEMO_MODE=true`) multi-pool (Standard + Plus) doubles | Python stdlib |
| `static/approve.html` | Minimal standalone Recipient-only `/approve` page (zero Buyer UI) | Static HTML/JS |
| `static/seats.html` | Read-only client "Your seats" page at `/seats` (see [docs/LICENSE_BROKER_CLIENT_SEATS.md](../docs/LICENSE_BROKER_CLIENT_SEATS.md)); signed in with Google; shown only to accounts with access to that client's project | Static HTML/JS |
| `test_broker.py` | Comprehensive stdlib `unittest` suite | Python stdlib |
| `test_client_seats.py` | Tests for the client "Your seats" view (isolation, identical refusals, read-only, rate limit) | Python stdlib |

## Live API Verification Status

> **Note:** All end-to-end live verifications in sandbox Cloud Run environments so far have run under `DEMO_MODE=true` because the sandbox test billing account does not hold a prepaid Gemini Enterprise subscription. The live Discovery Engine client methods (`list_pool_configs`, `distribute_seats`, `retract_seats`, `list_user_licenses`, `batch_update_user_licenses`, `poll_operation`) and Org-2 `reaper.py` are aligned with GEM's production `services/api/licenses.ts` payloads and covered by mocked unit tests, but **have not yet been executed against a live prepaid `BillingAccountLicenseConfig` pool or live `UserStore`**. Validate against a real prepaid subscription in a staging billing account before customer rollout.

## Running Tests Locally

No `pip install` is required to run the full unit & integration test suite:

```bash
python3 -m unittest discover -s broker -p 'test_*.py' -v
```

## Running Locally (SQLite + `DEMO_MODE=true`)

```bash
export BILLING_ACCOUNT_ID="012345-6789AB-CDEF01"
export QUOTA_PROJECT_NUMBER="100000000001"
export BROKER_SIGNING_SECRET="$(python3 -c 'import secrets; print(secrets.token_hex(32))')"
export ALLOWED_ORIGINS="http://localhost:5173"
export DEMO_MODE="true"
python3 broker/broker_server.py
```

When `FIRESTORE_DATABASE` is unset, the Broker automatically uses SQLite at `BROKER_DB_PATH` (`/tmp/ge_license_broker.db`). For production Cloud Run deployments, provision the named Firestore database, Secret Manager secret, SAs, and Cloud Scheduler via `broker/terraform/buyer_broker/`.

## Security Operations (Rate Limiting & Secret Rotation)

### In-Process Rate Limiting (Per-Instance Caveat)

The Broker enforces two in-process sliding-window limits per client IP (using the rightmost entry of `X-Forwarded-For` appended by Cloud Run's Google Front End, so prepended spoofed headers cannot bypass the limit):
- `RATE_LIMIT_PUBLIC_PER_MINUTE` (default `30`): limits unauthenticated calls to `/api/allocations/{id}/approval`, `/api/allocations/{id}/decide`, and `/api/telemetry/heartbeat`.
- `RATE_LIMIT_AUTH_FAILURES_PER_MINUTE` (default `20`): limits failed Buyer/Scheduler auth attempts without ever penalizing valid Buyers.

> **Important:** These limits are **per Cloud Run container instance** and reset on scale-to-zero. For production fleet-wide DDoS or brute-force protection across multiple instances, place **Cloud Armor** on an external HTTPS Load Balancer in front of Cloud Run.

### Zero-Downtime Signing Secret Rotation (`BROKER_SIGNING_SECRET`)

1. Copy the current value of `ge-broker-signing-secret` into the optional `BROKER_SIGNING_SECRET_PREVIOUS` secret/env var and deploy.
2. Add a new random 32-byte hex version to `BROKER_SIGNING_SECRET` (`ge-broker-signing-secret`) and roll a new Cloud Run revision.
   - New approval links and newly exported Org-2 heartbeat keys are signed with the **current** secret.
   - Existing pending approval links (up to `APPROVAL_LINK_TTL_DAYS`, default 7 days) and existing Org-2 Reapers keep verifying against `BROKER_SIGNING_SECRET_PREVIOUS`.
3. Update each Org-2 project's `ge-broker-heartbeat-hmac` secret with the new derived `heartbeatSecret` (via GEM's Handoff / Auto-Cleanup Kit) and wait for any pending approval links to finish or expire.
4. Clear `BROKER_SIGNING_SECRET_PREVIOUS` and redeploy to complete rotation.

### Replay Protection & Approval Link Expiry

- **Approval Link Expiry:** Controlled by `APPROVAL_LINK_TTL_DAYS` (default `7`, range `1..90`). Expired links return the same uniform `403` as invalid/used links.
- **Usage-Report Replay Protection:** `POST /api/telemetry/heartbeat` requires a timezone-aware ISO-8601 `reportedAt` timestamp within `HEARTBEAT_MAX_AGE_SECONDS` (default `900` seconds) and strictly newer than the allocation's last accepted `lastHeartbeatAt`.

## Building the Container Image

```bash
docker build -t ge-license-broker:latest ./broker
```

The default container command runs `broker_server.py`. Target-project (`Org-2`) deployments override the command to `["python3", "reaper.py"]` (or build a minimal stdlib-only Reaper image containing `reaper.py` and `discovery_engine_client.py`).
