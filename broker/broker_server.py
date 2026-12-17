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

"""Self-hosted License Broker for cross-project Gemini Enterprise seat pools.

Single Cloud Run service serving one Buyer Billing Account (`BA-1`) across
multiple `BillingAccountLicenseConfig` pools (`Standard`, `Plus`, etc.):
1. Buyer APIs are called by Gemini Enterprise Manager (GEM) with Buyer OAuth
   verification (`:testIamPermissions` on `BA-1`) and strict `ALLOWED_ORIGINS`
   CORS.
2. Recipient admins (`Org-2`) approve or reject staged transfers via a scoped
   HMAC `/approve` page without `Org-1` IAM or GEM access.
3. Target project Reapers (`Org-2`) submit zero-PII aggregate counts signed
   with a per-project derived HMAC key.
4. Cloud Scheduler invokes `/api/retractions/process-daily` with an OIDC ID
   token to coalesce and drain queued retractions per pool within Discovery
   Engine's 1/PST-day limit.
"""

from __future__ import annotations

from collections.abc import Callable
import contextlib
from datetime import datetime, timedelta, timezone
import hmac
import html
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import logging
import os
from pathlib import Path
import re
import secrets
import socket
import threading
from typing import Any, Final
from urllib.parse import parse_qs, quote, unquote, urlparse
import uuid
from zoneinfo import ZoneInfo

from auth import (
    AuthenticationError,
    AuthorizationError,
    BuyerAuthVerifier,
    ClientAccountNotAllowedError,
    ClientAuthVerifier,
    ClientSignInCheckError,
    ClientSignInUnavailableError,
    DEFAULT_CLIENT_PROJECT_PERMISSION,
    DEFAULT_CLIENT_SIGNIN_SCOPES,
    GoogleBuyerAuthVerifier,
    GoogleClientAuthVerifier,
    GoogleOidcVerifier,
    IpRateLimiter,
    OidcTokenVerifier,
    RateLimitExceededError,
    UnavailableClientAuthVerifier,
    compute_heartbeat_signature,
    derive_heartbeat_secret,
    derive_request_origin,
    extract_bearer_token,
    extract_client_ip,
    find_forbidden_pii_key,
    is_origin_allowed,
    is_valid_email_address,
    is_valid_oauth_client_id,
    is_valid_oauth_scopes,
    looks_like_jwt,
    parse_allowed_origins,
    parse_csv_set,
    sign_approval_token,
)
from discovery_engine_client import DiscoveryEngineClient, DiscoveryEngineError
from storage import BrokerRepository, FirestoreRepository, SqliteRepository

logger = logging.getLogger(__name__)

_PST_TZ: Final[ZoneInfo] = ZoneInfo("America/Los_Angeles")
_APPROVE_HTML_PATH: Final[Path] = Path(__file__).parent / "static" / "approve.html"
_SEATS_HTML_PATH: Final[Path] = Path(__file__).parent / "static" / "seats.html"
_PROJECT_NUMBER_RE: Final[re.Pattern[str]] = re.compile(r"^\d{1,20}$")
_BALC_ID_RE: Final[re.Pattern[str]] = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$")
_ALLOCATION_ID_RE: Final[re.Pattern[str]] = re.compile(
    r"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}__\d{1,20}__(global|us|eu)$"
)
_APPROVAL_TOKEN_RE: Final[re.Pattern[str]] = re.compile(r"^[0-9a-f]{32}$")
_ALLOWED_LOCATIONS: Final[frozenset[str]] = frozenset({"global", "us", "eu"})
_MAX_REQUEST_BODY_BYTES: Final[int] = 1_048_576  # 1 MiB
_MAX_OVERSIZED_DRAIN_BYTES: Final[int] = 2 * 1_048_576  # 2 MiB discard cap
_DRAIN_CHUNK_BYTES: Final[int] = 65_536
_HANDLER_SOCKET_TIMEOUT_SECONDS: Final[int] = 15
_MAX_RECIPIENT_NAME_LEN: Final[int] = 200
_MAX_EMAIL_LEN: Final[int] = 254
_MAX_REASON_LEN: Final[int] = 500
_MAX_SEAT_COUNT: Final[int] = 1_000_000
_DEFAULT_APPROVAL_TTL_DAYS: Final[int] = 7
_MAX_APPROVAL_TTL_DAYS: Final[int] = 90
_DEFAULT_HEARTBEAT_MAX_AGE_SECONDS: Final[int] = 900
_DEFAULT_HEARTBEAT_MAX_FUTURE_SKEW_SECONDS: Final[int] = 300
_DEFAULT_STALE_CLAIM_SECONDS: Final[int] = 600
_DEFAULT_RATE_LIMIT_PUBLIC_PER_MINUTE: Final[int] = 30
_DEFAULT_RATE_LIMIT_AUTH_FAILURES_PER_MINUTE: Final[int] = 20
_UNIFORM_APPROVAL_ERROR: Final[str] = "Invalid or expired recipient approval token."
_APPROVE_CSP: Final[str] = (
    "default-src 'none'; script-src 'unsafe-inline'; "
    "style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'"
)
# Client "Your seats" page (read-only).
# One reply for every "cannot show this" case on the client seats route:
# not signed in, not allowed, unknown project, or a malformed request.
_UNIFORM_CLIENT_VIEW_ERROR: Final[str] = "We could not show seats for this sign-in."
_DEFAULT_SENDER_DISPLAY_NAME: Final[str] = "Your partner"
_MAX_SENDER_DISPLAY_NAME_LEN: Final[int] = 100
_GENERIC_POOL_LABEL: Final[str] = "Gemini Enterprise"
# Permission a signed-in person needs on the client project to VIEW its seats.
# Deliberately lower than the accept page's permission: viewing changes nothing.
_DEFAULT_CLIENT_VIEW_PERMISSION: Final[str] = "resourcemanager.projects.get"
# Rough shape of a Google sign-in token. Anything else is refused locally,
# before the Broker spends a call to Google on it.
_SIGN_IN_TOKEN_SHAPE_RE: Final[re.Pattern[str]] = re.compile(
    r"^[A-Za-z0-9._~+/=-]{20,4096}$"
)
# Used only when client Google sign-in is switched on. Compared with
# `_APPROVE_CSP` it additionally allows exactly what Google Identity Services
# documents it needs, all under https://accounts.google.com/gsi/: the sign-in
# script, its stylesheet, its network calls, and its frame.
_APPROVE_CSP_WITH_SIGNIN: Final[str] = (
    "default-src 'none'; "
    "script-src 'unsafe-inline' https://accounts.google.com/gsi/client; "
    "style-src 'unsafe-inline' https://accounts.google.com/gsi/style; "
    "connect-src 'self' https://accounts.google.com/gsi/; "
    "frame-src https://accounts.google.com/gsi/; "
    "frame-ancestors 'none'"
)


class PayloadTooLargeError(Exception):
  """Raised when Content-Length exceeds `_MAX_REQUEST_BODY_BYTES` (413)."""


class ClientSignInError(Exception):
  """A client Google sign-in problem, reported with a fixed plain message.

  Only ever raised AFTER the secret approval link has been verified, so these
  replies tell a stranger nothing about whether an offer exists. The message
  never includes the expected email, the project, or any token.
  """

  def __init__(
      self, status_code: int, code: str, message: str, signed_in_as: str = ""
  ) -> None:
    super().__init__(message)
    self.status_code = status_code
    self.code = code
    self.signed_in_as = signed_in_as


def _format_iso_utc(timestamp: datetime) -> str:
  """Formats a datetime in UTC ISO-8601 notation with a trailing Z."""
  return timestamp.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def _parse_utc_timestamp(raw: str, field_name: str) -> datetime:
  """Parses a timezone-aware ISO-8601 timestamp into UTC `datetime`."""
  cleaned = (raw or "").strip()
  if not cleaned:
    raise ValueError(f"{field_name} ISO-8601 UTC timestamp is required.")
  try:
    parsed = datetime.fromisoformat(cleaned.replace("Z", "+00:00"))
  except ValueError as err:
    raise ValueError(
        f"Invalid {field_name} timestamp {cleaned!r}; expected ISO-8601 UTC."
    ) from err
  if parsed.tzinfo is None:
    raise ValueError(
        f"{field_name} timestamp must include a timezone (e.g. trailing 'Z')."
    )
  return parsed.astimezone(timezone.utc)


def _parse_int_field(
    payload: dict[str, Any], field: str, default: int | None = 0
) -> int:
  """Strictly parses an integer JSON field, rejecting booleans and invalid types."""
  value = payload.get(field)
  if value is None:
    if default is None:
      raise ValueError(f"{field} integer is required.")
    return default
  if isinstance(value, bool):
    raise ValueError(f"{field} must be an integer, not a boolean.")
  if isinstance(value, int):
    return value
  if isinstance(value, str):
    stripped = value.strip()
    if stripped and (
        stripped.isdigit()
        or (stripped.startswith("-") and stripped[1:].isdigit())
    ):
      return int(stripped)
  raise ValueError(f"{field} must be an integer.")


def _extract_balc_id(balc_name: str, billing_account_id: str) -> str:
  """Validates a BALC resource name belongs to `billing_account_id` and returns its ID."""
  prefix = f"billingAccounts/{billing_account_id}/billingAccountLicenseConfigs/"
  if not balc_name.startswith(prefix):
    raise ValueError(
        f"balcName must start with {prefix!r}."
    )
  balc_id = balc_name[len(prefix) :]
  if (
      not balc_id
      or "/" in balc_id
      or ".." in balc_id
      or "__" in balc_id
      or not _BALC_ID_RE.match(balc_id)
  ):
    raise ValueError(f"Invalid billingAccountLicenseConfig ID in {balc_name!r}.")
  return balc_id


def is_valid_allocation_id(allocation_id: str) -> bool:
  """Returns True iff `allocation_id` matches the strict deterministic doc ID format."""
  if not allocation_id or "/" in allocation_id or "\\" in allocation_id or ".." in allocation_id:
    return False
  return bool(_ALLOCATION_ID_RE.match(allocation_id))


def make_allocation_id(balc_id: str, project_number: str, location: str) -> str:
  """Builds the deterministic URL-safe allocation document ID."""
  return f"{balc_id}__{project_number}__{location}"


class BrokerStore:
  """Multi-pool Broker state machine over `BrokerRepository` (Firestore/SQLite)."""

  def __init__(
      self,
      repository: BrokerRepository,
      de_client: DiscoveryEngineClient,
      billing_account_id: str,
      signing_secret: str,
      demo_mode: bool = False,
      clock: Callable[[], datetime] | None = None,
      previous_signing_secret: str = "",
      approval_link_ttl_days: int = _DEFAULT_APPROVAL_TTL_DAYS,
      heartbeat_max_age_seconds: int = _DEFAULT_HEARTBEAT_MAX_AGE_SECONDS,
      heartbeat_max_future_skew_seconds: int = _DEFAULT_HEARTBEAT_MAX_FUTURE_SKEW_SECONDS,
      stale_claim_seconds: int = _DEFAULT_STALE_CLAIM_SECONDS,
      sender_display_name: str = "",
      require_recipient_email: bool = False,
  ) -> None:
    if not billing_account_id:
      raise ValueError("billing_account_id is required.")
    if not signing_secret:
      raise ValueError("signing_secret is required.")
    if not (1 <= int(approval_link_ttl_days) <= _MAX_APPROVAL_TTL_DAYS):
      raise ValueError(
          f"approval_link_ttl_days must be between 1 and {_MAX_APPROVAL_TTL_DAYS}."
      )
    if int(heartbeat_max_age_seconds) < 60:
      raise ValueError("heartbeat_max_age_seconds must be at least 60.")
    self._repo = repository
    self._de_client = de_client
    self._billing_account_id = billing_account_id
    self._signing_secret = signing_secret
    prev = (previous_signing_secret or "").strip()
    self._previous_signing_secret = prev if prev and prev != signing_secret else ""
    self._approval_ttl_days = int(approval_link_ttl_days)
    self._heartbeat_max_age_seconds = int(heartbeat_max_age_seconds)
    self._heartbeat_max_future_skew_seconds = max(
        0, int(heartbeat_max_future_skew_seconds)
    )
    self._stale_claim_seconds = max(60, int(stale_claim_seconds))
    self._demo_mode = bool(demo_mode)
    self._require_recipient_email = bool(require_recipient_email)
    self._clock = clock or (lambda: datetime.now(timezone.utc))
    # Name shown to clients as who their seats are from. Whitespace is
    # collapsed and the length capped; it is never a billing ID or an email
    # unless the operator deliberately sets one.
    cleaned_name = " ".join((sender_display_name or "").split())
    self._sender_display_name = (
        cleaned_name[:_MAX_SENDER_DISPLAY_NAME_LEN] or _DEFAULT_SENDER_DISPLAY_NAME
    )

  def derive_project_heartbeat_secret(self, project_number: str) -> str:
    """Returns the per-project derived HMAC key (`whsec_<32-hex>`) using current secret."""
    return derive_heartbeat_secret(self._signing_secret, project_number)

  def _sign_approval(
      self,
      allocation_id: str,
      project_number: str,
      pending_seats: int,
      approval_nonce: str,
      secret: str | None = None,
  ) -> str:
    return sign_approval_token(
        secret or self._signing_secret,
        allocation_id,
        project_number,
        pending_seats,
        approval_nonce,
    )

  def _verify_approval_token(
      self,
      allocation_id: str,
      project_number: str,
      pending_seats: int,
      approval_nonce: str,
      candidate_token: str,
  ) -> bool:
    """Verifies an approval token against current secret and optional previous secret."""
    expected_current = self._sign_approval(
        allocation_id,
        project_number,
        pending_seats,
        approval_nonce,
        secret=self._signing_secret,
    )
    if hmac.compare_digest(candidate_token, expected_current):
      return True
    if self._previous_signing_secret:
      expected_prev = self._sign_approval(
          allocation_id,
          project_number,
          pending_seats,
          approval_nonce,
          secret=self._previous_signing_secret,
      )
      if hmac.compare_digest(candidate_token, expected_prev):
        return True
    return False

  def _verify_heartbeat_signature(
      self, project_number: str, raw_body: bytes, signature_hex: str
  ) -> bool:
    """Verifies a heartbeat HMAC against current secret and optional previous secret."""
    if not signature_hex:
      return False
    expected_current = compute_heartbeat_signature(
        derive_heartbeat_secret(self._signing_secret, project_number), raw_body
    )
    if hmac.compare_digest(signature_hex, expected_current):
      return True
    if self._previous_signing_secret:
      expected_prev = compute_heartbeat_signature(
          derive_heartbeat_secret(self._previous_signing_secret, project_number),
          raw_body,
      )
      if hmac.compare_digest(signature_hex, expected_prev):
        return True
    return False

  def _is_approval_expired(self, alloc: dict[str, Any]) -> bool:
    expires_raw = str(alloc.get("approvalExpiresAt") or "").strip()
    if not expires_raw:
      return False
    try:
      expires_dt = _parse_utc_timestamp(expires_raw, "approvalExpiresAt")
    except ValueError:
      return True
    return self._clock().astimezone(timezone.utc) >= expires_dt

  @staticmethod
  def _public_allocation(alloc: dict[str, Any]) -> dict[str, Any]:
    """Serializes an allocation for `/api/overview` (zero secrets).

    When no Reaper usage report has ever arrived (`lastHeartbeatAt == ""`),
    `assignedSeats`, `active30dSeats`, and `reclaimableSeats` are returned as
    `None` (`null` in JSON) instead of assuming every seat is unused.
    """
    allocated = int(alloc["allocatedSeats"])
    usage_reported = bool(alloc["lastHeartbeatAt"])
    if usage_reported:
      assigned: int | None = int(alloc["assignedSeats"])
      active_30d: int | None = int(alloc["active30dSeats"])
      reclaimable: int | None = max(0, allocated - assigned)
    else:
      assigned = None
      active_30d = None
      reclaimable = None
    return {
        "id": alloc["id"],
        "balcName": alloc["balcName"],
        "balcId": alloc["balcId"],
        "recipientName": alloc["recipientName"],
        "projectNumber": alloc["projectNumber"],
        "location": alloc["location"],
        "recipientAdminEmail": alloc["recipientAdminEmail"],
        "licenseConfigName": alloc["licenseConfigName"],
        "allocatedSeats": allocated,
        "pendingSeats": int(alloc["pendingSeats"]),
        "approvalExpiresAt": str(alloc.get("approvalExpiresAt") or ""),
        "stagedBy": str(alloc.get("stagedBy") or ""),
        "decidedAt": str(alloc.get("decidedAt") or ""),
        "decidedBy": str(alloc.get("decidedBy") or ""),
        "assignedSeats": assigned,
        "active30dSeats": active_30d,
        "reclaimableSeats": reclaimable,
        "lastHeartbeatAt": alloc["lastHeartbeatAt"],
        "status": alloc["status"],
        "createdAt": alloc["createdAt"],
    }

  def get_overview(self) -> dict[str, Any]:
    """Returns all BA-1 pools, allocations, and retraction queue (zero secrets)."""
    configs = self._de_client.list_pool_configs(self._billing_account_id)
    if not configs:
      raise LookupError(
          f"No BillingAccountLicenseConfig found on "
          f"billingAccounts/{self._billing_account_id}. "
          "Purchase a prepaid Gemini Enterprise Standard/Plus subscription or "
          "explicitly deploy with DEMO_MODE=true."
      )

    now = self._clock().astimezone(timezone.utc)
    raw_allocs = self._repo.list_allocations()
    public_allocs = [self._public_allocation(a) for a in raw_allocs]
    alloc_by_id = {a["id"]: a for a in public_allocs}

    pools: list[dict[str, Any]] = []
    for balc in configs:
      balc_name = str(balc["name"])
      balc_id = balc_name.rsplit("/", maxsplit=1)[-1]
      total_seats = int(balc.get("licenseCount") or 0)
      distributed_seats = sum(
          int(v) for v in (balc.get("licenseConfigDistributions") or {}).values()
      )
      settings = balc.get("retractionLimitSettings") or {}
      override_raw = settings.get("overrideExpirationTime")
      last_retract_raw = settings.get("lastRetractionTime")

      override_active = bool(
          override_raw
          and now < datetime.fromisoformat(override_raw.replace("Z", "+00:00"))
      )
      slot_used_today = bool(
          not override_active
          and last_retract_raw
          and now.astimezone(_PST_TZ).date()
          <= datetime.fromisoformat(last_retract_raw.replace("Z", "+00:00"))
          .astimezone(_PST_TZ)
          .date()
      )

      pool_allocs = [a for a in public_allocs if a["balcName"] == balc_name]
      display_name = str(
          balc.get("displayName")
          or balc.get("subscriptionDisplayName")
          or balc_id
      )
      pools.append({
          "billingAccountId": self._billing_account_id,
          "balcName": balc_name,
          "balcId": balc_id,
          "displayName": display_name,
          "totalSeats": total_seats,
          "distributedSeats": distributed_seats,
          "availableSeats": total_seats - distributed_seats,
          "active30dAcrossTargets": sum(
              int(a["active30dSeats"])
              for a in pool_allocs
              if a["active30dSeats"] is not None
          ),
          "reclaimableAcrossTargets": sum(
              int(a["reclaimableSeats"])
              for a in pool_allocs
              if a["reclaimableSeats"] is not None
          ),
          "currentPstDate": now.astimezone(_PST_TZ).date().isoformat(),
          "retractionSlotAvailableToday": (
              override_active or not slot_used_today
          ),
          "retractionOverrideActive": override_active,
      })

    queue: list[dict[str, Any]] = []
    for item in self._repo.list_retractions():
      alloc = alloc_by_id.get(item["allocationId"], {})
      queue.append({
          "id": item["id"],
          "balcName": item["balcName"],
          "allocationId": item["allocationId"],
          "recipientName": alloc.get("recipientName", ""),
          "projectNumber": alloc.get("projectNumber", ""),
          "location": alloc.get("location", ""),
          "seatsToRetract": int(item["seatsToRetract"]),
          "fullRetract": bool(item["fullRetract"]),
          "reason": item["reason"],
          "enqueuedBy": str(item.get("enqueuedBy") or ""),
          "status": item["status"],
          "detail": item["detail"],
          "createdAt": item["createdAt"],
          "executedAt": item["executedAt"],
      })

    return {
        "demoMode": self._demo_mode,
        "recipientSignInRequired": self._require_recipient_email,
        "billingAccountId": self._billing_account_id,
        "pools": pools,
        "allocations": public_allocs,
        "retractionQueue": queue,
    }

  def _resolve_balc_name(self, balc_name: str) -> tuple[str, str]:
    """Resolves and validates `balcName` (omissible only if BA-1 has 1 pool)."""
    cleaned = balc_name.strip()
    if not cleaned:
      configs = self._de_client.list_pool_configs(self._billing_account_id)
      if len(configs) == 1:
        cleaned = str(configs[0]["name"])
      elif not configs:
        raise ValueError(
            f"No BillingAccountLicenseConfig pools found on {self._billing_account_id}."
        )
      else:
        raise ValueError(
            "balcName is required when multiple pools exist on this billing account."
        )
    balc_id = _extract_balc_id(cleaned, self._billing_account_id)
    return cleaned, balc_id

  def stage_allocation(
      self,
      recipient_name: str,
      project_number: str,
      location: str,
      seat_count: int,
      recipient_admin_email: str = "",
      balc_name: str = "",
      public_origin: str = "",
      staged_by: str = "",
  ) -> dict[str, Any]:
    """Stages a seat allocation or top-up awaiting Recipient HMAC approval.

    When staging additional seats on an existing ACTIVE allocation, updates
    only `pendingSeats`, `recipientAdminEmail`, `approvalNonce`,
    `approvalExpiresAt`, and `stagedBy`, preserving `allocatedSeats`,
    `licenseConfigName`, `status`, and heartbeat counts.
    """
    if not recipient_name:
      raise ValueError("recipientName is required.")
    if len(recipient_name) > _MAX_RECIPIENT_NAME_LEN:
      raise ValueError(
          f"recipientName must be at most {_MAX_RECIPIENT_NAME_LEN} characters."
      )
    if len(recipient_admin_email) > _MAX_EMAIL_LEN:
      raise ValueError(
          f"recipientAdminEmail must be at most {_MAX_EMAIL_LEN} characters."
      )
    if self._require_recipient_email and not recipient_admin_email:
      raise ValueError(
          "recipientAdminEmail is required: the client must sign in with "
          "this exact Google account to accept."
      )
    if recipient_admin_email and not is_valid_email_address(
        recipient_admin_email
    ):
      raise ValueError("recipientAdminEmail must be a valid email address.")
    if not _PROJECT_NUMBER_RE.match(project_number):
      raise ValueError("projectNumber must be 1-20 ASCII digits.")
    if location not in _ALLOWED_LOCATIONS:
      raise ValueError("location must be one of: global, us, eu.")
    if seat_count <= 0 or seat_count > _MAX_SEAT_COUNT:
      raise ValueError(
          f"seatCount must be between 1 and {_MAX_SEAT_COUNT}."
      )

    resolved_balc_name, balc_id = self._resolve_balc_name(balc_name)
    allocation_id = make_allocation_id(balc_id, project_number, location)
    approval_nonce = secrets.token_hex(8)
    now = self._clock().astimezone(timezone.utc)
    now_iso = _format_iso_utc(now)
    approval_expires_at = _format_iso_utc(
        now + timedelta(days=self._approval_ttl_days)
    )

    def _stage_tx(
        current: dict[str, Any] | None,
    ) -> tuple[dict[str, Any], dict[str, Any]]:
      if current is not None:
        updated = dict(current)
        updated["pendingSeats"] = int(seat_count)
        if recipient_admin_email:
          updated["recipientAdminEmail"] = recipient_admin_email
        updated["approvalNonce"] = approval_nonce
        updated["approvalExpiresAt"] = approval_expires_at
        if staged_by:
          updated["stagedBy"] = staged_by
        if int(current["allocatedSeats"]) <= 0:
          updated["recipientName"] = recipient_name
          updated["recipientAdminEmail"] = recipient_admin_email
          updated["status"] = "PENDING_APPROVAL"
      else:
        updated = {
            "id": allocation_id,
            "balcName": resolved_balc_name,
            "balcId": balc_id,
            "recipientName": recipient_name,
            "projectNumber": project_number,
            "location": location,
            "recipientAdminEmail": recipient_admin_email,
            "licenseConfigName": "",
            "allocatedSeats": 0,
            "pendingSeats": int(seat_count),
            "approvalNonce": approval_nonce,
            "approvalExpiresAt": approval_expires_at,
            "stagedBy": staged_by,
            "decidedAt": "",
            "decidedBy": "",
            "assignedSeats": 0,
            "active30dSeats": 0,
            "lastHeartbeatAt": "",
            "status": "PENDING_APPROVAL",
            "createdAt": now_iso,
        }
      return updated, updated

    saved = self._repo.run_allocation_transaction(allocation_id, _stage_tx)
    approval_token = self._sign_approval(
        allocation_id, project_number, int(seat_count), approval_nonce
    )
    approval_path = (
        f"/approve?id={quote(allocation_id, safe='')}#token={approval_token}"
    )
    origin = public_origin.rstrip("/")
    approval_url = f"{origin}{approval_path}" if origin else approval_path
    heartbeat_secret = self.derive_project_heartbeat_secret(project_number)

    logger.info(
        "Staged %d seats for allocation %s (project %s, %s, expires %s)",
        seat_count,
        allocation_id,
        project_number,
        location,
        approval_expires_at,
    )
    return {
        "allocationId": allocation_id,
        "balcName": resolved_balc_name,
        "status": saved["status"],
        "pendingSeats": int(seat_count),
        "approvalToken": approval_token,
        "approvalPath": approval_path,
        "approvalUrl": approval_url,
        "approvalExpiresAt": approval_expires_at,
        "heartbeatSecret": heartbeat_secret,
    }

  def get_handoff(
      self, allocation_id: str, public_origin: str = ""
  ) -> dict[str, Any]:
    """Returns Buyer-only handoff metadata and derived per-project heartbeat secret."""
    if not is_valid_allocation_id(allocation_id):
      raise ValueError("Invalid allocationId format.")
    alloc = self._repo.get_allocation(allocation_id)
    if alloc is None:
      raise KeyError(f"Allocation {allocation_id!r} not found.")

    pending_seats = int(alloc["pendingSeats"])
    approval_nonce = str(alloc["approvalNonce"])
    if pending_seats > 0 and approval_nonce:
      approval_token = self._sign_approval(
          allocation_id,
          alloc["projectNumber"],
          pending_seats,
          approval_nonce,
      )
      approval_path = (
          f"/approve?id={quote(allocation_id, safe='')}#token={approval_token}"
      )
      origin = public_origin.rstrip("/")
      approval_url = f"{origin}{approval_path}" if origin else approval_path
      approval_expires_at = str(alloc.get("approvalExpiresAt") or "")
    else:
      approval_token = ""
      approval_path = ""
      approval_url = ""
      approval_expires_at = ""

    return {
        "allocationId": alloc["id"],
        "balcName": alloc["balcName"],
        "projectNumber": alloc["projectNumber"],
        "location": alloc["location"],
        "recipientName": alloc["recipientName"],
        "licenseConfigName": alloc["licenseConfigName"],
        "status": alloc["status"],
        "pendingSeats": pending_seats,
        "approvalToken": approval_token,
        "approvalPath": approval_path,
        "approvalUrl": approval_url,
        "approvalExpiresAt": approval_expires_at,
        "heartbeatSecret": self.derive_project_heartbeat_secret(
            alloc["projectNumber"]
        ),
    }

  def cancel_allocation(
      self, allocation_id: str, cancelled_by: str = ""
  ) -> dict[str, Any]:
    """Cancels a staged pending offer from the Buyer side.

    Preserves `ACTIVE` status when cancelling a top-up on an already-active
    allocation; transitions unallocated offers to `CANCELLED`.
    """
    if not is_valid_allocation_id(allocation_id):
      raise ValueError("Invalid allocationId format.")
    now_iso = _format_iso_utc(self._clock())

    def _cancel_tx(
        current: dict[str, Any] | None,
    ) -> tuple[dict[str, Any], dict[str, Any]]:
      if current is None:
        raise KeyError(f"Allocation {allocation_id!r} not found.")
      pending_seats = int(current["pendingSeats"])
      if pending_seats <= 0:
        raise ValueError("Allocation has no pending offer to cancel.")
      updated = dict(current)
      updated["pendingSeats"] = 0
      updated["approvalNonce"] = ""
      updated["approvalExpiresAt"] = ""
      updated["decidedAt"] = now_iso
      updated["decidedBy"] = cancelled_by
      updated["status"] = (
          "ACTIVE" if int(current["allocatedSeats"]) > 0 else "CANCELLED"
      )
      return updated, {
          "allocationId": allocation_id,
          "status": updated["status"],
          "cancelledSeats": pending_seats,
      }

    result = self._repo.run_allocation_transaction(allocation_id, _cancel_tx)
    logger.info(
        "Cancelled %d pending seats for allocation %s (status=%s, by=%s)",
        result["cancelledSeats"],
        allocation_id,
        result["status"],
        cancelled_by or "buyer",
    )
    return result

  def _record_seat_grant(
      self, allocation_id: str, project_number: str, seats: int, accepted_at: str
  ) -> None:
    """Adds one line to the client's "seats you received" history."""
    try:
      self._repo.insert_seat_grant({
          "id": f"grant_{uuid.uuid4().hex[:12]}",
          "allocationId": allocation_id,
          "projectNumber": project_number,
          "seats": int(seats),
          "acceptedAt": accepted_at,
      })
    except Exception:  # pylint: disable=broad-except
      # The seats have already moved. A missing history line must not turn a
      # successful accept into an error; the seat totals stay correct.
      logger.warning(
          "Could not record seat history for allocation %s",
          allocation_id,
          exc_info=True,
      )

  def _pool_display_names(self) -> dict[str, str]:
    """Maps pool resource name to its friendly name (empty on API trouble)."""
    try:
      configs = self._de_client.list_pool_configs(self._billing_account_id)
    except Exception:  # pylint: disable=broad-except
      logger.debug("Pool display names unavailable for client seats view")
      return {}
    return {
        str(cfg.get("name") or ""): str(
            cfg.get("displayName") or cfg.get("subscriptionDisplayName") or ""
        )
        for cfg in configs
    }

  def _completed_returns(
      self, allocation_ids: set[str]
  ) -> list[dict[str, Any]]:
    """Lists finished seat returns as `{allocationId, seats, returnedAt}`.

    Returns processed together in one run share the same allocation and time.
    If that run included a "return everything" request, its seat count already
    covers the smaller requests, so the run counts once instead of adding up.
    """
    runs: dict[tuple[str, str], list[dict[str, Any]]] = {}
    for item in self._repo.list_completed_retractions(sorted(allocation_ids)):
      runs.setdefault((item["allocationId"], item["executedAt"]), []).append(item)
    returns: list[dict[str, Any]] = []
    for (allocation_id, returned_at), items in runs.items():
      full = [int(i["seatsToRetract"]) for i in items if i["fullRetract"]]
      seats = max(full) if full else sum(int(i["seatsToRetract"]) for i in items)
      returns.append({
          "allocationId": allocation_id,
          "seats": seats,
          "returnedAt": returned_at,
      })
    return returns

  def get_client_seats(self, project_number: str) -> dict[str, Any]:
    """Builds the read-only "Your seats" summary for one client project.

    Contains seat counts, pool names, and dates only: no sender emails, no
    billing account ID, nothing about the client's individual users, and no
    accept link, approval token, or internal record ID. A waiting offer is
    listed so the viewer knows about it, but only the person it was sent to
    can open it, using the invite link they received. It
    writes nothing. A project with no records raises the same error as every
    other refusal, so nobody can learn whether a client exists.
    """
    if not _PROJECT_NUMBER_RE.match(project_number):
      raise PermissionError(_UNIFORM_CLIENT_VIEW_ERROR)
    allocs = [
        alloc
        for location in sorted(_ALLOWED_LOCATIONS)
        for alloc in self._repo.find_allocations_by_project(
            project_number, location
        )
    ]
    if not allocs:
      raise PermissionError(_UNIFORM_CLIENT_VIEW_ERROR)

    by_id = {alloc["id"]: alloc for alloc in allocs}
    pool_names = self._pool_display_names()

    def pool_label(allocation_id: str) -> str:
      return pool_names.get(by_id[allocation_id]["balcName"]) or _GENERIC_POOL_LABEL

    grants = [
        g
        for g in self._repo.list_seat_grants(project_number)
        if g["allocationId"] in by_id
    ]
    returns = self._completed_returns(set(by_id))

    received = [
        {
            "seats": g["seats"],
            "pool": pool_label(g["allocationId"]),
            "acceptedAt": g["acceptedAt"],
        }
        for g in grants
    ]
    holdings: list[dict[str, Any]] = []
    offers: list[dict[str, Any]] = []
    for alloc in allocs:
      alloc_id = alloc["id"]
      held = int(alloc["allocatedSeats"])
      # Seats accepted before history was kept have no dated line. Work out how
      # many there are so the list still adds up: held + returned - recorded.
      recorded = sum(g["seats"] for g in grants if g["allocationId"] == alloc_id)
      given_back = sum(r["seats"] for r in returns if r["allocationId"] == alloc_id)
      earlier = held + given_back - recorded
      if earlier > 0:
        received.append(
            {"seats": earlier, "pool": pool_label(alloc_id), "acceptedAt": ""}
        )

      if held > 0:
        reported = bool(alloc["lastHeartbeatAt"])
        holdings.append({
            "pool": pool_label(alloc_id),
            "region": alloc["location"],
            "seats": held,
            "assigned": int(alloc["assignedSeats"]) if reported else None,
            "usedLast30Days": int(alloc["active30dSeats"]) if reported else None,
            "usageReportedAt": alloc["lastHeartbeatAt"],
        })

      waiting = int(alloc["pendingSeats"])
      if (
          waiting > 0
          and alloc["approvalNonce"]
          and not self._is_approval_expired(alloc)
      ):
        offers.append({
            "seats": waiting,
            "pool": pool_label(alloc_id),
            "expiresAt": str(alloc.get("approvalExpiresAt") or ""),
        })

    received.sort(key=lambda item: item["acceptedAt"], reverse=True)
    returned = sorted(
        (
            {
                "seats": r["seats"],
                "pool": pool_label(r["allocationId"]),
                "returnedAt": r["returnedAt"],
            }
            for r in returns
        ),
        key=lambda item: item["returnedAt"],
        reverse=True,
    )
    newest = max(allocs, key=lambda alloc: alloc["createdAt"])
    return {
        "from": self._sender_display_name,
        "clientName": newest["recipientName"],
        "projectNumber": project_number,
        "seatsHeld": sum(h["seats"] for h in holdings),
        "seatsWaiting": sum(o["seats"] for o in offers),
        "seatsReturned": sum(r["seats"] for r in returned),
        "holdings": holdings,
        "offers": offers,
        "received": received,
        "returned": returned,
        "demoMode": self._demo_mode,
    }

  def _lookup_pool_display_name(self, balc_name: str, fallback: str) -> str:
    """Resolves a human-friendly pool name without failing `/approval` on API blips."""
    try:
      configs = self._de_client.list_pool_configs(self._billing_account_id)
      for cfg in configs:
        if str(cfg.get("name") or "") == balc_name:
          return str(
              cfg.get("displayName")
              or cfg.get("subscriptionDisplayName")
              or fallback
          )
    except Exception:  # pylint: disable=broad-except
      logger.debug("Pool displayName lookup skipped for %s", balc_name)
    return fallback

  def get_pending_approval_target(
      self, allocation_id: str, approval_token: str
  ) -> dict[str, str]:
    """Checks the secret approval link and says who may act on the offer.

    Read-only. Returns the target `projectNumber` and the `recipientAdminEmail`
    the sender named, so the caller can verify the client's Google sign-in
    BEFORE any summary is shown or any seats move. Raises the same uniform
    `403` as every other approval-link failure.
    """
    alloc = self._load_pending_allocation(allocation_id, approval_token)
    return {
        "projectNumber": str(alloc["projectNumber"]),
        "recipientAdminEmail": str(alloc["recipientAdminEmail"] or "").strip(),
    }

  def get_approval_summary(
      self, allocation_id: str, approval_token: str
  ) -> dict[str, Any]:
    """Returns a single allocation's safe summary for the Recipient `/approve` page.

    Validates `allocation_id` and `approval_token` syntax before touching the
    repository, and returns a uniform `403` for invalid, missing, or used links.
    """
    alloc = self._load_pending_allocation(allocation_id, approval_token)
    pending_seats = int(alloc["pendingSeats"])
    pool_display_name = self._lookup_pool_display_name(
        alloc["balcName"], alloc["balcId"]
    )
    return {
        "allocationId": alloc["id"],
        "balcName": alloc["balcName"],
        "poolDisplayName": pool_display_name,
        "recipientName": alloc["recipientName"],
        "projectNumber": alloc["projectNumber"],
        "location": alloc["location"],
        "recipientAdminEmail": alloc["recipientAdminEmail"],
        "allocatedSeats": int(alloc["allocatedSeats"]),
        "pendingSeats": pending_seats,
        "approvalExpiresAt": str(alloc.get("approvalExpiresAt") or ""),
        "status": alloc["status"],
        "demoMode": self._demo_mode,
    }

  def _load_pending_allocation(
      self, allocation_id: str, approval_token: str
  ) -> dict[str, Any]:
    """Loads a pending allocation iff the secret approval link is valid."""
    if not is_valid_allocation_id(allocation_id) or not _APPROVAL_TOKEN_RE.match(
        approval_token
    ):
      raise PermissionError(_UNIFORM_APPROVAL_ERROR)

    alloc = self._repo.get_allocation(allocation_id)
    if alloc is None:
      raise PermissionError(_UNIFORM_APPROVAL_ERROR)

    pending_seats = int(alloc["pendingSeats"])
    approval_nonce = str(alloc["approvalNonce"])
    if pending_seats <= 0 or not approval_nonce or self._is_approval_expired(alloc):
      raise PermissionError(_UNIFORM_APPROVAL_ERROR)

    if not self._verify_approval_token(
        allocation_id,
        alloc["projectNumber"],
        pending_seats,
        approval_nonce,
        approval_token,
    ):
      raise PermissionError(_UNIFORM_APPROVAL_ERROR)
    return alloc

  def decide_allocation(
      self,
      allocation_id: str,
      approval_token: str,
      approve: bool,
      decided_by: str = "",
  ) -> dict[str, Any]:
    """Approves or rejects a staged handshake using a two-phase transaction.

    Pre-validates `allocation_id` and 32-hex `approval_token` before hitting
    storage and returns a uniform `403` for not-found, no-pending, expired, or
    bad-token so unauthenticated callers cannot enumerate allocation state.

    `decided_by` is the client's Google-verified email (empty when client
    sign-in is switched off). When given, it is re-checked against the
    allocation's `recipientAdminEmail` inside the claiming transaction and
    recorded as `decidedBy` next to `decidedAt`.
    """
    decided_by_email = (decided_by or "").strip().lower()
    if not is_valid_allocation_id(allocation_id) or not _APPROVAL_TOKEN_RE.match(
        approval_token
    ):
      raise PermissionError(_UNIFORM_APPROVAL_ERROR)

    now_iso = _format_iso_utc(self._clock())

    def _claim_tx(
        current: dict[str, Any] | None,
    ) -> tuple[dict[str, Any], dict[str, Any]]:
      if current is None:
        raise PermissionError(_UNIFORM_APPROVAL_ERROR)
      pending_seats = int(current["pendingSeats"])
      approval_nonce = str(current["approvalNonce"])
      if (
          pending_seats <= 0
          or not approval_nonce
          or self._is_approval_expired(current)
      ):
        raise PermissionError(_UNIFORM_APPROVAL_ERROR)

      if not self._verify_approval_token(
          allocation_id,
          current["projectNumber"],
          pending_seats,
          approval_nonce,
          approval_token,
      ):
        raise PermissionError(_UNIFORM_APPROVAL_ERROR)

      if decided_by_email:
        named_email = str(current.get("recipientAdminEmail") or "").strip().lower()
        if not named_email or not hmac.compare_digest(
            decided_by_email.encode("utf-8"), named_email.encode("utf-8")
        ):
          raise PermissionError(_UNIFORM_APPROVAL_ERROR)

      updated = dict(current)
      updated["pendingSeats"] = 0
      updated["approvalNonce"] = ""
      updated["approvalExpiresAt"] = ""
      updated["decidedAt"] = now_iso
      updated["decidedBy"] = decided_by_email
      if not approve:
        updated["status"] = (
            "ACTIVE" if int(current["allocatedSeats"]) > 0 else "REJECTED"
        )
      claimed = {
          "balcName": current["balcName"],
          "projectNumber": current["projectNumber"],
          "location": current["location"],
          "licenseConfigName": current["licenseConfigName"],
          "pendingSeats": pending_seats,
          "approvalNonce": approval_nonce,
          "approvalExpiresAt": str(current.get("approvalExpiresAt") or ""),
          "previousDecidedAt": str(current.get("decidedAt") or ""),
          "previousDecidedBy": str(current.get("decidedBy") or ""),
          "previousStatus": current["status"],
          "finalRejectStatus": updated["status"],
      }
      return updated, claimed

    claimed = self._repo.run_allocation_transaction(allocation_id, _claim_tx)

    if not approve:
      logger.info("Recipient rejected staged seats for allocation %s", allocation_id)
      return {
          "allocationId": allocation_id,
          "status": claimed["finalRejectStatus"],
      }

    existing_lc = str(claimed["licenseConfigName"] or "")
    existing_lc_id = (
        existing_lc.rsplit("/", maxsplit=1)[-1] if existing_lc else ""
    )
    try:
      license_config = self._de_client.distribute_seats(
          balc_name=claimed["balcName"],
          target_project_number=claimed["projectNumber"],
          location=claimed["location"],
          seat_count=int(claimed["pendingSeats"]),
          license_config_id=existing_lc_id,
      )
    except Exception:
      # Restore pending handshake so the recipient can retry after upstream failure.
      def _rollback_tx(
          current: dict[str, Any] | None,
      ) -> tuple[dict[str, Any] | None, None]:
        if current is None:
          return None, None
        if int(current["pendingSeats"]) == 0 and not current["approvalNonce"]:
          restored = dict(current)
          restored["pendingSeats"] = int(claimed["pendingSeats"])
          restored["approvalNonce"] = claimed["approvalNonce"]
          restored["approvalExpiresAt"] = claimed["approvalExpiresAt"]
          restored["decidedAt"] = claimed["previousDecidedAt"]
          restored["decidedBy"] = claimed["previousDecidedBy"]
          restored["status"] = claimed["previousStatus"]
          return restored, None
        return None, None

      self._repo.run_allocation_transaction(allocation_id, _rollback_tx)
      raise

    def _finalize_tx(
        current: dict[str, Any] | None,
    ) -> tuple[dict[str, Any], None]:
      if current is None:
        raise KeyError(f"Allocation {allocation_id!r} not found.")
      finalized = dict(current)
      finalized["licenseConfigName"] = str(license_config["name"])
      finalized["allocatedSeats"] = int(license_config.get("licenseCount") or 0)
      finalized["status"] = "ACTIVE"
      return finalized, None

    self._repo.run_allocation_transaction(allocation_id, _finalize_tx)
    self._record_seat_grant(
        allocation_id, claimed["projectNumber"], claimed["pendingSeats"], now_iso
    )
    logger.info(
        "Approved allocation %s; distributed %d seats to %s",
        allocation_id,
        claimed["pendingSeats"],
        license_config["name"],
    )
    return {
        "allocationId": allocation_id,
        "status": "ACTIVE",
        "licenseConfig": license_config,
    }

  def record_heartbeat(
      self, raw_body: bytes, signature_hex: str
  ) -> dict[str, Any]:
    """Validates and stores a zero-PII seat-utilization heartbeat from a Reaper."""
    try:
      payload = json.loads(raw_body.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as err:
      raise ValueError("Invalid JSON heartbeat payload.") from err

    if not isinstance(payload, dict):
      raise ValueError("Heartbeat payload must be a JSON object.")

    pii_key = find_forbidden_pii_key(payload)
    if pii_key is not None:
      raise ValueError(
          f"PII field {pii_key!r} is forbidden in Broker telemetry payloads."
      )

    project_number = str(payload.get("projectNumber", "")).strip()
    if not _PROJECT_NUMBER_RE.match(project_number):
      raise ValueError("projectNumber must be 1-20 ASCII digits.")

    location = str(payload.get("location", "global")).strip()
    if location not in _ALLOWED_LOCATIONS:
      raise ValueError("location must be one of: global, us, eu.")

    if not self._verify_heartbeat_signature(
        project_number, raw_body, signature_hex
    ):
      raise PermissionError("Invalid target heartbeat HMAC signature.")

    assigned_seats = _parse_int_field(payload, "assignedSeats", default=None)
    active_30d_seats = _parse_int_field(payload, "active30dSeats", default=None)
    if assigned_seats < 0 or active_30d_seats < 0:
      raise ValueError("Seat counts must be non-negative integers.")

    reported_dt = _parse_utc_timestamp(
        str(payload.get("reportedAt") or ""), "reportedAt"
    )
    now = self._clock().astimezone(timezone.utc)
    if reported_dt < now - timedelta(seconds=self._heartbeat_max_age_seconds):
      raise ValueError(
          f"Stale heartbeat: reportedAt is older than "
          f"{self._heartbeat_max_age_seconds}s freshness window."
      )
    if reported_dt > now + timedelta(
        seconds=self._heartbeat_max_future_skew_seconds
    ):
      raise ValueError(
          "Heartbeat reportedAt is too far in the future."
      )
    reported_at = _format_iso_utc(reported_dt)
    license_config = str(payload.get("licenseConfig") or "").strip()

    if license_config:
      alloc = self._repo.find_allocation_by_license_config(license_config)
      if alloc is None:
        raise KeyError(
            f"No allocation registered for licenseConfig {license_config!r}."
        )
      if alloc["projectNumber"] != project_number:
        raise PermissionError(
            "Heartbeat projectNumber does not match target licenseConfig owner."
        )
    else:
      matches = self._repo.find_allocations_by_project(project_number, location)
      if not matches:
        raise KeyError(
            f"No allocation registered for project {project_number!r} ({location})."
        )
      if len(matches) > 1:
        raise ValueError(
            "Multiple pools exist for this (projectNumber, location); "
            "include licenseConfig in heartbeat payload."
        )
      alloc = matches[0]

    allocation_id = alloc["id"]

    def _update_tx(
        current: dict[str, Any] | None,
    ) -> tuple[dict[str, Any], int]:
      if current is None:
        raise KeyError(f"Allocation {allocation_id!r} not found.")
      prev_raw = str(current.get("lastHeartbeatAt") or "").strip()
      if prev_raw:
        try:
          prev_dt = _parse_utc_timestamp(prev_raw, "lastHeartbeatAt")
          if reported_dt <= prev_dt:
            raise ValueError(
                "Stale or replayed heartbeat: reportedAt must be newer than "
                "the last accepted report."
            )
        except ValueError as err:
          if "Stale or replayed heartbeat" in str(err):
            raise
      updated = dict(current)
      updated["assignedSeats"] = assigned_seats
      updated["active30dSeats"] = active_30d_seats
      updated["lastHeartbeatAt"] = reported_at
      reclaimable = max(0, int(updated["allocatedSeats"]) - assigned_seats)
      return updated, reclaimable

    reclaimable = self._repo.run_allocation_transaction(
        allocation_id, _update_tx
    )
    return {
        "accepted": True,
        "allocationId": allocation_id,
        "reclaimableSeats": reclaimable,
    }

  def enqueue_retraction(
      self,
      allocation_id: str,
      seats_to_retract: int = 0,
      full_retract: bool = False,
      reason: str = "Reclaim unassigned seats",
      enqueued_by: str = "",
  ) -> dict[str, Any]:
    """Queues unassigned seats on an active allocation atomically."""
    if not is_valid_allocation_id(allocation_id):
      raise ValueError("Invalid allocationId format.")
    if len(reason) > _MAX_REASON_LEN:
      raise ValueError(f"reason must be at most {_MAX_REASON_LEN} characters.")
    now_iso = _format_iso_utc(self._clock())

    def _build_record(
        alloc: dict[str, Any] | None,
        pending_for_alloc: list[dict[str, Any]],
    ) -> dict[str, Any]:
      if alloc is None or not alloc["licenseConfigName"]:
        raise ValueError(
            "Active allocation with a distributed LicenseConfig required."
        )

      allocated_seats = int(alloc["allocatedSeats"])
      usage_reported = bool(alloc["lastHeartbeatAt"])
      assigned_seats = int(alloc["assignedSeats"]) if usage_reported else 0
      reclaimable = (
          max(0, allocated_seats - assigned_seats)
          if usage_reported
          else allocated_seats
      )
      needed = allocated_seats if full_retract else int(seats_to_retract)
      if needed <= 0:
        raise ValueError("Positive seat count required for retraction.")

      if any(bool(item["fullRetract"]) for item in pending_for_alloc):
        raise ValueError(
            f"A full retraction is already queued for {alloc['recipientName']}."
        )
      already_queued = sum(
          int(item["seatsToRetract"]) for item in pending_for_alloc
      )
      if full_retract:
        if needed > reclaimable:
          raise ValueError(
              f"Cannot retract {needed} seats: only {reclaimable} unassigned in "
              f"{alloc['recipientName']} ({assigned_seats} still assigned)."
          )
      else:
        remaining_capacity = max(0, reclaimable - already_queued)
        if needed > remaining_capacity:
          raise ValueError(
              f"Cannot queue {needed} more seats: only {remaining_capacity} "
              f"unassigned seat(s) remain unqueued in {alloc['recipientName']} "
              f"(reclaimable={reclaimable}, alreadyQueued={already_queued}, "
              f"assigned={assigned_seats})."
          )

      queue_id = f"ret_{uuid.uuid4().hex[:12]}"
      return {
          "id": queue_id,
          "balcName": alloc["balcName"],
          "allocationId": allocation_id,
          "seatsToRetract": needed,
          "fullRetract": bool(full_retract),
          "reason": reason or "Reclaim unassigned seats",
          "enqueuedBy": enqueued_by,
          "status": "QUEUED",
          "detail": "Awaiting daily PST drain",
          "claimedAt": "",
          "createdAt": now_iso,
          "executedAt": "",
      }

    record = self._repo.enqueue_retraction_tx(allocation_id, _build_record)
    return {
        "queueId": record["id"],
        "allocationId": allocation_id,
        "balcName": record["balcName"],
        "status": "QUEUED",
        "seatsToRetract": int(record["seatsToRetract"]),
    }

  def drain_retraction_queue(self, balc_name: str = "") -> dict[str, Any]:
    """Atomically claims and coalesces queued retractions per `(balcName, allocationId)`.

    Tracks the once-per-PST-day Discovery Engine rate limit independently per
    `balcName` so exhausting one pool's daily slot does not block other pools.
    Uses atomic `QUEUED -> IN_PROGRESS` claiming before invoking Discovery
    Engine so concurrent Scheduler/Buyer drains cannot double-retract or
    overwrite each other.
    """
    executed: list[dict[str, Any]] = []
    deferred: list[dict[str, Any]] = []
    failed: list[dict[str, Any]] = []

    pending_items = self._repo.list_pending_retractions(balc_name=balc_name.strip())
    grouped: dict[tuple[str, str], list[dict[str, Any]]] = {}
    for item in pending_items:
      grouped.setdefault((item["balcName"], item["allocationId"]), []).append(item)

    now = self._clock().astimezone(timezone.utc)
    now_iso = _format_iso_utc(now)
    stale_before_iso = _format_iso_utc(
        now - timedelta(seconds=self._stale_claim_seconds)
    )
    exhausted_pools: set[str] = set()

    for (pool_balc_name, alloc_id), items in grouped.items():
      candidate_ids = [item["id"] for item in items]
      claimed_ids = self._repo.claim_retractions(
          candidate_ids,
          claimed_at=now_iso,
          stale_before=stale_before_iso,
      )
      if not claimed_ids:
        continue
      claimed_set = set(claimed_ids)
      claimed_items = [item for item in items if item["id"] in claimed_set]

      alloc = self._repo.get_allocation(alloc_id)
      if alloc is None or not alloc["licenseConfigName"]:
        detail = "Target allocation or LicenseConfig no longer exists."
        self._repo.update_retractions(
            claimed_ids,
            status="FAILED",
            detail=detail,
        )
        failed.append({
            "balcName": pool_balc_name,
            "allocationId": alloc_id,
            "recipientName": alloc["recipientName"] if alloc else "",
            "coalescedIds": claimed_ids,
            "error": detail,
        })
        continue

      if pool_balc_name in exhausted_pools:
        self._repo.update_retractions(
            claimed_ids,
            status="QUEUED_NEXT_PST_DAY",
            detail="Deferred to next PST day (1 retraction/day limit)",
        )
        deferred.append({
            "balcName": pool_balc_name,
            "allocationId": alloc_id,
            "recipientName": alloc["recipientName"],
            "coalescedIds": claimed_ids,
        })
        continue

      is_full = any(bool(item["fullRetract"]) for item in claimed_items)
      total_retract = (
          int(alloc["allocatedSeats"])
          if is_full
          else sum(int(item["seatsToRetract"]) for item in claimed_items)
      )

      try:
        updated_lc = self._de_client.retract_seats(
            balc_name=pool_balc_name,
            license_config_name=str(alloc["licenseConfigName"]),
            location=str(alloc["location"]),
            seat_count=total_retract,
            full_retract=is_full,
        )
      except DiscoveryEngineError as err:
        err_lower = err.message.lower()
        if any(
            phrase in err_lower
            for phrase in ("once per pst day", "retraction limit", "once per day")
        ):
          exhausted_pools.add(pool_balc_name)
          self._repo.update_retractions(
              claimed_ids,
              status="QUEUED_NEXT_PST_DAY",
              detail=err.message,
          )
          deferred.append({
              "balcName": pool_balc_name,
              "allocationId": alloc_id,
              "recipientName": alloc["recipientName"],
              "coalescedIds": claimed_ids,
          })
          continue
        self._repo.update_retractions(
            claimed_ids,
            status="FAILED",
            detail=err.message,
        )
        logger.warning(
            "Retraction failed for allocation %s (%s): %s",
            alloc_id,
            pool_balc_name,
            err.message,
        )
        failed.append({
            "balcName": pool_balc_name,
            "allocationId": alloc_id,
            "recipientName": alloc["recipientName"],
            "coalescedIds": claimed_ids,
            "error": err.message,
        })
        continue

      remaining = int(updated_lc.get("licenseCount") or 0)
      new_status = "WITHDRAWN" if remaining == 0 else "ACTIVE"
      summary = (
          f"Retracted {total_retract} seats ({len(claimed_ids)} item(s)); "
          f"remaining={remaining}."
      )
      self._repo.commit_retraction_execution(
          allocation_id=alloc_id,
          remaining_seats=remaining,
          new_allocation_status=new_status,
          queue_ids=claimed_ids,
          detail=summary,
          executed_at=now_iso,
      )
      executed.append({
          "balcName": pool_balc_name,
          "allocationId": alloc_id,
          "recipientName": alloc["recipientName"],
          "retractedSeats": total_retract,
          "remainingSeats": remaining,
          "licenseConfigState": str(updated_lc.get("state", new_status)),
          "coalescedIds": claimed_ids,
      })

    return {"executed": executed, "deferred": deferred, "failed": failed}


def make_http_handler(
    store: BrokerStore,
    buyer_auth: BuyerAuthVerifier,
    oidc_verifier: OidcTokenVerifier | None = None,
    allowed_origins: frozenset[str] = frozenset(),
    oidc_audience: str = "",
    public_rate_limiter: IpRateLimiter | None = None,
    auth_failure_rate_limiter: IpRateLimiter | None = None,
    client_auth: ClientAuthVerifier | None = None,
    client_oauth_client_id: str = "",
    client_oauth_scopes: str = DEFAULT_CLIENT_SIGNIN_SCOPES,
    client_view_auth: ClientAuthVerifier | None = None,
) -> type[BaseHTTPRequestHandler]:
  """Builds the HTTP handler enforcing Buyer OAuth, CORS, OIDC, rate limits, and HMAC.

  When `client_auth` is given, the Recipient routes (`/approval` and `/decide`)
  additionally require a Google sign-in from the account the sender named,
  with access to the target project. `client_oauth_client_id` and
  `client_oauth_scopes` are handed to the `/approve` page so it can start the
  sign-in; they are never trusted for verification.

  `client_view_auth` guards the read-only "Your seats" page. It is a separate
  verifier so viewing can need a lower project permission than accepting.
  Without it, the seats page refuses everyone.
  """
  signin_client_id = (client_oauth_client_id or "").strip()
  if signin_client_id and not is_valid_oauth_client_id(signin_client_id):
    raise ValueError("client_oauth_client_id is not a Google OAuth client ID.")
  signin_scopes = (client_oauth_scopes or "").strip() or DEFAULT_CLIENT_SIGNIN_SCOPES
  if not is_valid_oauth_scopes(signin_scopes):
    raise ValueError("client_oauth_scopes contains unsupported characters.")
  pub_limiter = public_rate_limiter or IpRateLimiter(
      _DEFAULT_RATE_LIMIT_PUBLIC_PER_MINUTE
  )
  auth_fail_limiter = auth_failure_rate_limiter or IpRateLimiter(
      _DEFAULT_RATE_LIMIT_AUTH_FAILURES_PER_MINUTE
  )

  class BrokerHttpHandler(BaseHTTPRequestHandler):
    """Routes Broker REST APIs and serves the Recipient-only `/approve` page."""

    timeout = _HANDLER_SOCKET_TIMEOUT_SECONDS

    def log_request(self, code: int | str = "-", size: int | str = "-") -> None:
      # Strip query strings so query params never leak into logs.
      clean_path = urlparse(self.path).path
      logger.info("%s %s %s %s", self.command, clean_path, code, size)

    def log_message(self, format_str: str, *args: Any) -> None:
      logger.debug(format_str, *args)

    def _client_ip(self) -> str:
      remote = self.client_address[0] if self.client_address else ""
      return extract_client_ip(self.headers, remote)

    def _cors_origin_or_reject(self) -> tuple[bool, str]:
      origin = (self.headers.get("Origin") or "").strip().rstrip("/")
      if not origin:
        return True, ""
      if is_origin_allowed(origin, allowed_origins, self.headers):
        return True, origin
      self._send_json(403, {"error": "Origin not allowed by CORS policy."}, cors_origin="")
      return False, ""

    def _public_origin(self) -> str:
      return oidc_audience.strip().rstrip("/") or derive_request_origin(self.headers)

    def _require_buyer_auth(self) -> str:
      client_ip = self._client_ip()
      auth_fail_limiter.check_allowed(client_ip)
      try:
        token = extract_bearer_token(self.headers.get("Authorization"))
        return buyer_auth.verify_buyer_token(token) or ""
      except (AuthenticationError, AuthorizationError):
        auth_fail_limiter.record_event(client_ip)
        raise

    def _require_scheduler_or_buyer_auth(self) -> str:
      client_ip = self._client_ip()
      auth_fail_limiter.check_allowed(client_ip)
      try:
        token = extract_bearer_token(self.headers.get("Authorization"))
        if looks_like_jwt(token):
          if oidc_verifier is None:
            raise AuthorizationError(
                "Scheduler OIDC service account is not configured."
            )
          # Never fall through from a failed JWT check to the Billing API.
          oidc_verifier.verify_scheduler_token(token, self._public_origin())
          return "scheduler"
        return buyer_auth.verify_buyer_token(token) or ""
      except (AuthenticationError, AuthorizationError):
        auth_fail_limiter.record_event(client_ip)
        raise

    def _verify_client_signin(self, target: dict[str, str]) -> str:
      """Verifies the client's Google sign-in for an already-validated link.

      Must only be called after the secret approval link has been verified.
      Returns the Google-verified email, or `""` when sign-in is switched off.
      The client's token is read from the request, passed to the verifier, and
      dropped; it is never logged or stored.
      """
      if client_auth is None:
        return ""
      if isinstance(client_auth, UnavailableClientAuthVerifier):
        # Sign-in is required but not set up: say so straight away, rather
        # than asking the client to sign in with nothing to sign in to.
        raise ClientSignInError(
            403,
            "SIGN_IN_UNAVAILABLE",
            "Google sign-in is not set up for this offer yet. Ask your "
            "partner to finish setting it up.",
        )
      expected_email = target["recipientAdminEmail"].strip()
      if not expected_email:
        # Offer was created before an admin email was mandatory: fail closed.
        raise PermissionError(_UNIFORM_APPROVAL_ERROR)
      authorization = (self.headers.get("Authorization") or "").strip()
      if not authorization:
        raise ClientSignInError(
            401, "SIGN_IN_REQUIRED", "Sign in with Google to continue."
        )
      client_ip = self._client_ip()
      auth_fail_limiter.check_allowed(client_ip)
      try:
        token = extract_bearer_token(authorization)
        return client_auth.verify_client(
            token, target["projectNumber"], expected_email
        )
      except ClientSignInUnavailableError:
        raise ClientSignInError(
            403,
            "SIGN_IN_UNAVAILABLE",
            "Google sign-in is not set up for this offer yet. Ask your "
            "partner to finish setting it up.",
        ) from None
      except ClientAccountNotAllowedError as err:
        auth_fail_limiter.record_event(client_ip)
        raise ClientSignInError(
            403,
            "WRONG_ACCOUNT",
            "This Google account cannot be used for this offer. Sign in with "
            "the account your partner sent it to. That account must also be "
            "allowed to manage the Google Cloud project.",
            signed_in_as=err.email,
        ) from None
      except AuthenticationError:
        auth_fail_limiter.record_event(client_ip)
        raise ClientSignInError(
            401,
            "SIGN_IN_EXPIRED",
            "Your Google sign-in has expired. Please sign in again.",
        ) from None
      except AuthorizationError:
        raise ClientSignInError(
            503,
            "SIGN_IN_CHECK_FAILED",
            "We could not check your Google sign-in right now. Please try "
            "again in a moment.",
        ) from None

    def _parse_allocation_subroute(
        self, raw_path: str, action: str, *, recipient_route: bool = False
    ) -> str | None:
      """Safely extracts allocationId without allowing `%2F` slash traversal."""
      raw_segments = raw_path.strip("/").split("/")
      if (
          len(raw_segments) != 4
          or raw_segments[0] != "api"
          or raw_segments[1] != "allocations"
          or raw_segments[3] != action
      ):
        return None
      raw_id = raw_segments[2]
      lowered = raw_id.lower()
      if "%2f" in lowered or "%5c" in lowered:
        if recipient_route:
          raise PermissionError(_UNIFORM_APPROVAL_ERROR)
        raise ValueError("Invalid allocationId format.")
      decoded = unquote(raw_id)
      if not is_valid_allocation_id(decoded):
        if recipient_route:
          raise PermissionError(_UNIFORM_APPROVAL_ERROR)
        raise ValueError("Invalid allocationId format.")
      return decoded

    def _load_client_seats(self) -> dict[str, Any]:
      """Returns one client's seat summary, or the single uniform refusal.

      The project number is not a secret, so it travels in the query string.
      The sign-in token travels only in the `Authorization` header. The rule is
      view access only: the signed-in Google account must hold the view
      permission on that project (no admin-email match, unlike `/approve`).
      Every refusal (sign-in switched off or not set up, no token, expired
      token, no access, unknown project, malformed request) raises the same
      error. The sign-in is checked before any record is looked up, so the
      reply and its timing say nothing about whether a client exists.

      Order of checks, cheapest first, so strangers cost as little as possible:
      1. Request shape (local).
      2. Too many recent failed sign-ins from this caller: stop (429).
      3. Token shape (local). A token that cannot be a Google token is refused
         here and counted as a failed sign-in, with no call to Google.
      4. Ask Google. A rejected token or an account without access counts as a
         failed sign-in. "Google could not be reached" does not.
      """
      projects = parse_qs(urlparse(self.path).query).get("project", [])
      project_number = projects[0].strip() if len(projects) == 1 else ""
      if client_view_auth is None or not _PROJECT_NUMBER_RE.match(project_number):
        raise PermissionError(_UNIFORM_CLIENT_VIEW_ERROR)
      client_ip = self._client_ip()
      auth_fail_limiter.check_allowed(client_ip)
      try:
        token = extract_bearer_token(self.headers.get("Authorization"))
        if not _SIGN_IN_TOKEN_SHAPE_RE.match(token):
          raise AuthenticationError("Sign-in token is malformed.")
        client_view_auth.verify_client_project_only(token, project_number)
      except (AuthenticationError, ClientAccountNotAllowedError):
        auth_fail_limiter.record_event(client_ip)
        raise PermissionError(_UNIFORM_CLIENT_VIEW_ERROR) from None
      except ClientSignInCheckError:
        # The check could not be completed (Google CRM unreachable/throttled).
        # Happens before any project lookup so it reveals nothing about project
        # existence, is not blamed on the caller, and lets UIs offer retry.
        raise ClientSignInError(
            503,
            "SIGN_IN_CHECK_FAILED",
            "Unable to check Google Cloud project access right now. "
            "Please try again in a moment.",
        ) from None
      except AuthorizationError:
        raise PermissionError(_UNIFORM_CLIENT_VIEW_ERROR) from None
      return store.get_client_seats(project_number)

    def _send_client_page(self, html_path: Path, signin_on: bool) -> None:
      """Serves a client page (accept or seats) with sign-in settings filled in.

      The page gets three values so it can start Google sign-in. They only
      decide what the page shows; every request is checked again on the server.
      Google's sign-in script is allowed only when sign-in is switched on.
      """
      page_text = (
          html_path.read_text(encoding="utf-8")
          .replace("__BROKER_SIGNIN_REQUIRED__", "true" if signin_on else "false")
          .replace(
              "__BROKER_SIGNIN_CLIENT_ID__",
              html.escape(signin_client_id if signin_on else "", quote=True),
          )
          .replace(
              "__BROKER_SIGNIN_SCOPES__",
              html.escape(signin_scopes if signin_on else "", quote=True),
          )
      )
      html_bytes = page_text.encode("utf-8")
      self.send_response(200)
      self.send_header("Content-Type", "text/html; charset=utf-8")
      self.send_header("Content-Length", str(len(html_bytes)))
      self.send_header("Cache-Control", "no-store")
      self.send_header(
          "Content-Security-Policy",
          _APPROVE_CSP_WITH_SIGNIN
          if signin_on and signin_client_id
          else _APPROVE_CSP,
      )
      self.send_header("Referrer-Policy", "no-referrer")
      self.send_header("X-Content-Type-Options", "nosniff")
      self.send_header("X-Frame-Options", "DENY")
      self.end_headers()
      self.wfile.write(html_bytes)

    def _read_body(self) -> bytes:
      transfer_encoding = (self.headers.get("Transfer-Encoding") or "").lower()
      if "chunked" in transfer_encoding:
        raise ValueError(
            "Chunked transfer encoding is not supported; send Content-Length."
        )
      raw_len = self.headers.get("Content-Length", "0")
      try:
        content_len = int(raw_len)
      except ValueError as err:
        raise ValueError("Invalid Content-Length header.") from err
      if content_len < 0:
        raise ValueError("Invalid Content-Length header.")
      if content_len > _MAX_REQUEST_BODY_BYTES:
        # Discard up to a bounded cap in small chunks (constant RAM) so HTTP
        # clients and Cloud Run Envoy read our 413 cleanly instead of RST/502.
        remaining = min(content_len, _MAX_OVERSIZED_DRAIN_BYTES)
        while remaining > 0:
          chunk = self.rfile.read(min(_DRAIN_CHUNK_BYTES, remaining))
          if not chunk:
            break
          remaining -= len(chunk)
        raise PayloadTooLargeError(
            f"Request body exceeds maximum allowed size ({_MAX_REQUEST_BODY_BYTES} bytes)."
        )
      return self.rfile.read(content_len) if content_len > 0 else b""

    def _handle_exception(self, err: Exception, cors_origin: str) -> None:
      if isinstance(err, ClientSignInError):
        body: dict[str, Any] = {"error": str(err), "code": err.code}
        if err.signed_in_as:
          body["signedInAs"] = err.signed_in_as
        self._send_json(err.status_code, body, cors_origin=cors_origin)
      elif isinstance(err, RateLimitExceededError):
        self._send_json(
            429,
            {"error": str(err)},
            cors_origin=cors_origin,
            extra_headers={"Retry-After": str(err.retry_after_seconds)},
        )
      elif isinstance(err, PayloadTooLargeError):
        self._send_json(
            413, {"error": str(err)}, cors_origin=cors_origin, close_conn=True
        )
      elif isinstance(err, AuthenticationError):
        self._send_json(401, {"error": str(err)}, cors_origin=cors_origin)
      elif isinstance(err, (AuthorizationError, PermissionError)):
        self._send_json(403, {"error": str(err)}, cors_origin=cors_origin)
      elif isinstance(err, (LookupError, KeyError)):
        self._send_json(404, {"error": str(err)}, cors_origin=cors_origin)
      elif isinstance(err, DiscoveryEngineError):
        status = (
            err.status_code if err.status_code in (400, 403, 404, 409) else 502
        )
        self._send_json(status, {"error": str(err)}, cors_origin=cors_origin)
      elif isinstance(err, ValueError):
        self._send_json(400, {"error": str(err)}, cors_origin=cors_origin)
      else:
        logger.exception("Unhandled error while processing %s", urlparse(self.path).path)
        self._send_json(
            500, {"error": "Internal server error."}, cors_origin=cors_origin
        )

    def do_OPTIONS(self) -> None:  # pylint: disable=invalid-name
      origin = (self.headers.get("Origin") or "").strip().rstrip("/")
      if not origin or not is_origin_allowed(origin, allowed_origins, self.headers):
        self._send_json(403, {"error": "Origin not allowed by CORS policy."}, cors_origin="")
        return
      self.send_response(204)
      self._write_cors_headers(origin)
      self.send_header("Content-Length", "0")
      self.end_headers()

    def do_GET(self) -> None:  # pylint: disable=invalid-name
      ok, cors_origin = self._cors_origin_or_reject()
      if not ok:
        return
      path = urlparse(self.path).path

      try:
        if path == "/healthz":
          self._send_json(200, {"ok": True}, cors_origin=cors_origin)
          return

        if path == "/":
          self._send_json(
              200,
              {
                  "service": "gemini-enterprise-license-broker",
                  "message": (
                      "Buyer operations are hosted in Gemini Enterprise Manager "
                      "(GEM). Recipient admins can accept offers via their "
                      "/approve?id=...#token=... link, and project viewers can "
                      "check seats anytime at /seats?project=<projectNumber>."
                  ),
              },
              cors_origin=cors_origin,
          )
          return

        if path == "/approve":
          if not _APPROVE_HTML_PATH.is_file():
            self._send_json(500, {"error": "Recipient approval template missing."})
            return
          self._send_client_page(_APPROVE_HTML_PATH, client_auth is not None)
          return

        if path == "/seats":
          if not _SEATS_HTML_PATH.is_file():
            self._send_json(500, {"error": "Client seats page is missing."})
            return
          self._send_client_page(
              _SEATS_HTML_PATH,
              client_view_auth is not None and bool(signin_client_id),
          )
          return

        if path == "/api/client/seats":
          pub_limiter.consume(self._client_ip())
          self._send_json(200, self._load_client_seats(), cors_origin=cors_origin)
          return

        if path == "/api/overview":
          self._require_buyer_auth()
          self._send_json(200, store.get_overview(), cors_origin=cors_origin)
          return

        handoff_id = self._parse_allocation_subroute(path, "handoff")
        if handoff_id is not None:
          self._require_buyer_auth()
          result = store.get_handoff(
              handoff_id, public_origin=self._public_origin()
          )
          self._send_json(200, result, cors_origin=cors_origin)
          return

        approval_id = self._parse_allocation_subroute(
            path, "approval", recipient_route=True
        )
        if approval_id is not None:
          pub_limiter.consume(self._client_ip())
          token = (self.headers.get("X-Approval-Token") or "").strip()
          # Order matters: secret link first (uniform 403), then Google
          # sign-in, and only then the summary.
          target = store.get_pending_approval_target(approval_id, token)
          signed_in_as = self._verify_client_signin(target)
          result = store.get_approval_summary(approval_id, token)
          if client_auth is not None:
            result["signedInAs"] = signed_in_as
          self._send_json(200, result, cors_origin=cors_origin)
          return

        self._send_json(404, {"error": "Not found"}, cors_origin=cors_origin)
      except Exception as err:  # pylint: disable=broad-except
        self._handle_exception(err, cors_origin)

    def do_POST(self) -> None:  # pylint: disable=invalid-name
      ok, cors_origin = self._cors_origin_or_reject()
      if not ok:
        return
      path = urlparse(self.path).path

      try:
        if path == "/api/telemetry/heartbeat":
          pub_limiter.consume(self._client_ip())
          raw_body = self._read_body()
          signature = (
              self.headers.get("X-Broker-Heartbeat-Signature") or ""
          ).strip()
          result = store.record_heartbeat(raw_body, signature)
          self._send_json(200, result, cors_origin=cors_origin)
          return

        raw_body = self._read_body()
        if raw_body:
          try:
            payload = json.loads(raw_body.decode("utf-8"))
          except (UnicodeDecodeError, json.JSONDecodeError) as err:
            raise ValueError("Invalid JSON request body.") from err
          if not isinstance(payload, dict):
            raise ValueError("JSON request body must be an object.")
        else:
          payload = {}

        if path == "/api/allocations":
          caller_email = self._require_buyer_auth()
          result = store.stage_allocation(
              recipient_name=str(payload.get("recipientName") or "").strip(),
              project_number=str(payload.get("projectNumber") or "").strip(),
              location=str(payload.get("location") or "global").strip(),
              seat_count=_parse_int_field(payload, "seatCount", default=0),
              recipient_admin_email=str(
                  payload.get("recipientAdminEmail") or ""
              ).strip(),
              balc_name=str(payload.get("balcName") or "").strip(),
              public_origin=self._public_origin(),
              staged_by=caller_email,
          )
          self._send_json(201, result, cors_origin=cors_origin)
          return

        cancel_id = self._parse_allocation_subroute(path, "cancel")
        if cancel_id is not None:
          caller_email = self._require_buyer_auth()
          result = store.cancel_allocation(
              allocation_id=cancel_id,
              cancelled_by=caller_email,
          )
          self._send_json(200, result, cors_origin=cors_origin)
          return

        decide_id = self._parse_allocation_subroute(
            path, "decide", recipient_route=True
        )
        if decide_id is not None:
          pub_limiter.consume(self._client_ip())
          approval_token = str(payload.get("approvalToken") or "").strip()
          if not _APPROVAL_TOKEN_RE.match(approval_token):
            raise PermissionError(_UNIFORM_APPROVAL_ERROR)
          decision = str(payload.get("decision") or "").strip().upper()
          if decision not in ("APPROVE", "REJECT"):
            raise ValueError("decision must be 'APPROVE' or 'REJECT'.")
          # Order matters: secret link first (uniform 403), then Google
          # sign-in, and only then is the offer claimed and seats moved.
          target = store.get_pending_approval_target(decide_id, approval_token)
          decided_by = self._verify_client_signin(target)
          result = store.decide_allocation(
              allocation_id=decide_id,
              approval_token=approval_token,
              approve=(decision == "APPROVE"),
              decided_by=decided_by,
          )
          self._send_json(200, result, cors_origin=cors_origin)
          return

        if path == "/api/retractions/enqueue":
          caller_email = self._require_buyer_auth()
          allocation_id = str(payload.get("allocationId") or "").strip()
          if not allocation_id:
            raise ValueError("allocationId is required.")
          result = store.enqueue_retraction(
              allocation_id=allocation_id,
              seats_to_retract=_parse_int_field(
                  payload, "seatsToRetract", default=0
              ),
              full_retract=bool(payload.get("fullRetract", False)),
              reason=str(
                  payload.get("reason") or "Reclaim unassigned seats"
              ).strip(),
              enqueued_by=caller_email,
          )
          self._send_json(201, result, cors_origin=cors_origin)
          return

        if path == "/api/retractions/process-daily":
          self._require_scheduler_or_buyer_auth()
          balc_filter = str(payload.get("balcName") or "").strip()
          result = store.drain_retraction_queue(balc_name=balc_filter)
          self._send_json(200, result, cors_origin=cors_origin)
          return

        self._send_json(
            404, {"error": f"Unknown endpoint {path!r}"}, cors_origin=cors_origin
        )
      except Exception as err:  # pylint: disable=broad-except
        self._handle_exception(err, cors_origin)

    def _write_cors_headers(self, cors_origin: str) -> None:
      if cors_origin:
        self.send_header("Access-Control-Allow-Origin", cors_origin)
        self.send_header("Vary", "Origin")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header(
            "Access-Control-Allow-Headers",
            "Authorization, Content-Type, X-Approval-Token, X-Broker-Heartbeat-Signature",
        )
        self.send_header("Access-Control-Max-Age", "600")

    def _send_json(
        self,
        status_code: int,
        payload: dict[str, Any],
        cors_origin: str = "",
        *,
        close_conn: bool = False,
        extra_headers: dict[str, str] | None = None,
    ) -> None:
      body = json.dumps(payload, indent=2).encode("utf-8")
      self.send_response(status_code)
      self._write_cors_headers(cors_origin)
      self.send_header("Content-Type", "application/json")
      self.send_header("Cache-Control", "no-store")
      self.send_header("X-Content-Type-Options", "nosniff")
      if extra_headers:
        for header_name, header_val in extra_headers.items():
          self.send_header(header_name, header_val)
      if close_conn:
        self.send_header("Connection", "close")
        self.close_connection = True
      self.send_header("Content-Length", str(len(body)))
      self.end_headers()
      self.wfile.write(body)
      self.wfile.flush()
      if close_conn:
        with contextlib.suppress(OSError):
          self.connection.shutdown(socket.SHUT_WR)

  return BrokerHttpHandler


def start_background_server(
    store: BrokerStore,
    buyer_auth: BuyerAuthVerifier,
    oidc_verifier: OidcTokenVerifier | None = None,
    allowed_origins: frozenset[str] = frozenset(),
    oidc_audience: str = "",
    public_rate_limiter: IpRateLimiter | None = None,
    auth_failure_rate_limiter: IpRateLimiter | None = None,
    host: str = "127.0.0.1",
    port: int = 0,
    client_auth: ClientAuthVerifier | None = None,
    client_oauth_client_id: str = "",
    client_oauth_scopes: str = DEFAULT_CLIENT_SIGNIN_SCOPES,
    client_view_auth: ClientAuthVerifier | None = None,
) -> ThreadingHTTPServer:
  """Starts the Broker HTTP server on a daemon thread (used by tests)."""
  handler = make_http_handler(
      store=store,
      buyer_auth=buyer_auth,
      oidc_verifier=oidc_verifier,
      allowed_origins=allowed_origins,
      oidc_audience=oidc_audience,
      public_rate_limiter=public_rate_limiter,
      auth_failure_rate_limiter=auth_failure_rate_limiter,
      client_auth=client_auth,
      client_oauth_client_id=client_oauth_client_id,
      client_oauth_scopes=client_oauth_scopes,
      client_view_auth=client_view_auth,
  )
  server = ThreadingHTTPServer((host, port), handler)
  thread = threading.Thread(target=server.serve_forever, daemon=True)
  thread.start()
  return server


def main() -> None:
  """Cloud Run Service entrypoint reading configuration from env vars."""
  logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
  port = int(os.environ.get("PORT", "8080"))
  billing_account_id = os.environ["BILLING_ACCOUNT_ID"]
  quota_project_number = os.environ["QUOTA_PROJECT_NUMBER"]
  signing_secret = os.environ["BROKER_SIGNING_SECRET"]
  previous_signing_secret = os.environ.get(
      "BROKER_SIGNING_SECRET_PREVIOUS", ""
  ).strip()
  approval_ttl_days = int(
      os.environ.get("APPROVAL_LINK_TTL_DAYS", str(_DEFAULT_APPROVAL_TTL_DAYS))
  )
  heartbeat_max_age_seconds = int(
      os.environ.get(
          "HEARTBEAT_MAX_AGE_SECONDS", str(_DEFAULT_HEARTBEAT_MAX_AGE_SECONDS)
      )
  )
  rate_limit_public = int(
      os.environ.get(
          "RATE_LIMIT_PUBLIC_PER_MINUTE",
          str(_DEFAULT_RATE_LIMIT_PUBLIC_PER_MINUTE),
      )
  )
  rate_limit_auth_failures = int(
      os.environ.get(
          "RATE_LIMIT_AUTH_FAILURES_PER_MINUTE",
          str(_DEFAULT_RATE_LIMIT_AUTH_FAILURES_PER_MINUTE),
      )
  )
  allowed_origins = parse_allowed_origins(os.environ.get("ALLOWED_ORIGINS", ""))
  scheduler_sa = os.environ.get("SCHEDULER_SERVICE_ACCOUNT", "").strip()
  oidc_audience = os.environ.get("OIDC_AUDIENCE", "").strip()
  allowed_emails = parse_csv_set(os.environ.get("ALLOWED_BUYER_EMAILS", ""))
  allowed_domains = parse_csv_set(os.environ.get("ALLOWED_BUYER_DOMAINS", ""))
  required_billing_permission = (
      os.environ.get("REQUIRED_BILLING_PERMISSION", "").strip()
      or "billing.accounts.update"
  )
  demo_mode = os.environ.get("DEMO_MODE", "false").lower() == "true"

  # Client Google sign-in on the Recipient /approve page. Required unless the
  # sender explicitly writes REQUIRE_RECIPIENT_SIGNIN=false.
  require_recipient_signin = (
      os.environ.get("REQUIRE_RECIPIENT_SIGNIN", "true").strip().lower()
      != "false"
  )
  recipient_oauth_client_id = os.environ.get(
      "RECIPIENT_OAUTH_CLIENT_ID", ""
  ).strip()
  recipient_required_permission = (
      os.environ.get("RECIPIENT_REQUIRED_PERMISSION", "").strip()
      or DEFAULT_CLIENT_PROJECT_PERMISSION
  )
  recipient_oauth_scopes = (
      os.environ.get("RECIPIENT_OAUTH_SCOPES", "").strip()
      or DEFAULT_CLIENT_SIGNIN_SCOPES
  )
  # The read-only "Your seats" page uses the same Google sign-in but its own,
  # lower permission: view access to the client project is enough.
  client_view_permission = (
      os.environ.get("CLIENT_VIEW_REQUIRED_PERMISSION", "").strip()
      or _DEFAULT_CLIENT_VIEW_PERMISSION
  )
  # Read-only `/api/client/seats` always requires a valid Google Bearer token
  # holding `resourcemanager.projects.get` on the requested project, accepting
  # both standalone `/seats` sign-in tokens and GEM / `gcloud` OAuth tokens.
  # Accepting/declining on `/approve` stays strictly pinned to
  # `RECIPIENT_OAUTH_CLIENT_ID` (`enforce_client_id=True`).
  client_auth: ClientAuthVerifier | None = None
  client_view_auth: ClientAuthVerifier = GoogleClientAuthVerifier(
      oauth_client_id=recipient_oauth_client_id,
      required_permission=client_view_permission,
      enforce_client_id=False,
  )
  if not require_recipient_signin:
    recipient_oauth_client_id = ""
    logger.warning(
        "REQUIRE_RECIPIENT_SIGNIN=false: anyone holding an approval link can "
        "accept or decline without signing in. Use for demos only."
    )
  elif is_valid_oauth_client_id(recipient_oauth_client_id):
    client_auth = GoogleClientAuthVerifier(
        oauth_client_id=recipient_oauth_client_id,
        required_permission=recipient_required_permission,
    )
  else:
    recipient_oauth_client_id = ""
    client_auth = UnavailableClientAuthVerifier()
    logger.error(
        "Client Google sign-in is required but RECIPIENT_OAUTH_CLIENT_ID is "
        "missing or invalid. Approval links cannot be accepted or declined "
        "until it is set (or REQUIRE_RECIPIENT_SIGNIN=false for a demo)."
    )

  firestore_database = os.environ.get("FIRESTORE_DATABASE", "").strip()
  firestore_project_id = (
      os.environ.get("FIRESTORE_PROJECT_ID", "").strip()
      or os.environ.get("GOOGLE_CLOUD_PROJECT", "").strip()
      or None
  )
  db_path = os.environ.get("BROKER_DB_PATH", "/tmp/ge_license_broker.db")

  if firestore_database:
    logger.info(
        "Using Named Firestore database %r (project=%s)",
        firestore_database,
        firestore_project_id or "ADC-default",
    )
    repository: BrokerRepository = FirestoreRepository(
        database=firestore_database,
        project_id=firestore_project_id,
    )
  else:
    logger.info("FIRESTORE_DATABASE unset; using local SQLite at %s", db_path)
    repository = SqliteRepository(db_path=db_path)

  if demo_mode:
    from demo_mode import DemoDiscoveryEngineClient  # pylint: disable=import-outside-toplevel

    demo_seats = int(os.environ.get("DEMO_POOL_SEATS", "100"))
    logger.warning(
        "DEMO_MODE=true: Simulating Standard + Plus pools (%d seats each) backed by %s",
        demo_seats,
        firestore_database or db_path,
    )
    de_client: DiscoveryEngineClient = DemoDiscoveryEngineClient(
        quota_project_number=quota_project_number,
        billing_account_id=billing_account_id,
        total_seats=demo_seats,
        repository=repository,
    )
  else:
    de_client = DiscoveryEngineClient(quota_project_number=quota_project_number)

  store = BrokerStore(
      repository=repository,
      de_client=de_client,
      billing_account_id=billing_account_id,
      signing_secret=signing_secret,
      demo_mode=demo_mode,
      previous_signing_secret=previous_signing_secret,
      approval_link_ttl_days=approval_ttl_days,
      heartbeat_max_age_seconds=heartbeat_max_age_seconds,
      sender_display_name=os.environ.get("SENDER_DISPLAY_NAME", ""),
      require_recipient_email=require_recipient_signin,
  )
  buyer_auth = GoogleBuyerAuthVerifier(
      billing_account_id=billing_account_id,
      allowed_emails=allowed_emails,
      allowed_domains=allowed_domains,
      required_permission=required_billing_permission,
      quota_project_number=quota_project_number,
  )
  oidc_verifier = (
      GoogleOidcVerifier(
          scheduler_service_account=scheduler_sa,
          explicit_audience=oidc_audience,
      )
      if scheduler_sa
      else None
  )
  # `client_auth` guards the accept page (project administrator by default).
  # `client_view_auth` guards the read-only "Your seats" page (view access by
  # default). With sign-in switched off (demo only) the seats page refuses
  # everyone, because there is then no way to tell who is asking.
  handler = make_http_handler(
      store=store,
      buyer_auth=buyer_auth,
      oidc_verifier=oidc_verifier,
      allowed_origins=allowed_origins,
      oidc_audience=oidc_audience,
      public_rate_limiter=IpRateLimiter(rate_limit_public),
      auth_failure_rate_limiter=IpRateLimiter(rate_limit_auth_failures),
      client_auth=client_auth,
      client_oauth_client_id=recipient_oauth_client_id,
      client_oauth_scopes=recipient_oauth_scopes,
      client_view_auth=client_view_auth,
  )
  server = ThreadingHTTPServer(("0.0.0.0", port), handler)
  logger.info(
      "License Broker listening on port %d for billingAccounts/%s (demoMode=%s)",
      port,
      billing_account_id,
      demo_mode,
  )
  server.serve_forever()


if __name__ == "__main__":
  main()
