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
      version = ">= 6.38.0"
    }
    random = {
      source  = "hashicorp/random"
      version = ">= 3.6.0"
    }
  }
}

data "google_project" "host" {
  project_id = var.host_project_id
}

# 1. Enable required APIs in the Buyer host project (Org-1)
resource "google_project_service" "required_apis" {
  for_each = toset([
    "run.googleapis.com",
    "firestore.googleapis.com",
    "secretmanager.googleapis.com",
    "cloudscheduler.googleapis.com",
    "discoveryengine.googleapis.com",
    "cloudbilling.googleapis.com",
    "cloudresourcemanager.googleapis.com",
    "artifactregistry.googleapis.com",
    "iam.googleapis.com",
    "logging.googleapis.com",
    "monitoring.googleapis.com",
  ])
  project            = var.host_project_id
  service            = each.value
  disable_on_destroy = false
}

# 2. Dedicated service accounts:
#    - broker_sa: runtime identity with BA-1 billing.admin, Firestore, and secret access
#    - scheduler_sa: least-privilege OIDC caller for daily PST retraction drain only
resource "google_service_account" "broker_sa" {
  project      = var.host_project_id
  account_id   = "ge-license-broker"
  display_name = "GE License Broker Runtime SA"

  depends_on = [google_project_service.required_apis]
}

resource "google_service_account" "scheduler_sa" {
  project      = var.host_project_id
  account_id   = "ge-license-broker-scheduler"
  display_name = "GE License Broker Daily Drain Scheduler SA"

  depends_on = [google_project_service.required_apis]
}

resource "google_billing_account_iam_member" "broker_billing_admin" {
  billing_account_id = var.billing_account_id
  role               = "roles/billing.admin"
  member             = "serviceAccount:${google_service_account.broker_sa.email}"
}

resource "google_project_iam_member" "broker_service_usage" {
  project = var.host_project_id
  role    = "roles/serviceusage.serviceUsageConsumer"
  member  = "serviceAccount:${google_service_account.broker_sa.email}"
}

resource "google_project_iam_member" "broker_datastore_user" {
  project = var.host_project_id
  role    = "roles/datastore.user"
  member  = "serviceAccount:${google_service_account.broker_sa.email}"
}

# 3. Named Firestore database (isolated from any existing '(default)' database)
resource "google_firestore_database" "broker" {
  project                           = var.host_project_id
  name                              = var.firestore_database_id
  location_id                       = var.firestore_location
  type                              = "FIRESTORE_NATIVE"
  point_in_time_recovery_enablement = var.enable_firestore_pitr ? "POINT_IN_TIME_RECOVERY_ENABLED" : "POINT_IN_TIME_RECOVERY_DISABLED"
  delete_protection_state           = var.enable_firestore_delete_protection ? "DELETE_PROTECTION_ENABLED" : "DELETE_PROTECTION_DISABLED"

  depends_on = [google_project_service.required_apis]
}

resource "google_firestore_backup_schedule" "broker_weekly" {
  count     = var.enable_firestore_backups ? 1 : 0
  project   = var.host_project_id
  database  = google_firestore_database.broker.name
  retention = var.firestore_backup_retention

  weekly_recurrence {
    day = "SUNDAY"
  }

  depends_on = [google_firestore_database.broker]
}

# 4. Master HMAC signing secret (256-bit random initial value; rotatable out-of-band)
#    plus an optional secondary secret for zero-downtime signing-key rotation windows.
resource "random_bytes" "signing_secret" {
  length = 32
}

resource "google_secret_manager_secret" "signing_secret" {
  project   = var.host_project_id
  secret_id = "ge-broker-signing-secret"

  replication {
    auto {}
  }

  depends_on = [google_project_service.required_apis]
}

resource "google_secret_manager_secret_version" "signing_secret_initial" {
  secret      = google_secret_manager_secret.signing_secret.id
  secret_data = random_bytes.signing_secret.hex

  lifecycle {
    ignore_changes = [secret_data]
  }
}

resource "google_secret_manager_secret_iam_member" "broker_secret_access" {
  project   = var.host_project_id
  secret_id = google_secret_manager_secret.signing_secret.secret_id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.broker_sa.email}"
}

resource "google_secret_manager_secret" "signing_secret_previous" {
  project   = var.host_project_id
  secret_id = "ge-broker-signing-secret-previous"

  replication {
    auto {}
  }

  depends_on = [google_project_service.required_apis]
}

resource "google_secret_manager_secret_iam_member" "broker_previous_secret_access" {
  project   = var.host_project_id
  secret_id = google_secret_manager_secret.signing_secret_previous.secret_id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.broker_sa.email}"
}

# 5. License Broker Cloud Run v2 Service
#    Application layer enforces:
#      - Buyer OAuth (:testIamPermissions billing.accounts.update on BA-1) + ALLOWED_ORIGINS CORS
#      - Scoped HMAC + Google sign-in on Recipient /approve + /decide, and read-only /seats
#      - Derived per-project HMAC on Reaper /api/telemetry/heartbeat
#      - Google OIDC token verification on /api/retractions/process-daily
resource "google_cloud_run_v2_service" "broker" {
  name                 = var.service_name
  location             = var.region
  project              = var.host_project_id
  ingress              = "INGRESS_TRAFFIC_ALL"
  invoker_iam_disabled = var.invoker_iam_disabled

  template {
    service_account = google_service_account.broker_sa.email

    scaling {
      max_instance_count = var.max_instances
    }

    containers {
      image = var.broker_container_image

      ports {
        container_port = 8080
      }

      env {
        name  = "BILLING_ACCOUNT_ID"
        value = var.billing_account_id
      }
      env {
        name  = "QUOTA_PROJECT_NUMBER"
        value = data.google_project.host.number
      }
      env {
        name  = "FIRESTORE_PROJECT_ID"
        value = var.host_project_id
      }
      env {
        name  = "FIRESTORE_DATABASE"
        value = google_firestore_database.broker.name
      }
      env {
        name  = "ALLOWED_ORIGINS"
        value = join(",", var.allowed_origins)
      }
      env {
        name  = "SCHEDULER_SERVICE_ACCOUNT"
        value = google_service_account.scheduler_sa.email
      }
      env {
        name  = "OIDC_AUDIENCE"
        value = var.oidc_audience
      }
      env {
        name  = "ALLOWED_BUYER_EMAILS"
        value = join(",", var.allowed_buyer_emails)
      }
      env {
        name  = "ALLOWED_BUYER_DOMAINS"
        value = join(",", var.allowed_buyer_domains)
      }
      env {
        name  = "REQUIRED_BILLING_PERMISSION"
        value = var.required_billing_permission
      }
      env {
        name  = "DEMO_MODE"
        value = tostring(var.demo_mode)
      }
      env {
        name  = "DEMO_POOL_SEATS"
        value = tostring(var.demo_pool_seats)
      }
      env {
        name  = "APPROVAL_LINK_TTL_DAYS"
        value = tostring(var.approval_link_ttl_days)
      }
      env {
        name  = "RATE_LIMIT_PUBLIC_PER_MINUTE"
        value = tostring(var.rate_limit_public_per_minute)
      }
      env {
        name  = "RATE_LIMIT_AUTH_FAILURES_PER_MINUTE"
        value = tostring(var.rate_limit_auth_failures_per_minute)
      }
      env {
        name  = "HEARTBEAT_MAX_AGE_SECONDS"
        value = tostring(var.heartbeat_max_age_seconds)
      }
      env {
        name  = "SENDER_DISPLAY_NAME"
        value = var.sender_display_name
      }
      env {
        name  = "REQUIRE_RECIPIENT_SIGNIN"
        value = tostring(var.require_recipient_signin)
      }
      env {
        name  = "RECIPIENT_OAUTH_CLIENT_ID"
        value = var.recipient_oauth_client_id
      }
      env {
        name  = "RECIPIENT_REQUIRED_PERMISSION"
        value = var.recipient_required_permission
      }
      env {
        name  = "CLIENT_VIEW_REQUIRED_PERMISSION"
        value = var.client_view_required_permission
      }
      env {
        name  = "RECIPIENT_OAUTH_SCOPES"
        value = var.recipient_oauth_scopes
      }
      env {
        name = "BROKER_SIGNING_SECRET"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.signing_secret.secret_id
            version = "latest"
          }
        }
      }
      dynamic "env" {
        for_each = var.enable_previous_signing_secret ? [1] : []
        content {
          name = "BROKER_SIGNING_SECRET_PREVIOUS"
          value_source {
            secret_key_ref {
              secret  = google_secret_manager_secret.signing_secret_previous.secret_id
              version = "latest"
            }
          }
        }
      }
    }
  }

  depends_on = [
    google_project_service.required_apis,
    google_billing_account_iam_member.broker_billing_admin,
    google_project_iam_member.broker_service_usage,
    google_project_iam_member.broker_datastore_user,
    google_firestore_database.broker,
    google_secret_manager_secret_iam_member.broker_secret_access,
    google_secret_manager_secret_iam_member.broker_previous_secret_access,
    google_secret_manager_secret_version.signing_secret_initial,
  ]
}

resource "google_cloud_run_v2_service_iam_member" "scheduler_invoker" {
  project  = var.host_project_id
  location = google_cloud_run_v2_service.broker.location
  name     = google_cloud_run_v2_service.broker.name
  role     = "roles/run.invoker"
  member   = "serviceAccount:${google_service_account.scheduler_sa.email}"
}

# Cloud Run IAM allows public HTTP ingress by default because GEM sends browser CORS
# preflights + Google OAuth access tokens and Org-2 recipients/reapers authenticate
# with HMAC tokens rather than Org-1 Cloud Run IAM identities.
# Automatically skipped when invoker_iam_disabled = true (for Domain Restricted Sharing orgs).
resource "google_cloud_run_v2_service_iam_member" "public_invoker" {
  count    = var.allow_unauthenticated && !var.invoker_iam_disabled ? 1 : 0
  project  = var.host_project_id
  location = google_cloud_run_v2_service.broker.location
  name     = google_cloud_run_v2_service.broker.name
  role     = "roles/run.invoker"
  member   = "allUsers"
}

# 6. Daily Cloud Scheduler trigger (00:05 America/Los_Angeles after PST slot reset)
resource "google_cloud_scheduler_job" "daily_retraction_drain" {
  name      = "${var.service_name}-daily-drain"
  project   = var.host_project_id
  region    = var.region
  schedule  = var.retraction_schedule
  time_zone = "America/Los_Angeles"

  retry_config {
    retry_count          = 3
    min_backoff_duration = "5s"
    max_backoff_duration = "3600s"
    max_doublings        = 5
  }

  http_target {
    http_method = "POST"
    uri         = "${google_cloud_run_v2_service.broker.uri}/api/retractions/process-daily"
    body        = base64encode("{}")

    headers = {
      "Content-Type" = "application/json"
    }

    oidc_token {
      service_account_email = google_service_account.scheduler_sa.email
      audience              = var.oidc_audience != "" ? var.oidc_audience : google_cloud_run_v2_service.broker.uri
    }
  }

  depends_on = [
    google_project_service.required_apis,
    google_cloud_run_v2_service.broker,
    google_cloud_run_v2_service_iam_member.scheduler_invoker,
  ]
}

# 7. Cloud Monitoring alert policies for daily drain failures and Broker 5xx responses
resource "google_monitoring_alert_policy" "scheduler_drain_failures" {
  count                 = var.enable_monitoring_alerts ? 1 : 0
  project               = var.host_project_id
  display_name          = "${var.service_name}: Daily Return Scheduler Failures"
  combiner              = "OR"
  notification_channels = var.alert_notification_channels

  conditions {
    display_name = "Daily PST return drain logged an error"

    condition_threshold {
      filter          = "resource.type = \"cloud_scheduler_job\" AND resource.labels.location = \"${var.region}\" AND resource.labels.job_id = \"${google_cloud_scheduler_job.daily_retraction_drain.name}\" AND metric.type = \"logging.googleapis.com/log_entry_count\" AND metric.labels.log = \"cloudscheduler.googleapis.com/executions\" AND metric.labels.severity = one_of(\"ERROR\", \"CRITICAL\", \"ALERT\", \"EMERGENCY\")"
      duration        = "0s"
      comparison      = "COMPARISON_GT"
      threshold_value = 0

      aggregations {
        alignment_period   = "300s"
        per_series_aligner = "ALIGN_SUM"
      }

      trigger {
        count = 1
      }
    }
  }

  alert_strategy {
    auto_close = "604800s"
  }

  documentation {
    mime_type = "text/markdown"
    content   = "The daily PST seat-return Cloud Scheduler job `${google_cloud_scheduler_job.daily_retraction_drain.name}` failed with a non-2xx response. Inspect Cloud Run logs for `${var.service_name}` and verify Scheduler OIDC auth and Discovery Engine quota."
  }

  depends_on = [
    google_project_service.required_apis,
    google_cloud_scheduler_job.daily_retraction_drain,
  ]
}

resource "google_monitoring_alert_policy" "broker_5xx_errors" {
  count                 = var.enable_monitoring_alerts ? 1 : 0
  project               = var.host_project_id
  display_name          = "${var.service_name}: Broker HTTP 5xx Responses"
  combiner              = "OR"
  notification_channels = var.alert_notification_channels

  conditions {
    display_name = "Broker Cloud Run returned 5xx responses"

    condition_threshold {
      filter          = "resource.type = \"cloud_run_revision\" AND resource.labels.location = \"${var.region}\" AND resource.labels.service_name = \"${google_cloud_run_v2_service.broker.name}\" AND metric.type = \"run.googleapis.com/request_count\" AND metric.labels.response_code_class = \"5xx\""
      duration        = "60s"
      comparison      = "COMPARISON_GT"
      threshold_value = 0

      aggregations {
        alignment_period   = "60s"
        per_series_aligner = "ALIGN_SUM"
      }

      trigger {
        count = 1
      }
    }
  }

  alert_strategy {
    auto_close = "86400s"
  }

  documentation {
    mime_type = "text/markdown"
    content   = "The License Broker Cloud Run service `${var.service_name}` returned one or more HTTP 5xx responses. Check Cloud Run logs for Firestore, Secret Manager, or Discovery Engine errors."
  }

  depends_on = [
    google_project_service.required_apis,
    google_cloud_run_v2_service.broker,
  ]
}
