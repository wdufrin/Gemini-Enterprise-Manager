# Copyright 2026 Google LLC
#
# Licensed under the Apache License, Version 2.0 (the "License");
# you may not use this file except in compliance with the License.
# You may obtain a copy of the License at
#
#     https://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.

terraform {
  required_version = ">= 1.5.0"
  required_providers {
    google = {
      source  = "hashicorp/google"
      version = ">= 5.30.0"
    }
  }
}

# 1. Dedicated target project inside the recipient Google Cloud Organization (Org-2)
# Isolates buyer-funded seats from any separate subscription pool in Org-2 and
# keeps all data connectors strictly inside the recipient's VPC Service Controls perimeter.
resource "google_project" "target_project" {
  name            = "ge-target-${var.allocation_slug}"
  project_id      = var.project_id
  org_id          = var.recipient_org_id
  billing_account = var.recipient_billing_account_id

  labels = {
    managed_by      = "ge-license-broker-kit"
    allocation_slug = var.allocation_slug
    license_model   = "cross-ba-distributed"
    overages_policy = "disabled"
  }
}

resource "google_project_service" "required_apis" {
  for_each = toset([
    "discoveryengine.googleapis.com",
    "businessaicode.googleapis.com",
    "run.googleapis.com",
    "cloudscheduler.googleapis.com",
    "secretmanager.googleapis.com",
    "billingbudgets.googleapis.com",
    "artifactregistry.googleapis.com",
    "iam.googleapis.com",
  ])
  project            = google_project.target_project.project_id
  service            = each.value
  disable_on_destroy = false
}

# 2. Least-privilege custom role for the in-project Idle-Seat Reaper ONLY.
# The buyer's billing account never receives IAM permissions in the recipient organization.
resource "google_project_iam_custom_role" "idle_seat_reaper_role" {
  project     = google_project.target_project.project_id
  role_id     = "geIdleSeatReaper"
  title       = "Gemini Enterprise Idle-Seat Reaper"
  description = "Reads UserLicense lastLoginTime and unassigns idle seats; zero access to data stores or conversations."
  permissions = [
    "discoveryengine.userStores.get",
    "discoveryengine.userStores.listUserLicenses",
    "discoveryengine.userStores.batchUpdateUserLicenses",
  ]

  depends_on = [google_project_service.required_apis]
}

resource "google_service_account" "reaper_sa" {
  project      = google_project.target_project.project_id
  account_id   = "ge-idle-seat-reaper"
  display_name = "GE Idle-Seat Reaper & Zero-PII Heartbeat SA"

  depends_on = [google_project_service.required_apis]
}

resource "google_project_iam_member" "reaper_binding" {
  project = google_project.target_project.project_id
  role    = google_project_iam_custom_role.idle_seat_reaper_role.name
  member  = "serviceAccount:${google_service_account.reaper_sa.email}"
}

resource "google_project_iam_member" "reaper_run_invoker" {
  project = google_project.target_project.project_id
  role    = "roles/run.invoker"
  member  = "serviceAccount:${google_service_account.reaper_sa.email}"
}

resource "google_project_iam_member" "reaper_service_usage" {
  project = google_project.target_project.project_id
  role    = "roles/serviceusage.serviceUsageConsumer"
  member  = "serviceAccount:${google_service_account.reaper_sa.email}"
}

# Optional same-org / single-operator convenience bindings when pulling the Reaper image
# directly from the Buyer host project's Artifact Registry. Leave broker_host_project_id
# empty in strict cross-org Org-2 deployments and mirror the image in Org-2 Artifact Registry.
resource "google_project_iam_member" "reaper_ar_reader" {
  count   = var.broker_host_project_id != "" ? 1 : 0
  project = var.broker_host_project_id
  role    = "roles/artifactregistry.reader"
  member  = "serviceAccount:${google_service_account.reaper_sa.email}"
}

resource "google_project_iam_member" "target_run_agent_ar_reader" {
  count   = var.broker_host_project_id != "" ? 1 : 0
  project = var.broker_host_project_id
  role    = "roles/artifactregistry.reader"
  member  = "serviceAccount:service-${google_project.target_project.number}@serverless-robot-prod.iam.gserviceaccount.com"
}

# 3. Secret Manager secret holding the per-project derived HMAC key (whsec_...)
#    provided by the Buyer Broker handoff for optional zero-PII heartbeats.
resource "google_secret_manager_secret" "broker_hmac" {
  project   = google_project.target_project.project_id
  secret_id = "ge-broker-heartbeat-hmac"

  replication {
    auto {}
  }

  depends_on = [google_project_service.required_apis]
}

resource "google_secret_manager_secret_version" "broker_hmac_initial" {
  secret      = google_secret_manager_secret.broker_hmac.id
  secret_data = var.webhook_hmac_secret

  lifecycle {
    ignore_changes = [secret_data]
  }
}

resource "google_secret_manager_secret_iam_member" "reaper_secret_access" {
  project   = google_project.target_project.project_id
  secret_id = google_secret_manager_secret.broker_hmac.secret_id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.reaper_sa.email}"
}

# 4. Daily Cloud Run Job running reaper.py inside the target project
#    Default policy: unassign seats never logged into after 7 days, or inactive for 30+ days.
resource "google_cloud_run_v2_job" "reaper_job" {
  name     = "ge-idle-seat-reaper"
  location = var.cloud_run_region
  project  = google_project.target_project.project_id

  template {
    template {
      service_account = google_service_account.reaper_sa.email
      containers {
        image   = var.reaper_container_image
        command = ["python3", "reaper.py"]
        env {
          name  = "TARGET_PROJECT_NUMBER"
          value = google_project.target_project.number
        }
        env {
          name  = "GE_LOCATION"
          value = var.ge_location
        }
        env {
          name  = "BROKER_URL"
          value = var.broker_url
        }
        env {
          name  = "IDLE_DAYS_THRESHOLD"
          value = tostring(var.idle_days_threshold)
        }
        env {
          name  = "NEVER_ACTIVATED_DAYS"
          value = tostring(var.never_activated_days)
        }
        env {
          name  = "LICENSE_CONFIG_NAME"
          value = var.license_config_name
        }
        env {
          name  = "OFFBOARD_ALL"
          value = tostring(var.offboard_all)
        }
        env {
          name  = "DEMO_MODE"
          value = tostring(var.demo_mode)
        }
        env {
          name = "WEBHOOK_HMAC_SECRET"
          value_source {
            secret_key_ref {
              secret  = google_secret_manager_secret.broker_hmac.secret_id
              version = "latest"
            }
          }
        }
      }
    }
  }

  depends_on = [
    google_project_service.required_apis,
    google_secret_manager_secret_iam_member.reaper_secret_access,
    google_secret_manager_secret_version.broker_hmac_initial,
    google_project_iam_member.reaper_run_invoker,
    google_project_iam_member.reaper_service_usage,
    google_project_iam_member.reaper_ar_reader,
    google_project_iam_member.target_run_agent_ar_reader,
  ]
}

# 5. Daily Cloud Scheduler trigger (runs at 23:00 America/Los_Angeles ahead of PST retraction window)
resource "google_cloud_scheduler_job" "daily_reaper_trigger" {
  name      = "trigger-ge-idle-seat-reaper"
  project   = google_project.target_project.project_id
  region    = var.cloud_run_region
  schedule  = "0 23 * * *"
  time_zone = "America/Los_Angeles"

  http_target {
    http_method = "POST"
    uri         = "https://${var.cloud_run_region}-run.googleapis.com/apis/run.googleapis.com/v1/namespaces/${google_project.target_project.number}/jobs/${google_cloud_run_v2_job.reaper_job.name}:run"
    oauth_token {
      service_account_email = google_service_account.reaper_sa.email
    }
  }

  depends_on = [
    google_project_service.required_apis,
    google_cloud_run_v2_job.reaper_job,
    google_project_iam_member.reaper_run_invoker,
  ]
}
