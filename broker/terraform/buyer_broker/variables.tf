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

variable "host_project_id" {
  description = "Existing Buyer (Org-1) Google Cloud project ID hosting the License Broker, named Firestore DB, Secret Manager secret, and Cloud Scheduler."
  type        = string
}

variable "billing_account_id" {
  description = "Single Buyer Cloud Billing Account ID (BA-1, e.g. 012345-6789AB-CDEF01) whose BillingAccountLicenseConfig pools this Broker governs."
  type        = string
}

variable "broker_container_image" {
  description = "Artifact Registry container image URL/digest built from broker/Dockerfile."
  type        = string
}

variable "allowed_origins" {
  description = "Exact HTTPS origins of the GEM SPA permitted to call Buyer Broker APIs via CORS (e.g. [\"https://gem.example.com\"])."
  type        = list(string)
}

variable "region" {
  description = "Google Cloud region for the Cloud Run Broker service and Cloud Scheduler job."
  type        = string
  default     = "us-central1"
}

variable "service_name" {
  description = "Cloud Run v2 service name for the License Broker."
  type        = string
  default     = "ge-license-broker"
}

variable "firestore_database_id" {
  description = "Named Firestore database ID created in the host project (isolated from any existing '(default)' database)."
  type        = string
  default     = "ge-license-broker"
}

variable "firestore_location" {
  description = "Firestore location ID (e.g. nam5, eur3, or a single region such as us-central1)."
  type        = string
  default     = "nam5"
}

variable "enable_firestore_pitr" {
  description = "Enable Firestore point-in-time recovery (PITR) on the named Broker database."
  type        = bool
  default     = true
}

variable "enable_firestore_delete_protection" {
  description = "Enable Firestore delete protection on the named Broker database. Set false only when tearing down a non-production environment."
  type        = bool
  default     = true
}

variable "enable_firestore_backups" {
  description = "Create a weekly Cloud Firestore backup schedule on the named Broker database."
  type        = bool
  default     = true
}

variable "firestore_backup_retention" {
  description = "Retention duration for weekly Firestore backups in seconds (e.g. 2419200s = 28 days; maximum 8467200s = 14 weeks)."
  type        = string
  default     = "2419200s"
}

variable "allow_unauthenticated" {
  description = "Grant allUsers roles/run.invoker so browser CORS preflights, GEM OAuth requests, and Org-2 HMAC requests reach app-layer auth. Ignored when invoker_iam_disabled is true; set both false only behind IAP or a custom load balancer."
  type        = bool
  default     = true
}

variable "invoker_iam_disabled" {
  description = "Disable Cloud Run IAM invoker checks on the service instead of creating an allUsers IAM binding. Set true in organizations enforcing Domain Restricted Sharing (constraints/iam.managed.allowedPolicyMembers) where constraints/run.managed.requireInvokerIam is not enforced."
  type        = bool
  default     = false
}

variable "max_instances" {
  description = "Maximum number of Cloud Run container instances (caps cost and concurrency amplification on public ingress)."
  type        = number
  default     = 5
}

variable "oidc_audience" {
  description = "Optional explicit OIDC audience override for /api/retractions/process-daily. Leave empty to derive https://{Host} automatically."
  type        = string
  default     = ""
}

variable "allowed_buyer_emails" {
  description = "Optional allowlist of Buyer admin email addresses permitted in addition to BA-1 billing.accounts.update."
  type        = list(string)
  default     = []
}

variable "allowed_buyer_domains" {
  description = "Optional allowlist of Buyer Workspace domains permitted in addition to BA-1 billing.accounts.update."
  type        = list(string)
  default     = []
}

variable "required_billing_permission" {
  description = "Cloud Billing IAM permission verified on BA-1 via :testIamPermissions for Buyer APIs. Keep the default billing.accounts.update (roles/billing.admin) in production; if overridden, allowed_buyer_emails or allowed_buyer_domains must be set or the Broker fails closed at startup."
  type        = string
  default     = "billing.accounts.update"
}

variable "retraction_schedule" {
  description = "Daily cron schedule (America/Los_Angeles) for draining queued seat retractions."
  type        = string
  default     = "5 0 * * *"
}

variable "demo_mode" {
  description = "Strictly opt-in DEMO_MODE=true simulating Standard + Plus pools without live Discovery Engine BillingAccountLicenseConfigs."
  type        = bool
  default     = false
}

variable "demo_pool_seats" {
  description = "Simulated seat count per pool when demo_mode is true."
  type        = number
  default     = 100
}

variable "enable_previous_signing_secret" {
  description = "Mount ge-broker-signing-secret-previous as BROKER_SIGNING_SECRET_PREVIOUS during a zero-downtime secret rotation window (requires at least one secret version to exist before enabling)."
  type        = bool
  default     = false
}

variable "approval_link_ttl_days" {
  description = "Days before a staged Recipient approval link expires (APPROVAL_LINK_TTL_DAYS, 1-90)."
  type        = number
  default     = 7
}

variable "rate_limit_public_per_minute" {
  description = "Per-instance per-client-IP requests per minute allowed on unauthenticated endpoints (/approval, /decide, /api/telemetry/heartbeat)."
  type        = number
  default     = 30
}

variable "rate_limit_auth_failures_per_minute" {
  description = "Per-instance per-client-IP failed Buyer/Scheduler auth attempts allowed per minute before returning HTTP 429."
  type        = number
  default     = 20
}

variable "heartbeat_max_age_seconds" {
  description = "Maximum allowed age in seconds for reportedAt timestamps on Reaper usage heartbeats (replay protection)."
  type        = number
  default     = 900
}

variable "sender_display_name" {
  description = "Name shown to clients as who their seats are from, on the read-only /seats page (SENDER_DISPLAY_NAME, at most 100 characters). Use your organization or team name, not a person's email or a billing account ID. Empty shows \"Your partner\"."
  type        = string
  default     = ""
}

variable "enable_monitoring_alerts" {
  description = "Provision Cloud Monitoring alert policies for failed daily return Scheduler runs and Broker HTTP 5xx responses."
  type        = bool
  default     = true
}

variable "alert_notification_channels" {
  description = "Optional list of Cloud Monitoring notification channel resource names (projects/.../notificationChannels/...) attached to Broker alert policies."
  type        = list(string)
  default     = []
}

variable "require_recipient_signin" {
  description = "Require the client to sign in with Google on the /approve page (REQUIRE_RECIPIENT_SIGNIN). The signed-in account must be the admin email the sender entered AND hold recipient_required_permission on the target project. Set false only for demos: then anyone holding the approval link can accept or decline."
  type        = bool
  default     = true
}

variable "recipient_oauth_client_id" {
  description = "Google web OAuth client ID (ends in .apps.googleusercontent.com) used for standalone Google Sign-In on the /approve and /seats pages (RECIPIENT_OAUTH_CLIENT_ID). Create it by hand in Cloud Console: add the Broker's URL to Authorized JavaScript origins and set the consent screen audience to External. While this is empty and require_recipient_signin is true, approval links cannot be accepted or declined (GEM's Seats Received tab still works using your GEM Google login)."
  type        = string
  default     = ""
}

variable "recipient_required_permission" {
  description = "IAM permission the signed-in client must hold on the target project, checked via projects:testIamPermissions with the client's own token (RECIPIENT_REQUIRED_PERMISSION). The default requires a project administrator (Owner or IAM admin; not Viewer or Editor). Use resourcemanager.projects.get to accept anyone who can view the project."
  type        = string
  default     = "resourcemanager.projects.setIamPolicy"
}

variable "client_view_required_permission" {
  description = "IAM permission a signed-in person must hold on the client project to VIEW the read-only /seats page (CLIENT_VIEW_REQUIRED_PERMISSION). The default admits anyone who can view the project. It is separate from recipient_required_permission, which controls who may ACCEPT seats. Set it to resourcemanager.projects.setIamPolicy to require a project administrator for viewing too."
  type        = string
  default     = "resourcemanager.projects.get"
}

variable "recipient_oauth_scopes" {
  description = "Space-separated OAuth scopes the /approve page asks the client for (RECIPIENT_OAUTH_SCOPES). The default is the narrowest that works: the person's email plus the ability to ask Google whether they hold a permission. Change only if Google refuses the default; the fallback \"openid email https://www.googleapis.com/auth/cloud-platform.read-only\" is broader (read access to the client's Google Cloud resources)."
  type        = string
  default     = "openid email https://www.googleapis.com/auth/iam.test"
}
