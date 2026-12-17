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

"""Comprehensive stdlib unittest suite for the License Broker & Reaper.

Run from repo root without pip dependencies:
  python3 -m unittest discover -s broker -p 'test_*.py' -v
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
import contextlib
import copy
from datetime import datetime, timedelta, timezone
import hashlib
import io
import json
import os
import sqlite3
import tempfile
from typing import Any, Final
import unittest
import urllib.error
import urllib.request
import uuid
from zoneinfo import ZoneInfo

from auth import (
    AuthenticationError,
    AuthorizationError,
    GoogleBuyerAuthVerifier,
    GoogleOidcVerifier,
    IpRateLimiter,
    compute_heartbeat_signature,
    derive_heartbeat_secret,
    extract_client_ip,
    find_forbidden_pii_key,
)
from broker_server import BrokerStore, make_http_handler, start_background_server
from demo_mode import (
    DEMO_PLUS_BALC_ID,
    DEMO_STANDARD_BALC_ID,
    DemoDiscoveryEngineClient,
)
from discovery_engine_client import DiscoveryEngineClient, DiscoveryEngineError
from reaper import reap_idle_seats
from storage import FirestoreRepository, SqliteRepository

_PST_TZ: Final[ZoneInfo] = ZoneInfo("America/Los_Angeles")
_POOL_BA_ID: Final[str] = "0100BA-EXAMPLE-POOL"
_STD_BALC_ID: Final[str] = "00000000-0000-4000-8000-000000000001"
_PLUS_BALC_ID: Final[str] = "00000000-0000-4000-8000-000000000002"
_STD_BALC_NAME: Final[str] = (
    f"billingAccounts/{_POOL_BA_ID}/billingAccountLicenseConfigs/{_STD_BALC_ID}"
)
_PLUS_BALC_NAME: Final[str] = (
    f"billingAccounts/{_POOL_BA_ID}/billingAccountLicenseConfigs/{_PLUS_BALC_ID}"
)
_BUYER_TOKEN: Final[str] = "test-buyer-admin-oauth-token"
_VIEWER_TOKEN: Final[str] = "test-viewer-only-oauth-token"
_SCHEDULER_SA: Final[str] = "ge-license-broker-scheduler@host-proj.iam.gserviceaccount.com"
_SCHEDULER_JWT: Final[str] = "hdr.valid-scheduler-jwt.sig"
_ALLOWED_ORIGIN: Final[str] = "https://gem.example.com"


class FakeDiscoveryEngineState:
  """Shared in-memory multi-pool state enforcing Discovery Engine invariants."""

  def __init__(self, total_seats: int = 1000) -> None:
    self.now = datetime(2026, 11, 16, 17, 0, 0, tzinfo=timezone.utc)
    self.pools: dict[str, dict[str, Any]] = {
        _STD_BALC_NAME: {
            "name": _STD_BALC_NAME,
            "displayName": "Gemini Enterprise Standard Pool",
            "totalSeats": total_seats,
            "distributions": {},
            "lastRetractionTime": None,
            "overrideExpirationTime": None,
        },
        _PLUS_BALC_NAME: {
            "name": _PLUS_BALC_NAME,
            "displayName": "Gemini Enterprise Plus Pool",
            "totalSeats": total_seats,
            "distributions": {},
            "lastRetractionTime": None,
            "overrideExpirationTime": None,
        },
    }
    self.license_configs: dict[str, dict[str, Any]] = {}
    self.user_licenses: dict[tuple[str, str], dict[str, dict[str, Any]]] = {}
    self.fail_next_distribute: DiscoveryEngineError | None = None
    self.empty_pools: bool = False


class FakeDiscoveryEngineClient(DiscoveryEngineClient):
  """In-memory multi-pool Discovery Engine double for Buyer & Org-2 Reapers."""

  def __init__(
      self,
      state: FakeDiscoveryEngineState,
      is_buyer_billing_admin: bool = False,
      allowed_user_store_projects: Sequence[str] = (),
  ) -> None:
    super().__init__(quota_project_number="100000000001")
    self._state = state
    self._is_buyer_admin = is_buyer_billing_admin
    self._allowed_projects = frozenset(allowed_user_store_projects)
    self.distribute_calls = 0

  def list_pool_configs(self, billing_account_id: str) -> list[dict[str, Any]]:
    if not self._is_buyer_admin or billing_account_id != _POOL_BA_ID:
      raise DiscoveryEngineError(403, "PERMISSION_DENIED", "Billing admin required.")
    if self._state.empty_pools:
      return []
    return [
        {
            "name": pool["name"],
            "licenseCount": str(pool["totalSeats"]),
            "licenseConfigDistributions": {
                k: str(v) for k, v in pool["distributions"].items()
            },
            "subscriptionDisplayName": pool["displayName"],
            "retractionLimitSettings": {
                "lastRetractionTime": pool["lastRetractionTime"],
                "overrideExpirationTime": pool["overrideExpirationTime"],
            },
        }
        for pool in self._state.pools.values()
    ]

  def distribute_seats(
      self,
      balc_name: str,
      target_project_number: str,
      location: str,
      seat_count: int,
      license_config_id: str = "",
  ) -> dict[str, Any]:
    self.distribute_calls += 1
    if self._state.fail_next_distribute is not None:
      err = self._state.fail_next_distribute
      self._state.fail_next_distribute = None
      raise err
    pool = self._state.pools.get(balc_name)
    if not self._is_buyer_admin or pool is None:
      raise DiscoveryEngineError(403, "PERMISSION_DENIED", "Distribute denied.")
    available = pool["totalSeats"] - sum(pool["distributions"].values())
    if seat_count > available:
      raise DiscoveryEngineError(400, "INVALID_ARGUMENT", "Insufficient pool seats.")

    if license_config_id:
      lc_name = (
          f"projects/{target_project_number}/locations/{location}"
          f"/licenseConfigs/{license_config_id}"
      )
      lc = self._state.license_configs[lc_name]
      lc["state"] = "ACTIVE"
    else:
      lc_name = (
          f"projects/{target_project_number}/locations/{location}"
          f"/licenseConfigs/{uuid.uuid4()}"
      )
      lc = {
          "name": lc_name,
          "balcName": balc_name,
          "projectNumber": target_project_number,
          "location": location,
          "licenseCount": 0,
          "state": "ACTIVE",
      }
      self._state.license_configs[lc_name] = lc

    lc["licenseCount"] += seat_count
    pool["distributions"][lc_name] = lc["licenseCount"]
    return {
        "name": lc["name"],
        "licenseCount": str(lc["licenseCount"]),
        "state": lc["state"],
    }

  def retract_seats(
      self,
      balc_name: str,
      license_config_name: str,
      location: str,
      seat_count: int = 0,
      full_retract: bool = False,
  ) -> dict[str, Any]:
    pool = self._state.pools.get(balc_name)
    if not self._is_buyer_admin or pool is None:
      raise DiscoveryEngineError(403, "PERMISSION_DENIED", "Retract denied.")
    lc = self._state.license_configs[license_config_name]
    users = self._state.user_licenses.get((lc["projectNumber"], location), {})
    in_use = sum(
        1
        for u in users.values()
        if u.get("licenseAssignmentState") == "ASSIGNED"
        and u.get("licenseConfig") == license_config_name
    )
    to_retract = int(lc["licenseCount"]) if full_retract else int(seat_count)
    remaining = int(lc["licenseCount"]) - to_retract
    if remaining < in_use:
      raise DiscoveryEngineError(
          400,
          "INVALID_ARGUMENT",
          f"License count remaining ({remaining}) < in use ({in_use}).",
      )

    override_raw = pool["overrideExpirationTime"]
    override_active = bool(
        override_raw
        and self._state.now
        < datetime.fromisoformat(override_raw.replace("Z", "+00:00"))
    )
    if not override_active and pool["lastRetractionTime"]:
      last_pst = (
          datetime.fromisoformat(
              pool["lastRetractionTime"].replace("Z", "+00:00")
          )
          .astimezone(_PST_TZ)
          .date()
      )
      if self._state.now.astimezone(_PST_TZ).date() <= last_pst:
        raise DiscoveryEngineError(
            400,
            "INVALID_ARGUMENT",
            "Retraction is only allowed once per PST day. "
            f"Last retraction date in PST: {last_pst.isoformat()}",
        )

    lc["licenseCount"] = remaining
    pool["distributions"][license_config_name] = remaining
    if remaining == 0:
      lc["state"] = "WITHDRAWN"
    pool["lastRetractionTime"] = self._state.now.isoformat().replace("+00:00", "Z")
    return {
        "name": lc["name"],
        "licenseCount": str(remaining),
        "state": lc["state"],
    }

  def list_user_licenses(
      self, project_number: str, location: str = "global"
  ) -> list[dict[str, Any]]:
    if project_number not in self._allowed_projects:
      raise DiscoveryEngineError(
          403,
          "PERMISSION_DENIED",
          f"Cross-organization UserStore read denied on projects/{project_number}.",
      )
    return list(
        self._state.user_licenses.get((project_number, location), {}).values()
    )

  def batch_update_user_licenses(
      self,
      project_number: str,
      location: str,
      user_licenses: Sequence[Mapping[str, Any]],
      unassign: bool = False,
  ) -> dict[str, Any]:
    if project_number not in self._allowed_projects:
      raise DiscoveryEngineError(403, "PERMISSION_DENIED", "UserStore write denied.")
    store = self._state.user_licenses.setdefault((project_number, location), {})
    for item in user_licenses:
      principal = str(item["userPrincipal"])
      record = store.setdefault(principal, {"userPrincipal": principal})
      if unassign or not item.get("licenseConfig"):
        record["licenseAssignmentState"] = "NO_LICENSE"
        record["licenseConfig"] = ""
      else:
        record["licenseAssignmentState"] = "ASSIGNED"
        record["licenseConfig"] = str(item["licenseConfig"])
        record["lastLoginTime"] = str(item.get("lastLoginTime", ""))
    return {"done": True}


class FakeBuyerAuth:
  """Deterministic test verifier implementing `BuyerAuthVerifier`."""

  def __init__(self, buyer_email: str = "buyer-admin@corp.example") -> None:
    self.calls: list[str] = []
    self._buyer_email = buyer_email

  def verify_buyer_token(self, token: str) -> str:
    self.calls.append(token)
    if token == _BUYER_TOKEN:
      return self._buyer_email
    if token == _VIEWER_TOKEN:
      raise AuthorizationError("Caller lacks billing.accounts.update.")
    raise AuthenticationError("Invalid or expired OAuth token.")


class FakeOidcVerifier:
  """Deterministic test verifier implementing `OidcTokenVerifier`."""

  def __init__(self, expected_host_prefix: str = "") -> None:
    self.last_audience = ""
    self._expected_prefix = expected_host_prefix

  def verify_scheduler_token(self, token: str, expected_audience: str) -> None:
    self.last_audience = expected_audience
    if token != _SCHEDULER_JWT:
      raise AuthenticationError("Invalid OIDC JWT.")
    if self._expected_prefix and not expected_audience.startswith(
        self._expected_prefix
    ):
      raise AuthorizationError("Audience mismatch.")


class _FakeFirestoreSnap:
  def __init__(self, data: dict[str, Any] | None) -> None:
    self._data = copy.deepcopy(data) if data is not None else None
    self.exists = data is not None

  def to_dict(self) -> dict[str, Any]:
    assert self._data is not None
    return copy.deepcopy(self._data)


class _FakeFirestoreDocRef:
  def __init__(self, store: dict[str, dict[str, Any]], doc_id: str) -> None:
    self._store = store
    self._doc_id = doc_id

  def get(self, transaction: Any = None) -> _FakeFirestoreSnap:
    del transaction
    return _FakeFirestoreSnap(self._store.get(self._doc_id))

  def set(self, data: Mapping[str, Any]) -> None:
    self._store[self._doc_id] = copy.deepcopy(dict(data))

  def update(self, fields: Mapping[str, Any]) -> None:
    self._store[self._doc_id].update(copy.deepcopy(dict(fields)))


class _FakeFirestoreQuery:
  def __init__(self, docs: list[dict[str, Any]]) -> None:
    self._docs = docs

  def stream(self, transaction: Any = None) -> list[_FakeFirestoreSnap]:
    del transaction
    return [_FakeFirestoreSnap(d) for d in self._docs]


class _FakeFirestoreCollection:
  def __init__(self, store: dict[str, dict[str, Any]]) -> None:
    self._store = store

  def document(self, doc_id: str) -> _FakeFirestoreDocRef:
    return _FakeFirestoreDocRef(self._store, doc_id)

  def stream(self) -> list[_FakeFirestoreSnap]:
    return [_FakeFirestoreSnap(d) for d in self._store.values()]

  def where(self, field: str, op: str, value: Any) -> _FakeFirestoreQuery:
    matches = []
    for doc in self._store.values():
      if op == "==" and doc.get(field) == value:
        matches.append(doc)
      elif op == "in" and doc.get(field) in value:
        matches.append(doc)
    return _FakeFirestoreQuery(matches)


class _FakeFirestoreTx:
  def set(self, doc_ref: _FakeFirestoreDocRef, data: Mapping[str, Any]) -> None:
    doc_ref.set(data)

  def update(
      self, doc_ref: _FakeFirestoreDocRef, fields: Mapping[str, Any]
  ) -> None:
    doc_ref.update(fields)


class _FakeFirestoreBatch:
  def __init__(self) -> None:
    self._ops: list[tuple[_FakeFirestoreDocRef, Mapping[str, Any]]] = []

  def update(
      self, doc_ref: _FakeFirestoreDocRef, fields: Mapping[str, Any]
  ) -> None:
    self._ops.append((doc_ref, copy.deepcopy(dict(fields))))

  def commit(self) -> None:
    for doc_ref, fields in self._ops:
      doc_ref.update(fields)


class FakeFirestoreClient:
  """In-memory Firestore Native fake to verify `FirestoreRepository` parity."""

  def __init__(self) -> None:
    self._collections: dict[str, dict[str, dict[str, Any]]] = {}

  def collection(self, name: str) -> _FakeFirestoreCollection:
    return _FakeFirestoreCollection(self._collections.setdefault(name, {}))

  def transaction(self) -> _FakeFirestoreTx:
    return _FakeFirestoreTx()

  def batch(self) -> _FakeFirestoreBatch:
    return _FakeFirestoreBatch()


def _http_request(
    url: str,
    method: str = "GET",
    payload: Mapping[str, Any] | bytes | None = None,
    headers: Mapping[str, str] | None = None,
) -> tuple[int, dict[str, str], bytes]:
  """Sends a localhost HTTP request returning `(status, lower_headers, raw_body)`."""
  req_headers: dict[str, str] = {}
  if isinstance(payload, Mapping):
    req_headers["Content-Type"] = "application/json"
    body: bytes | None = json.dumps(payload).encode("utf-8")
  elif isinstance(payload, bytes):
    req_headers["Content-Type"] = "application/json"
    body = payload
  else:
    body = None
  if headers:
    req_headers.update(headers)
  req = urllib.request.Request(url, data=body, headers=req_headers, method=method)
  opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
  try:
    with opener.open(req, timeout=10) as resp:
      return (
          resp.status,
          {k.lower(): v for k, v in resp.headers.items()},
          resp.read(),
      )
  except urllib.error.HTTPError as err:
    return (
        err.code,
        {k.lower(): v for k, v in err.headers.items()},
        err.read(),
    )


def _http_json(
    url: str,
    method: str = "GET",
    payload: Mapping[str, Any] | bytes | None = None,
    headers: Mapping[str, str] | None = None,
) -> tuple[int, dict[str, Any]]:
  status, _, raw = _http_request(url, method=method, payload=payload, headers=headers)
  return status, json.loads(raw.decode("utf-8")) if raw else {}


class LicenseBrokerIntegrationTest(unittest.TestCase):
  """Verifies multi-pool lifecycle, auth, CORS, OIDC, HMAC, PII, and transactions."""

  def setUp(self) -> None:
    self._tmp_dir = tempfile.TemporaryDirectory()
    self.db_path = os.path.join(self._tmp_dir.name, "broker.db")
    self.de_state = FakeDiscoveryEngineState(total_seats=1000)

    self.buyer_client = FakeDiscoveryEngineClient(
        self.de_state, is_buyer_billing_admin=True
    )
    self.nw_reaper_client = FakeDiscoveryEngineClient(
        self.de_state, allowed_user_store_projects=("200000000101",)
    )
    self.co_reaper_client = FakeDiscoveryEngineClient(
        self.de_state, allowed_user_store_projects=("300000000202",)
    )
    self.repo = SqliteRepository(self.db_path)
    self.store = BrokerStore(
        repository=self.repo,
        de_client=self.buyer_client,
        billing_account_id=_POOL_BA_ID,
        signing_secret="test-master-signing-secret",
        demo_mode=False,
        clock=lambda: self.de_state.now,
    )
    self.oidc_verifier = FakeOidcVerifier()
    self.buyer_auth = FakeBuyerAuth()
    self.server = start_background_server(
        store=self.store,
        buyer_auth=self.buyer_auth,
        oidc_verifier=self.oidc_verifier,
        allowed_origins=frozenset({_ALLOWED_ORIGIN}),
        public_rate_limiter=IpRateLimiter(200),
        auth_failure_rate_limiter=IpRateLimiter(200),
    )
    self.base_url = f"http://127.0.0.1:{self.server.server_port}"
    self.buyer_headers = {
        "Authorization": f"Bearer {_BUYER_TOKEN}",
        "Origin": _ALLOWED_ORIGIN,
    }

  def tearDown(self) -> None:
    self.server.shutdown()
    self.server.server_close()
    self._tmp_dir.cleanup()

  def test_auth_cors_and_static_surface(self) -> None:
    # Public healthz and root notice (no Buyer UI).
    code, health = _http_json(f"{self.base_url}/healthz")
    self.assertEqual((code, health), (200, {"ok": True}))

    code, root = _http_json(f"{self.base_url}/")
    self.assertEqual(code, 200)
    self.assertIn("Gemini Enterprise Manager", root["message"])

    # Recipient /approve serves standalone HTML with security headers & no Buyer controls.
    status, hdrs, html_bytes = _http_request(f"{self.base_url}/approve?id=x")
    self.assertEqual(status, 200)
    self.assertEqual(hdrs.get("referrer-policy"), "no-referrer")
    self.assertEqual(hdrs.get("x-frame-options"), "DENY")
    self.assertIn("frame-ancestors 'none'", hdrs.get("content-security-policy", ""))
    html_text = html_bytes.decode("utf-8")
    self.assertIn("Accept Gemini Enterprise Seats", html_text)
    self.assertIn("Practice Mode (Demo Data):", html_text)
    self.assertIn("Accept Seats", html_text)
    self.assertIn("Decline", html_text)
    self.assertIn("window.location.hash", html_text)
    self.assertIn("sessionStorage", html_text)
    self.assertIn("Accepting...", html_text)
    self.assertIn("View Your Seats Anytime", html_text)
    self.assertIn("/seats?project=", html_text)
    self.assertIn("X-Approval-Token", html_text)
    self.assertNotIn("/api/overview", html_text)
    self.assertNotIn("stage-form", html_text)

    # Buyer endpoints reject missing token (401), viewer token (403), bad origin (403).
    valid_fmt_id = f"{_STD_BALC_ID}__200000000101__global"
    for path, method in (
        ("/api/overview", "GET"),
        ("/api/allocations", "POST"),
        (f"/api/allocations/{valid_fmt_id}/handoff", "GET"),
        ("/api/retractions/enqueue", "POST"),
        ("/api/retractions/process-daily", "POST"),
    ):
      no_auth_code, _ = _http_json(f"{self.base_url}{path}", method, {} if method == "POST" else None)
      self.assertEqual(no_auth_code, 401, f"Expected 401 for {method} {path}")

      viewer_code, _ = _http_json(
          f"{self.base_url}{path}",
          method,
          {} if method == "POST" else None,
          headers={"Authorization": f"Bearer {_VIEWER_TOKEN}"},
      )
      self.assertEqual(viewer_code, 403, f"Expected 403 for viewer on {method} {path}")

    # CORS OPTIONS preflight: allowed origin -> 204; disallowed origin -> 403 without ACAO.
    opt_ok, opt_hdrs, _ = _http_request(
        f"{self.base_url}/api/overview",
        "OPTIONS",
        headers={"Origin": _ALLOWED_ORIGIN},
    )
    self.assertEqual(opt_ok, 204)
    self.assertEqual(opt_hdrs.get("access-control-allow-origin"), _ALLOWED_ORIGIN)

    opt_bad, bad_hdrs, _ = _http_request(
        f"{self.base_url}/api/overview",
        "OPTIONS",
        headers={"Origin": "https://evil.example.com"},
    )
    self.assertEqual(opt_bad, 403)
    self.assertNotIn("access-control-allow-origin", bad_hdrs)

    # Disallowed Origin on actual GET is rejected (403) even with valid Bearer token.
    bad_get, bad_get_hdrs, _ = _http_request(
        f"{self.base_url}/api/overview",
        "GET",
        headers={
            "Authorization": f"Bearer {_BUYER_TOKEN}",
            "Origin": "https://evil.example.com",
        },
    )
    self.assertEqual(bad_get, 403)
    self.assertNotIn("access-control-allow-origin", bad_get_hdrs)

    # Spoofed X-Forwarded-Host must NOT bypass CORS or OIDC audience derivation.
    spoof_code, _, _ = _http_request(
        f"{self.base_url}/api/overview",
        "GET",
        headers={
            "Authorization": f"Bearer {_BUYER_TOKEN}",
            "Origin": "https://spoofed.example.com",
            "X-Forwarded-Host": "spoofed.example.com",
        },
    )
    self.assertEqual(spoof_code, 403)

    # OIDC Scheduler token accepted on /api/retractions/process-daily using Host-only audience.
    sched_code, _ = _http_json(
        f"{self.base_url}/api/retractions/process-daily",
        "POST",
        {},
        headers={
            "Authorization": f"Bearer {_SCHEDULER_JWT}",
            "X-Forwarded-Host": "attacker.example.com",
        },
    )
    self.assertEqual(sched_code, 200)
    self.assertEqual(self.oidc_verifier.last_audience, self.base_url)

    # Bad OIDC JWT rejected with 401 and MUST NOT fall through to Buyer Billing API.
    buyer_calls_before = len(self.buyer_auth.calls)
    bad_jwt_code, _ = _http_json(
        f"{self.base_url}/api/retractions/process-daily",
        "POST",
        {},
        headers={"Authorization": "Bearer hdr.forged.sig"},
    )
    self.assertEqual(bad_jwt_code, 401)
    self.assertEqual(len(self.buyer_auth.calls), buyer_calls_before)

  def test_query_string_never_logged_on_approve(self) -> None:
    with self.assertLogs("broker_server", level="INFO") as logs:
      _http_request(f"{self.base_url}/approve?id=alloc1&token=SUPER_SECRET_TOKEN_999")

    combined = "\n".join(logs.output)
    self.assertIn("/approve", combined)
    self.assertNotIn("SUPER_SECRET_TOKEN_999", combined)

  def test_initial_reject_transitions_to_rejected_and_clears_token(self) -> None:
    code, staged = _http_json(
        f"{self.base_url}/api/allocations",
        "POST",
        {
            "balcName": _STD_BALC_NAME,
            "recipientName": "Fabrikam Health",
            "projectNumber": "900000000909",
            "location": "eu",
            "seatCount": 15,
            "recipientAdminEmail": "sec@fabrikam.example",
        },
        headers=self.buyer_headers,
    )
    self.assertEqual(code, 201)
    self.assertEqual(staged["status"], "PENDING_APPROVAL")

    rej_code, rej_body = _http_json(
        f"{self.base_url}/api/allocations/{staged['allocationId']}/decide",
        "POST",
        {"approvalToken": staged["approvalToken"], "decision": "REJECT"},
    )
    self.assertEqual(rej_code, 200)
    self.assertEqual(rej_body["status"], "REJECTED")

    # Token can no longer fetch /approval after rejection.
    after_code, _ = _http_json(
        f"{self.base_url}/api/allocations/{staged['allocationId']}/approval",
        headers={"X-Approval-Token": staged["approvalToken"]},
    )
    self.assertEqual(after_code, 403)

  def test_multi_pool_lifecycle_topup_isolation_and_pst_coalescing(self) -> None:
    # 1. Cross-org direct UserStore read is blocked (403).
    with self.assertRaises(DiscoveryEngineError) as ctx_403:
      self.buyer_client.list_user_licenses("200000000101", "global")
    self.assertEqual(ctx_403.exception.status_code, 403)

    # 2. Multi-pool staging requires balcName when >1 pool exists on BA-1.
    missing_balc_code, _ = _http_json(
        f"{self.base_url}/api/allocations",
        "POST",
        {
            "recipientName": "Northwind",
            "projectNumber": "200000000101",
            "location": "global",
            "seatCount": 50,
            "recipientAdminEmail": "ciso@northwind.example",
        },
        headers=self.buyer_headers,
    )
    self.assertEqual(missing_balc_code, 400)

    # Stage 3 allocations across 2 pools (Standard + Plus):
    # - Northwind on Standard (50 seats)
    # - Contoso on Standard (30 seats)
    # - Northwind on Plus (20 seats, same projectNumber+location as Standard!)
    code_nw_std, nw_std = _http_json(
        f"{self.base_url}/api/allocations",
        "POST",
        {
            "balcName": _STD_BALC_NAME,
            "recipientName": "Northwind Financial",
            "projectNumber": "200000000101",
            "location": "global",
            "seatCount": 50,
            "recipientAdminEmail": "ciso@northwind.example",
        },
        headers=self.buyer_headers,
    )
    code_co_std, co_std = _http_json(
        f"{self.base_url}/api/allocations",
        "POST",
        {
            "balcName": _STD_BALC_NAME,
            "recipientName": "Contoso Retail",
            "projectNumber": "300000000202",
            "location": "us",
            "seatCount": 30,
            "recipientAdminEmail": "it@contoso.example",
        },
        headers=self.buyer_headers,
    )
    code_nw_plus, nw_plus = _http_json(
        f"{self.base_url}/api/allocations",
        "POST",
        {
            "balcName": _PLUS_BALC_NAME,
            "recipientName": "Northwind Financial",
            "projectNumber": "200000000101",
            "location": "global",
            "seatCount": 20,
            "recipientAdminEmail": "ciso@northwind.example",
        },
        headers=self.buyer_headers,
    )
    self.assertEqual((code_nw_std, code_co_std, code_nw_plus), (201, 201, 201))
    # Approval links put the token in the URL fragment (`#token=`), never query string.
    self.assertIn("#token=", nw_std["approvalPath"])
    self.assertNotIn("&token=", nw_std["approvalPath"])
    self.assertIn("#token=", nw_std["approvalUrl"])

    # Per-project derived heartbeat keys isolate Northwind vs Contoso, and match across pools for same project.
    self.assertEqual(nw_std["heartbeatSecret"], nw_plus["heartbeatSecret"])
    self.assertNotEqual(nw_std["heartbeatSecret"], co_std["heartbeatSecret"])
    self.assertTrue(nw_std["heartbeatSecret"].startswith("whsec_"))

    # /api/overview exposes camelCase multi-pool view with ZERO secrets and null unreported metrics.
    ov_code, ov = _http_json(f"{self.base_url}/api/overview", headers=self.buyer_headers)
    self.assertEqual(ov_code, 200)
    self.assertFalse(ov["demoMode"])
    self.assertEqual(len(ov["pools"]), 2)
    self.assertEqual(len(ov["allocations"]), 3)
    self.assertIsNone(ov["allocations"][0]["assignedSeats"])
    self.assertIsNone(ov["allocations"][0]["active30dSeats"])
    self.assertIsNone(ov["allocations"][0]["reclaimableSeats"])
    self.assertEqual(ov["pools"][0]["reclaimableAcrossTargets"], 0)
    ov_text = json.dumps(ov)
    self.assertNotIn("approvalToken", ov_text)
    self.assertNotIn("approvalNonce", ov_text)
    self.assertNotIn("heartbeatSecret", ov_text)
    self.assertNotIn(nw_std["approvalToken"], ov_text)
    self.assertNotIn(nw_std["heartbeatSecret"], ov_text)

    # /api/allocations/{id}/handoff returns Buyer-only #token= approvalUrl + derived heartbeatSecret.
    ho_code, ho = _http_json(
        f"{self.base_url}/api/allocations/{nw_std['allocationId']}/handoff",
        headers=self.buyer_headers,
    )
    self.assertEqual(ho_code, 200)
    self.assertEqual(ho["approvalToken"], nw_std["approvalToken"])
    self.assertEqual(ho["heartbeatSecret"], nw_std["heartbeatSecret"])
    self.assertIn("#token=", ho["approvalUrl"])

    # Scoped GET /api/allocations/{id}/approval requires X-Approval-Token header.
    no_tok_code, _ = _http_json(
        f"{self.base_url}/api/allocations/{nw_std['allocationId']}/approval"
    )
    self.assertEqual(no_tok_code, 403)

    bad_tok_code, _ = _http_json(
        f"{self.base_url}/api/allocations/{nw_std['allocationId']}/approval",
        headers={"X-Approval-Token": co_std["approvalToken"]},
    )
    self.assertEqual(bad_tok_code, 403)

    app_code, app_summary = _http_json(
        f"{self.base_url}/api/allocations/{nw_std['allocationId']}/approval",
        headers={"X-Approval-Token": nw_std["approvalToken"]},
    )
    self.assertEqual(app_code, 200)
    self.assertEqual(app_summary["allocationId"], nw_std["allocationId"])
    self.assertEqual(app_summary["poolDisplayName"], "Gemini Enterprise Standard Pool")
    self.assertEqual(app_summary["pendingSeats"], 50)
    self.assertFalse(app_summary["demoMode"])
    self.assertNotIn("heartbeatSecret", app_summary)
    self.assertNotIn("approvalNonce", app_summary)

    # Upstream distribute failure restores pendingSeats & approvalNonce for retry!
    self.de_state.fail_next_distribute = DiscoveryEngineError(
        503, "UNAVAILABLE", "Transient Discovery Engine outage."
    )
    fail_code, _ = _http_json(
        f"{self.base_url}/api/allocations/{nw_std['allocationId']}/decide",
        "POST",
        {"approvalToken": nw_std["approvalToken"], "decision": "APPROVE"},
    )
    self.assertEqual(fail_code, 502)

    # Retry succeeds using the restored token!
    ok_nw_std, dec_nw_std = _http_json(
        f"{self.base_url}/api/allocations/{nw_std['allocationId']}/decide",
        "POST",
        {"approvalToken": nw_std["approvalToken"], "decision": "APPROVE"},
    )
    ok_co_std, dec_co_std = _http_json(
        f"{self.base_url}/api/allocations/{co_std['allocationId']}/decide",
        "POST",
        {"approvalToken": co_std["approvalToken"], "decision": "APPROVE"},
    )
    ok_nw_plus, dec_nw_plus = _http_json(
        f"{self.base_url}/api/allocations/{nw_plus['allocationId']}/decide",
        "POST",
        {"approvalToken": nw_plus["approvalToken"], "decision": "APPROVE"},
    )
    self.assertEqual((ok_nw_std, ok_co_std, ok_nw_plus), (200, 200, 200))

    # Replay of used approval token returns uniform 403 (no state oracle).
    replay_code, replay_body = _http_json(
        f"{self.base_url}/api/allocations/{nw_std['allocationId']}/decide",
        "POST",
        {"approvalToken": nw_std["approvalToken"], "decision": "APPROVE"},
    )
    self.assertEqual(replay_code, 403)
    self.assertEqual(replay_body["error"], "Invalid or expired recipient approval token.")

    # Before any Reaper report arrives, approved allocation still reports null usage (never assumes all 50 unused).
    _, ov_no_hb = _http_json(f"{self.base_url}/api/overview", headers=self.buyer_headers)
    nw_no_hb = next(a for a in ov_no_hb["allocations"] if a["id"] == nw_std["allocationId"])
    self.assertEqual(nw_no_hb["allocatedSeats"], 50)
    self.assertIsNone(nw_no_hb["assignedSeats"])
    self.assertIsNone(nw_no_hb["active30dSeats"])
    self.assertIsNone(nw_no_hb["reclaimableSeats"])
    std_pool_no_hb = next(p for p in ov_no_hb["pools"] if p["balcName"] == _STD_BALC_NAME)
    self.assertEqual(std_pool_no_hb["reclaimableAcrossTargets"], 0)

    nw_std_lc = dec_nw_std["licenseConfig"]["name"]
    co_std_lc = dec_co_std["licenseConfig"]["name"]
    nw_plus_lc = dec_nw_plus["licenseConfig"]["name"]

    # 3. Assign seats in Org-2 UserStores and run Reapers.
    self.nw_reaper_client.batch_update_user_licenses(
        "200000000101",
        "global",
        [
            {
                "userPrincipal": f"std.{i}@northwind.example",
                "licenseConfig": nw_std_lc,
                "lastLoginTime": (
                    "2026-11-14T10:00:00Z" if i < 38 else "2026-09-25T10:00:00Z"
                ),
            }
            for i in range(50)
        ]
        + [
            {
                "userPrincipal": f"plus.{i}@northwind.example",
                "licenseConfig": nw_plus_lc,
                "lastLoginTime": (
                    "2026-11-14T10:00:00Z" if i < 15 else "2026-09-20T10:00:00Z"
                ),
            }
            for i in range(20)
        ],
    )
    self.co_reaper_client.batch_update_user_licenses(
        "300000000202",
        "us",
        [
            {
                "userPrincipal": f"dev.{i}@contoso.example",
                "licenseConfig": co_std_lc,
                "lastLoginTime": (
                    "2026-11-15T12:00:00Z" if i < 20 else "2026-09-20T12:00:00Z"
                ),
            }
            for i in range(30)
        ],
    )

    # 4. Heartbeat security: recursive PII rejection (400), cross-project isolation (403),
    # and ambiguous multi-pool project heartbeat rejection (400).
    for bad_payload in (
        {
            "projectNumber": "200000000101",
            "location": "global",
            "assignedSeats": 38,
            "active30dSeats": 38,
            "emails": ["a@b.com"],
        },
        {
            "projectNumber": "200000000101",
            "location": "global",
            "assignedSeats": 38,
            "active30dSeats": 38,
            "nested": {"meta": [{"UserEmail": "a@b.com"}]},
        },
    ):
      raw = json.dumps(bad_payload).encode("utf-8")
      sig = compute_heartbeat_signature(nw_std["heartbeatSecret"], raw)
      pii_code, _ = _http_json(
          f"{self.base_url}/api/telemetry/heartbeat",
          "POST",
          raw,
          headers={"X-Broker-Heartbeat-Signature": sig},
      )
      self.assertEqual(pii_code, 400)

    # Cross-project spoofing: Northwind signs with Northwind's secret, tries Contoso's licenseConfig -> 403!
    spoof_hb = json.dumps({
        "projectNumber": "200000000101",
        "location": "global",
        "licenseConfig": co_std_lc,
        "assignedSeats": 0,
        "active30dSeats": 0,
        "reportedAt": "2026-11-16T17:00:00Z",
    }).encode("utf-8")
    spoof_sig = compute_heartbeat_signature(nw_std["heartbeatSecret"], spoof_hb)
    spoof_hb_code, _ = _http_json(
        f"{self.base_url}/api/telemetry/heartbeat",
        "POST",
        spoof_hb,
        headers={"X-Broker-Heartbeat-Signature": spoof_sig},
    )
    self.assertEqual(spoof_hb_code, 403)

    # Ambiguous multi-pool heartbeat (Northwind has Standard + Plus at global) without licenseConfig -> 400.
    ambig_hb = json.dumps({
        "projectNumber": "200000000101",
        "location": "global",
        "assignedSeats": 38,
        "active30dSeats": 38,
        "reportedAt": "2026-11-16T17:00:00Z",
    }).encode("utf-8")
    ambig_sig = compute_heartbeat_signature(nw_std["heartbeatSecret"], ambig_hb)
    ambig_code, _ = _http_json(
        f"{self.base_url}/api/telemetry/heartbeat",
        "POST",
        ambig_hb,
        headers={"X-Broker-Heartbeat-Signature": ambig_sig},
    )
    self.assertEqual(ambig_code, 400)

    # Run actual Reapers with licenseConfig specified -> all 3 heartbeats accepted.
    reap_nw_std = reap_idle_seats(
        self.nw_reaper_client,
        "200000000101",
        "global",
        nw_std_lc,
        self.base_url,
        nw_std["heartbeatSecret"],
        reference_now=self.de_state.now,
    )
    reap_nw_plus = reap_idle_seats(
        self.nw_reaper_client,
        "200000000101",
        "global",
        nw_plus_lc,
        self.base_url,
        nw_plus["heartbeatSecret"],
        reference_now=self.de_state.now,
    )
    reap_co_std = reap_idle_seats(
        self.co_reaper_client,
        "300000000202",
        "us",
        co_std_lc,
        self.base_url,
        co_std["heartbeatSecret"],
        reference_now=self.de_state.now,
    )
    self.assertEqual(reap_nw_std["brokerAck"]["reclaimableSeats"], 12)
    self.assertEqual(reap_nw_plus["brokerAck"]["reclaimableSeats"], 5)
    self.assertEqual(reap_co_std["brokerAck"]["reclaimableSeats"], 10)

    # Zero PII & zero webhook secrets persisted in SQLite!
    with contextlib.closing(sqlite3.connect(self.db_path)) as conn:
      sql_dump = "\n".join(conn.iterdump())
      self.assertNotIn("std.0@northwind.example", sql_dump)
      self.assertNotIn("dev.0@contoso.example", sql_dump)
      self.assertNotIn(nw_std["heartbeatSecret"], sql_dump)

    # 5. Top-up staging preserves ACTIVE status, allocatedSeats, licenseConfigName & heartbeat counts;
    # rejecting a top-up keeps status == ACTIVE!
    topup_code, topup = _http_json(
        f"{self.base_url}/api/allocations",
        "POST",
        {
            "balcName": _STD_BALC_NAME,
            "recipientName": "Northwind Financial",
            "projectNumber": "200000000101",
            "location": "global",
            "seatCount": 15,
            "recipientAdminEmail": "ciso@northwind.example",
        },
        headers=self.buyer_headers,
    )
    self.assertEqual(topup_code, 201)
    self.assertEqual(topup["status"], "ACTIVE")

    _, ov_topup = _http_json(f"{self.base_url}/api/overview", headers=self.buyer_headers)
    nw_row = next(a for a in ov_topup["allocations"] if a["id"] == nw_std["allocationId"])
    self.assertEqual(nw_row["allocatedSeats"], 50)
    self.assertEqual(nw_row["assignedSeats"], 38)
    self.assertEqual(nw_row["pendingSeats"], 15)
    self.assertEqual(nw_row["licenseConfigName"], nw_std_lc)
    self.assertEqual(nw_row["status"], "ACTIVE")

    rej_code, rej_res = _http_json(
        f"{self.base_url}/api/allocations/{nw_std['allocationId']}/decide",
        "POST",
        {"approvalToken": topup["approvalToken"], "decision": "REJECT"},
    )
    self.assertEqual(rej_code, 200)
    self.assertEqual(rej_res["status"], "ACTIVE")

    # 6. Independent multi-pool PST retraction coalescing!
    # Standard: Northwind 7 + 5 = 12 (coalesced) + Contoso 10 (deferred to next PST day).
    # Plus: Northwind 5 (drains on the SAME PST day independently of Standard!).
    for idx, body in enumerate((
        {"allocationId": nw_std["allocationId"], "seatsToRetract": 7},
        {"allocationId": nw_std["allocationId"], "seatsToRetract": 5},
        {"allocationId": co_std["allocationId"], "seatsToRetract": 10},
        {"allocationId": nw_plus["allocationId"], "seatsToRetract": 5},
    )):
      self.de_state.now = datetime(2026, 11, 16, 17, 0, idx + 1, tzinfo=timezone.utc)
      enq_code, _ = _http_json(
          f"{self.base_url}/api/retractions/enqueue",
          "POST",
          body,
          headers=self.buyer_headers,
      )
      self.assertEqual(enq_code, 201)

    d1_code, day1 = _http_json(
        f"{self.base_url}/api/retractions/process-daily",
        "POST",
        {},
        headers={"Authorization": f"Bearer {_SCHEDULER_JWT}"},
    )
    self.assertEqual(d1_code, 200)
    self.assertEqual(len(day1["executed"]), 2)
    self.assertEqual(len(day1["deferred"]), 1)
    by_pool = {item["balcName"]: item for item in day1["executed"]}
    self.assertEqual(by_pool[_STD_BALC_NAME]["retractedSeats"], 12)
    self.assertEqual(len(by_pool[_STD_BALC_NAME]["coalescedIds"]), 2)
    self.assertEqual(by_pool[_PLUS_BALC_NAME]["retractedSeats"], 5)
    self.assertEqual(day1["deferred"][0]["allocationId"], co_std["allocationId"])

    # Next PST day drains deferred Contoso item on Standard pool.
    self.de_state.now = datetime(2026, 11, 17, 17, 0, 0, tzinfo=timezone.utc)
    d2_code, day2 = _http_json(
        f"{self.base_url}/api/retractions/process-daily",
        "POST",
        {},
        headers=self.buyer_headers,
    )
    self.assertEqual(d2_code, 200)
    self.assertEqual(len(day2["executed"]), 1)
    self.assertEqual(day2["executed"][0]["retractedSeats"], 10)

  def test_strict_int_parsing_and_resilient_retraction_queue(self) -> None:
    # 1. Non-int / boolean / null seatCount returns 400 (never 500).
    for bad_count in (None, True, False, 1.5, {"x": 1}, "abc"):
      code, body = _http_json(
          f"{self.base_url}/api/allocations",
          "POST",
          {
              "balcName": _STD_BALC_NAME,
              "recipientName": "Bad Input Org",
              "projectNumber": "200000000101",
              "location": "global",
              "seatCount": bad_count,
              "recipientAdminEmail": "a@b.example",
          },
          headers=self.buyer_headers,
      )
      self.assertEqual(code, 400, f"Expected 400 for seatCount={bad_count!r}, got {body}")

    # Stage and approve 20 seats on Standard and 20 seats on Plus for Northwind.
    _, s_std = _http_json(
        f"{self.base_url}/api/allocations",
        "POST",
        {
            "balcName": _STD_BALC_NAME,
            "recipientName": "Northwind",
            "projectNumber": "200000000101",
            "location": "global",
            "seatCount": 20,
            "recipientAdminEmail": "a@nw.example",
        },
        headers=self.buyer_headers,
    )
    _, d_std = _http_json(
        f"{self.base_url}/api/allocations/{s_std['allocationId']}/decide",
        "POST",
        {"approvalToken": s_std["approvalToken"], "decision": "APPROVE"},
    )
    _, s_plus = _http_json(
        f"{self.base_url}/api/allocations",
        "POST",
        {
            "balcName": _PLUS_BALC_NAME,
            "recipientName": "Northwind",
            "projectNumber": "200000000101",
            "location": "global",
            "seatCount": 20,
            "recipientAdminEmail": "a@nw.example",
        },
        headers=self.buyer_headers,
    )
    _http_json(
        f"{self.base_url}/api/allocations/{s_plus['allocationId']}/decide",
        "POST",
        {"approvalToken": s_plus["approvalToken"], "decision": "APPROVE"},
    )

    # Boolean seatsToRetract rejected (400).
    bool_code, _ = _http_json(
        f"{self.base_url}/api/retractions/enqueue",
        "POST",
        {"allocationId": s_std["allocationId"], "seatsToRetract": True},
        headers=self.buyer_headers,
    )
    self.assertEqual(bool_code, 400)

    # Multi-enqueue over-retraction guard: 15 ok, +10 (>20 total) blocked (400), +5 ok.
    self.de_state.now = datetime(2026, 11, 16, 17, 0, 1, tzinfo=timezone.utc)
    c1, _ = _http_json(
        f"{self.base_url}/api/retractions/enqueue",
        "POST",
        {"allocationId": s_std["allocationId"], "seatsToRetract": 15},
        headers=self.buyer_headers,
    )
    self.assertEqual(c1, 201)

    over_code, _ = _http_json(
        f"{self.base_url}/api/retractions/enqueue",
        "POST",
        {"allocationId": s_std["allocationId"], "seatsToRetract": 10},
        headers=self.buyer_headers,
    )
    self.assertEqual(over_code, 400)

    self.de_state.now = datetime(2026, 11, 16, 17, 0, 2, tzinfo=timezone.utc)
    c2, _ = _http_json(
        f"{self.base_url}/api/retractions/enqueue",
        "POST",
        {"allocationId": s_std["allocationId"], "seatsToRetract": 5},
        headers=self.buyer_headers,
    )
    self.assertEqual(c2, 201)

    # Null seatsToRetract with fullRetract=True succeeds (201) on Plus pool.
    self.de_state.now = datetime(2026, 11, 16, 17, 0, 3, tzinfo=timezone.utc)
    null_full_code, _ = _http_json(
        f"{self.base_url}/api/retractions/enqueue",
        "POST",
        {
            "allocationId": s_plus["allocationId"],
            "seatsToRetract": None,
            "fullRetract": True,
        },
        headers=self.buyer_headers,
    )
    self.assertEqual(null_full_code, 201)

    # Simulate seats assigned on Standard right before drain so Standard fails (400),
    # while Plus MUST still drain cleanly in the same batch!
    self.nw_reaper_client.batch_update_user_licenses(
        "200000000101",
        "global",
        [
            {
                "userPrincipal": f"late.{i}@nw.example",
                "licenseConfig": d_std["licenseConfig"]["name"],
                "lastLoginTime": "2026-11-16T16:59:00Z",
            }
            for i in range(10)
        ],
    )
    drain_code, drain_res = _http_json(
        f"{self.base_url}/api/retractions/process-daily",
        "POST",
        {},
        headers={"Authorization": f"Bearer {_SCHEDULER_JWT}"},
    )
    self.assertEqual(drain_code, 200)
    self.assertEqual(len(drain_res["failed"]), 1)
    self.assertEqual(drain_res["failed"][0]["allocationId"], s_std["allocationId"])
    self.assertEqual(len(drain_res["executed"]), 1)
    self.assertEqual(drain_res["executed"][0]["allocationId"], s_plus["allocationId"])
    self.assertEqual(drain_res["executed"][0]["retractedSeats"], 20)

  def test_hardening_traversal_uniform_403_413_lengths_and_optional_email(self) -> None:
    # Handler enforces a non-None socket timeout.
    handler_cls = make_http_handler(self.store, self.buyer_auth)
    self.assertEqual(handler_cls.timeout, 15)

    # 1. %2F slash traversal rejected before hitting repository; no raw SDK errors leaked.
    for bad_path in (
        "/api/allocations/a%2Fb/approval",
        "/api/allocations/a%2Fb%2Fc/approval",
        "/api/allocations/..%2Fsecret/approval",
    ):
      code, body = _http_json(
          f"{self.base_url}{bad_path}",
          headers={"X-Approval-Token": "0" * 32},
      )
      self.assertEqual(code, 403)
      self.assertEqual(body["error"], "Invalid or expired recipient approval token.")

    code_ho, _ = _http_json(
        f"{self.base_url}/api/allocations/a%2Fb/handoff",
        headers=self.buyer_headers,
    )
    self.assertEqual(code_ho, 400)

    # 2. Uniform 403 on /decide for nonexistent ID, active no-pending ID, malformed token, wrong token.
    stage_code, staged = _http_json(
        f"{self.base_url}/api/allocations",
        "POST",
        {
            "balcName": _STD_BALC_NAME,
            "recipientName": "Optional Email Team",
            "projectNumber": "700000000707",
            "location": "global",
            "seatCount": 10,
            "recipientAdminEmail": "",
        },
        headers=self.buyer_headers,
    )
    self.assertEqual(stage_code, 201)

    nonexistent_id = f"{_STD_BALC_ID}__888888888888__global"
    c_missing, b_missing = _http_json(
        f"{self.base_url}/api/allocations/{nonexistent_id}/decide",
        "POST",
        {"approvalToken": "a" * 32, "decision": "APPROVE"},
    )
    c_short, b_short = _http_json(
        f"{self.base_url}/api/allocations/{staged['allocationId']}/decide",
        "POST",
        {"approvalToken": "forged", "decision": "APPROVE"},
    )
    c_wrong, b_wrong = _http_json(
        f"{self.base_url}/api/allocations/{staged['allocationId']}/decide",
        "POST",
        {"approvalToken": "b" * 32, "decision": "APPROVE"},
    )
    # Approve staged, then test active no-pending ID.
    ok_code, _ = _http_json(
        f"{self.base_url}/api/allocations/{staged['allocationId']}/decide",
        "POST",
        {"approvalToken": staged["approvalToken"], "decision": "APPROVE"},
    )
    self.assertEqual(ok_code, 200)
    c_nopend, b_nopend = _http_json(
        f"{self.base_url}/api/allocations/{staged['allocationId']}/decide",
        "POST",
        {"approvalToken": staged["approvalToken"], "decision": "APPROVE"},
    )
    self.assertEqual((c_missing, c_short, c_wrong, c_nopend), (403, 403, 403, 403))
    self.assertEqual(
        {b_missing["error"], b_short["error"], b_wrong["error"], b_nopend["error"]},
        {"Invalid or expired recipient approval token."},
    )

    # 3. Pre-check rejects bogus token syntax BEFORE hitting repository.
    orig_tx = self.repo.run_allocation_transaction
    tx_called = [False]

    def _spy_tx(*args: Any, **kwargs: Any) -> Any:
      tx_called[0] = True
      return orig_tx(*args, **kwargs)

    self.repo.run_allocation_transaction = _spy_tx  # type: ignore[method-assign]
    try:
      c_pre, _ = _http_json(
          f"{self.base_url}/api/allocations/{staged['allocationId']}/decide",
          "POST",
          {"approvalToken": "not-32-hex", "decision": "APPROVE"},
      )
      self.assertEqual(c_pre, 403)
      self.assertFalse(tx_called[0])
    finally:
      self.repo.run_allocation_transaction = orig_tx  # type: ignore[method-assign]

    # 4. Field length caps & seatCount upper bound return 400.
    for bad_fields in (
        {"recipientName": "A" * 201},
        {"recipientAdminEmail": "a" * 255},
        {"seatCount": 1_000_001},
    ):
      body = {
          "balcName": _STD_BALC_NAME,
          "recipientName": "Valid Org",
          "projectNumber": "700000000707",
          "location": "global",
          "seatCount": 5,
          "recipientAdminEmail": "ok@example.com",
          **bad_fields,
      }
      c_len, _ = _http_json(
          f"{self.base_url}/api/allocations",
          "POST",
          body,
          headers=self.buyer_headers,
      )
      self.assertEqual(c_len, 400)

    c_reason, _ = _http_json(
        f"{self.base_url}/api/retractions/enqueue",
        "POST",
        {
            "allocationId": staged["allocationId"],
            "seatsToRetract": 1,
            "reason": "R" * 501,
        },
        headers=self.buyer_headers,
    )
    self.assertEqual(c_reason, 400)

    # 5. Oversized request body returns clean 413 (not 502/400).
    oversized_code, oversized_body = _http_json(
        f"{self.base_url}/api/telemetry/heartbeat",
        "POST",
        b" " * (1_048_576 + 64),
    )
    self.assertEqual(oversized_code, 413)
    self.assertIn("exceeds maximum", oversized_body["error"])

    # 6. Chunked transfer encoding rejected with 400.
    chunk_code, _ = _http_json(
        f"{self.base_url}/api/allocations",
        "POST",
        b"{}",
        headers={**self.buyer_headers, "Transfer-Encoding": "chunked"},
    )
    self.assertEqual(chunk_code, 400)

    # 7. Unexpected SDK exception returns generic 500 without leaking raw details.
    orig_list = self.repo.list_allocations
    self.repo.list_allocations = lambda: (_ for _ in ()).throw(  # type: ignore[method-assign]
        RuntimeError("google.cloud.firestore.InternalError: secret-sdk-trace")
    )
    try:
      with self.assertLogs("broker_server", level="ERROR"):
        err_code, err_body = _http_json(
            f"{self.base_url}/api/overview", headers=self.buyer_headers
        )
      self.assertEqual(err_code, 500)
      self.assertEqual(err_body["error"], "Internal server error.")
      self.assertNotIn("secret-sdk-trace", json.dumps(err_body))
    finally:
      self.repo.list_allocations = orig_list  # type: ignore[method-assign]


class AuthUnitTest(unittest.TestCase):
  """Unit tests for `GoogleBuyerAuthVerifier` caching, allowlists, and OIDC."""

  def test_buyer_auth_cache_and_allowlists(self) -> None:
    calls: list[str] = []
    now = [100.0]

    class _FakeResp:
      def __init__(self, body: dict[str, Any]) -> None:
        self._buf = io.BytesIO(json.dumps(body).encode("utf-8"))

      def __enter__(self) -> _FakeResp:
        return self

      def __exit__(self, *args: Any) -> None:
        pass

      def read(self) -> bytes:
        return self._buf.read()

    def _fake_open(req: urllib.request.Request, timeout: int = 10) -> _FakeResp:
      del timeout
      calls.append(req.full_url)
      if ":testIamPermissions" in req.full_url:
        if req.get_header("Authorization") == "Bearer good-tok":
          return _FakeResp({"permissions": ["billing.accounts.update"]})
        return _FakeResp({"permissions": ["billing.accounts.get"]})
      return _FakeResp({"email": "admin@corp.example", "email_verified": "true"})

    verifier = GoogleBuyerAuthVerifier(
        billing_account_id=_POOL_BA_ID,
        allowed_domains=frozenset({"corp.example"}),
        cache_ttl_seconds=60.0,
        clock=lambda: now[0],
        http_opener=_fake_open,
    )
    verifier.verify_buyer_token("good-tok")
    self.assertEqual(len(calls), 2)

    # Second call within 60s hits SHA-256 cache (zero HTTP calls).
    verifier.verify_buyer_token("good-tok")
    self.assertEqual(len(calls), 2)

    # Raw token is never stored as a cache key.
    expected_hash = hashlib.sha256(b"good-tok").hexdigest()
    self.assertIn(expected_hash, verifier._cache)  # pylint: disable=protected-access
    self.assertNotIn("good-tok", verifier._cache)  # pylint: disable=protected-access

    # After TTL expiry, re-verifies.
    now[0] += 61.0
    verifier.verify_buyer_token("good-tok")
    self.assertEqual(len(calls), 4)

    # Viewer lacks billing.accounts.update -> AuthorizationError (403).
    with self.assertRaises(AuthorizationError):
      verifier.verify_buyer_token("viewer-tok")

  def test_buyer_auth_configurable_permission_and_quota_project_header(
      self,
  ) -> None:
    captured: list[tuple[str, dict[str, str], dict[str, Any] | None]] = []

    class _FakeResp:
      def __init__(self, body: dict[str, Any]) -> None:
        self._buf = io.BytesIO(json.dumps(body).encode("utf-8"))

      def __enter__(self) -> _FakeResp:
        return self

      def __exit__(self, *args: Any) -> None:
        pass

      def read(self) -> bytes:
        return self._buf.read()

    def _fake_open(req: urllib.request.Request, timeout: int = 10) -> _FakeResp:
      del timeout
      hdrs = {k.lower(): v for k, v in req.header_items()}
      body = json.loads(req.data.decode("utf-8")) if req.data else None
      captured.append((req.full_url, hdrs, body))
      if ":testIamPermissions" in req.full_url:
        return _FakeResp(
            {"permissions": ["billing.resourceAssociations.create"]}
        )
      return _FakeResp(
          {"email": "admin@finops.example", "email_verified": "true"}
      )

    verifier = GoogleBuyerAuthVerifier(
        billing_account_id=_POOL_BA_ID,
        allowed_emails=frozenset({"admin@finops.example"}),
        required_permission="billing.resourceAssociations.create",
        quota_project_number="100000000001",
        http_opener=_fake_open,
    )
    verifier.verify_buyer_token("test-finops-tok")
    self.assertEqual(len(captured), 2)

    iam_url, iam_hdrs, iam_body = captured[0]
    self.assertIn(":testIamPermissions", iam_url)
    self.assertEqual(iam_hdrs.get("x-goog-user-project"), "100000000001")
    self.assertEqual(
        iam_body, {"permissions": ["billing.resourceAssociations.create"]}
    )

    # tokeninfo must NOT receive X-Goog-User-Project.
    info_url, info_hdrs, _ = captured[1]
    self.assertIn("tokeninfo", info_url)
    self.assertNotIn("x-goog-user-project", info_hdrs)

    # Rejects non-billing permission overrides.
    with self.assertRaises(ValueError):
      GoogleBuyerAuthVerifier(
          billing_account_id=_POOL_BA_ID,
          required_permission="resourcemanager.projects.get",
      )

    # Fail closed: non-default REQUIRED_BILLING_PERMISSION without email/domain allowlist raises ValueError.
    with self.assertRaises(ValueError):
      GoogleBuyerAuthVerifier(
          billing_account_id=_POOL_BA_ID,
          required_permission="billing.resourceAssociations.create",
      )

  def test_invalid_tokens_never_evict_valid_cached_buyer(self) -> None:
    calls: list[str] = []

    class _FakeResp:
      def __init__(self, body: dict[str, Any]) -> None:
        self._buf = io.BytesIO(json.dumps(body).encode("utf-8"))

      def __enter__(self) -> _FakeResp:
        return self

      def __exit__(self, *args: Any) -> None:
        pass

      def read(self) -> bytes:
        return self._buf.read()

    def _fake_open(req: urllib.request.Request, timeout: int = 10) -> _FakeResp:
      del timeout
      auth = req.get_header("Authorization") or ""
      if ":testIamPermissions" in req.full_url:
        calls.append(auth)
        if auth == "Bearer valid-buyer":
          return _FakeResp({"permissions": ["billing.accounts.update"]})
        return _FakeResp({"permissions": []})
      return _FakeResp({"email": "valid-buyer@corp.example", "email_verified": "true"})

    verifier = GoogleBuyerAuthVerifier(
        billing_account_id=_POOL_BA_ID,
        max_cache_entries=2,
        http_opener=_fake_open,
    )
    email = verifier.verify_buyer_token("valid-buyer")
    self.assertEqual(email, "valid-buyer@corp.example")
    self.assertEqual(len(calls), 1)

    # Flood 10 invalid tokens (> max_cache_entries=2).
    for i in range(10):
      with self.assertRaises(AuthorizationError):
        verifier.verify_buyer_token(f"invalid-flood-{i}")

    # Valid buyer token must STILL be cached (zero additional HTTP calls).
    calls_before = len(calls)
    self.assertEqual(verifier.verify_buyer_token("valid-buyer"), "valid-buyer@corp.example")
    self.assertEqual(len(calls), calls_before)

  def test_oidc_strict_email_verified_boolean(self) -> None:
    verifier_ok = GoogleOidcVerifier(
        scheduler_service_account=_SCHEDULER_SA,
        verify_fn=lambda tok, req, aud: {
            "email": _SCHEDULER_SA,
            "email_verified": True,
        },
    )
    verifier_ok.verify_scheduler_token(_SCHEDULER_JWT, "https://broker.example.com")

    # String "true" must be rejected (requires strict boolean True).
    verifier_str = GoogleOidcVerifier(
        scheduler_service_account=_SCHEDULER_SA,
        verify_fn=lambda tok, req, aud: {
            "email": _SCHEDULER_SA,
            "email_verified": "true",
        },
    )
    with self.assertRaises(AuthorizationError):
      verifier_str.verify_scheduler_token(_SCHEDULER_JWT, "https://broker.example.com")

  def test_derived_hmac_and_recursive_pii_helper(self) -> None:
    s1 = derive_heartbeat_secret("master", "111")
    s2 = derive_heartbeat_secret("master", "222")
    self.assertNotEqual(s1, s2)
    self.assertEqual(s1, derive_heartbeat_secret("master", "111"))
    self.assertEqual(find_forbidden_pii_key({"a": [{"userId": "u1"}]}), "userId")
    self.assertIsNone(find_forbidden_pii_key({"assignedSeats": 5, "active30dSeats": 4}))


class FirestoreRepositoryParityTest(unittest.TestCase):
  """Verifies `FirestoreRepository` parity with `SqliteRepository`."""

  def test_firestore_repository_handshake_heartbeat_and_retraction(self) -> None:
    de_state = FakeDiscoveryEngineState(total_seats=500)
    buyer_client = FakeDiscoveryEngineClient(de_state, is_buyer_billing_admin=True)
    fs_repo = FirestoreRepository(
        database="ge-license-broker",
        client=FakeFirestoreClient(),
    )
    store = BrokerStore(
        repository=fs_repo,
        de_client=buyer_client,
        billing_account_id=_POOL_BA_ID,
        signing_secret="fs-test-secret",
        clock=lambda: de_state.now,
    )

    staged = store.stage_allocation(
        recipient_name="Acme Subsidiary",
        project_number="400000000303",
        location="eu",
        seat_count=40,
        recipient_admin_email="admin@acme.example",
        balc_name=_STD_BALC_NAME,
    )
    approved = store.decide_allocation(
        staged["allocationId"], staged["approvalToken"], approve=True
    )
    self.assertEqual(approved["status"], "ACTIVE")

    hb_body = json.dumps({
        "projectNumber": "400000000303",
        "location": "eu",
        "licenseConfig": approved["licenseConfig"]["name"],
        "assignedSeats": 25,
        "active30dSeats": 20,
        "reportedAt": "2026-11-16T17:00:00Z",
    }).encode("utf-8")
    hb_sig = compute_heartbeat_signature(staged["heartbeatSecret"], hb_body)
    ack = store.record_heartbeat(hb_body, hb_sig)
    self.assertEqual(ack["reclaimableSeats"], 15)

    store.enqueue_retraction(staged["allocationId"], seats_to_retract=10)
    store.enqueue_retraction(staged["allocationId"], seats_to_retract=5)
    drain = store.drain_retraction_queue()
    self.assertEqual(len(drain["executed"]), 1)
    self.assertEqual(drain["executed"][0]["retractedSeats"], 15)
    self.assertEqual(drain["executed"][0]["remainingSeats"], 25)

    overview = store.get_overview()
    self.assertEqual(overview["allocations"][0]["allocatedSeats"], 25)
    self.assertEqual(len(overview["retractionQueue"]), 2)
    self.assertTrue(
        all(q["status"] == "COMPLETED" for q in overview["retractionQueue"])
    )


class DemoModeGuardrailTest(unittest.TestCase):
  """Verifies opt-in DEMO_MODE banner flag and zero silent fallback."""

  def test_live_mode_never_falls_back_silently(self) -> None:
    with tempfile.TemporaryDirectory() as tmp_dir:
      state = FakeDiscoveryEngineState()
      state.empty_pools = True
      store = BrokerStore(
          repository=SqliteRepository(os.path.join(tmp_dir, "live.db")),
          de_client=FakeDiscoveryEngineClient(state, is_buyer_billing_admin=True),
          billing_account_id=_POOL_BA_ID,
          signing_secret="live-secret",
          demo_mode=False,
      )
      srv = start_background_server(store=store, buyer_auth=FakeBuyerAuth())
      try:
        code, body = _http_json(
            f"http://127.0.0.1:{srv.server_port}/api/overview",
            headers={"Authorization": f"Bearer {_BUYER_TOKEN}"},
        )
        self.assertEqual(code, 404)
        self.assertIn("error", body)
      finally:
        srv.shutdown()
        srv.server_close()

  def test_demo_mode_multi_pool_flag_and_enforced_auth(self) -> None:
    with tempfile.TemporaryDirectory() as tmp_dir:
      demo_client = DemoDiscoveryEngineClient(
          quota_project_number="100000000001",
          billing_account_id=_POOL_BA_ID,
          state_path=os.path.join(tmp_dir, "demo_state.json"),
          total_seats=100,
      )
      store = BrokerStore(
          repository=SqliteRepository(os.path.join(tmp_dir, "demo.db")),
          de_client=demo_client,
          billing_account_id=_POOL_BA_ID,
          signing_secret="demo-secret",
          demo_mode=True,
      )
      srv = start_background_server(store=store, buyer_auth=FakeBuyerAuth())
      base = f"http://127.0.0.1:{srv.server_port}"
      try:
        # Buyer OAuth is STILL enforced in DEMO_MODE=true!
        unauth_code, _ = _http_json(f"{base}/api/overview")
        self.assertEqual(unauth_code, 401)

        code, ov = _http_json(
            f"{base}/api/overview",
            headers={"Authorization": f"Bearer {_BUYER_TOKEN}"},
        )
        self.assertEqual(code, 200)
        self.assertTrue(ov["demoMode"])
        pool_ids = {p["balcId"] for p in ov["pools"]}
        self.assertEqual(pool_ids, {DEMO_STANDARD_BALC_ID, DEMO_PLUS_BALC_ID})

        # Scoped approval summary also propagates demoMode: true.
        staged = store.stage_allocation(
            recipient_name="Demo Org",
            project_number="500000000505",
            location="global",
            seat_count=10,
            recipient_admin_email="admin@demo.example",
            balc_name=ov["pools"][0]["balcName"],
        )
        app_code, app_data = _http_json(
            f"{base}/api/allocations/{staged['allocationId']}/approval",
            headers={"X-Approval-Token": staged["approvalToken"]},
        )
        self.assertEqual(app_code, 200)
        self.assertTrue(app_data["demoMode"])
        self.assertIn("Standard", app_data["poolDisplayName"])
      finally:
        srv.shutdown()
        srv.server_close()

  def test_demo_mode_survives_cold_start_restart_in_firestore(self) -> None:
    fs_client = FakeFirestoreClient()
    now = [datetime(2026, 11, 16, 17, 0, 0, tzinfo=timezone.utc)]

    # Instance 1: stage and approve 25 seats on Standard pool.
    repo1 = FirestoreRepository(database="ge-license-broker", client=fs_client)
    demo1 = DemoDiscoveryEngineClient(
        quota_project_number="100000000001",
        billing_account_id=_POOL_BA_ID,
        total_seats=100,
        clock=lambda: now[0],
        repository=repo1,
    )
    store1 = BrokerStore(
        repository=repo1,
        de_client=demo1,
        billing_account_id=_POOL_BA_ID,
        signing_secret="demo-restart-secret",
        demo_mode=True,
        clock=lambda: now[0],
    )
    staged = store1.stage_allocation(
        recipient_name="Cold Start Org",
        project_number="600000000606",
        location="global",
        seat_count=25,
        recipient_admin_email="",
        balc_name=_STD_BALC_NAME,
    )
    approved = store1.decide_allocation(
        staged["allocationId"], staged["approvalToken"], approve=True
    )
    self.assertEqual(approved["status"], "ACTIVE")

    # Simulate Cloud Run scale-to-zero / cold start: brand-new repository & demo client over same Firestore.
    repo2 = FirestoreRepository(database="ge-license-broker", client=fs_client)
    demo2 = DemoDiscoveryEngineClient(
        quota_project_number="100000000001",
        billing_account_id=_POOL_BA_ID,
        total_seats=100,
        clock=lambda: now[0],
        repository=repo2,
    )
    store2 = BrokerStore(
        repository=repo2,
        de_client=demo2,
        billing_account_id=_POOL_BA_ID,
        signing_secret="demo-restart-secret",
        demo_mode=True,
        clock=lambda: now[0],
    )
    ov = store2.get_overview()
    std_pool = next(p for p in ov["pools"] if p["balcName"] == _STD_BALC_NAME)
    self.assertEqual(std_pool["distributedSeats"], 25)
    self.assertEqual(std_pool["availableSeats"], 75)

    # Top-up approve after cold start succeeds (25 + 10 = 35).
    topup = store2.stage_allocation(
        recipient_name="Cold Start Org",
        project_number="600000000606",
        location="global",
        seat_count=10,
        balc_name=_STD_BALC_NAME,
    )
    dec_topup = store2.decide_allocation(
        topup["allocationId"], topup["approvalToken"], approve=True
    )
    self.assertEqual(dec_topup["licenseConfig"]["licenseCount"], "35")

    # Retract after cold start succeeds (35 - 10 = 25).
    store2.enqueue_retraction(staged["allocationId"], seats_to_retract=10)
    drain = store2.drain_retraction_queue()
    self.assertEqual(len(drain["executed"]), 1)
    self.assertEqual(drain["executed"][0]["remainingSeats"], 25)


class RealApiSafetyTest(unittest.TestCase):
  """Verifies real Discovery Engine client LRO, proto3-zero, and Reaper polling paths."""

  def test_distribute_retract_operation_and_missing_license_count(self) -> None:
    calls: list[tuple[str, str, Any]] = []

    class _StubDEClient(DiscoveryEngineClient):
      def _request_json(
          self,
          method: str,
          path: str,
          location: str,
          payload: Mapping[str, Any] | None = None,
      ) -> dict[str, Any]:
        del location
        calls.append((method, path, payload))
        if ":distributeLicenseConfig" in path:
          return {"name": "projects/1/locations/global/operations/op-dist", "done": False}
        if "operations/op-dist" in path:
          return {
              "name": "projects/1/locations/global/operations/op-dist",
              "done": True,
              "response": {
                  "licenseConfig": {
                      "name": "projects/200/locations/global/licenseConfigs/lc1",
                      "licenseCount": "15",
                      "state": "ACTIVE",
                  }
              },
          }
        if ":retractLicenseConfig" in path:
          # Simulate proto3 JSON omitting zero `licenseCount` on fullRetract.
          return {
              "licenseConfig": {
                  "name": "projects/200/locations/global/licenseConfigs/lc1",
                  "state": "WITHDRAWN",
              }
          }
        raise AssertionError(f"Unexpected path {path}")

      def poll_operation(
          self,
          operation: Mapping[str, Any],
          location: str,
          api_version: str = "v1",
          max_polls: int = 30,
          poll_interval_seconds: float = 0.0,
      ) -> dict[str, Any]:
        return super().poll_operation(
            operation,
            location=location,
            api_version=api_version,
            max_polls=max_polls,
            poll_interval_seconds=0.0,
        )

    client = _StubDEClient(quota_project_number="100")
    lc = client.distribute_seats(_STD_BALC_NAME, "200", "global", 15)
    self.assertEqual(lc["licenseCount"], "15")

    retracted = client.retract_seats(
        _STD_BALC_NAME,
        "projects/200/locations/global/licenseConfigs/lc1",
        "global",
        full_retract=True,
    )
    self.assertEqual(retracted["licenseCount"], "0")
    self.assertEqual(retracted["state"], "WITHDRAWN")

  def test_batch_update_v1_payload_and_reaper_lro_polling(self) -> None:
    calls: list[tuple[str, str, Any]] = []
    polled = [False]

    class _StubReaperClient(DiscoveryEngineClient):
      def _request_json(
          self,
          method: str,
          path: str,
          location: str,
          payload: Mapping[str, Any] | None = None,
      ) -> dict[str, Any]:
        del location
        calls.append((method, path, payload))
        if path.startswith("/v1/") and "/userLicenses" in path:
          return {
              "userLicenses": [
                  {
                      "userPrincipal": "idle@org2.example",
                      "licenseAssignmentState": "ASSIGNED",
                      "licenseConfig": "projects/200/locations/global/licenseConfigs/lc1",
                      "lastLoginTime": "2026-09-01T00:00:00Z",
                  },
                  {
                      "userPrincipal": "active@org2.example",
                      "licenseAssignmentState": "ASSIGNED",
                      "licenseConfig": "projects/200/locations/global/licenseConfigs/lc1",
                      "lastLoginTime": "2026-11-15T00:00:00Z",
                  },
              ]
          }
        if ":batchUpdateUserLicenses" in path:
          return {
              "name": "projects/200/locations/global/operations/op-unassign",
              "done": False,
          }
        if "operations/op-unassign" in path:
          polled[0] = True
          return {"name": path.lstrip("/v1/"), "done": True}
        raise AssertionError(f"Unexpected path {path}")

      def poll_operation(
          self,
          operation: Mapping[str, Any],
          location: str,
          api_version: str = "v1",
          max_polls: int = 30,
          poll_interval_seconds: float = 0.0,
      ) -> dict[str, Any]:
        return super().poll_operation(
            operation,
            location=location,
            api_version=api_version,
            max_polls=max_polls,
            poll_interval_seconds=0.0,
        )

    client = _StubReaperClient(quota_project_number="200")
    res = reap_idle_seats(
        de_client=client,
        project_number="200",
        location="global",
        license_config_name="projects/200/locations/global/licenseConfigs/lc1",
        reference_now=datetime(2026, 11, 16, 17, 0, 0, tzinfo=timezone.utc),
    )
    self.assertTrue(polled[0])
    self.assertEqual(res["heartbeat"]["reapedIdleSeats"], 1)
    self.assertEqual(res["heartbeat"]["assignedSeats"], 1)

    batch_call = next(c for c in calls if ":batchUpdateUserLicenses" in c[1])
    self.assertTrue(batch_call[1].startswith("/v1/"))
    self.assertEqual(
        batch_call[2],
        {
            "inlineSource": {
                "userLicenses": [{"userPrincipal": "idle@org2.example"}],
                "updateMask": {"paths": ["userPrincipal", "licenseConfig"]},
            },
            "deleteUnassignedUserLicenses": False,
        },
    )

  def test_reaper_7d_never_activated_and_30d_idle_policy(self) -> None:
    now = datetime(2026, 11, 16, 17, 0, 0, tzinfo=timezone.utc)
    lc = "projects/200/locations/global/licenseConfigs/lc1"

    def _run_with(never_activated_days: int) -> tuple[list[str], dict[str, Any]]:
      unassigned: list[str] = []

      class _PolicyClient(DiscoveryEngineClient):
        def list_user_licenses(
            self, project_number: str, location: str = "global"
        ) -> list[dict[str, Any]]:
          del project_number, location
          return [
              # Logged in 2d ago -> keep.
              {
                  "userPrincipal": "active@org2.example",
                  "licenseAssignmentState": "ASSIGNED",
                  "licenseConfig": lc,
                  "lastLoginTime": "2026-11-14T17:00:00Z",
                  "createTime": "2026-01-01T00:00:00Z",
              },
              # Logged in 31d ago -> reap (>30d idle).
              {
                  "userPrincipal": "idle31d@org2.example",
                  "licenseAssignmentState": "ASSIGNED",
                  "licenseConfig": lc,
                  "lastLoginTime": "2026-10-16T16:00:00Z",
                  "createTime": "2026-01-01T00:00:00Z",
              },
              # Never logged in, created 5d ago -> keep (<7d).
              {
                  "userPrincipal": "new5d@org2.example",
                  "licenseAssignmentState": "ASSIGNED",
                  "licenseConfig": lc,
                  "createTime": "2026-11-11T18:00:00Z",
              },
              # Never logged in, created 8d ago -> reap under 7d default, keep under 0 (30d fallback).
              {
                  "userPrincipal": "never8d@org2.example",
                  "licenseAssignmentState": "ASSIGNED",
                  "licenseConfig": lc,
                  "lastLoginTime": "",
                  "createTime": "2026-11-08T16:00:00Z",
              },
              # Never logged in, missing createTime -> reap.
              {
                  "userPrincipal": "notimestamp@org2.example",
                  "licenseAssignmentState": "ASSIGNED",
                  "licenseConfig": lc,
              },
          ]

        def batch_update_user_licenses(
            self,
            project_number: str,
            location: str,
            user_licenses: Sequence[Mapping[str, Any]],
            unassign: bool = False,
        ) -> dict[str, Any]:
          del project_number, location, unassign
          unassigned.extend(str(u["userPrincipal"]) for u in user_licenses)
          return {"done": True}

      res = reap_idle_seats(
          de_client=_PolicyClient(quota_project_number="200"),
          project_number="200",
          location="global",
          license_config_name=lc,
          idle_days_threshold=30,
          never_activated_days=never_activated_days,
          reference_now=now,
      )
      return unassigned, res["heartbeat"]

    # Default 7d never-activated + 30d idle.
    reaped_7d, hb_7d = _run_with(7)
    self.assertEqual(
        set(reaped_7d),
        {"idle31d@org2.example", "never8d@org2.example", "notimestamp@org2.example"},
    )
    self.assertEqual(hb_7d["reapedIdleSeats"], 3)
    self.assertEqual(hb_7d["assignedSeats"], 2)

    # never_activated_days <= 0 falls back to idle_days_threshold (30d).
    reaped_0, hb_0 = _run_with(0)
    self.assertEqual(
        set(reaped_0),
        {"idle31d@org2.example", "notimestamp@org2.example"},
    )
    self.assertEqual(hb_0["reapedIdleSeats"], 2)
    self.assertEqual(hb_0["assignedSeats"], 3)


class HardeningBatch2Test(unittest.TestCase):
  """Regression tests for all 6 Hardening Batch 2 items (#94)."""

  def _make_stack(
      self,
      *,
      signing_secret: str = "secret-v1",
      previous_signing_secret: str = "",
      approval_ttl_days: int = 7,
      public_limit: int = 50,
      auth_fail_limit: int = 50,
      repo: Any | None = None,
      de_state: FakeDiscoveryEngineState | None = None,
      rate_clock: Any | None = None,
  ) -> tuple[BrokerStore, Any, FakeDiscoveryEngineState, FakeBuyerAuth, Any]:
    state = de_state or FakeDiscoveryEngineState(total_seats=500)
    buyer_client = FakeDiscoveryEngineClient(state, is_buyer_billing_admin=True)
    repository = repo or FirestoreRepository(
        database="ge-license-broker", client=FakeFirestoreClient()
    )
    store = BrokerStore(
        repository=repository,
        de_client=buyer_client,
        billing_account_id=_POOL_BA_ID,
        signing_secret=signing_secret,
        previous_signing_secret=previous_signing_secret,
        approval_link_ttl_days=approval_ttl_days,
        clock=lambda: state.now,
    )
    auth = FakeBuyerAuth(buyer_email="finops@buyer.example")
    srv = start_background_server(
        store=store,
        buyer_auth=auth,
        oidc_verifier=FakeOidcVerifier(),
        allowed_origins=frozenset({_ALLOWED_ORIGIN}),
        public_rate_limiter=IpRateLimiter(public_limit, clock=rate_clock),
        auth_failure_rate_limiter=IpRateLimiter(auth_fail_limit, clock=rate_clock),
    )
    return store, srv, state, auth, repository

  def test_rate_limiting_xff_spoof_resistance_and_buyer_non_lockout(self) -> None:
    # Rightmost XFF IP is used (Cloud Run GFE appends true client IP last).
    self.assertEqual(
        extract_client_ip(
            {"X-Forwarded-For": "1.1.1.1, 2.2.2.2, 198.51.100.42"}, "127.0.0.1"
        ),
        "198.51.100.42",
    )
    self.assertEqual(extract_client_ip({}, "10.0.0.5"), "10.0.0.5")

    rate_now = [1000.0]
    _, srv, _, auth, _ = self._make_stack(
        public_limit=2, auth_fail_limit=2, rate_clock=lambda: rate_now[0]
    )
    base = f"http://127.0.0.1:{srv.server_port}"
    try:
      # 1. Public route rate limit cannot be bypassed by prepending spoofed XFF IPs.
      valid_id = f"{_STD_BALC_ID}__200000000101__global"
      for i in range(2):
        code, _, _ = _http_request(
            f"{base}/api/allocations/{valid_id}/approval",
            headers={
                "X-Approval-Token": "0" * 32,
                "X-Forwarded-For": f"10.0.0.{i}, 198.51.100.9",
            },
        )
        self.assertEqual(code, 403)

      # 3rd request from same real client IP (even with a brand new spoofed prefix) -> 429!
      code_429, hdrs_429, body_429 = _http_request(
          f"{base}/api/allocations/{valid_id}/approval",
          headers={
              "X-Approval-Token": "0" * 32,
              "X-Forwarded-For": "203.0.113.99, 198.51.100.9",
          },
      )
      self.assertEqual(code_429, 429)
      self.assertIn("retry-after", hdrs_429)
      self.assertIn("Too many requests", json.loads(body_429)["error"])

      # Different client IP is NOT affected.
      code_other, _, _ = _http_request(
          f"{base}/api/allocations/{valid_id}/approval",
          headers={
              "X-Approval-Token": "0" * 32,
              "X-Forwarded-For": "198.51.100.55",
          },
      )
      self.assertEqual(code_other, 403)

      # 2. Valid Buyers are NEVER locked out by repeated successful requests (> auth_fail_limit).
      for _ in range(5):
        ok_code, _ = _http_json(
            f"{base}/api/overview",
            headers={
                "Authorization": f"Bearer {_BUYER_TOKEN}",
                "X-Forwarded-For": "198.51.100.77",
            },
        )
        self.assertEqual(ok_code, 200)

      # 3. Failed Buyer auth attempts trip 429 and stop calling verify_buyer_token.
      for _ in range(2):
        bad_code, _ = _http_json(
            f"{base}/api/overview",
            headers={
                "Authorization": "Bearer wrong-token",
                "X-Forwarded-For": "198.51.100.88",
            },
        )
        self.assertEqual(bad_code, 401)
      calls_before = len(auth.calls)
      throttled_code, _ = _http_json(
          f"{base}/api/overview",
          headers={
              "Authorization": "Bearer wrong-token",
              "X-Forwarded-For": "198.51.100.88",
          },
      )
      self.assertEqual(throttled_code, 429)
      self.assertEqual(len(auth.calls), calls_before)

      # 4. Window recovers after 60s.
      rate_now[0] += 61.0
      after_code, _ = _http_json(
          f"{base}/api/overview",
          headers={
              "Authorization": f"Bearer {_BUYER_TOKEN}",
              "X-Forwarded-For": "198.51.100.88",
          },
      )
      self.assertEqual(after_code, 200)
    finally:
      srv.shutdown()
      srv.server_close()

  def test_heartbeat_replay_freshness_and_monotonicity(self) -> None:
    store, srv, state, _, _ = self._make_stack()
    base = f"http://127.0.0.1:{srv.server_port}"
    try:
      staged = store.stage_allocation(
          "Northwind", "200000000101", "global", 50, balc_name=_STD_BALC_NAME
      )
      approved = store.decide_allocation(
          staged["allocationId"], staged["approvalToken"], approve=True
      )
      lc = approved["licenseConfig"]["name"]
      secret = staged["heartbeatSecret"]

      def _send_hb(reported_at: Any, assigned: int = 30) -> int:
        payload: dict[str, Any] = {
            "projectNumber": "200000000101",
            "location": "global",
            "licenseConfig": lc,
            "assignedSeats": assigned,
            "active30dSeats": assigned,
        }
        if reported_at is not None:
          payload["reportedAt"] = reported_at
        raw = json.dumps(payload, sort_keys=True).encode("utf-8")
        sig = compute_heartbeat_signature(secret, raw)
        code, _ = _http_json(
            f"{base}/api/telemetry/heartbeat",
            "POST",
            raw,
            headers={"X-Broker-Heartbeat-Signature": sig},
        )
        return code

      # Missing, naive, stale (>15m old), and future (>5m ahead) timestamps rejected (400).
      self.assertEqual(_send_hb(None), 400)
      self.assertEqual(_send_hb("2026-11-16T17:00:00"), 400)
      self.assertEqual(
          _send_hb(
              (state.now - timedelta(minutes=20))
              .isoformat()
              .replace("+00:00", "Z")
          ),
          400,
      )
      self.assertEqual(
          _send_hb(
              (state.now + timedelta(minutes=10))
              .isoformat()
              .replace("+00:00", "Z")
          ),
          400,
      )

      # Fresh timestamp accepted (200).
      t1 = (state.now - timedelta(minutes=2)).isoformat().replace("+00:00", "Z")
      self.assertEqual(_send_hb(t1, assigned=30), 200)

      # Exact replay (same timestamp) and rollback (older timestamp within 15m) rejected (400).
      self.assertEqual(_send_hb(t1, assigned=10), 400)
      t_older = (state.now - timedelta(minutes=5)).isoformat().replace("+00:00", "Z")
      self.assertEqual(_send_hb(t_older, assigned=10), 400)

      # Newer timestamp accepted (200).
      t2 = (state.now - timedelta(minutes=1)).isoformat().replace("+00:00", "Z")
      self.assertEqual(_send_hb(t2, assigned=25), 200)
    finally:
      srv.shutdown()
      srv.server_close()

  def test_approval_link_expiry_returns_uniform_403(self) -> None:
    store, srv, state, _, _ = self._make_stack(approval_ttl_days=7)
    base = f"http://127.0.0.1:{srv.server_port}"
    hdrs = {"Authorization": f"Bearer {_BUYER_TOKEN}"}
    try:
      code, staged = _http_json(
          f"{base}/api/allocations",
          "POST",
          {
              "balcName": _STD_BALC_NAME,
              "recipientName": "Expiring Team",
              "projectNumber": "200000000101",
              "location": "global",
              "seatCount": 20,
          },
          headers=hdrs,
      )
      self.assertEqual(code, 201)
      expected_exp = (
          (state.now + timedelta(days=7)).isoformat().replace("+00:00", "Z")
      )
      self.assertEqual(staged["approvalExpiresAt"], expected_exp)

      # Returned in handoff, overview, and approval summary.
      _, ho = _http_json(
          f"{base}/api/allocations/{staged['allocationId']}/handoff",
          headers=hdrs,
      )
      self.assertEqual(ho["approvalExpiresAt"], expected_exp)

      _, ov = _http_json(f"{base}/api/overview", headers=hdrs)
      self.assertEqual(ov["allocations"][0]["approvalExpiresAt"], expected_exp)

      app_ok, app_data = _http_json(
          f"{base}/api/allocations/{staged['allocationId']}/approval",
          headers={"X-Approval-Token": staged["approvalToken"]},
      )
      self.assertEqual(app_ok, 200)
      self.assertEqual(app_data["approvalExpiresAt"], expected_exp)

      # Advance clock past 7 days -> both /approval and /decide return uniform 403.
      state.now = state.now + timedelta(days=7, seconds=1)
      exp_app_code, exp_app_body = _http_json(
          f"{base}/api/allocations/{staged['allocationId']}/approval",
          headers={"X-Approval-Token": staged["approvalToken"]},
      )
      exp_dec_code, exp_dec_body = _http_json(
          f"{base}/api/allocations/{staged['allocationId']}/decide",
          "POST",
          {"approvalToken": staged["approvalToken"], "decision": "APPROVE"},
      )
      self.assertEqual((exp_app_code, exp_dec_code), (403, 403))
      self.assertEqual(
          exp_app_body["error"], "Invalid or expired recipient approval token."
      )
      self.assertEqual(
          exp_dec_body["error"], "Invalid or expired recipient approval token."
      )
    finally:
      srv.shutdown()
      srv.server_close()

  def test_signing_secret_rotation_approval_and_heartbeat(self) -> None:
    fs = FakeFirestoreClient()
    state = FakeDiscoveryEngineState(total_seats=500)
    repo = FirestoreRepository(database="ge-license-broker", client=fs)

    # Phase 1: running on secret-v1.
    store_v1, srv_v1, _, _, _ = self._make_stack(
        signing_secret="secret-v1", repo=repo, de_state=state
    )
    try:
      pending_a = store_v1.stage_allocation(
          "Org A", "200000000101", "global", 20, balc_name=_STD_BALC_NAME
      )
      active_b = store_v1.stage_allocation(
          "Org B", "300000000202", "us", 30, balc_name=_STD_BALC_NAME
      )
      dec_b = store_v1.decide_allocation(
          active_b["allocationId"], active_b["approvalToken"], approve=True
      )
    finally:
      srv_v1.shutdown()
      srv_v1.server_close()

    # Phase 2: rotated to secret-v2 with previous=secret-v1.
    store_v2, srv_v2, _, _, _ = self._make_stack(
        signing_secret="secret-v2",
        previous_signing_secret="secret-v1",
        repo=repo,
        de_state=state,
    )
    try:
      # Old pending approval link for Org A still verifies and approves!
      summary_a = store_v2.get_approval_summary(
          pending_a["allocationId"], pending_a["approvalToken"]
      )
      self.assertEqual(summary_a["pendingSeats"], 20)
      dec_a = store_v2.decide_allocation(
          pending_a["allocationId"], pending_a["approvalToken"], approve=True
      )
      self.assertEqual(dec_a["status"], "ACTIVE")

      # Old Org B heartbeat secret (derived from secret-v1) still accepted!
      hb1_raw = json.dumps({
          "projectNumber": "300000000202",
          "location": "us",
          "licenseConfig": dec_b["licenseConfig"]["name"],
          "assignedSeats": 18,
          "active30dSeats": 15,
          "reportedAt": state.now.isoformat().replace("+00:00", "Z"),
      }).encode("utf-8")
      old_sig = compute_heartbeat_signature(active_b["heartbeatSecret"], hb1_raw)
      ack1 = store_v2.record_heartbeat(hb1_raw, old_sig)
      self.assertTrue(ack1["accepted"])

      # New handoff returns the secret-v2 derived heartbeat secret (different from v1).
      handoff_b = store_v2.get_handoff(active_b["allocationId"])
      self.assertNotEqual(
          handoff_b["heartbeatSecret"], active_b["heartbeatSecret"]
      )
      self.assertEqual(
          handoff_b["heartbeatSecret"],
          derive_heartbeat_secret("secret-v2", "300000000202"),
      )
    finally:
      srv_v2.shutdown()
      srv_v2.server_close()

    # Phase 3: rotation complete (previous secret cleared) -> v1 rejected, v2 accepted.
    store_v2_only, srv_final, _, _, _ = self._make_stack(
        signing_secret="secret-v2",
        previous_signing_secret="",
        repo=repo,
        de_state=state,
    )
    try:
      state.now = state.now + timedelta(minutes=1)
      hb2_raw = json.dumps({
          "projectNumber": "300000000202",
          "location": "us",
          "licenseConfig": dec_b["licenseConfig"]["name"],
          "assignedSeats": 15,
          "active30dSeats": 14,
          "reportedAt": state.now.isoformat().replace("+00:00", "Z"),
      }).encode("utf-8")
      with self.assertRaises(PermissionError):
        store_v2_only.record_heartbeat(
            hb2_raw,
            compute_heartbeat_signature(active_b["heartbeatSecret"], hb2_raw),
        )
      ack2 = store_v2_only.record_heartbeat(
          hb2_raw,
          compute_heartbeat_signature(handoff_b["heartbeatSecret"], hb2_raw),
      )
      self.assertEqual(ack2["reclaimableSeats"], 15)
    finally:
      srv_final.shutdown()
      srv_final.server_close()

  def test_buyer_cancel_pending_offer_and_audit_trail(self) -> None:
    _, srv, state, _, _ = self._make_stack()
    base = f"http://127.0.0.1:{srv.server_port}"
    hdrs = {"Authorization": f"Bearer {_BUYER_TOKEN}"}
    try:
      # Stage initial offer -> stagedBy recorded.
      c_stage, staged = _http_json(
          f"{base}/api/allocations",
          "POST",
          {
              "balcName": _STD_BALC_NAME,
              "recipientName": "Cancel Test Org",
              "projectNumber": "200000000101",
              "location": "global",
              "seatCount": 25,
          },
          headers=hdrs,
      )
      self.assertEqual(c_stage, 201)
      _, ov1 = _http_json(f"{base}/api/overview", headers=hdrs)
      self.assertEqual(ov1["allocations"][0]["stagedBy"], "finops@buyer.example")
      self.assertEqual(ov1["allocations"][0]["decidedAt"], "")

      # Cancel initial offer -> CANCELLED, clears token, sets decidedAt, old link returns 403.
      state.now = state.now + timedelta(minutes=5)
      c_cancel, cancel_res = _http_json(
          f"{base}/api/allocations/{staged['allocationId']}/cancel",
          "POST",
          {},
          headers=hdrs,
      )
      self.assertEqual(c_cancel, 200)
      self.assertEqual(cancel_res["status"], "CANCELLED")
      self.assertEqual(cancel_res["cancelledSeats"], 25)

      c_old_link, _ = _http_json(
          f"{base}/api/allocations/{staged['allocationId']}/approval",
          headers={"X-Approval-Token": staged["approvalToken"]},
      )
      self.assertEqual(c_old_link, 403)

      # Second cancel fails with 400 (nothing pending).
      c_again, _ = _http_json(
          f"{base}/api/allocations/{staged['allocationId']}/cancel",
          "POST",
          {},
          headers=hdrs,
      )
      self.assertEqual(c_again, 400)

      # Re-stage & approve -> ACTIVE + decidedAt; stage top-up -> cancel preserves ACTIVE!
      _, s2 = _http_json(
          f"{base}/api/allocations",
          "POST",
          {
              "balcName": _STD_BALC_NAME,
              "recipientName": "Cancel Test Org",
              "projectNumber": "200000000101",
              "location": "global",
              "seatCount": 20,
          },
          headers=hdrs,
      )
      _http_json(
          f"{base}/api/allocations/{s2['allocationId']}/decide",
          "POST",
          {"approvalToken": s2["approvalToken"], "decision": "APPROVE"},
      )
      _, topup = _http_json(
          f"{base}/api/allocations",
          "POST",
          {
              "balcName": _STD_BALC_NAME,
              "recipientName": "Cancel Test Org",
              "projectNumber": "200000000101",
              "location": "global",
              "seatCount": 10,
          },
          headers=hdrs,
      )
      c_cancel_topup, cancel_topup = _http_json(
          f"{base}/api/allocations/{topup['allocationId']}/cancel",
          "POST",
          {},
          headers=hdrs,
      )
      self.assertEqual(c_cancel_topup, 200)
      self.assertEqual(cancel_topup["status"], "ACTIVE")
      self.assertEqual(cancel_topup["cancelledSeats"], 10)

      # Enqueue retraction records enqueuedBy.
      c_enq, _ = _http_json(
          f"{base}/api/retractions/enqueue",
          "POST",
          {"allocationId": s2["allocationId"], "seatsToRetract": 5},
          headers=hdrs,
      )
      self.assertEqual(c_enq, 201)
      _, ov2 = _http_json(f"{base}/api/overview", headers=hdrs)
      self.assertNotEqual(ov2["allocations"][0]["decidedAt"], "")
      self.assertEqual(
          ov2["retractionQueue"][0]["enqueuedBy"], "finops@buyer.example"
      )
    finally:
      srv.shutdown()
      srv.server_close()

  def test_atomic_drain_claim_prevents_double_retract_and_recovers_stale(
      self,
  ) -> None:
    with tempfile.TemporaryDirectory() as tmp_dir:
      repos = [
          SqliteRepository(os.path.join(tmp_dir, "claim.db")),
          FirestoreRepository(
              database="ge-license-broker", client=FakeFirestoreClient()
          ),
      ]
      for repo in repos:
        state = FakeDiscoveryEngineState(total_seats=500)
        buyer_client = FakeDiscoveryEngineClient(
            state, is_buyer_billing_admin=True
        )
        store = BrokerStore(
            repository=repo,
            de_client=buyer_client,
            billing_account_id=_POOL_BA_ID,
            signing_secret="claim-secret",
            clock=lambda: state.now,
            stale_claim_seconds=600,
        )
        staged = store.stage_allocation(
            "Concurrent Org",
            "200000000101",
            "global",
            20,
            balc_name=_STD_BALC_NAME,
        )
        store.decide_allocation(
            staged["allocationId"], staged["approvalToken"], approve=True
        )
        enq = store.enqueue_retraction(
            staged["allocationId"], seats_to_retract=12
        )
        qid = enq["queueId"]

        # Simulate Worker 1 claiming the queue item atomically.
        now_iso = state.now.isoformat().replace("+00:00", "Z")
        stale_iso = (
            (state.now - timedelta(seconds=600))
            .isoformat()
            .replace("+00:00", "Z")
        )
        first_claim = repo.claim_retractions([qid], now_iso, stale_iso)
        second_claim = repo.claim_retractions([qid], now_iso, stale_iso)
        self.assertEqual(first_claim, [qid])
        self.assertEqual(second_claim, [])

        # While Worker 1 holds the IN_PROGRESS claim, enqueue counts those 12 seats
        # (so queueing +10 > 20 remaining is blocked, while +8 fits).
        with self.assertRaises(ValueError):
          store.enqueue_retraction(staged["allocationId"], seats_to_retract=10)

        # Worker 2 running drain_retraction_queue skips the freshly claimed item cleanly!
        drain_while_claimed = store.drain_retraction_queue()
        self.assertEqual(drain_while_claimed["executed"], [])
        self.assertEqual(drain_while_claimed["deferred"], [])
        self.assertEqual(drain_while_claimed["failed"], [])

        # Simulate Worker 1 crashing: after 11 minutes (>600s), next drain reclaims & completes it!
        state.now = state.now + timedelta(minutes=11)
        drain_after_stale = store.drain_retraction_queue()
        self.assertEqual(len(drain_after_stale["executed"]), 1)
        self.assertEqual(drain_after_stale["executed"][0]["retractedSeats"], 12)
        self.assertEqual(drain_after_stale["executed"][0]["remainingSeats"], 8)


if __name__ == "__main__":
  unittest.main(verbosity=2)
