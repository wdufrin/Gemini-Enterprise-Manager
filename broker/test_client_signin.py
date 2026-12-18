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

"""Tests for client (Recipient) Google sign-in on the `/approve` flow.

Google's servers are faked: `FakeGoogle` stands in for both the `tokeninfo`
endpoint and Cloud Resource Manager `projects:testIamPermissions`. Nothing in
this file talks to the network beyond the local test server.

Run from repo root without pip dependencies:
  python3 -m unittest discover -s broker -p 'test_*.py' -v
"""

from __future__ import annotations

import io
import json
import logging
import os
import re
import sqlite3
import tempfile
from typing import Any, Final
import unittest
import urllib.error
import urllib.parse

from auth import (
    AuthenticationError,
    AuthorizationError,
    ClientAccountNotAllowedError,
    ClientSignInUnavailableError,
    DEFAULT_CLIENT_PROJECT_PERMISSION,
    DEFAULT_CLIENT_SIGNIN_SCOPES,
    GoogleClientAuthVerifier,
    IpRateLimiter,
    UnavailableClientAuthVerifier,
    is_valid_email_address,
    is_valid_oauth_client_id,
)
from broker_server import BrokerStore, start_background_server
from storage import FirestoreRepository, SqliteRepository
# Imported as a module (not `from ... import`) so unittest discovery does not
# collect and re-run the existing test classes from this file.
import test_broker as tb

_CLIENT_ID: Final[str] = "000000000000-exampleclient.apps.googleusercontent.com"
_OTHER_CLIENT_ID: Final[str] = "111111111111-otherapp.apps.googleusercontent.com"
_PROJECT: Final[str] = "200000000101"
_OTHER_PROJECT: Final[str] = "300000000202"
_ADMIN_EMAIL: Final[str] = "admin@client.example"
_UNIFORM_403: Final[dict[str, str]] = {
    "error": "Invalid or expired recipient approval token."
}

# Opaque stand-ins for Google access tokens. Distinctive so tests can prove
# they never appear in logs, storage, URLs, or replies.
_TOK_ADMIN: Final[str] = "fake-client-signin-right-account-token-AAAA"
_TOK_STRANGER: Final[str] = "fake-client-signin-wrong-email-token-BBBB"
_TOK_NO_ACCESS: Final[str] = "fake-client-signin-right-email-no-project-CCCC"
_TOK_EXPIRED: Final[str] = "fake-client-signin-expired-token-DDDD"
_TOK_OTHER_APP: Final[str] = "fake-client-signin-issued-to-other-app-EEEE"
_TOK_UNVERIFIED: Final[str] = "fake-client-signin-unverified-email-FFFF"
_TOK_TAMPERED: Final[str] = "fake-client-signin-right-account-token-AAAX"
_TOK_VIEWER: Final[str] = "fake-client-signin-right-email-view-only-GGGG"
_ADMIN_PERMISSION: Final[str] = "resourcemanager.projects.setIamPolicy"
_VIEW_PERMISSION: Final[str] = "resourcemanager.projects.get"
_ALL_TOKENS: Final[tuple[str, ...]] = (
    _TOK_ADMIN,
    _TOK_STRANGER,
    _TOK_NO_ACCESS,
    _TOK_EXPIRED,
    _TOK_OTHER_APP,
    _TOK_UNVERIFIED,
    _TOK_TAMPERED,
    _TOK_VIEWER,
)


class _FakeResponse:
  def __init__(self, payload: Any) -> None:
    self._raw = json.dumps(payload).encode("utf-8")

  def __enter__(self) -> "_FakeResponse":
    return self

  def __exit__(self, *exc: Any) -> None:
    return None

  def read(self) -> bytes:
    return self._raw


class FakeGoogle:
  """In-memory double for Google `tokeninfo` and `projects:testIamPermissions`.

  Unknown tokens are rejected the way Google rejects garbage: HTTP 400 from
  `tokeninfo`. Every request is recorded so tests can inspect exactly what
  would have been sent to Google.
  """

  def __init__(self) -> None:
    self.requests: list[dict[str, Any]] = []
    self.tokens: dict[str, dict[str, Any]] = {
        _TOK_ADMIN: self._info(_ADMIN_EMAIL),
        _TOK_STRANGER: self._info("someone@elsewhere.example"),
        _TOK_NO_ACCESS: self._info(_ADMIN_EMAIL),
        _TOK_OTHER_APP: self._info(_ADMIN_EMAIL, client_id=_OTHER_CLIENT_ID),
        _TOK_UNVERIFIED: self._info(_ADMIN_EMAIL, verified="false"),
        _TOK_VIEWER: self._info(_ADMIN_EMAIL),
    }
    # (token, project number) -> permissions Google reports as granted.
    self.grants: dict[tuple[str, str], list[str]] = {
        (_TOK_ADMIN, _PROJECT): [_ADMIN_PERMISSION, _VIEW_PERMISSION],
        (_TOK_STRANGER, _PROJECT): [_ADMIN_PERMISSION, _VIEW_PERMISSION],
        # Right email, but can only view the project.
        (_TOK_VIEWER, _PROJECT): [_VIEW_PERMISSION],
    }
    self.fail_tokeninfo_with: int | None = None
    self.fail_iam_with: int | None = None
    self.fail_iam_body: bytes = b"{}"
    self.network_down: bool = False

  @staticmethod
  def _info(
      email: str, client_id: str = _CLIENT_ID, verified: str = "true"
  ) -> dict[str, Any]:
    return {
        "azp": client_id,
        "aud": client_id,
        "scope": "openid https://www.googleapis.com/auth/userinfo.email "
                 "https://www.googleapis.com/auth/iam.test",
        "expires_in": "3500",
        "email": email,
        "email_verified": verified,
    }

  @property
  def call_count(self) -> int:
    return len(self.requests)

  def _http_error(
      self, url: str, code: int, body: bytes = b"{}"
  ) -> urllib.error.HTTPError:
    return urllib.error.HTTPError(
        url, code, "error", hdrs=None, fp=io.BytesIO(body)  # type: ignore[arg-type]
    )

  def __call__(self, req: Any, timeout: float = 0) -> _FakeResponse:
    url = req.full_url
    body = req.data or b""
    self.requests.append({
        "url": url,
        "method": req.get_method(),
        "body": body,
        "headers": dict(req.header_items()),
    })
    if self.network_down:
      raise urllib.error.URLError("simulated outage")

    if url == "https://oauth2.googleapis.com/tokeninfo":
      if self.fail_tokeninfo_with is not None:
        raise self._http_error(url, self.fail_tokeninfo_with)
      form = urllib.parse.parse_qs(body.decode("utf-8"))
      token = (form.get("access_token") or [""])[0]
      info = self.tokens.get(token)
      if info is None:
        raise self._http_error(url, 400)
      return _FakeResponse(info)

    prefix = "https://cloudresourcemanager.googleapis.com/v1/projects/"
    if url.startswith(prefix) and url.endswith(":testIamPermissions"):
      if self.fail_iam_with is not None:
        raise self._http_error(url, self.fail_iam_with, self.fail_iam_body)
      project = url[len(prefix) : -len(":testIamPermissions")]
      auth_header = dict(req.header_items()).get("Authorization", "")
      token = auth_header.removeprefix("Bearer ")
      wanted = json.loads(body.decode("utf-8")).get("permissions") or []
      granted = [
          p for p in self.grants.get((token, project), []) if p in wanted
      ]
      return _FakeResponse({"permissions": granted} if granted else {})

    raise AssertionError(f"Unexpected outbound request to {url}")


class GoogleClientAuthVerifierTest(unittest.TestCase):
  """Unit tests for the reusable client sign-in check in `auth.py`."""

  def setUp(self) -> None:
    self.google = FakeGoogle()
    self.verifier = GoogleClientAuthVerifier(
        oauth_client_id=_CLIENT_ID, http_opener=self.google
    )

  def test_right_account_returns_verified_email(self) -> None:
    email = self.verifier.verify_client(_TOK_ADMIN, _PROJECT, _ADMIN_EMAIL)
    self.assertEqual(email, _ADMIN_EMAIL)
    self.assertEqual(self.google.call_count, 2)

    tokeninfo, iam = self.google.requests
    # Token goes to Google in a POST body / Authorization header, never a URL.
    self.assertEqual(tokeninfo["method"], "POST")
    self.assertIn(b"access_token=", tokeninfo["body"])
    self.assertEqual(
        iam["url"],
        "https://cloudresourcemanager.googleapis.com/v1/projects/"
        f"{_PROJECT}:testIamPermissions",
    )
    self.assertEqual(iam["headers"]["Authorization"], f"Bearer {_TOK_ADMIN}")
    self.assertEqual(
        json.loads(iam["body"]), {"permissions": [_ADMIN_PERMISSION]}
    )
    for sent in self.google.requests:
      self.assertNotIn(_TOK_ADMIN, sent["url"])
      # The client is in another organization: never bill or name our project.
      self.assertNotIn("X-goog-user-project", sent["headers"])

  def test_expected_email_is_case_insensitive(self) -> None:
    self.assertEqual(
        self.verifier.verify_client(_TOK_ADMIN, _PROJECT, "Admin@Client.Example"),
        _ADMIN_EMAIL,
    )

  def test_email_check_cannot_be_skipped_by_omission(self) -> None:
    # Leaving the email out is a programming error, not a way to skip the check.
    with self.assertRaises(TypeError):
      self.verifier.verify_client(_TOK_ADMIN, _PROJECT)  # type: ignore[call-arg]
    # An empty or blank email fails closed, before Google is even asked.
    for blank in ("", "   "):
      with self.assertRaises(ClientAccountNotAllowedError):
        self.verifier.verify_client(_TOK_ADMIN, _PROJECT, blank)
    self.assertEqual(self.google.call_count, 0)

    # A project-only check exists, but must be asked for by name.
    self.assertEqual(
        self.verifier.verify_client_project_only(_TOK_ADMIN, _PROJECT),
        _ADMIN_EMAIL,
    )
    with self.assertRaises(ClientAccountNotAllowedError):
      self.verifier.verify_client_project_only(_TOK_ADMIN, _OTHER_PROJECT)
    with self.assertRaises(AuthenticationError):
      self.verifier.verify_client_project_only(_TOK_EXPIRED, _PROJECT)

  def test_google_trouble_on_project_check_is_not_a_wrong_account(self) -> None:
    # Throttling, outages, or a bad request say nothing about the account.
    for code in (400, 429, 500, 502, 503, 504):
      with self.subTest(code=code):
        self.google.fail_iam_with = code
        with self.assertRaises(AuthorizationError) as ctx:
          self.verifier.verify_client(_TOK_ADMIN, _PROJECT, _ADMIN_EMAIL)
        self.assertNotIsInstance(ctx.exception, ClientAccountNotAllowedError)

    # A 403 that is about the API or quota, not the caller's rights.
    self.google.fail_iam_with = 403
    for body in (
        b'{"error": {"status": "PERMISSION_DENIED", "details": '
        b'[{"reason": "SERVICE_DISABLED"}]}}',
        b'{"error": {"message": "Cloud Resource Manager API has not been used '
        b'in project 000000000000 before or it is disabled."}}',
        b'{"error": {"errors": [{"reason": "rateLimitExceeded"}]}}',
    ):
      with self.subTest(body=body[:40]):
        self.google.fail_iam_body = body
        with self.assertRaises(AuthorizationError) as ctx:
          self.verifier.verify_client(_TOK_ADMIN, _PROJECT, _ADMIN_EMAIL)
        self.assertNotIsInstance(ctx.exception, ClientAccountNotAllowedError)

    # A plain 403 or 404 really is about the account or project.
    for code, body in ((403, b'{"error": {"status": "PERMISSION_DENIED"}}'), (404, b"{}")):
      self.google.fail_iam_with = code
      self.google.fail_iam_body = body
      with self.assertRaises(ClientAccountNotAllowedError):
        self.verifier.verify_client(_TOK_ADMIN, _PROJECT, _ADMIN_EMAIL)

  def test_wrong_email_is_rejected_before_project_is_checked(self) -> None:
    with self.assertRaises(ClientAccountNotAllowedError) as ctx:
      self.verifier.verify_client(_TOK_STRANGER, _PROJECT, _ADMIN_EMAIL)
    self.assertEqual(ctx.exception.email, "someone@elsewhere.example")
    self.assertNotIn(_ADMIN_EMAIL, str(ctx.exception))
    self.assertEqual(self.google.call_count, 1)  # tokeninfo only

  def test_right_email_without_project_access_is_rejected(self) -> None:
    with self.assertRaises(ClientAccountNotAllowedError):
      self.verifier.verify_client(_TOK_NO_ACCESS, _PROJECT, _ADMIN_EMAIL)
    # Same account, a project it has no rights on (e.g. mistyped number).
    with self.assertRaises(ClientAccountNotAllowedError):
      self.verifier.verify_client(_TOK_ADMIN, _OTHER_PROJECT, _ADMIN_EMAIL)
    # Google answering 403/404 for the project is also "not allowed".
    for code in (403, 404):
      self.google.fail_iam_with = code
      with self.assertRaises(ClientAccountNotAllowedError):
        self.verifier.verify_client(_TOK_ADMIN, _PROJECT, _ADMIN_EMAIL)

  def test_expired_tampered_or_missing_token_is_authentication_error(self) -> None:
    for bad in (_TOK_EXPIRED, _TOK_TAMPERED, "", "   ", "has space", "x" * 5000):
      with self.subTest(token=bad[:24]):
        with self.assertRaises(AuthenticationError):
          self.verifier.verify_client(bad, _PROJECT, _ADMIN_EMAIL)

    self.google.tokens[_TOK_ADMIN]["expires_in"] = "0"
    with self.assertRaises(AuthenticationError):
      self.verifier.verify_client(_TOK_ADMIN, _PROJECT, _ADMIN_EMAIL)

    self.google.tokens[_TOK_ADMIN]["expires_in"] = "3500"
    self.google.fail_iam_with = 401
    with self.assertRaises(AuthenticationError):
      self.verifier.verify_client(_TOK_ADMIN, _PROJECT, _ADMIN_EMAIL)

  def test_token_issued_to_another_app_is_rejected(self) -> None:
    with self.assertRaises(AuthenticationError):
      self.verifier.verify_client(_TOK_OTHER_APP, _PROJECT, _ADMIN_EMAIL)
    self.assertEqual(self.google.call_count, 1)

    # `aud` right but `azp` naming another app is rejected too.
    self.google.tokens[_TOK_ADMIN]["azp"] = _OTHER_CLIENT_ID
    with self.assertRaises(AuthenticationError):
      self.verifier.verify_client(_TOK_ADMIN, _PROJECT, _ADMIN_EMAIL)

  def test_unverified_email_is_rejected(self) -> None:
    with self.assertRaises(ClientAccountNotAllowedError):
      self.verifier.verify_client(_TOK_UNVERIFIED, _PROJECT, _ADMIN_EMAIL)

  def test_google_outage_fails_closed(self) -> None:
    self.google.network_down = True
    with self.assertRaises(AuthorizationError):
      self.verifier.verify_client(_TOK_ADMIN, _PROJECT, _ADMIN_EMAIL)
    self.google.network_down = False
    self.google.fail_tokeninfo_with = 500
    with self.assertRaises(AuthorizationError):
      self.verifier.verify_client(_TOK_ADMIN, _PROJECT, _ADMIN_EMAIL)

  def test_nothing_is_cached_between_calls(self) -> None:
    self.verifier.verify_client(_TOK_ADMIN, _PROJECT, _ADMIN_EMAIL)
    # Access is removed at Google: the very next call must notice.
    del self.google.grants[(_TOK_ADMIN, _PROJECT)]
    with self.assertRaises(ClientAccountNotAllowedError):
      self.verifier.verify_client(_TOK_ADMIN, _PROJECT, _ADMIN_EMAIL)
    self.assertEqual(self.google.call_count, 4)

  def test_error_messages_never_contain_the_token(self) -> None:
    cases = (
        (_TOK_STRANGER, _PROJECT),
        (_TOK_NO_ACCESS, _PROJECT),
        (_TOK_EXPIRED, _PROJECT),
        (_TOK_OTHER_APP, _PROJECT),
        (_TOK_ADMIN, "not-a-number"),
    )
    for token, project in cases:
      with self.subTest(token=token[-4:]):
        try:
          self.verifier.verify_client(token, project, _ADMIN_EMAIL)
          self.fail("expected a rejection")
        except (AuthenticationError, AuthorizationError) as err:
          self.assertNotIn(token, str(err))
          self.assertNotIn(token, repr(err))
          self.assertIsNone(err.__cause__)

  def test_configuration_validation(self) -> None:
    for bad in ("", "not-a-client-id", '"><script>.apps.googleusercontent.com'):
      with self.subTest(client_id=bad):
        self.assertFalse(is_valid_oauth_client_id(bad))
        with self.assertRaises(ValueError):
          GoogleClientAuthVerifier(oauth_client_id=bad)
    with self.assertRaises(ValueError):
      GoogleClientAuthVerifier(
          oauth_client_id=_CLIENT_ID, required_permission="bad perm"
      )
    # The default requires a project administrator, not just a viewer.
    self.assertEqual(DEFAULT_CLIENT_PROJECT_PERMISSION, _ADMIN_PERMISSION)
    self.assertEqual(self.verifier.required_permission, _ADMIN_PERMISSION)
    with self.assertRaises(ClientAccountNotAllowedError):
      self.verifier.verify_client(_TOK_VIEWER, _PROJECT, _ADMIN_EMAIL)
    # A sender can relax it to "anyone who can view the project".
    relaxed = GoogleClientAuthVerifier(
        oauth_client_id=_CLIENT_ID,
        required_permission=_VIEW_PERMISSION,
        http_opener=self.google,
    )
    self.assertEqual(
        relaxed.verify_client(_TOK_VIEWER, _PROJECT, _ADMIN_EMAIL), _ADMIN_EMAIL
    )

    self.assertTrue(is_valid_email_address("admin@client.example"))
    for bad_email in ("", "no-at-sign", "a@b", "two@@x.example", "a b@x.example"):
      self.assertFalse(is_valid_email_address(bad_email), bad_email)

    with self.assertRaises(ClientSignInUnavailableError):
      UnavailableClientAuthVerifier().verify_client(
          _TOK_ADMIN, _PROJECT, _ADMIN_EMAIL
      )
    with self.assertRaises(ClientSignInUnavailableError):
      UnavailableClientAuthVerifier().verify_client_project_only(
          _TOK_ADMIN, _PROJECT
      )


class _SignInServerTestBase(unittest.TestCase):
  """Starts a local Broker with client sign-in switched on."""

  client_auth_factory: Any = None
  auth_failure_limit: int = 500
  require_recipient_email: bool = True

  def setUp(self) -> None:
    self._tmp_dir = tempfile.TemporaryDirectory()
    self.db_path = os.path.join(self._tmp_dir.name, "broker.db")
    self.de_state = tb.FakeDiscoveryEngineState(total_seats=1000)
    self.de_client = tb.FakeDiscoveryEngineClient(
        self.de_state, is_buyer_billing_admin=True
    )
    self.repo = SqliteRepository(self.db_path)
    self.store = BrokerStore(
        repository=self.repo,
        de_client=self.de_client,
        billing_account_id=tb._POOL_BA_ID,  # pylint: disable=protected-access
        signing_secret="test-master-signing-secret",
        clock=lambda: self.de_state.now,
        require_recipient_email=self.require_recipient_email,
    )
    self.google = FakeGoogle()
    self.server = start_background_server(
        store=self.store,
        buyer_auth=tb.FakeBuyerAuth(),
        public_rate_limiter=IpRateLimiter(500),
        auth_failure_rate_limiter=IpRateLimiter(self.auth_failure_limit),
        **self._signin_kwargs(),
    )
    self.base_url = f"http://127.0.0.1:{self.server.server_port}"
    self.buyer_headers = {
        "Authorization": f"Bearer {tb._BUYER_TOKEN}",  # pylint: disable=protected-access
    }

  def _signin_kwargs(self) -> dict[str, Any]:
    return {
        "client_auth": GoogleClientAuthVerifier(
            oauth_client_id=_CLIENT_ID, http_opener=self.google
        ),
        "client_oauth_client_id": _CLIENT_ID,
    }

  def tearDown(self) -> None:
    self.server.shutdown()
    self.server.server_close()
    self._tmp_dir.cleanup()

  def _stage(
      self, email: str = _ADMIN_EMAIL, project: str = _PROJECT, seats: int = 25
  ) -> dict[str, Any]:
    code, staged = tb._http_json(  # pylint: disable=protected-access
        f"{self.base_url}/api/allocations",
        "POST",
        {
            "balcName": tb._STD_BALC_NAME,  # pylint: disable=protected-access
            "recipientName": "Client Co",
            "projectNumber": project,
            "location": "global",
            "seatCount": seats,
            "recipientAdminEmail": email,
        },
        headers=self.buyer_headers,
    )
    self.assertEqual(code, 201, staged)
    return staged

  def _summary(
      self, allocation_id: str, link_token: str, google_token: str = ""
  ) -> tuple[int, dict[str, Any]]:
    headers: dict[str, str] = {}
    if link_token:
      headers["X-Approval-Token"] = link_token
    if google_token:
      headers["Authorization"] = f"Bearer {google_token}"
    return tb._http_json(  # pylint: disable=protected-access
        f"{self.base_url}/api/allocations/{allocation_id}/approval",
        headers=headers,
    )

  def _decide(
      self,
      allocation_id: str,
      link_token: str,
      decision: str = "APPROVE",
      google_token: str = "",
  ) -> tuple[int, dict[str, Any]]:
    headers: dict[str, str] = {}
    if google_token:
      headers["Authorization"] = f"Bearer {google_token}"
    return tb._http_json(  # pylint: disable=protected-access
        f"{self.base_url}/api/allocations/{allocation_id}/decide",
        "POST",
        {"approvalToken": link_token, "decision": decision},
        headers=headers,
    )

  def _allocation(self, allocation_id: str) -> dict[str, Any]:
    alloc = self.repo.get_allocation(allocation_id)
    assert alloc is not None
    return alloc

  def _assert_no_seats_moved(self, allocation_id: str, pending: int = 25) -> None:
    alloc = self._allocation(allocation_id)
    self.assertEqual(alloc["status"], "PENDING_APPROVAL")
    self.assertEqual(alloc["pendingSeats"], pending)
    self.assertEqual(alloc["allocatedSeats"], 0)
    self.assertEqual(alloc["decidedBy"], "")
    self.assertEqual(alloc["decidedAt"], "")
    self.assertTrue(alloc["approvalNonce"])
    for pool in self.de_state.pools.values():
      self.assertEqual(pool["distributions"], {})


class ApproveSignInHttpTest(_SignInServerTestBase):
  """End-to-end server checks on the summary and decide routes."""

  def test_admin_email_is_mandatory_when_signin_is_on(self) -> None:
    for bad_email in ("", "   ", "not-an-email"):
      with self.subTest(email=bad_email):
        code, body = tb._http_json(  # pylint: disable=protected-access
            f"{self.base_url}/api/allocations",
            "POST",
            {
                "balcName": tb._STD_BALC_NAME,  # pylint: disable=protected-access
                "recipientName": "Client Co",
                "projectNumber": _PROJECT,
                "location": "global",
                "seatCount": 5,
                "recipientAdminEmail": bad_email,
            },
            headers=self.buyer_headers,
        )
        self.assertEqual(code, 400)
        self.assertIn("recipientAdminEmail", body["error"])
    self.assertEqual(self.repo.list_allocations(), [])

  def test_right_account_sees_summary_and_accepts(self) -> None:
    staged = self._stage()
    alloc_id, link = staged["allocationId"], staged["approvalToken"]

    code, summary = self._summary(alloc_id, link, _TOK_ADMIN)
    self.assertEqual(code, 200)
    self.assertEqual(summary["pendingSeats"], 25)
    self.assertEqual(summary["projectNumber"], _PROJECT)
    self.assertEqual(summary["signedInAs"], _ADMIN_EMAIL)

    code, decided = self._decide(alloc_id, link, "APPROVE", _TOK_ADMIN)
    self.assertEqual(code, 200, decided)
    self.assertEqual(decided["status"], "ACTIVE")

    alloc = self._allocation(alloc_id)
    self.assertEqual(alloc["allocatedSeats"], 25)
    self.assertEqual(alloc["pendingSeats"], 0)
    # Who accepted (Google-verified email) and when are recorded.
    self.assertEqual(alloc["decidedBy"], _ADMIN_EMAIL)
    self.assertEqual(
        alloc["decidedAt"], self.de_state.now.isoformat().replace("+00:00", "Z")
    )

    # The sender sees the same audit fields in GEM's overview.
    code, overview = tb._http_json(  # pylint: disable=protected-access
        f"{self.base_url}/api/overview", headers=self.buyer_headers
    )
    self.assertEqual(code, 200)
    listed = next(a for a in overview["allocations"] if a["id"] == alloc_id)
    # GEM is told sign-in is on, so it makes the admin email mandatory.
    self.assertIs(overview["recipientSignInRequired"], True)
    self.assertEqual(listed["decidedBy"], _ADMIN_EMAIL)
    self.assertTrue(listed["decidedAt"])

    # One-time use still holds, even for the right account.
    self.assertEqual(self._summary(alloc_id, link, _TOK_ADMIN), (403, _UNIFORM_403))
    self.assertEqual(
        self._decide(alloc_id, link, "APPROVE", _TOK_ADMIN), (403, _UNIFORM_403)
    )

  def test_right_account_can_decline_and_is_recorded(self) -> None:
    staged = self._stage(email="Admin@Client.Example")
    alloc_id, link = staged["allocationId"], staged["approvalToken"]
    code, decided = self._decide(alloc_id, link, "REJECT", _TOK_ADMIN)
    self.assertEqual((code, decided["status"]), (200, "REJECTED"))
    alloc = self._allocation(alloc_id)
    self.assertEqual(alloc["decidedBy"], _ADMIN_EMAIL)
    self.assertTrue(alloc["decidedAt"])
    self.assertEqual(alloc["allocatedSeats"], 0)

  def test_no_signin_is_refused_on_both_routes(self) -> None:
    staged = self._stage()
    alloc_id, link = staged["allocationId"], staged["approvalToken"]

    code, body = self._summary(alloc_id, link)
    self.assertEqual(code, 401)
    self.assertEqual(body["code"], "SIGN_IN_REQUIRED")
    # No offer details leak before sign-in.
    self.assertEqual(set(body), {"error", "code"})

    for decision in ("APPROVE", "REJECT"):
      code, body = self._decide(alloc_id, link, decision)
      self.assertEqual(code, 401)
      self.assertEqual(body["code"], "SIGN_IN_REQUIRED")
    self._assert_no_seats_moved(alloc_id)
    self.assertEqual(self.google.call_count, 0)

  def test_wrong_account_is_refused_on_both_routes(self) -> None:
    staged = self._stage()
    alloc_id, link = staged["allocationId"], staged["approvalToken"]

    # Wrong person (who does have access to the project), and the right
    # email on an account without access to the project.
    for token, shown in (
        (_TOK_STRANGER, "someone@elsewhere.example"),
        (_TOK_NO_ACCESS, _ADMIN_EMAIL),
        (_TOK_VIEWER, _ADMIN_EMAIL),  # right person, but only a viewer
    ):
      with self.subTest(token=token[-4:]):
        code, body = self._summary(alloc_id, link, token)
        self.assertEqual(code, 403)
        self.assertEqual(body["code"], "WRONG_ACCOUNT")
        self.assertEqual(body["signedInAs"], shown)
        self.assertEqual(set(body), {"error", "code", "signedInAs"})
        # The reply never says which email or project was expected.
        self.assertNotIn(_PROJECT, body["error"])
        self.assertNotIn(_ADMIN_EMAIL, body["error"])

        for decision in ("APPROVE", "REJECT"):
          code, body = self._decide(alloc_id, link, decision, token)
          self.assertEqual(code, 403)
          self.assertEqual(body["code"], "WRONG_ACCOUNT")
    self._assert_no_seats_moved(alloc_id)

    # The offer is untouched: the right account can still accept it.
    code, decided = self._decide(alloc_id, link, "APPROVE", _TOK_ADMIN)
    self.assertEqual((code, decided["status"]), (200, "ACTIVE"))

  def test_expired_or_tampered_signin_is_refused(self) -> None:
    staged = self._stage()
    alloc_id, link = staged["allocationId"], staged["approvalToken"]
    for token in (_TOK_EXPIRED, _TOK_TAMPERED, _TOK_OTHER_APP):
      with self.subTest(token=token[-4:]):
        code, body = self._summary(alloc_id, link, token)
        self.assertEqual((code, body["code"]), (401, "SIGN_IN_EXPIRED"))
        code, body = self._decide(alloc_id, link, "APPROVE", token)
        self.assertEqual((code, body["code"]), (401, "SIGN_IN_EXPIRED"))
    # A malformed Authorization header is treated the same way.
    code, body = tb._http_json(  # pylint: disable=protected-access
        f"{self.base_url}/api/allocations/{alloc_id}/approval",
        headers={"X-Approval-Token": link, "Authorization": "Basic abc"},
    )
    self.assertEqual((code, body["code"]), (401, "SIGN_IN_EXPIRED"))
    self._assert_no_seats_moved(alloc_id)

  def test_signin_without_secret_link_gets_uniform_403(self) -> None:
    staged = self._stage()
    alloc_id, link = staged["allocationId"], staged["approvalToken"]
    wrong_link = "0" * 32 if link != "0" * 32 else "1" * 32
    missing_alloc = alloc_id.replace(_PROJECT, "999999999999")

    # A perfectly valid sign-in is not enough without the secret link, and
    # the reply is byte-for-byte the same whether or not the offer exists.
    replies = [
        self._summary(alloc_id, "", _TOK_ADMIN),
        self._summary(alloc_id, wrong_link, _TOK_ADMIN),
        self._summary(alloc_id, "not-hex", _TOK_ADMIN),
        self._summary(missing_alloc, link, _TOK_ADMIN),
        self._summary(missing_alloc, link),
        self._decide(alloc_id, "", "APPROVE", _TOK_ADMIN),
        self._decide(alloc_id, wrong_link, "APPROVE", _TOK_ADMIN),
        self._decide(missing_alloc, link, "APPROVE", _TOK_ADMIN),
        self._decide(missing_alloc, link, "REJECT"),
    ]
    for reply in replies:
      self.assertEqual(reply, (403, _UNIFORM_403))
    # Google is never contacted for a caller who lacks the secret link.
    self.assertEqual(self.google.call_count, 0)
    self._assert_no_seats_moved(alloc_id)

  def test_expired_link_wins_over_valid_signin(self) -> None:
    staged = self._stage()
    alloc_id, link = staged["allocationId"], staged["approvalToken"]
    self.de_state.now = self.de_state.now + tb.timedelta(days=8)
    self.assertEqual(self._summary(alloc_id, link, _TOK_ADMIN), (403, _UNIFORM_403))
    self.assertEqual(
        self._decide(alloc_id, link, "APPROVE", _TOK_ADMIN), (403, _UNIFORM_403)
    )
    self.assertEqual(self.google.call_count, 0)

  def test_offer_without_named_email_fails_closed(self) -> None:
    # An offer staged before the admin email became mandatory.
    legacy_store = BrokerStore(
        repository=self.repo,
        de_client=self.de_client,
        billing_account_id=tb._POOL_BA_ID,  # pylint: disable=protected-access
        signing_secret="test-master-signing-secret",
        clock=lambda: self.de_state.now,
    )
    staged = legacy_store.stage_allocation(
        recipient_name="Legacy Co",
        project_number=_PROJECT,
        location="global",
        seat_count=25,
        balc_name=tb._STD_BALC_NAME,  # pylint: disable=protected-access
    )
    alloc_id, link = staged["allocationId"], staged["approvalToken"]
    self.assertEqual(self._summary(alloc_id, link, _TOK_ADMIN), (403, _UNIFORM_403))
    self.assertEqual(
        self._decide(alloc_id, link, "APPROVE", _TOK_ADMIN), (403, _UNIFORM_403)
    )
    self._assert_no_seats_moved(alloc_id)

  def test_google_outage_fails_closed_with_retry_message(self) -> None:
    staged = self._stage()
    alloc_id, link = staged["allocationId"], staged["approvalToken"]
    self.google.network_down = True
    code, body = self._decide(alloc_id, link, "APPROVE", _TOK_ADMIN)
    self.assertEqual((code, body["code"]), (503, "SIGN_IN_CHECK_FAILED"))
    self._assert_no_seats_moved(alloc_id)

  def test_decide_rechecks_email_inside_the_claim(self) -> None:
    staged = self._stage()
    with self.assertRaises(PermissionError):
      self.store.decide_allocation(
          staged["allocationId"],
          staged["approvalToken"],
          approve=True,
          decided_by="someone@elsewhere.example",
      )
    self._assert_no_seats_moved(staged["allocationId"])

  def test_failed_distribution_restores_offer_and_audit_fields(self) -> None:
    staged = self._stage()
    alloc_id, link = staged["allocationId"], staged["approvalToken"]
    self.de_state.fail_next_distribute = tb.DiscoveryEngineError(
        503, "UNAVAILABLE", "simulated upstream failure"
    )
    code, _ = self._decide(alloc_id, link, "APPROVE", _TOK_ADMIN)
    self.assertEqual(code, 502)
    self._assert_no_seats_moved(alloc_id)
    # Same link and account can retry once the upstream recovers.
    code, decided = self._decide(alloc_id, link, "APPROVE", _TOK_ADMIN)
    self.assertEqual((code, decided["status"]), (200, "ACTIVE"))
    self.assertEqual(self._allocation(alloc_id)["decidedBy"], _ADMIN_EMAIL)

  def test_client_token_is_never_logged_stored_or_echoed(self) -> None:
    staged = self._stage()
    alloc_id, link = staged["allocationId"], staged["approvalToken"]
    replies: list[str] = []
    with self.assertLogs(level=logging.DEBUG) as captured:
      logging.getLogger().debug("anchor so assertLogs always has a record")
      for token in _ALL_TOKENS:
        replies.append(json.dumps(self._summary(alloc_id, link, token)))
        replies.append(json.dumps(self._summary(alloc_id, "0" * 32, token)))
      for token in _ALL_TOKENS:
        replies.append(json.dumps(self._decide(alloc_id, link, "REJECT", token)))
    self.assertEqual(self._allocation(alloc_id)["status"], "REJECTED")

    log_text = "\n".join(
        f"{rec.getMessage()} {rec.exc_text or ''} {rec.args!r}"
        for rec in captured.records
    )
    with open(self.db_path, "rb") as handle:
      db_bytes = handle.read()
    stored = json.dumps(self.repo.list_allocations())
    for token in _ALL_TOKENS:
      self.assertNotIn(token, log_text)
      self.assertNotIn(token.encode("utf-8"), db_bytes)
      self.assertNotIn(token, stored)
      for reply in replies:
        self.assertNotIn(token, reply)

  def test_approve_page_gets_signin_config_and_narrow_csp(self) -> None:
    status, hdrs, raw = tb._http_request(  # pylint: disable=protected-access
        f"{self.base_url}/approve?id=x"
    )
    self.assertEqual(status, 200)
    page = raw.decode("utf-8")
    self.assertIn('name="broker-signin-required" content="true"', page)
    self.assertIn(f'name="broker-signin-client-id" content="{_CLIENT_ID}"', page)
    self.assertIn("https://www.googleapis.com/auth/iam.test", page)
    self.assertNotIn("__BROKER_SIGNIN_", page)
    # The broad scope is never requested.
    self.assertNotIn("auth/cloud-platform", page)
    self.assertIn("Sign in with Google", page)

    self.assertEqual(
        hdrs["content-security-policy"],
        "default-src 'none'; "
        "script-src 'unsafe-inline' https://accounts.google.com/gsi/client; "
        "style-src 'unsafe-inline' https://accounts.google.com/gsi/style; "
        "connect-src 'self' https://accounts.google.com/gsi/; "
        "frame-src https://accounts.google.com/gsi/; "
        "frame-ancestors 'none'",
    )
    self.assertEqual(hdrs.get("x-frame-options"), "DENY")
    self.assertEqual(hdrs.get("referrer-policy"), "no-referrer")
    self.assertEqual(hdrs.get("cache-control"), "no-store")


class SignInNotConfiguredTest(_SignInServerTestBase):
  """Sign-in required but no OAuth client ID: accepting is switched off."""

  def _signin_kwargs(self) -> dict[str, Any]:
    return {"client_auth": UnavailableClientAuthVerifier()}

  def test_accepting_is_blocked_until_configured(self) -> None:
    staged = self._stage()
    alloc_id, link = staged["allocationId"], staged["approvalToken"]

    # With nothing to sign in to, the page is told so straight away, with or
    # without a sign-in attached (not asked to sign in).
    code, body = self._summary(alloc_id, link)
    self.assertEqual((code, body["code"]), (403, "SIGN_IN_UNAVAILABLE"))
    code, body = self._decide(alloc_id, link, "APPROVE")
    self.assertEqual((code, body["code"]), (403, "SIGN_IN_UNAVAILABLE"))
    code, body = self._decide(alloc_id, link, "APPROVE", _TOK_ADMIN)
    self.assertEqual((code, body["code"]), (403, "SIGN_IN_UNAVAILABLE"))
    self._assert_no_seats_moved(alloc_id)
    # Still uniform for callers without the link.
    self.assertEqual(
        self._decide(alloc_id, "0" * 32, "APPROVE", _TOK_ADMIN), (403, _UNIFORM_403)
    )

    status, hdrs, raw = tb._http_request(  # pylint: disable=protected-access
        f"{self.base_url}/approve?id=x"
    )
    page = raw.decode("utf-8")
    self.assertEqual(status, 200)
    self.assertIn('name="broker-signin-required" content="true"', page)
    self.assertIn('name="broker-signin-client-id" content=""', page)
    # Nothing to load from Google, so the policy is not loosened.
    self.assertNotIn("accounts.google.com", hdrs["content-security-policy"])


class SignInSwitchedOffTest(_SignInServerTestBase):
  """Demo setting: no client sign-in, secret link alone (previous behaviour)."""

  require_recipient_email = False

  def _signin_kwargs(self) -> dict[str, Any]:
    return {}

  def test_link_alone_works_and_no_identity_is_recorded(self) -> None:
    staged = self._stage()
    alloc_id, link = staged["allocationId"], staged["approvalToken"]
    code, summary = self._summary(alloc_id, link)
    self.assertEqual(code, 200)
    self.assertNotIn("signedInAs", summary)

    # A stray Google token is ignored and never sent anywhere.
    code, decided = self._decide(alloc_id, link, "APPROVE", _TOK_STRANGER)
    self.assertEqual((code, decided["status"]), (200, "ACTIVE"))
    self.assertEqual(self.google.call_count, 0)
    alloc = self._allocation(alloc_id)
    self.assertEqual(alloc["decidedBy"], "")
    self.assertTrue(alloc["decidedAt"])

    # GEM is told sign-in is off, so it leaves the admin email optional.
    code, overview = tb._http_json(  # pylint: disable=protected-access
        f"{self.base_url}/api/overview", headers=self.buyer_headers
    )
    self.assertEqual(code, 200)
    self.assertIs(overview["recipientSignInRequired"], False)

    status, hdrs, raw = tb._http_request(  # pylint: disable=protected-access
        f"{self.base_url}/approve?id=x"
    )
    self.assertEqual(status, 200)
    self.assertIn(
        'name="broker-signin-required" content="false"', raw.decode("utf-8")
    )
    # Unchanged original policy when sign-in is off.
    self.assertEqual(
        hdrs["content-security-policy"],
        "default-src 'none'; script-src 'unsafe-inline'; "
        "style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'",
    )


class SignInStrikeCountingTest(_SignInServerTestBase):
  """Only genuine wrong sign-ins count toward the failed-attempt limit."""

  auth_failure_limit = 2

  def test_google_trouble_is_retryable_and_never_counts_as_a_strike(self) -> None:
    staged = self._stage()
    alloc_id, link = staged["allocationId"], staged["approvalToken"]

    # Far more Google hiccups than the limit of 2: a legitimate admin is told
    # to retry every time and is never locked out or blamed.
    for code, body in (
        (429, b"{}"),
        (500, b"{}"),
        (503, b"{}"),
        (504, b"{}"),
        (403, b'{"error": {"details": [{"reason": "SERVICE_DISABLED"}]}}'),
        (503, b"{}"),
    ):
      self.google.fail_iam_with = code
      self.google.fail_iam_body = body
      reply_code, reply = self._decide(alloc_id, link, "APPROVE", _TOK_ADMIN)
      self.assertEqual(
          (reply_code, reply["code"]), (503, "SIGN_IN_CHECK_FAILED"), (code, reply)
      )
    self._assert_no_seats_moved(alloc_id)

    # Google recovers: the same admin gets straight in.
    self.google.fail_iam_with = None
    code, summary = self._summary(alloc_id, link, _TOK_ADMIN)
    self.assertEqual(code, 200, summary)

    # A genuinely wrong account does count, and is cut off at the limit.
    for _ in range(2):
      code, body = self._summary(alloc_id, link, _TOK_STRANGER)
      self.assertEqual((code, body["code"]), (403, "WRONG_ACCOUNT"))
    code, body = self._summary(alloc_id, link, _TOK_STRANGER)
    self.assertEqual(code, 429)
    self._assert_no_seats_moved(alloc_id)


class BuyerTerraformSettingsTest(unittest.TestCase):
  """Every client sign-in setting the Broker reads is settable via Terraform.

  Terraform itself is not run here; this only checks the files stay in step.
  """

  def setUp(self) -> None:
    broker_dir = os.path.dirname(os.path.abspath(__file__))
    tf_dir = os.path.join(broker_dir, "terraform", "buyer_broker")
    with open(os.path.join(tf_dir, "main.tf"), encoding="utf-8") as handle:
      self.main_tf = handle.read()
    with open(os.path.join(tf_dir, "variables.tf"), encoding="utf-8") as handle:
      self.variables_tf = handle.read()
    with open(os.path.join(broker_dir, "broker_server.py"), encoding="utf-8") as handle:
      self.server_src = handle.read()

  def test_every_signin_env_var_has_a_terraform_variable(self) -> None:
    env_names = set(
        re.findall(
            r'os\.environ\.get\(\s*"(REQUIRE_RECIPIENT_SIGNIN|RECIPIENT_[A-Z_]+)"',
            self.server_src,
        )
    )
    self.assertEqual(
        env_names,
        {
            "REQUIRE_RECIPIENT_SIGNIN",
            "RECIPIENT_OAUTH_CLIENT_ID",
            "RECIPIENT_REQUIRED_PERMISSION",
            "RECIPIENT_OAUTH_SCOPES",
        },
    )
    for env_name in sorted(env_names):
      with self.subTest(env=env_name):
        variable = env_name.lower()
        self.assertRegex(
            self.main_tf,
            r'name\s*=\s*"%s"\s*\n\s*value\s*=\s*[^\n]*var\.%s\b'
            % (env_name, variable),
        )
        self.assertIn(f'variable "{variable}"', self.variables_tf)

  def test_terraform_defaults_match_the_broker_defaults(self) -> None:
    self.assertIn(f'default     = "{DEFAULT_CLIENT_SIGNIN_SCOPES}"', self.variables_tf)
    self.assertIn(
        f'default     = "{DEFAULT_CLIENT_PROJECT_PERMISSION}"', self.variables_tf
    )

  def test_resource_manager_api_is_enabled(self) -> None:
    apis_block = self.main_tf.split('resource "google_project_service" "required_apis"')[1]
    apis_block = apis_block.split("])")[0]
    self.assertIn('"cloudresourcemanager.googleapis.com"', apis_block)


class DecidedByStorageTest(unittest.TestCase):
  """`decidedBy` persistence in SQLite (incl. upgrade) and Firestore."""

  def test_existing_sqlite_database_gains_decided_by_column(self) -> None:
    with tempfile.TemporaryDirectory() as tmp:
      db_path = os.path.join(tmp, "old.db")
      SqliteRepository(db_path)
      conn = sqlite3.connect(db_path)
      try:
        conn.execute("ALTER TABLE allocations DROP COLUMN decided_by")
        conn.commit()
        columns = {r[1] for r in conn.execute("PRAGMA table_info(allocations)")}
        self.assertNotIn("decided_by", columns)
      finally:
        conn.close()

      SqliteRepository(db_path)  # Re-open: upgrades the old schema in place.
      conn = sqlite3.connect(db_path)
      try:
        columns = {r[1] for r in conn.execute("PRAGMA table_info(allocations)")}
      finally:
        conn.close()
      self.assertIn("decided_by", columns)

  def test_firestore_repository_records_decided_by(self) -> None:
    de_state = tb.FakeDiscoveryEngineState(total_seats=500)
    store = BrokerStore(
        repository=FirestoreRepository(
            database="ge-license-broker", client=tb.FakeFirestoreClient()
        ),
        de_client=tb.FakeDiscoveryEngineClient(
            de_state, is_buyer_billing_admin=True
        ),
        billing_account_id=tb._POOL_BA_ID,  # pylint: disable=protected-access
        signing_secret="fs-test-secret",
        clock=lambda: de_state.now,
        require_recipient_email=True,
    )
    with self.assertRaises(ValueError):
      store.stage_allocation(
          recipient_name="Client Co",
          project_number=_PROJECT,
          location="global",
          seat_count=10,
          balc_name=tb._STD_BALC_NAME,  # pylint: disable=protected-access
      )
    staged = store.stage_allocation(
        recipient_name="Client Co",
        project_number=_PROJECT,
        location="global",
        seat_count=10,
        recipient_admin_email=_ADMIN_EMAIL,
        balc_name=tb._STD_BALC_NAME,  # pylint: disable=protected-access
    )
    store.decide_allocation(
        staged["allocationId"],
        staged["approvalToken"],
        approve=True,
        decided_by=_ADMIN_EMAIL,
    )
    listed = store.get_overview()["allocations"][0]
    self.assertEqual(listed["decidedBy"], _ADMIN_EMAIL)
    self.assertEqual(listed["status"], "ACTIVE")


if __name__ == "__main__":
  unittest.main()
