# Target Project Idle-Seat Reaper Terraform Module (`Org-2` / `BA-2`)

Provisions an isolated Gemini Enterprise target project inside the Recipient Google Cloud Organization (`Org-2`) together with a least-privilege daily idle-seat Reaper Cloud Run Job (default policy: unassign seats never logged into after **7 days**, or inactive for **30+ days**).

> Note: Recipients can view their received seats anytime in GEM's **Seats Received** tab or the Broker's `/seats?project=<projectNumber>` page with zero extra setup. This Terraform kit is only needed if you want automated daily idle-seat cleanup and aggregate usage sync.

## Security & IAM Isolation

- **Zero `Org-1` IAM in `Org-2`:** The Buyer's billing account (`BA-1`) and Broker SA never receive IAM permissions inside `Org-2`.
- **3-Permission Custom Role (`geIdleSeatReaper`):** Grants only `discoveryengine.userStores.get`, `discoveryengine.userStores.listUserLicenses`, and `discoveryengine.userStores.batchUpdateUserLicenses` — zero access to data stores, search indexes, or user conversations.
- **Zero-PII Heartbeats:** `reaper.py` signs aggregate integer seat counts using a **per-project derived HMAC key** (`whsec_...`) stored in `ge-broker-heartbeat-hmac`. User emails (`userPrincipal`) never leave `Org-2`.

## Usage

1. Build and push the stdlib-only Reaper image to an Artifact Registry repository inside `Org-2` (for true cross-org deployments, leave `broker_host_project_id = ""`).
2. Populate `terraform.tfvars` (GEM's **Licenses -> License Broker -> Setup & Downloads** generates this automatically):

```hcl
recipient_org_id             = "123456789012"
recipient_billing_account_id = "ABCDEF-123456-789012"
project_id                   = "ge-target-sub-a-001"
allocation_slug              = "sub-a"
ge_location                  = "global"
cloud_run_region             = "us-central1"
reaper_container_image       = "us-central1-docker.pkg.dev/org2-registry/ge-reaper/reaper:latest"
broker_url                   = "https://ge-license-broker-xxxx-uc.a.run.app"
idle_days_threshold          = 30
never_activated_days         = 7
license_config_name          = ""
```

3. Apply Terraform:

```bash
terraform init
terraform plan
terraform apply
```

4. If you did not pass `webhook_hmac_secret` via `terraform.tfvars`, store the per-project `heartbeatSecret` (`whsec_...`) from the Buyer handoff in Secret Manager:

```bash
printf '%s' 'whsec_...' | gcloud secrets versions add ge-broker-heartbeat-hmac \
  --project=ge-target-sub-a-001 \
  --data-file=-
```

5. Open the scoped `/approve?id=...#token=...` URL provided by the Buyer to approve or reject the seat allocation. After accepting, view your project's seats anytime at `/seats?project=<target_project_number>` or in GEM's **Seats Received** tab.

## Cross-Org vs. Same-Org Image Pulls

- **Cross-org (`Org-2` isolated from `Org-1`):** Leave `broker_host_project_id = ""` and point `reaper_container_image` to an Artifact Registry repository inside `Org-2`.
- **Same-org / single-operator testing:** Setting `broker_host_project_id` grants `roles/artifactregistry.reader` on that host project to both `reaper_sa` and the target project's Cloud Run service agent.
