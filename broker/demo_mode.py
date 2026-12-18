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

"""Opt-in DEMO_MODE Discovery Engine client doubles for Cloud Run previews.

Activated ONLY when `DEMO_MODE=true`. Simulates two prepaid pools (Standard and
Plus) on `BA-1` with independent 1/PST-day retraction tracking so multi-pool
Broker and GEM flows can be exercised end-to-end before a prepaid GE
subscription is purchased.

When backed by a `BrokerRepository` (Named Firestore DB in Cloud Run, or SQLite
in local tests), pool distributions and PST retraction timestamps are persisted
in the repository rather than ephemeral `/tmp` files, so demo state survives
container restarts, scale-to-zero, and multi-instance scale-out cleanly.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import threading
from typing import Any, Final
import uuid
from zoneinfo import ZoneInfo

from discovery_engine_client import DiscoveryEngineClient, DiscoveryEngineError

_PST_TZ: Final[ZoneInfo] = ZoneInfo("America/Los_Angeles")
DEMO_STANDARD_BALC_ID: Final[str] = "00000000-0000-4000-8000-000000000001"
DEMO_PLUS_BALC_ID: Final[str] = "00000000-0000-4000-8000-000000000002"
_DEMO_POOL_SPECS: Final[tuple[tuple[str, str], ...]] = (
    (DEMO_STANDARD_BALC_ID, "Gemini Enterprise Standard Pool [DEMO MODE]"),
    (DEMO_PLUS_BALC_ID, "Gemini Enterprise Plus Pool [DEMO MODE]"),
)


class DemoDiscoveryEngineClient(DiscoveryEngineClient):
  """Repository- or file-backed multi-pool Discovery Engine double for `DEMO_MODE=true`."""

  def __init__(
      self,
      quota_project_number: str,
      billing_account_id: str,
      state_path: str = "",
      total_seats: int = 100,
      clock: Callable[[], datetime] | None = None,
      repository: Any | None = None,
  ) -> None:
    super().__init__(quota_project_number=quota_project_number)
    self._billing_account_id = billing_account_id
    self._state_path = Path(state_path) if state_path else None
    self._total_seats = int(total_seats)
    self._clock = clock or (lambda: datetime.now(timezone.utc))
    self._repo = repository
    self._lock = threading.Lock()
    if self._repo is None:
      if self._state_path is None:
        raise ValueError("Either repository or state_path is required.")
      self._ensure_file_state()

  def _pool_name(self, balc_id: str) -> str:
    return (
        f"billingAccounts/{self._billing_account_id}"
        f"/billingAccountLicenseConfigs/{balc_id}"
    )

  def _known_pools(self) -> dict[str, tuple[str, str]]:
    return {
        self._pool_name(balc_id): (balc_id, display_name)
        for balc_id, display_name in _DEMO_POOL_SPECS
    }

  def _ensure_file_state(self) -> None:
    assert self._state_path is not None
    if self._state_path.exists():
      return
    self._state_path.parent.mkdir(parents=True, exist_ok=True)
    pools: dict[str, Any] = {}
    for balc_id, display_name in _DEMO_POOL_SPECS:
      name = self._pool_name(balc_id)
      pools[name] = {
          "name": name,
          "display_name": display_name,
          "total_seats": self._total_seats,
          "distributions": {},
          "last_retraction_time": None,
          "override_expiration_time": None,
      }
    self._write_file_state({"pools": pools, "license_configs": {}})

  def _read_file_state(self) -> dict[str, Any]:
    assert self._state_path is not None
    return json.loads(self._state_path.read_text(encoding="utf-8"))

  def _write_file_state(self, state: dict[str, Any]) -> None:
    assert self._state_path is not None
    tmp_path = self._state_path.with_suffix(".tmp")
    tmp_path.write_text(json.dumps(state, indent=2), encoding="utf-8")
    os.replace(tmp_path, self._state_path)

  def _check_pst_limit(
      self,
      now: datetime,
      last_raw: str | None,
      override_raw: str | None,
  ) -> None:
    override_active = bool(
        override_raw
        and now < datetime.fromisoformat(override_raw.replace("Z", "+00:00"))
    )
    if not override_active and last_raw:
      last_pst = (
          datetime.fromisoformat(last_raw.replace("Z", "+00:00"))
          .astimezone(_PST_TZ)
          .date()
      )
      if now.astimezone(_PST_TZ).date() <= last_pst:
        raise DiscoveryEngineError(
            400,
            "INVALID_ARGUMENT",
            "Retraction is only allowed once per PST day. "
            f"Last retraction date in PST: {last_pst.isoformat()}",
        )

  def list_pool_configs(self, billing_account_id: str) -> list[dict[str, Any]]:
    if billing_account_id != self._billing_account_id:
      return []

    if self._repo is not None:
      allocs = self._repo.list_allocations()
      result: list[dict[str, Any]] = []
      for balc_id, display_name in _DEMO_POOL_SPECS:
        pool_name = self._pool_name(balc_id)
        distributions = {
            str(a["licenseConfigName"]): str(int(a["allocatedSeats"]))
            for a in allocs
            if a["balcName"] == pool_name and a.get("licenseConfigName")
        }
        meta = self._repo.get_demo_pool_meta(balc_id)
        result.append({
            "name": pool_name,
            "displayName": display_name,
            "subscriptionDisplayName": display_name,
            "licenseCount": str(self._total_seats),
            "licenseConfigDistributions": distributions,
            "retractionLimitSettings": {
                "lastRetractionTime": meta.get("lastRetractionTime"),
                "overrideExpirationTime": meta.get("overrideExpirationTime"),
            },
        })
      return result

    with self._lock:
      state = self._read_file_state()
    result = []
    for pool in state["pools"].values():
      result.append({
          "name": pool["name"],
          "displayName": pool["display_name"],
          "subscriptionDisplayName": pool["display_name"],
          "licenseCount": str(pool["total_seats"]),
          "licenseConfigDistributions": {
              k: str(v) for k, v in pool["distributions"].items()
          },
          "retractionLimitSettings": {
              "lastRetractionTime": pool["last_retraction_time"],
              "overrideExpirationTime": pool["override_expiration_time"],
          },
      })
    return result

  def distribute_seats(
      self,
      balc_name: str,
      target_project_number: str,
      location: str,
      seat_count: int,
      license_config_id: str = "",
  ) -> dict[str, Any]:
    if self._repo is not None:
      known = self._known_pools()
      if balc_name not in known:
        raise DiscoveryEngineError(
            403, "PERMISSION_DENIED", f"Unknown demo BALC {balc_name!r}."
        )
      allocs = self._repo.list_allocations()
      distributed = sum(
          int(a["allocatedSeats"])
          for a in allocs
          if a["balcName"] == balc_name and a.get("licenseConfigName")
      )
      available = self._total_seats - distributed
      if seat_count > available:
        raise DiscoveryEngineError(
            400, "INVALID_ARGUMENT", "Insufficient pool seats."
        )
      if license_config_id:
        lc_name = (
            f"projects/{target_project_number}/locations/{location}"
            f"/licenseConfigs/{license_config_id}"
        )
        existing = self._repo.find_allocation_by_license_config(lc_name)
        current_count = int(existing["allocatedSeats"]) if existing else 0
      else:
        lc_name = (
            f"projects/{target_project_number}/locations/{location}"
            f"/licenseConfigs/{uuid.uuid4()}"
        )
        current_count = 0
      new_count = current_count + int(seat_count)
      return {
          "name": lc_name,
          "licenseCount": str(new_count),
          "state": "ACTIVE",
      }

    with self._lock:
      state = self._read_file_state()
      pool = state["pools"].get(balc_name)
      if pool is None:
        raise DiscoveryEngineError(
            403, "PERMISSION_DENIED", f"Unknown demo BALC {balc_name!r}."
        )
      available = int(pool["total_seats"]) - sum(
          int(v) for v in pool["distributions"].values()
      )
      if seat_count > available:
        raise DiscoveryEngineError(
            400, "INVALID_ARGUMENT", "Insufficient pool seats."
        )

      if license_config_id:
        lc_name = (
            f"projects/{target_project_number}/locations/{location}"
            f"/licenseConfigs/{license_config_id}"
        )
        lc = state["license_configs"].setdefault(
            lc_name,
            {
                "name": lc_name,
                "balcName": balc_name,
                "projectNumber": target_project_number,
                "location": location,
                "licenseCount": 0,
                "state": "ACTIVE",
            },
        )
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
        state["license_configs"][lc_name] = lc

      lc["licenseCount"] = int(lc["licenseCount"]) + int(seat_count)
      pool["distributions"][lc_name] = lc["licenseCount"]
      self._write_file_state(state)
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
    del location
    now = self._clock().astimezone(timezone.utc)

    if self._repo is not None:
      known = self._known_pools()
      if balc_name not in known:
        raise DiscoveryEngineError(
            403, "PERMISSION_DENIED", f"Unknown demo BALC {balc_name!r}."
        )
      balc_id, _ = known[balc_name]
      alloc = self._repo.find_allocation_by_license_config(license_config_name)
      if alloc is None or alloc["balcName"] != balc_name:
        raise DiscoveryEngineError(
            404, "NOT_FOUND", f"LicenseConfig {license_config_name} not found."
        )
      current_count = int(alloc["allocatedSeats"])
      to_retract = current_count if full_retract else int(seat_count)
      remaining = current_count - to_retract
      if remaining < 0:
        raise DiscoveryEngineError(
            400, "INVALID_ARGUMENT", "Cannot retract more seats than allocated."
        )
      meta = self._repo.get_demo_pool_meta(balc_id)
      self._check_pst_limit(
          now,
          meta.get("lastRetractionTime"),
          meta.get("overrideExpirationTime"),
      )
      self._repo.set_demo_pool_meta(
          balc_id,
          {
              "lastRetractionTime": now.isoformat().replace("+00:00", "Z"),
              "overrideExpirationTime": meta.get("overrideExpirationTime"),
          },
      )
      return {
          "name": license_config_name,
          "licenseCount": str(remaining),
          "state": "WITHDRAWN" if remaining == 0 else "ACTIVE",
      }

    with self._lock:
      state = self._read_file_state()
      pool = state["pools"].get(balc_name)
      if pool is None:
        raise DiscoveryEngineError(
            403, "PERMISSION_DENIED", f"Unknown demo BALC {balc_name!r}."
        )
      if license_config_name not in state["license_configs"]:
        raise DiscoveryEngineError(
            404, "NOT_FOUND", f"LicenseConfig {license_config_name} not found."
        )
      lc = state["license_configs"][license_config_name]
      to_retract = int(lc["licenseCount"]) if full_retract else int(seat_count)
      remaining = int(lc["licenseCount"]) - to_retract
      if remaining < 0:
        raise DiscoveryEngineError(
            400, "INVALID_ARGUMENT", "Cannot retract more seats than allocated."
        )
      self._check_pst_limit(
          now,
          pool.get("last_retraction_time"),
          pool.get("override_expiration_time"),
      )
      lc["licenseCount"] = remaining
      pool["distributions"][license_config_name] = remaining
      if remaining == 0:
        lc["state"] = "WITHDRAWN"
      pool["last_retraction_time"] = now.isoformat().replace("+00:00", "Z")
      self._write_file_state(state)
      return {
          "name": lc["name"],
          "licenseCount": str(remaining),
          "state": lc["state"],
      }


class DemoReaperDiscoveryEngineClient(DiscoveryEngineClient):
  """Simulated Target-Project UserStore double for Reaper Cloud Run Job."""

  def __init__(
      self,
      quota_project_number: str,
      license_config_name: str = "",
  ) -> None:
    super().__init__(quota_project_number=quota_project_number)
    now = datetime.now(timezone.utc)
    active_ts = (now - timedelta(days=2)).isoformat().replace("+00:00", "Z")
    idle_ts = (now - timedelta(days=45)).isoformat().replace("+00:00", "Z")
    lc_ref = license_config_name or (
        f"projects/{quota_project_number}/locations/global/licenseConfigs/demo-lc"
    )
    self._users: list[dict[str, Any]] = [
        {
            "userPrincipal": f"active.dev.{i}@demo-target.example",
            "licenseAssignmentState": "ASSIGNED",
            "licenseConfig": lc_ref,
            "lastLoginTime": active_ts,
        }
        for i in range(1, 4)
    ] + [
        {
            "userPrincipal": f"idle.user.{i}@demo-target.example",
            "licenseAssignmentState": "ASSIGNED",
            "licenseConfig": lc_ref,
            "lastLoginTime": idle_ts,
        }
        for i in range(1, 3)
    ]

  def list_user_licenses(
      self, project_number: str, location: str = "global"
  ) -> list[dict[str, Any]]:
    del project_number, location
    return list(self._users)

  def batch_update_user_licenses(
      self,
      project_number: str,
      location: str,
      user_licenses: Sequence[Mapping[str, Any]],
      unassign: bool = False,
  ) -> dict[str, Any]:
    del project_number, location
    targets = {str(u["userPrincipal"]) for u in user_licenses}
    for user in self._users:
      if user["userPrincipal"] in targets and unassign:
        user["licenseAssignmentState"] = "NO_LICENSE"
        user["licenseConfig"] = ""
    return {"done": True}
