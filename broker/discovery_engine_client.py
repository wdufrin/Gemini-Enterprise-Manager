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

"""Google Cloud Discovery Engine REST client for Gemini Enterprise licensing.

Wraps the five public REST endpoints required to distribute, inspect, unassign,
and retract Gemini Enterprise Standard and Plus subscription seats across
Google Cloud projects and Cloud Billing accounts:
https://docs.cloud.google.com/gemini/enterprise/docs/licenses

Uses only the Python standard library so `reaper.py` stays zero-dependency for
portable Org-2 deployments.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
import json
import subprocess
import time
from typing import Any, Final
import urllib.error
import urllib.parse
import urllib.request

_METADATA_TOKEN_URL: Final[str] = (
    "http://metadata.google.internal/computeMetadata/v1/"
    "instance/service-accounts/default/token"
)
_HTTP_TIMEOUT_SECONDS: Final[int] = 15


class DiscoveryEngineError(Exception):
  """Structured HTTP error returned by the Discovery Engine REST API.

  Attributes:
    status_code: Numeric HTTP status code (for example, 400 or 403).
    status: Canonical Google API status string (for example, INVALID_ARGUMENT).
    message: Human-readable error message from the API response body.
  """

  def __init__(self, status_code: int, status: str, message: str) -> None:
    super().__init__(f"[{status_code} {status}] {message}")
    self.status_code = status_code
    self.status = status
    self.message = message


class DiscoveryEngineClient:
  """REST client for BillingAccountLicenseConfig and project UserStore APIs.

  Handles regional endpoint selection (`global`, `us`, `eu`), attaches the
  required `X-Goog-User-Project` billing/quota header, and resolves OAuth
  bearer tokens from the Cloud Run metadata server or local `gcloud` CLI
  (trying Application Default Credentials first).
  """

  def __init__(self, quota_project_number: str) -> None:
    self._quota_project_number = str(quota_project_number)

  def list_pool_configs(self, billing_account_id: str) -> list[dict[str, Any]]:
    """Lists all Gemini Enterprise license pools on a Cloud Billing account."""
    path = (
        f"/v1alpha/billingAccounts/{billing_account_id}"
        "/billingAccountLicenseConfigs"
    )
    configs: list[dict[str, Any]] = []
    page_token = ""
    while True:
      params: dict[str, str] = {"pageSize": "100"}
      if page_token:
        params["pageToken"] = page_token
      query = f"?{urllib.parse.urlencode(params)}"
      response = self._request_json("GET", f"{path}{query}", location="global")
      configs.extend(response.get("billingAccountLicenseConfigs", []))
      page_token = str(response.get("nextPageToken") or "")
      if not page_token:
        break
    return configs

  def _extract_license_config(
      self,
      response: Mapping[str, Any],
      location: str,
      api_version: str = "v1alpha",
  ) -> dict[str, Any]:
    """Extracts a LicenseConfig from either a direct response or an Operation."""
    payload: Mapping[str, Any] = response
    if (
        "licenseConfig" not in payload
        and payload.get("name")
        and (
            "done" in payload
            or "/operations/" in str(payload.get("name", ""))
        )
    ):
      if not payload.get("done"):
        payload = self.poll_operation(
            payload, location=location, api_version=api_version
        )
      if payload.get("error"):
        err = payload["error"]
        raise DiscoveryEngineError(
            int(err.get("code") or 502),
            str(err.get("status") or "OPERATION_ERROR"),
            str(err.get("message") or err),
        )
      op_resp = payload.get("response")
      if isinstance(op_resp, Mapping):
        payload = op_resp

    if isinstance(payload.get("licenseConfig"), Mapping):
      lc = dict(payload["licenseConfig"])
    elif "name" in payload:
      lc = dict(payload)
    else:
      raise DiscoveryEngineError(
          502,
          "INVALID_RESPONSE",
          "Discovery Engine response did not contain a licenseConfig resource.",
      )
    if "licenseCount" not in lc or lc["licenseCount"] is None:
      # Proto3 JSON omits default integer 0 (for example after fullRetract).
      lc["licenseCount"] = "0"
    return lc

  def distribute_seats(
      self,
      balc_name: str,
      target_project_number: str,
      location: str,
      seat_count: int,
      license_config_id: str = "",
  ) -> dict[str, Any]:
    """Pushes prepaid seats from a billing account pool to a target project."""
    payload: dict[str, Any] = {
        "projectNumber": str(target_project_number),
        "location": location,
        "licenseCount": int(seat_count),
    }
    if license_config_id:
      payload["licenseConfigId"] = license_config_id
    response = self._request_json(
        "POST",
        f"/v1alpha/{balc_name}:distributeLicenseConfig",
        location=location,
        payload=payload,
    )
    return self._extract_license_config(response, location=location)

  def retract_seats(
      self,
      balc_name: str,
      license_config_name: str,
      location: str,
      seat_count: int = 0,
      full_retract: bool = False,
  ) -> dict[str, Any]:
    """Reclaims unassigned seats from a target project back to the central pool."""
    payload: dict[str, Any] = {
        "licenseConfig": license_config_name,
        "fullRetract": full_retract,
    }
    if not full_retract:
      payload["licenseCount"] = int(seat_count)
    response = self._request_json(
        "POST",
        f"/v1alpha/{balc_name}:retractLicenseConfig",
        location=location,
        payload=payload,
    )
    return self._extract_license_config(response, location=location)

  def list_user_licenses(
      self, project_number: str, location: str = "global"
  ) -> list[dict[str, Any]]:
    """Lists user seat assignments inside a target project's default UserStore."""
    path = (
        f"/v1/projects/{project_number}/locations/{location}"
        "/userStores/default_user_store/userLicenses"
    )
    users: list[dict[str, Any]] = []
    page_token = ""
    while True:
      params: dict[str, str] = {"pageSize": "100"}
      if page_token:
        params["pageToken"] = page_token
      query = f"?{urllib.parse.urlencode(params)}"
      response = self._request_json("GET", f"{path}{query}", location=location)
      users.extend(response.get("userLicenses", []))
      page_token = str(response.get("nextPageToken") or "")
      if not page_token:
        break
    return users

  def batch_update_user_licenses(
      self,
      project_number: str,
      location: str,
      user_licenses: Sequence[Mapping[str, Any]],
      unassign: bool = False,
  ) -> dict[str, Any]:
    """Assigns or unassigns user seats in a target project's default UserStore.

    Matches GEM's production `services/api/licenses.ts` `/v1` payload shape:
    - `unassign=True`: sends `{userPrincipal}` entries with
      `updateMask: {paths: ["userPrincipal", "licenseConfig"]}` and
      `deleteUnassignedUserLicenses: False`.
    - `unassign=False`: omits `updateMask` (API quirk clears assignments when set).
    """
    path = (
        f"/v1/projects/{project_number}/locations/{location}"
        "/userStores/default_user_store:batchUpdateUserLicenses"
    )
    if unassign:
      entries = [
          {"userPrincipal": str(item["userPrincipal"])}
          for item in user_licenses
      ]
      payload: dict[str, Any] = {
          "inlineSource": {
              "userLicenses": entries,
              "updateMask": {"paths": ["userPrincipal", "licenseConfig"]},
          },
          "deleteUnassignedUserLicenses": False,
      }
    else:
      entries = [dict(item) for item in user_licenses]
      payload = {
          "inlineSource": {
              "userLicenses": entries,
          },
      }
    return self._request_json("POST", path, location=location, payload=payload)

  def poll_operation(
      self,
      operation: Mapping[str, Any],
      location: str,
      api_version: str = "v1",
      max_polls: int = 30,
      poll_interval_seconds: float = 2.0,
  ) -> dict[str, Any]:
    """Polls a Discovery Engine Long-Running Operation until `done` is True."""
    current = dict(operation)
    op_name = str(current.get("name") or "").lstrip("/")
    if not op_name or current.get("done"):
      if current.get("error"):
        err = current["error"]
        raise DiscoveryEngineError(
            int(err.get("code") or 502),
            str(err.get("status") or "OPERATION_ERROR"),
            str(err.get("message") or err),
        )
      return current

    for _ in range(max_polls):
      if poll_interval_seconds > 0:
        time.sleep(poll_interval_seconds)
      current = self._request_json(
          "GET", f"/{api_version}/{op_name}", location=location
      )
      if current.get("done"):
        if current.get("error"):
          err = current["error"]
          raise DiscoveryEngineError(
              int(err.get("code") or 502),
              str(err.get("status") or "OPERATION_ERROR"),
              str(err.get("message") or err),
          )
        return current

    raise DiscoveryEngineError(
        504,
        "DEADLINE_EXCEEDED",
        f"Timed out waiting for Discovery Engine operation {op_name!r}.",
    )

  def _get_access_token(self) -> str:
    """Fetches an OAuth 2.0 bearer token from Cloud Run metadata or gcloud ADC."""
    metadata_request = urllib.request.Request(
        _METADATA_TOKEN_URL, headers={"Metadata-Flavor": "Google"}
    )
    try:
      with urllib.request.urlopen(metadata_request, timeout=2) as response:
        token_payload = json.loads(response.read().decode("utf-8"))
    except (urllib.error.URLError, TimeoutError, ValueError):
      token_payload = {}

    if token_payload.get("access_token"):
      return str(token_payload["access_token"])

    for cmd in (
        ["gcloud", "auth", "application-default", "print-access-token"],
        ["gcloud", "auth", "print-access-token"],
    ):
      try:
        output = subprocess.check_output(
            cmd,
            text=True,
            stderr=subprocess.DEVNULL,
            timeout=10,
        ).strip()
        if output:
          return output
      except (subprocess.SubprocessError, OSError):
        continue

    raise RuntimeError(
        "Unable to obtain GCP access token from metadata server or gcloud."
    )

  def _request_json(
      self,
      method: str,
      path: str,
      location: str,
      payload: Mapping[str, Any] | None = None,
  ) -> dict[str, Any]:
    """Sends an authenticated JSON request to the regional Discovery Engine host."""
    host_prefix = "" if location == "global" else f"{location}-"
    url = f"https://{host_prefix}discoveryengine.googleapis.com{path}"
    headers = {
        "Authorization": f"Bearer {self._get_access_token()}",
        "Content-Type": "application/json",
        "X-Goog-User-Project": self._quota_project_number,
    }
    body = json.dumps(payload).encode("utf-8") if payload is not None else None
    request = urllib.request.Request(
        url, data=body, headers=headers, method=method
    )
    try:
      with urllib.request.urlopen(
          request, timeout=_HTTP_TIMEOUT_SECONDS
      ) as response:
        raw_body = response.read().decode("utf-8")
    except urllib.error.HTTPError as err:
      err_body = err.read().decode("utf-8")
      try:
        error_info = json.loads(err_body).get("error", {})
      except json.JSONDecodeError as parse_err:
        raise DiscoveryEngineError(
            err.code, "HTTP_ERROR", err_body
        ) from parse_err
      raise DiscoveryEngineError(
          err.code,
          str(error_info.get("status", "HTTP_ERROR")),
          str(error_info.get("message", err_body)),
      ) from err

    return json.loads(raw_body) if raw_body else {}
