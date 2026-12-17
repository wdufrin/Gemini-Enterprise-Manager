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

variable "recipient_org_id" {
  description = "Recipient Google Cloud Organization ID (Org-2) where the dedicated target project resides."
  type        = string
}

variable "recipient_billing_account_id" {
  description = "Recipient Cloud Billing Account (BA-2) for base project APIs; Gemini Enterprise seats are funded by Buyer BA-1."
  type        = string
}

variable "project_id" {
  description = "Globally unique Google Cloud Project ID for the isolated target project."
  type        = string
}

variable "allocation_slug" {
  description = "Lowercase identifier for the business unit, subsidiary, or engagement."
  type        = string
}

variable "ge_location" {
  description = "Gemini Enterprise multi-region location (global, us, or eu)."
  type        = string
  default     = "global"
}

variable "cloud_run_region" {
  description = "Region for the Cloud Run Reaper Job and Cloud Scheduler."
  type        = string
  default     = "us-central1"
}

variable "reaper_container_image" {
  description = "Artifact Registry image URL/digest containing reaper.py."
  type        = string
}

variable "broker_url" {
  description = "Optional HTTPS endpoint of the Buyer's self-hosted License Broker (leave empty to disable outbound heartbeats)."
  type        = string
  default     = ""
}

variable "webhook_hmac_secret" {
  description = "Per-project derived heartbeatSecret (whsec_...) from the Buyer Broker handoff. Defaults to REPLACE_ME so you can either pass via tfvars or add a Secret Manager version out-of-band."
  type        = string
  sensitive   = true
  default     = "REPLACE_ME"
}

variable "idle_days_threshold" {
  description = "Days without login before an assigned seat is automatically unassigned."
  type        = number
  default     = 30
}

variable "never_activated_days" {
  description = "Unassign seats that have never been logged into after this many days. Set to 0 to use idle_days_threshold for all seats."
  type        = number
  default     = 7

  validation {
    condition     = var.never_activated_days >= 0 && floor(var.never_activated_days) == var.never_activated_days
    error_message = "never_activated_days must be a non-negative integer (0 or greater)."
  }
}

variable "license_config_name" {
  description = "Optional full LicenseConfig resource name (projects/.../locations/.../licenseConfigs/...) to scope the Reaper and multi-pool heartbeats."
  type        = string
  default     = ""
}

variable "broker_host_project_id" {
  description = "Optional same-org Broker Host Project ID hosting a shared Artifact Registry image (grants roles/artifactregistry.reader to reaper_sa and Cloud Run agent). Leave empty in cross-org Org-2 deployments."
  type        = string
  default     = ""
}

variable "offboard_all" {
  description = "Set true to unassign all seats during project offboarding."
  type        = bool
  default     = false
}

variable "demo_mode" {
  description = "Opt-in DEMO_MODE=true for Cloud Run preview without a live Discovery Engine UserStore."
  type        = bool
  default     = false
}
