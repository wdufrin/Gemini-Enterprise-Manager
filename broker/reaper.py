#!/usr/bin/env python3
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

"""Target-project idle-seat reaper and optional zero-PII heartbeat job.

100% Python standard library so Org-2 target projects can run this job with
zero third-party pip dependencies.

Why this script runs inside the target project (Org-2):
1. Cross-organization IAM isolation blocks the central buyer (Org-1) from
   reading or modifying `UserStore` seat assignments in Org-2 (`403`).
2. Discovery Engine rejects `:retractLicenseConfig` (`400 INVALID_ARGUMENT`) if
   seats are still assigned to users (`remaining < in_use`).
"""

from __future__ import annotations

from collections.abc import Mapping
from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import json
import os
from typing import Any, Final
import urllib.error
import urllib.parse
import urllib.request

from discovery_engine_client import DiscoveryEngineClient

_HEARTBEAT_TIMEOUT_SECONDS: Final[int] = 10
_METADATA_IDENTITY_URL: Final[str] = (
    "http://metadata.google.internal/computeMetadata/v1/"
    "instance/service-accounts/default/identity"
)


def reap_idle_seats(
    de_client: DiscoveryEngineClient,
    project_number: str,
    location: str,
    license_config_name: str,
    broker_url: str = "",
    webhook_secret: str = "",
    idle_days_threshold: int = 30,
    never_activated_days: int = 7,
    offboard_all: bool = False,
    reference_now: datetime | None = None,
) -> dict[str, Any]:
  """Unassigns stale seats in a target project and reports aggregate counts.

  Inactivity policy:
  - Users with `lastLoginTime` are unassigned when `lastLoginTime <= now - idle_days_threshold` (default 30d).
  - Users who have never logged in (`lastLoginTime` absent/empty) are unassigned when
    `createTime` is absent OR `createTime <= now - never_activated_days` (default 7d;
    values `<= 0` fall back to `idle_days_threshold`).
  """
  now = (reference_now or datetime.now(timezone.utc)).astimezone(timezone.utc)
  idle_cutoff = now - timedelta(days=idle_days_threshold)
  effective_never_activated = (
      never_activated_days if never_activated_days > 0 else idle_days_threshold
  )
  never_activated_cutoff = now - timedelta(days=effective_never_activated)

  all_users = de_client.list_user_licenses(project_number, location)
  assigned_users = [
      user
      for user in all_users
      if user.get("licenseAssignmentState") == "ASSIGNED"
      and (
          not license_config_name
          or user.get("licenseConfig") == license_config_name
      )
  ]

  users_to_unassign: list[dict[str, str]] = []
  active_count = 0

  for user in assigned_users:
    if offboard_all or _is_user_idle(user, idle_cutoff, never_activated_cutoff):
      users_to_unassign.append({"userPrincipal": str(user["userPrincipal"])})
    else:
      active_count += 1

  if users_to_unassign:
    op = de_client.batch_update_user_licenses(
        project_number=project_number,
        location=location,
        user_licenses=users_to_unassign,
        unassign=True,
    )
    if isinstance(op, Mapping) and (
        op.get("error") or (op.get("name") and not op.get("done"))
    ):
      de_client.poll_operation(op, location=location, api_version="v1")

  # Privacy boundary: only integer counts leave the target organization.
  heartbeat_payload: dict[str, Any] = {
      "projectNumber": str(project_number),
      "location": location,
      "licenseConfig": license_config_name,
      "assignedSeats": len(assigned_users) - len(users_to_unassign),
      "active30dSeats": active_count,
      "reapedIdleSeats": len(users_to_unassign),
      "reportedAt": now.isoformat().replace("+00:00", "Z"),
  }

  broker_ack: dict[str, Any] = {"skipped": True}
  if broker_url and webhook_secret:
    broker_ack = _post_signed_heartbeat(
        broker_url=broker_url,
        webhook_secret=webhook_secret,
        heartbeat_payload=heartbeat_payload,
    )

  return {"heartbeat": heartbeat_payload, "brokerAck": broker_ack}


def _is_user_idle(
    user: dict[str, Any],
    cutoff: datetime,
    never_activated_cutoff: datetime | None = None,
) -> bool:
  """Returns True when an active user is idle or a never-logged-in user timed out."""
  last_login_raw = str(user.get("lastLoginTime") or "").strip()
  if last_login_raw:
    parsed_dt = datetime.fromisoformat(last_login_raw.replace("Z", "+00:00"))
    return parsed_dt <= cutoff

  create_raw = str(user.get("createTime") or "").strip()
  if not create_raw:
    return True
  parsed_create = datetime.fromisoformat(create_raw.replace("Z", "+00:00"))
  effective_cutoff = (
      never_activated_cutoff if never_activated_cutoff is not None else cutoff
  )
  return parsed_create <= effective_cutoff


def _get_oidc_identity_token(audience: str) -> str:
  """Fetches an OIDC identity token from the Cloud Run metadata server."""
  query = urllib.parse.urlencode({"audience": audience, "format": "full"})
  req = urllib.request.Request(
      f"{_METADATA_IDENTITY_URL}?{query}",
      headers={"Metadata-Flavor": "Google"},
  )
  try:
    with urllib.request.urlopen(req, timeout=2) as response:
      return response.read().decode("utf-8").strip()
  except (urllib.error.URLError, TimeoutError, ValueError):
    return ""


def _post_signed_heartbeat(
    broker_url: str,
    webhook_secret: str,
    heartbeat_payload: dict[str, Any],
) -> dict[str, Any]:
  """Sends an HMAC-SHA256 signed zero-PII heartbeat to the License Broker."""
  raw_body = json.dumps(heartbeat_payload, sort_keys=True).encode("utf-8")
  signature_hex = hmac.new(
      webhook_secret.encode("utf-8"), raw_body, hashlib.sha256
  ).hexdigest()

  base_url = broker_url.rstrip("/")
  endpoint = f"{base_url}/api/telemetry/heartbeat"
  parsed = urllib.parse.urlparse(endpoint)
  is_local = parsed.hostname in ("127.0.0.1", "localhost")
  headers = {
      "Content-Type": "application/json",
      "X-Broker-Heartbeat-Signature": signature_hex,
  }
  if not is_local:
    oidc_token = _get_oidc_identity_token(base_url)
    if oidc_token:
      headers["Authorization"] = f"Bearer {oidc_token}"

  request = urllib.request.Request(
      endpoint,
      data=raw_body,
      headers=headers,
      method="POST",
  )
  # Bypass corporate HTTP proxies ONLY when tests connect to localhost.
  opener = (
      urllib.request.build_opener(urllib.request.ProxyHandler({}))
      if is_local
      else urllib.request.build_opener()
  )
  with opener.open(request, timeout=_HEARTBEAT_TIMEOUT_SECONDS) as response:
    return dict(json.loads(response.read().decode("utf-8")))


def main() -> None:
  """Cloud Run Job entrypoint reading target project settings from env vars."""
  project_number = os.environ["TARGET_PROJECT_NUMBER"]
  license_config_name = os.environ.get("LICENSE_CONFIG_NAME", "")
  demo_mode = os.environ.get("DEMO_MODE", "false").lower() == "true"

  if demo_mode:
    from demo_mode import DemoReaperDiscoveryEngineClient  # pylint: disable=import-outside-toplevel

    de_client: DiscoveryEngineClient = DemoReaperDiscoveryEngineClient(
        quota_project_number=project_number,
        license_config_name=license_config_name,
    )
  else:
    de_client = DiscoveryEngineClient(quota_project_number=project_number)

  result = reap_idle_seats(
      de_client=de_client,
      project_number=project_number,
      location=os.environ.get("GE_LOCATION", "global"),
      license_config_name=license_config_name,
      broker_url=os.environ.get("BROKER_URL", ""),
      webhook_secret=os.environ.get("WEBHOOK_HMAC_SECRET", ""),
      idle_days_threshold=int(os.environ.get("IDLE_DAYS_THRESHOLD", "30")),
      never_activated_days=int(os.environ.get("NEVER_ACTIVATED_DAYS", "7")),
      offboard_all=os.environ.get("OFFBOARD_ALL", "false").lower() == "true",
  )
  print(json.dumps(result, indent=2))


if __name__ == "__main__":
  main()
