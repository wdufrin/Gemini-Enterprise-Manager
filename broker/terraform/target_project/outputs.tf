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

output "target_project_id" {
  description = "Target project ID created in the recipient organization."
  value       = google_project.target_project.project_id
}

output "target_project_number" {
  description = "Target project number to share with the Buyer for License Broker allocation staging."
  value       = google_project.target_project.number
}

output "reaper_service_account_email" {
  description = "Least-privilege service account running the daily idle-seat reaper."
  value       = google_service_account.reaper_sa.email
}

output "heartbeat_secret_id" {
  description = "Secret Manager secret ID storing the per-project derived heartbeat HMAC key."
  value       = google_secret_manager_secret.broker_hmac.secret_id
}
