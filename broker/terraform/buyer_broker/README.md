# Buyer License Broker Terraform Module (`Org-1` / `BA-1`)

Provisions the self-hosted **Gemini Enterprise License Broker** inside an existing Buyer (`Org-1`) Google Cloud project for a single Cloud Billing Account (`BA-1`).

## What This Module Provisions

1. **Required APIs** in `host_project_id` (`run`, `firestore`, `secretmanager`, `cloudscheduler`, `discoveryengine`, `cloudbilling`, `cloudresourcemanager`, `artifactregistry`, `iam`, `logging`, `monitoring`).
2. **Two Least-Privilege Service Accounts:**
   - `ge-license-broker`: Runtime SA granted `roles/billing.admin` on `BA-1`, `roles/serviceusage.serviceUsageConsumer`, `roles/datastore.user`, and `roles/secretmanager.secretAccessor` on `ge-broker-signing-secret` and `ge-broker-signing-secret-previous`.
   - `ge-license-broker-scheduler`: Dedicated OIDC caller granted only `roles/run.invoker` on the Broker service (zero billing, Firestore, or secret permissions).
3. **Named Firestore Database (`ge-license-broker`):** `FIRESTORE_NATIVE` database isolated from any existing `(default)` database, with point-in-time recovery (PITR), delete protection, and a weekly backup schedule (28-day retention) enabled by default.
4. **Secret Manager (`ge-broker-signing-secret` + `ge-broker-signing-secret-previous`):** Bootstrapped with a cryptographically random 256-bit hex key (`random_bytes`) using `lifecycle { ignore_changes = [secret_data] }`, plus a pre-provisioned secondary secret mounted via `enable_previous_signing_secret = true` during zero-downtime key rotation.
5. **Cloud Run v2 Service:** Runs `broker/Dockerfile` with `max_instances` (default `5`), app-layer Buyer OAuth (`:testIamPermissions` `billing.accounts.update`), strict `ALLOWED_ORIGINS` CORS, scoped Recipient `/approve` HMAC (7-day default TTL + Google sign-in), read-only `/seats` client view, derived per-project Reaper HMAC (replay window protection), per-instance IP rate limiting, and OIDC Scheduler verification.
6. **Daily Cloud Scheduler Job:** Fires at `00:05 America/Los_Angeles` (`5 0 * * *`) with `retry_config` and an OIDC ID token to drain queued PST retractions across all pools on `BA-1`.
7. **Cloud Monitoring Alert Policies:** Alerts on failed daily return Scheduler runs (non-2xx) and Broker HTTP 5xx responses (attach notification channels via `alert_notification_channels`).

## Prerequisites

- The operator running `terraform apply` must hold:
  - `roles/billing.admin` on `BA-1` (to grant `ge-license-broker` billing admin on `BA-1`).
  - Project Owner / IAM Admin + Service Usage Admin in `host_project_id`.
- Build and push the container image from `broker/Dockerfile` to Artifact Registry first (for example via `gcloud builds submit broker/ --tag REGION-docker.pkg.dev/HOST_PROJECT/REPO/ge-license-broker:latest`).

## Usage

```hcl
# terraform.tfvars
host_project_id        = "my-buyer-broker-project"
billing_account_id     = "012345-6789AB-CDEF01"
broker_container_image = "us-central1-docker.pkg.dev/my-buyer-broker-project/ge-broker/ge-license-broker:latest"
allowed_origins        = ["https://gem.example.com"]
region                 = "us-central1"
firestore_location     = "nam5"
```

```bash
terraform init
terraform plan
terraform apply
```

Copy the `broker_url` output into **Gemini Enterprise Manager -> Licenses -> License Broker -> Share Seats** and click **Connect**. Recipients can check their seats anytime via GEM's **Seats Received** tab or at `<broker_url>/seats?project=<projectNumber>`, and accept new offers via their scoped `/approve?id=...#token=...` link.

## Security Notes

- **Cloud Run Public Ingress & Domain Restricted Sharing (DRS):** `allow_unauthenticated` defaults to `true` (`allUsers` `roles/run.invoker`) because GEM sends browser CORS `OPTIONS` preflights and Google OAuth access tokens (not Cloud Run IAM OIDC tokens), and `Org-2` admins/reapers have zero `Org-1` IAM. In organizations enforcing Domain Restricted Sharing (`constraints/iam.managed.allowedPolicyMembers`), set `invoker_iam_disabled = true` instead — this skips the `allUsers` IAM binding and disables Cloud Run's invoker IAM check (requires `constraints/run.managed.requireInvokerIam` not enforced). All sensitive routes are enforced at the application layer, and `max_instances` (default `5`) caps container scale-out.
- **`REQUIRED_BILLING_PERMISSION` Fail-Closed Guard:** By default, Buyer APIs require `billing.accounts.update` (`roles/billing.admin` on `BA-1`). If you override `required_billing_permission` (for example in sandbox orgs or custom FinOps roles without full billing admin), you **must** also set `allowed_buyer_emails` or `allowed_buyer_domains` — otherwise the Broker fails closed and refuses to start.
- **Zero-Downtime Secret Rotation:** To rotate `BROKER_SIGNING_SECRET`, copy the current value into `ge-broker-signing-secret-previous` (`gcloud secrets versions add ge-broker-signing-secret-previous --data-file=-`), apply with `enable_previous_signing_secret = true`, add the new secret version to `ge-broker-signing-secret`, update `Org-2` Reaper derived heartbeat secrets during the grace window, then set `enable_previous_signing_secret = false` and destroy the old version.
- **No Cloud Build Billing Admin:** Subsequent container updates can be triggered from GEM's **Setup & Downloads** view without ever granting `roles/billing.admin` to Cloud Build.
