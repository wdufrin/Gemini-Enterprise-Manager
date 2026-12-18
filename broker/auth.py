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

"""App-layer authentication, CORS, OIDC, derived HMACs, and PII guards.

Security invariants:
- Buyer tokens are checked via Cloud Billing `:testIamPermissions` for
  `billing.accounts.update` and cached by `sha256(token)` only (60s TTL,
  bounded size). Raw bearer tokens are never logged or persisted.
- Strict `ALLOWED_ORIGINS` exact-match CORS policy, plus same-origin allow for
  the Broker's own host (supporting the standalone `/approve` Recipient page).
- Per-project heartbeat keys and scoped approval tokens are derived via HMAC
  from `BROKER_SIGNING_SECRET`, so no secrets are stored in Firestore/SQLite.
- Recursive case-insensitive PII key rejection on Reaper heartbeat payloads.
"""

from __future__ import annotations

from collections import OrderedDict, deque
from collections.abc import Callable, Mapping, Sequence
import hashlib
import hmac
import json
import threading
import time
from typing import Any, Final, Protocol
import urllib.error
import urllib.parse
import urllib.request

_CLOUDBILLING_TEST_IAM_TEMPLATE: Final[str] = (
    "https://cloudbilling.googleapis.com/v1/billingAccounts/"
    "{billing_account_id}:testIamPermissions"
)
_TOKENINFO_URL: Final[str] = "https://oauth2.googleapis.com/tokeninfo"
_REQUIRED_BILLING_PERMISSION: Final[str] = "billing.accounts.update"
_AUTH_HTTP_TIMEOUT_SECONDS: Final[int] = 10
_DEFAULT_TOKEN_CACHE_TTL_SECONDS: Final[float] = 60.0
_MAX_TOKEN_CACHE_ENTRIES: Final[int] = 256
_MAX_RATE_LIMIT_KEYS: Final[int] = 4096
_RATE_LIMIT_WINDOW_SECONDS: Final[float] = 60.0

FORBIDDEN_PII_KEYS: Final[frozenset[str]] = frozenset({
    "userprincipal",
    "userlicenses",
    "emails",
    "users",
    "email",
    "userid",
    "useremail",
    "principal",
})


class AuthenticationError(Exception):
  """Raised when credentials are missing, malformed, invalid, or expired (401)."""


class AuthorizationError(Exception):
  """Raised when an authenticated caller lacks required permissions (403)."""


class BuyerAuthVerifier(Protocol):
  """Verifies a Buyer Google OAuth access token for BA-1 operations.

  Returns the verified caller email (lowercase) when available, or `""`.
  """

  def verify_buyer_token(self, token: str) -> str: ...


class RateLimitExceededError(Exception):
  """Raised when a client IP exceeds an in-process rate limit (429)."""

  def __init__(self, message: str, retry_after_seconds: int = 60) -> None:
    super().__init__(message)
    self.retry_after_seconds = max(1, int(retry_after_seconds))


class OidcTokenVerifier(Protocol):
  """Verifies a Google OIDC ID token from Cloud Scheduler."""

  def verify_scheduler_token(self, token: str, expected_audience: str) -> None: ...


def derive_heartbeat_secret(master_secret: str, project_number: str) -> str:
  """Derives a per-project heartbeat HMAC key (`whsec_<32-hex>`)."""
  digest = hmac.new(
      master_secret.encode("utf-8"),
      f"heartbeat:{project_number}".encode("utf-8"),
      hashlib.sha256,
  ).hexdigest()[:32]
  return f"whsec_{digest}"


def sign_approval_token(
    master_secret: str,
    allocation_id: str,
    project_number: str,
    pending_seats: int,
    approval_nonce: str,
) -> str:
  """Computes a 32-hex-char scoped HMAC-SHA256 Recipient approval token."""
  message = (
      f"approve:{allocation_id}:{project_number}:{pending_seats}:{approval_nonce}"
  ).encode("utf-8")
  return hmac.new(
      master_secret.encode("utf-8"), message, hashlib.sha256
  ).hexdigest()[:32]


def compute_heartbeat_signature(heartbeat_secret: str, raw_body: bytes) -> str:
  """Computes the hex HMAC-SHA256 digest expected in `X-Broker-Heartbeat-Signature`."""
  return hmac.new(
      heartbeat_secret.encode("utf-8"), raw_body, hashlib.sha256
  ).hexdigest()


def find_forbidden_pii_key(payload: Any) -> str | None:
  """Recursively searches dicts/lists for forbidden PII keys (case-insensitive)."""
  if isinstance(payload, Mapping):
    for key, value in payload.items():
      key_str = str(key)
      if key_str.lower() in FORBIDDEN_PII_KEYS:
        return key_str
      nested = find_forbidden_pii_key(value)
      if nested is not None:
        return nested
  elif isinstance(payload, list):
    for item in payload:
      nested = find_forbidden_pii_key(item)
      if nested is not None:
        return nested
  return None


def extract_client_ip(
    headers: Mapping[str, str], remote_addr: str = ""
) -> str:
  """Extracts client IP safely behind Cloud Run's Google Front End (GFE).

  Cloud Run GFE appends the connecting client's IP as the rightmost entry of
  `X-Forwarded-For`. Reading the rightmost non-empty entry prevents clients
  from bypassing rate limits by prepending a spoofed `X-Forwarded-For` value.
  Falls back to the peer socket address when `X-Forwarded-For` is absent.
  """
  xff = (headers.get("X-Forwarded-For") or "").strip()
  if xff:
    parts = [part.strip() for part in xff.split(",") if part.strip()]
    if parts:
      return parts[-1]
  return (remote_addr or "unknown").strip() or "unknown"


class IpRateLimiter:
  """Bounded, thread-safe in-process sliding-window rate limiter per client IP.

  Note: Enforces limits within a single Cloud Run container instance. Edge rate
  limiting (Cloud Armor / HTTPS Load Balancer) is still required for fleet-wide
  protection across multiple instances.
  """

  def __init__(
      self,
      max_requests: int,
      window_seconds: float = _RATE_LIMIT_WINDOW_SECONDS,
      max_keys: int = _MAX_RATE_LIMIT_KEYS,
      clock: Callable[[], float] | None = None,
  ) -> None:
    if max_requests <= 0:
      raise ValueError("max_requests must be a positive integer.")
    self._max_requests = int(max_requests)
    self._window = float(window_seconds)
    self._max_keys = int(max_keys)
    self._clock = clock or time.monotonic
    self._lock = threading.Lock()
    self._buckets: OrderedDict[str, deque[float]] = OrderedDict()

  def _prune(self, bucket: deque[float], cutoff: float) -> None:
    while bucket and bucket[0] <= cutoff:
      bucket.popleft()

  def check_allowed(self, key: str) -> None:
    """Raises `RateLimitExceededError` if `key` is already at or over limit."""
    now = self._clock()
    cutoff = now - self._window
    with self._lock:
      bucket = self._buckets.get(key)
      if bucket is None:
        return
      self._prune(bucket, cutoff)
      if not bucket:
        del self._buckets[key]
        return
      if len(bucket) >= self._max_requests:
        retry_after = max(1, int(self._window - (now - bucket[0])) + 1)
        raise RateLimitExceededError(
            "Too many requests. Please try again in a moment.",
            retry_after_seconds=retry_after,
        )

  def consume(self, key: str) -> None:
    """Checks limit and records one request for `key` atomically."""
    now = self._clock()
    cutoff = now - self._window
    with self._lock:
      bucket = self._buckets.get(key)
      if bucket is not None:
        self._prune(bucket, cutoff)
      else:
        bucket = deque()
        self._buckets[key] = bucket
      self._buckets.move_to_end(key)
      if len(bucket) >= self._max_requests:
        retry_after = max(1, int(self._window - (now - bucket[0])) + 1)
        raise RateLimitExceededError(
            "Too many requests. Please try again in a moment.",
            retry_after_seconds=retry_after,
        )
      bucket.append(now)
      while len(self._buckets) > self._max_keys:
        self._buckets.popitem(last=False)

  def record_event(self, key: str) -> None:
    """Records one event (e.g. a failed auth attempt) for `key`."""
    now = self._clock()
    cutoff = now - self._window
    with self._lock:
      bucket = self._buckets.get(key)
      if bucket is not None:
        self._prune(bucket, cutoff)
      else:
        bucket = deque()
        self._buckets[key] = bucket
      self._buckets.move_to_end(key)
      bucket.append(now)
      while len(self._buckets) > self._max_keys:
        self._buckets.popitem(last=False)


def parse_csv_set(raw: str) -> frozenset[str]:
  """Parses a comma-separated env var into a normalized set of non-empty strings."""
  return frozenset(item.strip() for item in raw.split(",") if item.strip())


def parse_allowed_origins(raw: str) -> frozenset[str]:
  """Parses `ALLOWED_ORIGINS` stripping trailing slashes for exact matching."""
  return frozenset(
      item.strip().rstrip("/") for item in raw.split(",") if item.strip()
  )


def extract_bearer_token(authorization_header: str | None) -> str:
  """Extracts the raw bearer token from an `Authorization` header."""
  if not authorization_header:
    raise AuthenticationError("Missing Authorization Bearer token.")
  parts = authorization_header.strip().split(" ", maxsplit=1)
  if len(parts) != 2 or parts[0].lower() != "bearer" or not parts[1].strip():
    raise AuthenticationError("Malformed Authorization header; Bearer token required.")
  return parts[1].strip()


def derive_request_origin(headers: Mapping[str, str]) -> str:
  """Derives the Broker's external origin from the validated `Host` header.

  Never trusts client-spoofable `X-Forwarded-Host`. Uses `http://` only for
  local loopback (`localhost`/`127.0.0.1`) and `https://` everywhere else.
  """
  host = (headers.get("Host") or "").strip().lower()
  if not host:
    return ""
  hostname = host.split(":")[0]
  scheme = "http" if hostname in ("localhost", "127.0.0.1") else "https"
  return f"{scheme}://{host}".rstrip("/")


def is_origin_allowed(
    origin: str,
    allowed_origins: frozenset[str],
    request_headers: Mapping[str, str],
) -> bool:
  """Returns True if `origin` is in `allowed_origins` or matches Broker's own host."""
  normalized = origin.strip().rstrip("/")
  if not normalized:
    return True
  if normalized in allowed_origins:
    return True

  host = (request_headers.get("Host") or "").strip().lower()
  if not host:
    return False
  hostname = host.split(":")[0]
  normalized_lower = normalized.lower()
  if normalized_lower == f"https://{host}":
    return True
  if hostname in ("localhost", "127.0.0.1") and normalized_lower == f"http://{host}":
    return True
  return False


class GoogleBuyerAuthVerifier:
  """Verifies Google OAuth access tokens via BA-1 `:testIamPermissions`.

  Caches verification results by `sha256(token)` with a 60s TTL and bounded
  LRU eviction. Never stores or logs raw tokens.
  """

  def __init__(
      self,
      billing_account_id: str,
      allowed_emails: frozenset[str] = frozenset(),
      allowed_domains: frozenset[str] = frozenset(),
      required_permission: str = _REQUIRED_BILLING_PERMISSION,
      quota_project_number: str = "",
      cache_ttl_seconds: float = _DEFAULT_TOKEN_CACHE_TTL_SECONDS,
      max_cache_entries: int = _MAX_TOKEN_CACHE_ENTRIES,
      clock: Callable[[], float] | None = None,
      http_opener: Callable[..., Any] | None = None,
  ) -> None:
    self._billing_account_id = billing_account_id
    self._allowed_emails = frozenset(e.lower() for e in allowed_emails)
    self._allowed_domains = frozenset(
        d.lower().lstrip("@") for d in allowed_domains
    )
    perm = (required_permission or "").strip() or _REQUIRED_BILLING_PERMISSION
    if not perm.startswith("billing.") or any(ch.isspace() for ch in perm):
      raise ValueError(
          f"Invalid REQUIRED_BILLING_PERMISSION {perm!r}; must start with 'billing.'."
      )
    if (
        perm != _REQUIRED_BILLING_PERMISSION
        and not self._allowed_emails
        and not self._allowed_domains
    ):
      raise ValueError(
          f"Non-default REQUIRED_BILLING_PERMISSION ({perm!r}) requires "
          "ALLOWED_BUYER_EMAILS or ALLOWED_BUYER_DOMAINS to be configured."
      )
    self._required_permission = perm
    self._quota_project_number = str(quota_project_number or "").strip()
    self._cache_ttl = cache_ttl_seconds
    self._max_entries = max_cache_entries
    self._clock = clock or time.monotonic
    self._opener = http_opener or urllib.request.urlopen
    self._lock = threading.Lock()
    # Maps sha256(token) -> (caller_email, expires_at) for verified valid ("ok")
    # tokens ONLY. Invalid tokens are never cached so floods cannot evict valid buyers.
    self._cache: OrderedDict[str, tuple[str, float]] = OrderedDict()

  def verify_buyer_token(self, token: str) -> str:
    if not token:
      raise AuthenticationError("Missing OAuth access token.")
    token_hash = hashlib.sha256(token.encode("utf-8")).hexdigest()
    now = self._clock()

    with self._lock:
      cached = self._cache.get(token_hash)
      if cached is not None:
        caller_email, expires_at = cached
        if now < expires_at:
          self._cache.move_to_end(token_hash)
          return caller_email
        del self._cache[token_hash]

    outcome, msg, caller_email = self._verify_uncached(token)
    if outcome != "ok":
      self._raise_if_denied(outcome, msg)

    with self._lock:
      self._cache[token_hash] = (caller_email, now + self._cache_ttl)
      self._cache.move_to_end(token_hash)
      while len(self._cache) > self._max_entries:
        self._cache.popitem(last=False)
    return caller_email

  @staticmethod
  def _raise_if_denied(outcome: str, message: str) -> None:
    if outcome == "auth_error":
      raise AuthenticationError(message)
    if outcome == "authz_error":
      raise AuthorizationError(message)

  def _verify_uncached(self, token: str) -> tuple[str, str, str]:
    url = _CLOUDBILLING_TEST_IAM_TEMPLATE.format(
        billing_account_id=urllib.parse.quote(self._billing_account_id, safe="")
    )
    body = json.dumps({"permissions": [self._required_permission]}).encode(
        "utf-8"
    )
    headers = {
        "Authorization": f"Bearer {token}",
        "Content-Type": "application/json",
    }
    if self._quota_project_number:
      headers["X-Goog-User-Project"] = self._quota_project_number
    req = urllib.request.Request(
        url,
        data=body,
        headers=headers,
        method="POST",
    )
    try:
      with self._opener(req, timeout=_AUTH_HTTP_TIMEOUT_SECONDS) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as err:
      if err.code == 401:
        return ("auth_error", "Invalid or expired Google OAuth token.", "")
      return (
          "authz_error",
          f"Billing account IAM check rejected caller (HTTP {err.code}).",
          "",
      )
    except (urllib.error.URLError, TimeoutError, ValueError):
      return (
          "authz_error",
          "Unable to verify caller permissions with Cloud Billing API.",
          "",
      )

    granted = set(data.get("permissions") or [])
    if self._required_permission not in granted:
      return (
          "authz_error",
          f"Caller lacks {self._required_permission} on "
          f"billingAccounts/{self._billing_account_id}.",
          "",
      )

    if self._allowed_emails or self._allowed_domains:
      return self._verify_email_allowlist(token, required=True)

    # Best-effort caller email lookup for audit trail (cached 60s; never blocks valid callers).
    _, _, caller_email = self._verify_email_allowlist(token, required=False)
    return ("ok", "", caller_email)

  def _verify_email_allowlist(
      self, token: str, *, required: bool = True
  ) -> tuple[str, str, str]:
    req = urllib.request.Request(
        _TOKENINFO_URL,
        headers={"Authorization": f"Bearer {token}"},
        method="GET",
    )
    try:
      with self._opener(req, timeout=_AUTH_HTTP_TIMEOUT_SECONDS) as resp:
        info = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as err:
      if not required:
        return ("ok", "", "")
      if err.code == 401:
        return ("auth_error", "Invalid or expired Google OAuth token.", "")
      return ("authz_error", "Unable to inspect caller identity via tokeninfo.", "")
    except (urllib.error.URLError, TimeoutError, ValueError):
      if not required:
        return ("ok", "", "")
      return ("authz_error", "Unable to inspect caller identity via tokeninfo.", "")

    email = str(info.get("email") or "").strip().lower()
    email_verified = str(info.get("email_verified", "")).lower() in (
        "true",
        "1",
    )
    if not email or not email_verified:
      if not required:
        return ("ok", "", "")
      return ("authz_error", "Caller token does not carry a verified email.", "")

    if not required:
      return ("ok", "", email)

    domain = email.rsplit("@", maxsplit=1)[-1] if "@" in email else ""
    if self._allowed_emails and email in self._allowed_emails:
      return ("ok", "", email)
    if self._allowed_domains and domain in self._allowed_domains:
      return ("ok", "", email)
    return ("authz_error", "Caller email is not in the Broker buyer allowlist.", "")


class GoogleOidcVerifier:
  """Verifies Cloud Scheduler OIDC ID tokens using `google-auth` (lazy import)."""

  def __init__(
      self,
      scheduler_service_account: str,
      explicit_audience: str = "",
      verify_fn: Callable[[str, Any, str], Mapping[str, Any]] | None = None,
  ) -> None:
    self._scheduler_sa = scheduler_service_account.strip().lower()
    self._explicit_audience = explicit_audience.strip().rstrip("/")
    self._verify_fn = verify_fn
    self._request_adapter: Any | None = None

  def verify_scheduler_token(self, token: str, expected_audience: str) -> None:
    if not self._scheduler_sa:
      raise AuthorizationError("Scheduler OIDC service account is not configured.")
    audience = self._explicit_audience or expected_audience.strip().rstrip("/")
    if not audience:
      raise AuthorizationError("Unable to determine expected OIDC audience.")

    try:
      claims = self._verify_jwt(token, audience)
    except Exception as err:  # pylint: disable=broad-except
      raise AuthenticationError(f"Invalid OIDC ID token: {err}") from err

    email = str(claims.get("email") or "").strip().lower()
    email_verified = claims.get("email_verified") is True
    if not email_verified or email != self._scheduler_sa:
      raise AuthorizationError("OIDC token principal does not match scheduler SA.")

  def _verify_jwt(self, token: str, audience: str) -> Mapping[str, Any]:
    if self._verify_fn is not None:
      return self._verify_fn(token, None, audience)

    from google.auth.transport import requests as google_requests  # pylint: disable=import-outside-toplevel
    from google.oauth2 import id_token  # pylint: disable=import-outside-toplevel

    if self._request_adapter is None:
      self._request_adapter = google_requests.Request()
    return id_token.verify_oauth2_token(
        token, self._request_adapter, audience=audience
    )


def looks_like_jwt(token: str) -> bool:
  """Quick structural check for 3-segment compact JWS/OIDC ID tokens."""
  return token.count(".") == 2


# ---------------------------------------------------------------------------
# Client (Recipient) Google sign-in.
#
# Reusable by any client-facing page (the `/approve` page and the read-only
# "Your seats" page). One call answers: "is this Google account the person the
# sender named, and does it really have access to the target project?"
#
# Security invariants:
# - The client's Google token is used for the duration of one request only. It
#   is never cached, stored, logged, or placed in an exception message.
# - The token must have been issued to THIS Broker's OAuth client ID, so a
#   token the client granted to an unrelated app cannot be replayed here.
# - The token travels to Google in a POST body or an Authorization header,
#   never in a URL.
# ---------------------------------------------------------------------------

_CLIENT_PROJECT_TEST_IAM_TEMPLATE: Final[str] = (
    "https://cloudresourcemanager.googleapis.com/v1/projects/"
    "{project_number}:testIamPermissions"
)
_MAX_CLIENT_TOKEN_LEN: Final[int] = 4096
_MAX_GOOGLE_ERROR_BODY_BYTES: Final[int] = 16_384
_SERVICE_UNAVAILABLE_403_MARKERS: Final[tuple[str, ...]] = (
    "SERVICE_DISABLED",
    "accessNotConfigured",
    "has not been used in project",
    "it is disabled",
    "RATE_LIMIT_EXCEEDED",
    "rateLimitExceeded",
    "quotaExceeded",
    "USER_PROJECT_DENIED",
)
# Held by project Owners and IAM administrators, not by Viewers or Editors.
# Override with RECIPIENT_REQUIRED_PERMISSION (for example
# `resourcemanager.projects.get` to accept anyone who can view the project).
DEFAULT_CLIENT_PROJECT_PERMISSION: Final[str] = (
    "resourcemanager.projects.setIamPolicy"
)
# Narrowest scopes that work: who the person is (`openid email`) plus the
# ability to ask "do I hold permission X?" (`iam.test`). No read or write
# access to any Google Cloud resource.
DEFAULT_CLIENT_SIGNIN_SCOPES: Final[str] = (
    "openid email https://www.googleapis.com/auth/iam.test"
)


class ClientAccountNotAllowedError(AuthorizationError):
  """Raised when a valid Google sign-in is not the right account (403).

  `email` carries the caller's own verified address (when known) so a page can
  say "you are signed in as ...". It never carries the expected address.
  """

  def __init__(self, message: str, email: str = "") -> None:
    super().__init__(message)
    self.email = email


class ClientSignInUnavailableError(AuthorizationError):
  """Raised when client sign-in is required but not configured (403)."""


class ClientSignInCheckError(AuthorizationError):
  """Raised when Google sign-in or IAM check could not be completed (503)."""


class ClientAuthVerifier(Protocol):
  """Verifies a client's Google sign-in for one target project.

  Returns the verified caller email (lowercase). Raises `AuthenticationError`
  when the sign-in is missing, malformed, expired, or was issued for another
  app, and `AuthorizationError` (usually `ClientAccountNotAllowedError`) when
  the sign-in is genuine but the account is not allowed. A plain
  `AuthorizationError` means the check itself could not be completed (for
  example Google was unreachable): the caller should say "try again" and must
  not treat it as a wrong account.

  `verify_client` always checks BOTH the email and the project. An empty
  `expected_email` is refused (fail closed), so a caller can never skip the
  email check by leaving the argument out. A page that genuinely has no named
  email must say so explicitly by calling `verify_client_project_only`.
  """

  def verify_client(
      self, token: str, project_number: str, expected_email: str
  ) -> str: ...

  def verify_client_project_only(
      self, token: str, project_number: str
  ) -> str: ...


def is_valid_oauth_client_id(value: str) -> bool:
  """Returns True for a Google web OAuth client ID (safe to embed in HTML)."""
  cleaned = (value or "").strip()
  if not cleaned or len(cleaned) > 200:
    return False
  suffix = ".apps.googleusercontent.com"
  if not cleaned.endswith(suffix):
    return False
  prefix = cleaned[: -len(suffix)]
  return bool(prefix) and all(
      ch.isascii() and (ch.isalnum() or ch in "-_") for ch in prefix
  )


def is_valid_email_address(value: str) -> bool:
  """Loose structural check for `name@domain.tld` (no spaces, one `@`)."""
  cleaned = (value or "").strip()
  if not cleaned or len(cleaned) > 254 or any(ch.isspace() for ch in cleaned):
    return False
  local, sep, domain = cleaned.rpartition("@")
  if not sep or not local or "@" in local:
    return False
  return "." in domain and not domain.startswith(".") and not domain.endswith(".")


def is_valid_oauth_scopes(value: str) -> bool:
  """Returns True for a space-separated scope list safe to embed in HTML."""
  cleaned = (value or "").strip()
  if not cleaned or len(cleaned) > 500:
    return False
  return all(
      ch.isascii() and (ch.isalnum() or ch in " :/._-") for ch in cleaned
  )


def _is_service_unavailable_403(err: urllib.error.HTTPError) -> bool:
  """True when a Google 403 is about the API or quota, not the caller's rights.

  Google answers 403 both for "this account may not do that" and for "this API
  is switched off / over quota for the calling project". Only the first says
  anything about the signed-in account.
  """
  try:
    raw = err.read(_MAX_GOOGLE_ERROR_BODY_BYTES)
  except Exception:  # pylint: disable=broad-except
    return False
  text = raw.decode("utf-8", errors="replace") if raw else ""
  return any(marker in text for marker in _SERVICE_UNAVAILABLE_403_MARKERS)


class UnavailableClientAuthVerifier:
  """Fail-closed verifier used when sign-in is required but not configured."""

  def verify_client(
      self, token: str, project_number: str, expected_email: str
  ) -> str:
    raise ClientSignInUnavailableError(
        "Client Google sign-in is required but is not configured on this Broker."
    )

  def verify_client_project_only(
      self, token: str, project_number: str
  ) -> str:
    raise ClientSignInUnavailableError(
        "Client Google sign-in is required but is not configured on this Broker."
    )


class GoogleClientAuthVerifier:
  """Verifies a client's Google OAuth access token for a target project.

  Three checks, all on the server, all against Google:
  1. `tokeninfo`: the token is live, was issued to this Broker's OAuth client
     ID, and carries a Google-verified email.
  2. The verified email equals `expected_email` (when given).
  3. `projects:testIamPermissions` on the target project, called with the
     client's own token, grants `required_permission`.

  Nothing is cached: every call re-asks Google, and the token is dropped when
  the call returns.
  """

  def __init__(
      self,
      oauth_client_id: str = "",
      required_permission: str = DEFAULT_CLIENT_PROJECT_PERMISSION,
      http_opener: Callable[..., Any] | None = None,
      enforce_client_id: bool = True,
  ) -> None:
    client_id = (oauth_client_id or "").strip()
    if enforce_client_id and not is_valid_oauth_client_id(client_id):
      raise ValueError(
          "RECIPIENT_OAUTH_CLIENT_ID must be a Google web OAuth client ID "
          "ending in .apps.googleusercontent.com."
      )
    perm = (required_permission or "").strip() or DEFAULT_CLIENT_PROJECT_PERMISSION
    if perm.count(".") < 2 or not all(
        ch.isascii() and (ch.isalnum() or ch == ".") for ch in perm
    ):
      raise ValueError(
          f"Invalid RECIPIENT_REQUIRED_PERMISSION {perm!r}; expected an IAM "
          "permission such as resourcemanager.projects.setIamPolicy."
      )
    self._client_id = client_id
    self._enforce_client_id = bool(enforce_client_id)
    self._required_permission = perm
    self._opener = http_opener or urllib.request.urlopen

  @property
  def required_permission(self) -> str:
    return self._required_permission

  def verify_client(
      self, token: str, project_number: str, expected_email: str
  ) -> str:
    wanted = (expected_email or "").strip().lower()
    if not wanted:
      # Fail closed: never silently fall back to a project-only check.
      raise ClientAccountNotAllowedError(
          "No account is named for this request, so nobody can be verified."
      )
    cleaned_token, project = self._clean_inputs(token, project_number)
    email = self._verify_identity(cleaned_token)
    if not hmac.compare_digest(email.encode("utf-8"), wanted.encode("utf-8")):
      raise ClientAccountNotAllowedError(
          "Signed-in Google account is not the account named on this offer.",
          email=email,
      )
    self._verify_project_permission(cleaned_token, project, email)
    return email

  def verify_client_project_only(
      self, token: str, project_number: str
  ) -> str:
    """Checks sign-in and project access only (no named email to match).

    When `enforce_client_id=False` (used exclusively by read-only
    `GET /api/client/seats`), accepts any valid Google OAuth access token
    (standalone GIS, GEM Sign-In, or `gcloud`) that passes
    `projects:testIamPermissions` on `project_number`, matching the trust model
    of `GoogleBuyerAuthVerifier`.
    """
    cleaned_token, project = self._clean_inputs(token, project_number)
    if self._enforce_client_id:
      email = self._verify_identity(cleaned_token)
      self._verify_project_permission(cleaned_token, project, email)
      return email
    self._verify_project_permission(cleaned_token, project, "")
    return ""

  @staticmethod
  def _clean_inputs(token: str, project_number: str) -> tuple[str, str]:
    cleaned_token = (token or "").strip()
    if (
        not cleaned_token
        or len(cleaned_token) > _MAX_CLIENT_TOKEN_LEN
        or any(ch.isspace() for ch in cleaned_token)
    ):
      raise AuthenticationError("Google sign-in is missing or malformed.")
    project = (project_number or "").strip()
    if not project.isascii() or not project.isdigit() or len(project) > 20:
      raise AuthorizationError("Target project number is not valid.")
    return cleaned_token, project

  def _verify_identity(self, token: str) -> str:
    """Returns the Google-verified lowercase email for a token issued to us."""
    body = urllib.parse.urlencode({"access_token": token}).encode("utf-8")
    req = urllib.request.Request(
        _TOKENINFO_URL,
        data=body,
        headers={"Content-Type": "application/x-www-form-urlencoded"},
        method="POST",
    )
    try:
      with self._opener(req, timeout=_AUTH_HTTP_TIMEOUT_SECONDS) as resp:
        info = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as err:
      if err.code in (400, 401):
        raise AuthenticationError(
            "Google sign-in is invalid or has expired."
        ) from None
      raise ClientSignInCheckError(
          "Unable to check Google sign-in right now."
      ) from None
    except (urllib.error.URLError, TimeoutError, ValueError):
      raise ClientSignInCheckError(
          "Unable to check Google sign-in right now."
      ) from None

    if not isinstance(info, Mapping):
      raise AuthenticationError("Google sign-in is invalid or has expired.")

    audience = str(info.get("aud") or "").strip()
    authorized_party = str(info.get("azp") or "").strip()
    if audience != self._client_id or (
        authorized_party and authorized_party != self._client_id
    ):
      raise AuthenticationError("Google sign-in was not issued for this page.")

    try:
      expires_in = int(str(info.get("expires_in") or "0").strip())
    except ValueError:
      expires_in = 0
    if expires_in <= 0:
      raise AuthenticationError("Google sign-in is invalid or has expired.")

    email = str(info.get("email") or "").strip().lower()
    email_verified = str(info.get("email_verified", "")).lower() in ("true", "1")
    if not email or not email_verified:
      raise ClientAccountNotAllowedError(
          "Google sign-in does not carry a verified email address."
      )
    return email

  def _verify_project_permission(
      self, token: str, project_number: str, email: str
  ) -> None:
    """Asks Google whether the caller holds the permission on the project."""
    url = _CLIENT_PROJECT_TEST_IAM_TEMPLATE.format(
        project_number=urllib.parse.quote(project_number, safe="")
    )
    req = urllib.request.Request(
        url,
        data=json.dumps({"permissions": [self._required_permission]}).encode(
            "utf-8"
        ),
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
        },
        method="POST",
    )
    try:
      with self._opener(req, timeout=_AUTH_HTTP_TIMEOUT_SECONDS) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as err:
      if err.code == 401:
        raise AuthenticationError(
            "Google sign-in is invalid or has expired."
        ) from None
      # Only a plain "you may not" (403) or "no such project" (404) says
      # something about the ACCOUNT. Throttling, outages, a disabled API, or a
      # misconfigured permission say nothing about it: report those as "could
      # not check, try again" so a legitimate admin is not blamed or counted
      # as a failed sign-in. Every branch still refuses access.
      if err.code == 404 or (
          err.code == 403 and not _is_service_unavailable_403(err)
      ):
        raise ClientAccountNotAllowedError(
            "Signed-in Google account does not have access to the target project.",
            email=email,
        ) from None
      raise ClientSignInCheckError(
          "Unable to check project access right now."
      ) from None
    except (urllib.error.URLError, TimeoutError, ValueError):
      raise ClientSignInCheckError(
          "Unable to check project access right now."
      ) from None

    granted = data.get("permissions") if isinstance(data, Mapping) else None
    if not isinstance(granted, list) or self._required_permission not in granted:
      raise ClientAccountNotAllowedError(
          "Signed-in Google account does not have access to the target project.",
          email=email,
      )
