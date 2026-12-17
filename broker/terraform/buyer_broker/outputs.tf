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

output "broker_url" {
  description = "HTTPS URL of the deployed License Broker Cloud Run service to connect from GEM."
  value       = google_cloud_run_v2_service.broker.uri
}

output "broker_service_account_email" {
  description = "Runtime service account holding roles/billing.admin on BA-1, Firestore, and Secret Manager access."
  value       = google_service_account.broker_sa.email
}

output "scheduler_service_account_email" {
  description = "Least-privilege OIDC service account used by Cloud Scheduler for daily PST retraction drains."
  value       = google_service_account.scheduler_sa.email
}

output "firestore_database_name" {
  description = "Named Firestore database ID storing Broker allocations and PST retraction queues."
  value       = google_firestore_database.broker.name
}

output "signing_secret_id" {
  description = "Secret Manager secret ID holding BROKER_SIGNING_SECRET."
  value       = google_secret_manager_secret.signing_secret.secret_id
}

output "previous_signing_secret_id" {
  description = "Secret Manager secret ID optionally mounted as BROKER_SIGNING_SECRET_PREVIOUS during key rotation."
  value       = google_secret_manager_secret.signing_secret_previous.secret_id
}
