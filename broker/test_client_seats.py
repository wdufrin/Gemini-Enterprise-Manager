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

"""Tests for the read-only client "Your seats" view (`/seats`).

Covers what the client sees, that one client can never see another, that every
refusal looks identical, that the route changes nothing, and the rate limit.
"""

from __future__ import annotations

from datetime import timedelta
import json
import os
from pathlib import Path
import tempfile
from typing import Any, Final
import unittest
from unittest import mock

import broker_server
from auth import (
    AuthenticationError,
    AuthorizationError,
    GoogleClientAuthVerifier,
    IpRateLimiter,
    UnavailableClientAuthVerifier,
)
from broker_server import BrokerStore, start_background_server
from storage import FirestoreRepository, SqliteRepository
from test_client_signin import (
    _CLIENT_ID,
    _TOK_ADMIN,
    _TOK_EXPIRED,
    _TOK_NO_ACCESS,
    _TOK_OTHER_APP,
    _TOK_STRANGER,
    _TOK_VIEWER,
    _VIEW_PERMISSION,
    FakeGoogle,
)
from test_broker import (
    _ALLOWED_ORIGIN,
    _PLUS_BALC_NAME,
    _POOL_BA_ID,
    _STD_BALC_NAME,
    _http_json,
    _http_request,
    FakeBuyerAuth,
    FakeDiscoveryEngineClient,
    FakeDiscoveryEngineState,
    FakeFirestoreClient,
)

_PROJECT_A: Final[str] = "200000000101"
_PROJECT_B: Final[str] = "300000000202"
_PROJECT_NO_RECORDS: Final[str] = "400000000303"
_TOKEN_A: Final[str] = "client-a-signin-token"
_TOKEN_B: Final[str] = "client-b-signin-token"
_TOKEN_NO_RECORDS: Final[str] = "client-without-records-signin-token"
_BUYER_EMAIL: Final[str] = "finops@buyer.example"
_ADMIN_EMAIL_A: Final[str] = "it-admin@client-a.example"
_SENDER_NAME: Final[str] = "Example Reseller"
_UNIFORM_BODY: Final[dict[str, str]] = {
    "error": "We could not show seats for this sign-in."
}


class FakeClientAuth:
  """Stands in for the shared client sign-in check: one token, one project."""

  def __init__(self) -> None:
    self._project_by_token = {
        _TOKEN_A: _PROJECT_A,
        _TOKEN_B: _PROJECT_B,
        _TOKEN_NO_RECORDS: _PROJECT_NO_RECORDS,
    }

  def verify_client(
      self, token: str, project_number: str, expected_email: str
  ) -> str:
    # The seats page uses the project-only rule and must never call this.
    raise AssertionError("seats route must use verify_client_project_only")

  def verify_client_project_only(self, token: str, project_number: str) -> str:
    if token not in self._project_by_token:
      raise AuthenticationError("Sign-in token was rejected.")
    if self._project_by_token[token] != project_number:
      raise AuthorizationError("This account may not view that project.")
    return "viewer@client.example"


class _BrokenHistoryRepository(SqliteRepository):
  """A repository whose seat-history write always fails."""

  def insert_seat_grant(self, record: Any) -> None:
    raise RuntimeError("history store unavailable")


class ClientSeatsViewTest(unittest.TestCase):

  def setUp(self) -> None:
    self._tmp_dir = tempfile.TemporaryDirectory()
    self.addCleanup(self._tmp_dir.cleanup)
    self._servers: list[Any] = []
    self.addCleanup(self._stop_servers)

  def _stop_servers(self) -> None:
    for server in self._servers:
      server.shutdown()
      server.server_close()

  def _make_store(self, repository: Any) -> tuple[BrokerStore, FakeDiscoveryEngineState]:
    state = FakeDiscoveryEngineState(total_seats=500)
    store = BrokerStore(
        repository=repository,
        de_client=FakeDiscoveryEngineClient(state, is_buyer_billing_admin=True),
        billing_account_id=_POOL_BA_ID,
        signing_secret="test-signing-secret",
        clock=lambda: state.now,
        sender_display_name=_SENDER_NAME,
    )
    return store, state

  def _sqlite_repo(self, repo_class: type[SqliteRepository] = SqliteRepository) -> SqliteRepository:
    return repo_class(os.path.join(self._tmp_dir.name, f"{len(os.listdir(self._tmp_dir.name))}.db"))

  def _serve(
      self,
      store: BrokerStore,
      *,
      with_sign_in: bool = True,
      public_limit: int = 500,
      view_auth: Any | None = None,
      oauth_client_id: str = "",
      failed_sign_in_limit: int = 500,
      accept_auth: Any | None = None,
  ) -> str:
    """Starts a Broker. `view_auth` guards the seats page; `accept_auth` the accept page."""
    if view_auth is None and with_sign_in:
      view_auth = FakeClientAuth()
    server = start_background_server(
        store=store,
        buyer_auth=FakeBuyerAuth(buyer_email=_BUYER_EMAIL),
        allowed_origins=frozenset({_ALLOWED_ORIGIN}),
        public_rate_limiter=IpRateLimiter(public_limit),
        auth_failure_rate_limiter=IpRateLimiter(failed_sign_in_limit),
        client_auth=accept_auth,
        client_oauth_client_id=oauth_client_id,
        client_view_auth=view_auth,
    )
    self._servers.append(server)
    return f"http://127.0.0.1:{server.server_port}"

  @staticmethod
  def _accept(
      store: BrokerStore,
      state: FakeDiscoveryEngineState,
      name: str,
      project: str,
      seats: int,
      balc_name: str = _STD_BALC_NAME,
      admin_email: str = "",
  ) -> str:
    """Sender offers seats and the client accepts them; returns the allocation ID."""
    staged = store.stage_allocation(
        recipient_name=name,
        project_number=project,
        location="global",
        seat_count=seats,
        recipient_admin_email=admin_email,
        balc_name=balc_name,
        staged_by=_BUYER_EMAIL,
    )
    store.decide_allocation(staged["allocationId"], staged["approvalToken"], True)
    state.now += timedelta(days=1)
    return staged["allocationId"]

  def _seed_two_clients(self, store: BrokerStore, state: FakeDiscoveryEngineState) -> None:
    """Client A: 25 + 15 accepted, 5 returned, 10 more on offer. Client B: 30."""
    alloc_a = self._accept(
        store, state, "Client A Org", _PROJECT_A, 25, admin_email=_ADMIN_EMAIL_A
    )
    self._accept(store, state, "Client A Org", _PROJECT_A, 15)
    self._accept(store, state, "Client B Org", _PROJECT_B, 30)
    store.enqueue_retraction(alloc_a, seats_to_retract=5, enqueued_by=_BUYER_EMAIL)
    store.drain_retraction_queue()
    state.now += timedelta(days=1)
    store.stage_allocation(
        recipient_name="Client A Org",
        project_number=_PROJECT_A,
        location="global",
        seat_count=10,
        balc_name=_PLUS_BALC_NAME,
        staged_by=_BUYER_EMAIL,
    )

  def _get_seats(
      self, base_url: str, project: str, token: str = ""
  ) -> tuple[int, dict[str, Any]]:
    headers = {"Authorization": f"Bearer {token}"} if token else {}
    return _http_json(f"{base_url}/api/client/seats?project={project}", headers=headers)

  def test_client_sees_own_seats_history_and_sender_name(self) -> None:
    repositories = {
        "sqlite": self._sqlite_repo(),
        "firestore": FirestoreRepository(
            database="ge-license-broker", client=FakeFirestoreClient()
        ),
    }
    for label, repository in repositories.items():
      with self.subTest(repository=label):
        store, state = self._make_store(repository)
        self._seed_two_clients(store, state)
        base_url = self._serve(store)

        code, seats = self._get_seats(base_url, _PROJECT_A, _TOKEN_A)
        self.assertEqual(code, 200)
        self.assertEqual(seats["from"], _SENDER_NAME)
        self.assertEqual(seats["clientName"], "Client A Org")
        self.assertEqual(seats["seatsHeld"], 35)
        self.assertEqual(seats["seatsWaiting"], 10)
        self.assertEqual(seats["seatsReturned"], 5)

        # Each accepted offer is its own dated line, newest first.
        self.assertEqual([g["seats"] for g in seats["received"]], [15, 25])
        self.assertTrue(all(g["acceptedAt"] for g in seats["received"]))
        self.assertEqual(
            seats["received"][0]["pool"], "Gemini Enterprise Standard Pool"
        )
        self.assertEqual([r["seats"] for r in seats["returned"]], [5])
        self.assertTrue(seats["returned"][0]["returnedAt"])

        # No usage report has arrived, so usage is "unknown", not zero.
        self.assertEqual(len(seats["holdings"]), 1)
        self.assertEqual(seats["holdings"][0]["seats"], 35)
        self.assertIsNone(seats["holdings"][0]["assigned"])

        # A waiting offer is listed, but with nothing that could open it.
        self.assertEqual(len(seats["offers"]), 1)
        offer = seats["offers"][0]
        self.assertEqual(set(offer), {"seats", "pool", "expiresAt"})
        self.assertEqual(offer["seats"], 10)
        self.assertEqual(offer["pool"], "Gemini Enterprise Plus Pool")
        self.assertTrue(offer["expiresAt"])

  def test_response_never_contains_private_or_other_client_data(self) -> None:
    repository = self._sqlite_repo()
    store, state = self._make_store(repository)
    self._seed_two_clients(store, state)
    base_url = self._serve(store)

    _, _, raw = _http_request(
        f"{base_url}/api/client/seats?project={_PROJECT_A}",
        headers={"Authorization": f"Bearer {_TOKEN_A}"},
    )
    body = raw.decode("utf-8")

    # Every secret and internal ID that actually exists in this data, for
    # every client: record IDs, pool IDs, one-time codes, and accept links.
    allocations = repository.list_allocations()
    waiting = [a for a in allocations if a["pendingSeats"] > 0]
    self.assertEqual(len(waiting), 1)  # Client A's offer is really waiting.
    secrets_and_ids = set()
    for alloc in allocations:
      secrets_and_ids.update(
          {alloc["id"], alloc["balcId"], alloc["balcName"], alloc["licenseConfigName"]}
      )
      if alloc["approvalNonce"]:
        handoff = store.get_handoff(alloc["id"])
        secrets_and_ids.update(
            {
                alloc["approvalNonce"],
                handoff["approvalToken"],
                handoff["heartbeatSecret"],
            }
        )
    secrets_and_ids.discard("")
    self.assertGreaterEqual(len(secrets_and_ids), 12)
    for value in sorted(secrets_and_ids):
      self.assertNotIn(value, body)

    for forbidden in (
        _POOL_BA_ID,  # sender's billing account
        _BUYER_EMAIL,  # the individual who sent the seats
        _ADMIN_EMAIL_A,  # a person at the client
        "@",  # no email address of any kind
        "Client B Org",
        _PROJECT_B,
        "__",  # separator used inside internal record IDs
        "/approve",
        "token",
        "openPath",
        "stagedBy",
        "recipientAdminEmail",
        "licenseConfig",
    ):
      self.assertNotIn(forbidden, body)

  def test_one_client_cannot_see_another(self) -> None:
    store, state = self._make_store(self._sqlite_repo())
    self._seed_two_clients(store, state)
    base_url = self._serve(store)

    # A's sign-in asking for B's project is refused.
    self.assertEqual(
        self._get_seats(base_url, _PROJECT_B, _TOKEN_A), (403, _UNIFORM_BODY)
    )
    # B's sign-in sees only B.
    code, seats = self._get_seats(base_url, _PROJECT_B, _TOKEN_B)
    self.assertEqual(code, 200)
    self.assertEqual(seats["clientName"], "Client B Org")
    self.assertEqual(seats["seatsHeld"], 30)
    self.assertEqual([g["seats"] for g in seats["received"]], [30])
    self.assertEqual(seats["offers"], [])
    self.assertEqual(seats["returned"], [])

  def test_every_refusal_is_byte_for_byte_identical(self) -> None:
    store, state = self._make_store(self._sqlite_repo())
    self._seed_two_clients(store, state)
    base_url = self._serve(store)
    api = f"{base_url}/api/client/seats"
    as_a = {"Authorization": f"Bearer {_TOKEN_A}"}

    refusals = {
        "not signed in": (f"{api}?project={_PROJECT_A}", {}),
        "rejected token": (
            f"{api}?project={_PROJECT_A}",
            {"Authorization": "Bearer well-formed-but-unknown-token"},
        ),
        "token that cannot be a Google token": (
            f"{api}?project={_PROJECT_A}",
            {"Authorization": "Bearer short"},
        ),
        "malformed auth header": (
            f"{api}?project={_PROJECT_A}",
            {"Authorization": "Basic abc"},
        ),
        "another client's project": (f"{api}?project={_PROJECT_B}", as_a),
        "project that exists nowhere": (f"{api}?project=999999999999", as_a),
        "allowed viewer, project has no records": (
            f"{api}?project={_PROJECT_NO_RECORDS}",
            {"Authorization": f"Bearer {_TOKEN_NO_RECORDS}"},
        ),
        "no project": (api, as_a),
        "empty project": (f"{api}?project=", as_a),
        "non-numeric project": (f"{api}?project=abc", as_a),
        "path-like project": (f"{api}?project=..%2F{_PROJECT_B}", as_a),
        "too-long project": (f"{api}?project={'1' * 21}", as_a),
        "two projects": (f"{api}?project={_PROJECT_A}&project={_PROJECT_B}", as_a),
    }
    seen = set()
    for label, (url, headers) in refusals.items():
      with self.subTest(refusal=label):
        status, resp_headers, raw = _http_request(url, headers=headers)
        self.assertEqual(status, 403)
        self.assertEqual(json.loads(raw), _UNIFORM_BODY)
        seen.add((status, raw, resp_headers.get("content-type")))
    self.assertEqual(len(seen), 1)

    # With sign-in not set up at all, even a correct request gets the same reply.
    closed_url = self._serve(store, with_sign_in=False)
    status, resp_headers, raw = _http_request(
        f"{closed_url}/api/client/seats?project={_PROJECT_A}", headers=as_a
    )
    self.assertIn((status, raw, resp_headers.get("content-type")), seen)

  def test_view_is_read_only(self) -> None:
    repository = self._sqlite_repo()
    store, state = self._make_store(repository)
    self._seed_two_clients(store, state)
    base_url = self._serve(store)

    def snapshot() -> str:
      return json.dumps(
          [
              repository.list_allocations(),
              repository.list_retractions(),
              repository.list_seat_grants(_PROJECT_A),
              repository.list_seat_grants(_PROJECT_B),
          ],
          sort_keys=True,
      )

    before = snapshot()
    for _ in range(3):
      self.assertEqual(self._get_seats(base_url, _PROJECT_A, _TOKEN_A)[0], 200)
    # The route only answers GET; writing verbs do not exist for it.
    code, _ = _http_json(
        f"{base_url}/api/client/seats?project={_PROJECT_A}",
        method="POST",
        payload={"seatsHeld": 0},
        headers={"Authorization": f"Bearer {_TOKEN_A}"},
    )
    self.assertEqual(code, 404)
    self.assertEqual(snapshot(), before)

  def test_page_is_standalone_and_only_reads(self) -> None:
    store, _ = self._make_store(self._sqlite_repo())
    base_url = self._serve(store)

    code, headers, raw = _http_request(f"{base_url}/seats?project={_PROJECT_A}")
    html = raw.decode("utf-8")
    self.assertEqual(code, 200)
    self.assertIn("text/html", headers["content-type"])
    self.assertEqual(headers["cache-control"], "no-store")
    self.assertEqual(headers["x-frame-options"], "DENY")
    self.assertEqual(headers["referrer-policy"], "no-referrer")
    self.assertIn("default-src 'none'", headers["content-security-policy"])
    self.assertIn("frame-ancestors 'none'", headers["content-security-policy"])

    self.assertIn("Your Gemini Enterprise Seats", html)
    self.assertIn('name="viewport"', html)
    # No forms, and its only request to the Broker is a GET.
    for absent in ("<script src", "<link", "<form", "<input", "POST", "innerHTML"):
      self.assertNotIn(absent, html)
    self.assertEqual(html.count("fetch("), 1)
    self.assertIn("method: 'GET'", html)
    # A waiting offer cannot be opened from this page: no link to the accept page.
    self.assertNotIn("/approve", html)
    self.assertNotIn("openPath", html)
    self.assertNotIn("href", html)
    # The sign-in token is sent in a header, never placed in the address or stored.
    self.assertIn("Authorization: `Bearer ${signInToken}`", html)
    self.assertNotIn("token=", html)
    self.assertNotIn("Storage", html)

  def test_page_gets_sign_in_settings_only_when_sign_in_is_on(self) -> None:
    store, _ = self._make_store(self._sqlite_repo())

    def page(**serve_kwargs: Any) -> tuple[str, str]:
      base_url = self._serve(store, **serve_kwargs)
      _, headers, raw = _http_request(f"{base_url}/seats?project={_PROJECT_A}")
      return raw.decode("utf-8"), headers["content-security-policy"]

    # Sign-in on with a client ID: the page can start Google sign-in.
    html, csp = page(oauth_client_id=_CLIENT_ID)
    self.assertIn('name="broker-signin-required" content="true"', html)
    self.assertIn(f'name="broker-signin-client-id" content="{_CLIENT_ID}"', html)
    self.assertIn("https://accounts.google.com/gsi/client", csp)
    self.assertNotIn("__BROKER_SIGNIN", html)

    # Sign-in off: no client ID is handed out and Google's script stays blocked.
    html, csp = page(with_sign_in=False, oauth_client_id=_CLIENT_ID)
    self.assertIn('name="broker-signin-required" content="false"', html)
    self.assertIn('name="broker-signin-client-id" content=""', html)
    self.assertNotIn("accounts.google.com", csp)

  def test_viewing_needs_view_access_and_accepting_needs_an_administrator(self) -> None:
    store, state = self._make_store(self._sqlite_repo())
    self._seed_two_clients(store, state)
    google = FakeGoogle()
    view_auth = GoogleClientAuthVerifier(
        oauth_client_id=_CLIENT_ID,
        required_permission=_VIEW_PERMISSION,
        http_opener=google,
    )
    # The accept page's verifier, built with its own default (administrator).
    accept_auth = GoogleClientAuthVerifier(
        oauth_client_id=_CLIENT_ID, http_opener=google
    )
    base_url = self._serve(
        store,
        view_auth=view_auth,
        accept_auth=accept_auth,
        oauth_client_id=_CLIENT_ID,
    )

    # Anyone who can view the project may view its seats: an administrator, a
    # view-only account, and an account that is not the named admin email.
    for token in (_TOK_ADMIN, _TOK_VIEWER, _TOK_STRANGER):
      code, seats = self._get_seats(base_url, _PROJECT_A, token)
      self.assertEqual((code, seats["seatsHeld"]), (200, 35))

    # The same view-only account is NOT enough for the accept page's check.
    with self.assertRaises(AuthorizationError):
      accept_auth.verify_client_project_only(_TOK_VIEWER, _PROJECT_A)
    accept_auth.verify_client_project_only(_TOK_ADMIN, _PROJECT_A)

    refused = {
        "no access to the project": (_PROJECT_A, _TOK_NO_ACCESS),
        "expired sign-in": (_PROJECT_A, _TOK_EXPIRED),
        "sign-in issued to another app": (_PROJECT_A, _TOK_OTHER_APP),
        "access to A, asking for B": (_PROJECT_B, _TOK_ADMIN),
    }
    for label, (project, token) in refused.items():
      with self.subTest(refused=label):
        self.assertEqual(
            self._get_seats(base_url, project, token), (403, _UNIFORM_BODY)
        )

    # If Google cannot be reached, nobody is let in (returns retryable 503 before project lookup).
    google.network_down = True
    outage_code, outage_body = self._get_seats(base_url, _PROJECT_A, _TOK_ADMIN)
    self.assertEqual(outage_code, 503)
    self.assertEqual(outage_body.get("code"), "SIGN_IN_CHECK_FAILED")

    # Sign-in required but not configured: uniform 403 refusal.
    unconfigured_url = self._serve(store, view_auth=UnavailableClientAuthVerifier())
    self.assertEqual(
        self._get_seats(unconfigured_url, _PROJECT_A, _TOK_ADMIN),
        (403, _UNIFORM_BODY),
    )

  def test_client_seats_accepts_external_gem_or_gcloud_token_and_cors(self) -> None:
    store, state = self._make_store(self._sqlite_repo())
    self._seed_two_clients(store, state)
    google = FakeGoogle()
    # External-app token (GEM Sign-In or gcloud) holds projects.get on _PROJECT_A.
    google.grants[(_TOK_OTHER_APP, _PROJECT_A)] = [_VIEW_PERMISSION]
    # Read-only seats verifier matches main(): enforce_client_id=False so GEM's
    # Sign-In token or a pasted gcloud token works whenever it has projects.get.
    view_auth = GoogleClientAuthVerifier(
        oauth_client_id="",
        required_permission=_VIEW_PERMISSION,
        http_opener=google,
        enforce_client_id=False,
    )
    # Strict verifier (used by /approve and /decide) must still reject _TOK_OTHER_APP.
    strict_auth = GoogleClientAuthVerifier(
        oauth_client_id=_CLIENT_ID,
        required_permission=_VIEW_PERMISSION,
        http_opener=google,
        enforce_client_id=True,
    )
    with self.assertRaises(AuthenticationError):
      strict_auth.verify_client_project_only(_TOK_OTHER_APP, _PROJECT_A)
    gem_origin = "https://gem.example.com"
    srv = start_background_server(
        store=store,
        buyer_auth=FakeBuyerAuth(),
        allowed_origins=frozenset({gem_origin}),
        client_view_auth=view_auth,
    )
    self.addCleanup(srv.server_close)
    self.addCleanup(srv.shutdown)
    base_url = f"http://127.0.0.1:{srv.server_port}"

    # 1. Both standalone GIS viewer token and external-app token (GEM / gcloud) succeed.
    for token in (_TOK_VIEWER, _TOK_OTHER_APP):
      code, headers, raw = _http_request(
          f"{base_url}/api/client/seats?project={_PROJECT_A}",
          headers={
              "Authorization": f"Bearer {token}",
              "Origin": gem_origin,
          },
      )
      self.assertEqual(code, 200)
      self.assertEqual(headers.get("access-control-allow-origin"), gem_origin)
      self.assertEqual(json.loads(raw)["seatsHeld"], 35)

    # 2. Still refuses missing permission, expired token, or cross-project access with 403.
    for project, token in (
        (_PROJECT_A, _TOK_NO_ACCESS),
        (_PROJECT_A, _TOK_EXPIRED),
        (_PROJECT_B, _TOK_VIEWER),
    ):
      code, headers, raw = _http_request(
          f"{base_url}/api/client/seats?project={project}",
          headers={
              "Authorization": f"Bearer {token}",
              "Origin": gem_origin,
          },
      )
      self.assertEqual((code, json.loads(raw)), (403, _UNIFORM_BODY))
      self.assertEqual(headers.get("access-control-allow-origin"), gem_origin)

    # 3. OPTIONS preflight for allowed GEM origin returns 204 with Authorization + GET/OPTIONS.
    opt_code, opt_hdrs, _ = _http_request(
        f"{base_url}/api/client/seats?project={_PROJECT_A}",
        method="OPTIONS",
        headers={"Origin": gem_origin},
    )
    self.assertEqual(opt_code, 204)
    self.assertEqual(opt_hdrs.get("access-control-allow-origin"), gem_origin)
    self.assertIn("Authorization", opt_hdrs.get("access-control-allow-headers", ""))
    self.assertIn("GET", opt_hdrs.get("access-control-allow-methods", ""))
    self.assertIn("OPTIONS", opt_hdrs.get("access-control-allow-methods", ""))

    # 4. Disallowed origin gets 403 with no ACAO on both OPTIONS and GET.
    for method in ("OPTIONS", "GET"):
      bad_code, bad_hdrs, _ = _http_request(
          f"{base_url}/api/client/seats?project={_PROJECT_A}",
          method=method,
          headers={
              "Authorization": f"Bearer {_TOK_VIEWER}",
              "Origin": "https://evil.example.com",
          },
      )
      self.assertEqual(bad_code, 403)
      self.assertNotIn("access-control-allow-origin", bad_hdrs)

  def test_malformed_tokens_never_reach_google(self) -> None:
    store, state = self._make_store(self._sqlite_repo())
    self._seed_two_clients(store, state)
    google = FakeGoogle()
    base_url = self._serve(
        store,
        view_auth=GoogleClientAuthVerifier(
            oauth_client_id=_CLIENT_ID,
            required_permission=_VIEW_PERMISSION,
            http_opener=google,
        ),
    )
    api = f"{base_url}/api/client/seats?project={_PROJECT_A}"
    not_tokens = {
        "no header": {},
        "not a bearer header": {"Authorization": "Basic abc"},
        "too short": {"Authorization": "Bearer short"},
        "has a space": {"Authorization": "Bearer aaaaaaaaaaaaaaaa bbbbbbbbbbbbbbbb"},
        "odd characters": {"Authorization": "Bearer " + "<script>alert(1)</script>!"},
        "far too long": {"Authorization": "Bearer " + "a" * 5000},
    }
    for label, headers in not_tokens.items():
      with self.subTest(header=label):
        status, _, raw = _http_request(api, headers=headers)
        self.assertEqual((status, json.loads(raw)), (403, _UNIFORM_BODY))
    self.assertEqual(google.call_count, 0)

    # A token of the right shape is passed on to Google.
    self.assertEqual(self._get_seats(base_url, _PROJECT_A, _TOK_VIEWER)[0], 200)
    self.assertGreater(google.call_count, 0)

  def test_failed_sign_ins_are_counted_and_then_blocked_before_google(self) -> None:
    store, state = self._make_store(self._sqlite_repo())
    self._seed_two_clients(store, state)
    google = FakeGoogle()

    def serve() -> str:
      return self._serve(
          store,
          failed_sign_in_limit=3,
          view_auth=GoogleClientAuthVerifier(
              oauth_client_id=_CLIENT_ID,
              required_permission=_VIEW_PERMISSION,
              http_opener=google,
          ),
      )

    # Three failures of different kinds: a token Google rejects, an account
    # without access, and a token that is not even the right shape.
    base_url = serve()
    for token in (_TOK_EXPIRED, _TOK_NO_ACCESS, "short"):
      self.assertEqual(
          self._get_seats(base_url, _PROJECT_A, token), (403, _UNIFORM_BODY)
      )
    calls_before = google.call_count
    # Now even a good sign-in is turned away, and Google is not asked.
    status, headers, _ = _http_request(
        f"{base_url}/api/client/seats?project={_PROJECT_A}",
        headers={"Authorization": f"Bearer {_TOK_VIEWER}"},
    )
    self.assertEqual(status, 429)
    self.assertIn("retry-after", headers)
    self.assertEqual(google.call_count, calls_before)

    # A Google outage is not the caller's fault and is not counted (returns retryable 503).
    base_url = serve()
    google.network_down = True
    for _ in range(5):
      code, body = self._get_seats(base_url, _PROJECT_A, _TOK_VIEWER)
      self.assertEqual(code, 503)
      self.assertEqual(body.get("code"), "SIGN_IN_CHECK_FAILED")
    google.network_down = False
    self.assertEqual(self._get_seats(base_url, _PROJECT_A, _TOK_VIEWER)[0], 200)

    # Successful views are never counted either.
    base_url = serve()
    for _ in range(6):
      self.assertEqual(self._get_seats(base_url, _PROJECT_A, _TOK_VIEWER)[0], 200)

  def test_startup_gives_seats_page_its_own_lower_permission(self) -> None:
    def verifiers_built_by_main(extra_env: dict[str, str]) -> dict[str, Any]:
      env = {
          "BILLING_ACCOUNT_ID": _POOL_BA_ID,
          "QUOTA_PROJECT_NUMBER": "100000000001",
          "BROKER_SIGNING_SECRET": "test-signing-secret",
          "BROKER_DB_PATH": os.path.join(self._tmp_dir.name, "main.db"),
          "DEMO_MODE": "true",
          **extra_env,
      }
      with mock.patch.dict(os.environ, env, clear=True), mock.patch.object(
          broker_server, "make_http_handler"
      ) as make_handler, mock.patch.object(
          broker_server, "ThreadingHTTPServer"
      ), mock.patch.object(broker_server.logging, "basicConfig"):
        broker_server.main()
      return make_handler.call_args.kwargs

    # Defaults: accepting needs an administrator, viewing needs view access.
    built = verifiers_built_by_main({"RECIPIENT_OAUTH_CLIENT_ID": _CLIENT_ID})
    self.assertEqual(
        built["client_auth"].required_permission,
        "resourcemanager.projects.setIamPolicy",
    )
    self.assertEqual(
        built["client_view_auth"].required_permission,
        "resourcemanager.projects.get",
    )

    # The seats page's permission has its own setting.
    built = verifiers_built_by_main({
        "RECIPIENT_OAUTH_CLIENT_ID": _CLIENT_ID,
        "CLIENT_VIEW_REQUIRED_PERMISSION": "resourcemanager.projects.setIamPolicy",
    })
    self.assertEqual(
        built["client_view_auth"].required_permission,
        "resourcemanager.projects.setIamPolicy",
    )

    # No client ID: /approve fails closed (UnavailableClientAuthVerifier), while
    # read-only /api/client/seats still checks Google Bearer + projects.get so
    # GEM's Seats Received tab works cleanly.
    with self.assertLogs("broker_server", level="ERROR"):
      built = verifiers_built_by_main({})
    self.assertIsInstance(built["client_auth"], UnavailableClientAuthVerifier)
    self.assertIsInstance(built["client_view_auth"], GoogleClientAuthVerifier)
    self.assertEqual(
        built["client_view_auth"].required_permission,
        "resourcemanager.projects.get",
    )
    with self.assertLogs("broker_server", level="WARNING"):
      built = verifiers_built_by_main({"REQUIRE_RECIPIENT_SIGNIN": "false"})
    self.assertIsNone(built["client_auth"])
    self.assertIsInstance(built["client_view_auth"], GoogleClientAuthVerifier)

  def test_missing_page_file_gives_clean_error(self) -> None:
    store, _ = self._make_store(self._sqlite_repo())
    base_url = self._serve(store)
    missing = Path(self._tmp_dir.name) / "no-such-page.html"
    with mock.patch.object(broker_server, "_SEATS_HTML_PATH", missing):
      code, body = _http_json(f"{base_url}/seats?project={_PROJECT_A}")
    self.assertEqual((code, body), (500, {"error": "Client seats page is missing."}))

  def test_rate_limit_applies(self) -> None:
    store, state = self._make_store(self._sqlite_repo())
    self._seed_two_clients(store, state)
    base_url = self._serve(store, public_limit=3)

    for _ in range(3):
      self.assertEqual(self._get_seats(base_url, _PROJECT_A, _TOKEN_A)[0], 200)
    status, headers, _ = _http_request(
        f"{base_url}/api/client/seats?project={_PROJECT_A}",
        headers={"Authorization": f"Bearer {_TOKEN_A}"},
    )
    self.assertEqual(status, 429)
    self.assertIn("retry-after", headers)

  def test_expired_offer_is_not_listed(self) -> None:
    store, state = self._make_store(self._sqlite_repo())
    self._seed_two_clients(store, state)
    state.now += timedelta(days=8)  # Offers last 7 days by default.

    seats = store.get_client_seats(_PROJECT_A)
    self.assertEqual(seats["offers"], [])
    self.assertEqual(seats["seatsWaiting"], 0)
    self.assertEqual(seats["seatsHeld"], 35)

  def test_usage_counts_shown_once_reported(self) -> None:
    repository = self._sqlite_repo()
    store, state = self._make_store(repository)
    alloc_id = self._accept(store, state, "Client A Org", _PROJECT_A, 25)

    def _report(current: dict[str, Any] | None) -> tuple[dict[str, Any], None]:
      assert current is not None
      return {
          **current,
          "assignedSeats": 18,
          "active30dSeats": 16,
          "lastHeartbeatAt": "2026-11-17T07:00:00Z",
      }, None

    repository.run_allocation_transaction(alloc_id, _report)
    held = store.get_client_seats(_PROJECT_A)["holdings"][0]
    self.assertEqual((held["assigned"], held["usedLast30Days"]), (18, 16))
    self.assertEqual(held["usageReportedAt"], "2026-11-17T07:00:00Z")

  def test_seats_from_before_history_still_add_up(self) -> None:
    repository = self._sqlite_repo()
    store, state = self._make_store(repository)
    alloc_id = self._accept(store, state, "Client A Org", _PROJECT_A, 40)
    # Simulate data from before history was kept: drop the dated line.
    with repository._connect() as conn:  # pylint: disable=protected-access
      conn.execute("DELETE FROM seat_grants")

    seats = store.get_client_seats(_PROJECT_A)
    self.assertEqual(seats["seatsHeld"], 40)
    self.assertEqual(
        [(g["seats"], g["acceptedAt"]) for g in seats["received"]], [(40, "")]
    )

    # A later top-up gets its own dated line next to the undated earlier one.
    self._accept(store, state, "Client A Org", _PROJECT_A, 10)
    seats = store.get_client_seats(_PROJECT_A)
    self.assertEqual(seats["seatsHeld"], 50)
    self.assertEqual(sorted(g["seats"] for g in seats["received"]), [10, 40])
    del alloc_id

  def test_partial_and_full_return_in_one_run_count_once(self) -> None:
    store, state = self._make_store(self._sqlite_repo())
    alloc_id = self._accept(store, state, "Client A Org", _PROJECT_A, 25)
    store.enqueue_retraction(alloc_id, seats_to_retract=5)
    store.enqueue_retraction(alloc_id, full_retract=True)
    store.drain_retraction_queue()

    seats = store.get_client_seats(_PROJECT_A)
    self.assertEqual(seats["seatsHeld"], 0)
    self.assertEqual(seats["seatsReturned"], 25)
    self.assertEqual([g["seats"] for g in seats["received"]], [25])

  def test_history_failure_never_blocks_accepting_seats(self) -> None:
    store, state = self._make_store(self._sqlite_repo(_BrokenHistoryRepository))
    with self.assertLogs("broker_server", level="WARNING"):
      self._accept(store, state, "Client A Org", _PROJECT_A, 25)

    seats = store.get_client_seats(_PROJECT_A)
    self.assertEqual(seats["seatsHeld"], 25)
    self.assertEqual([g["seats"] for g in seats["received"]], [25])

  def test_sender_name_default_and_cleanup(self) -> None:
    state = FakeDiscoveryEngineState()
    client = FakeDiscoveryEngineClient(state, is_buyer_billing_admin=True)

    def name_shown(configured: str) -> str:
      store = BrokerStore(
          repository=self._sqlite_repo(),
          de_client=client,
          billing_account_id=_POOL_BA_ID,
          signing_secret="test-signing-secret",
          clock=lambda: state.now,
          sender_display_name=configured,
      )
      self._accept(store, state, "Client A Org", _PROJECT_A, 1)
      return store.get_client_seats(_PROJECT_A)["from"]

    self.assertEqual(name_shown(""), "Your partner")
    self.assertEqual(name_shown("   "), "Your partner")
    self.assertEqual(name_shown("  Example \n Reseller  "), "Example Reseller")
    self.assertEqual(len(name_shown("x" * 500)), 100)


if __name__ == "__main__":
  unittest.main()
