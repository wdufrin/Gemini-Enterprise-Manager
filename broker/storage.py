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

"""Storage abstraction with Named Firestore DB (prod) and SQLite (tests/local).

Both repositories enforce identical camelCase logical records across two flat
collections/tables (`allocations` and `retraction_queue`) with zero secrets
stored at rest (`approvalToken` and `heartbeatSecret` are derived on demand).
"""

from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
import contextlib
import sqlite3
import threading
from typing import Any, Final, Protocol, TypeVar

T = TypeVar("T")

ALLOCATIONS_COLLECTION: Final[str] = "allocations"
RETRACTION_QUEUE_COLLECTION: Final[str] = "retraction_queue"
DEMO_POOLS_COLLECTION: Final[str] = "demo_pools"
SEAT_GRANTS_COLLECTION: Final[str] = "seat_grants"
_PENDING_RETRACTION_STATUSES: Final[tuple[str, ...]] = (
    "QUEUED",
    "QUEUED_NEXT_PST_DAY",
)
_ACTIVE_RETRACTION_STATUSES: Final[tuple[str, ...]] = (
    "QUEUED",
    "QUEUED_NEXT_PST_DAY",
    "IN_PROGRESS",
)


class BrokerRepository(Protocol):
  """Minimal persistence interface implemented by Firestore and SQLite."""

  def list_allocations(self) -> list[dict[str, Any]]: ...

  def get_allocation(self, allocation_id: str) -> dict[str, Any] | None: ...

  def find_allocations_by_project(
      self, project_number: str, location: str
  ) -> list[dict[str, Any]]: ...

  def find_allocation_by_license_config(
      self, license_config_name: str
  ) -> dict[str, Any] | None: ...

  def run_allocation_transaction(
      self,
      allocation_id: str,
      fn: Callable[[dict[str, Any] | None], tuple[dict[str, Any] | None, T]],
  ) -> T: ...

  def insert_retraction(self, record: Mapping[str, Any]) -> None: ...

  def enqueue_retraction_tx(
      self,
      allocation_id: str,
      build_record: Callable[
          [dict[str, Any] | None, list[dict[str, Any]]], dict[str, Any]
      ],
  ) -> dict[str, Any]: ...

  def list_retractions(self) -> list[dict[str, Any]]: ...

  def list_pending_retractions(
      self, balc_name: str = ""
  ) -> list[dict[str, Any]]: ...

  def claim_retractions(
      self,
      queue_ids: Sequence[str],
      claimed_at: str,
      stale_before: str = "",
  ) -> list[str]: ...

  def update_retractions(
      self,
      queue_ids: Sequence[str],
      status: str,
      detail: str,
      executed_at: str = "",
  ) -> None: ...

  def commit_retraction_execution(
      self,
      allocation_id: str,
      remaining_seats: int,
      new_allocation_status: str,
      queue_ids: Sequence[str],
      detail: str,
      executed_at: str,
  ) -> None: ...

  def get_demo_pool_meta(self, balc_id: str) -> dict[str, Any]: ...

  def set_demo_pool_meta(
      self, balc_id: str, data: Mapping[str, Any]
  ) -> None: ...

  def insert_seat_grant(self, record: Mapping[str, Any]) -> None: ...

  def list_seat_grants(self, project_number: str) -> list[dict[str, Any]]: ...

  def list_completed_retractions(
      self, allocation_ids: Sequence[str]
  ) -> list[dict[str, Any]]: ...


def _normalize_seat_grant(doc: Mapping[str, Any]) -> dict[str, Any]:
  """Returns one accepted-offer history record (append-only, no secrets)."""
  return {
      "id": str(doc["id"]),
      "allocationId": str(doc["allocationId"]),
      "projectNumber": str(doc["projectNumber"]),
      "seats": int(doc["seats"]),
      "acceptedAt": str(doc["acceptedAt"]),
  }


def _normalize_allocation(doc: Mapping[str, Any]) -> dict[str, Any]:
  """Returns a normalized camelCase allocation record."""
  return {
      "id": str(doc["id"]),
      "balcName": str(doc["balcName"]),
      "balcId": str(doc["balcId"]),
      "recipientName": str(doc["recipientName"]),
      "projectNumber": str(doc["projectNumber"]),
      "location": str(doc["location"]),
      "recipientAdminEmail": str(doc["recipientAdminEmail"]),
      "licenseConfigName": str(doc.get("licenseConfigName", "")),
      "allocatedSeats": int(doc.get("allocatedSeats", 0)),
      "pendingSeats": int(doc.get("pendingSeats", 0)),
      "approvalNonce": str(doc.get("approvalNonce", "")),
      "approvalExpiresAt": str(doc.get("approvalExpiresAt", "")),
      "stagedBy": str(doc.get("stagedBy", "")),
      "decidedAt": str(doc.get("decidedAt", "")),
      "decidedBy": str(doc.get("decidedBy", "")),
      "assignedSeats": int(doc.get("assignedSeats", 0)),
      "active30dSeats": int(doc.get("active30dSeats", 0)),
      "lastHeartbeatAt": str(doc.get("lastHeartbeatAt", "")),
      "status": str(doc.get("status", "PENDING_APPROVAL")),
      "createdAt": str(doc["createdAt"]),
  }


def _normalize_retraction(doc: Mapping[str, Any]) -> dict[str, Any]:
  """Returns a normalized camelCase retraction_queue record."""
  return {
      "id": str(doc["id"]),
      "balcName": str(doc["balcName"]),
      "allocationId": str(doc["allocationId"]),
      "seatsToRetract": int(doc.get("seatsToRetract", 0)),
      "fullRetract": bool(doc.get("fullRetract", False)),
      "reason": str(doc.get("reason", "")),
      "enqueuedBy": str(doc.get("enqueuedBy", "")),
      "status": str(doc.get("status", "QUEUED")),
      "detail": str(doc.get("detail", "")),
      "claimedAt": str(doc.get("claimedAt", "")),
      "createdAt": str(doc["createdAt"]),
      "executedAt": str(doc.get("executedAt", "")),
  }


class SqliteRepository:
  """SQLite implementation used for local dev and zero-dep unit tests."""

  def __init__(self, db_path: str) -> None:
    self._db_path = db_path
    self._lock = threading.Lock()
    self._init_db()

  @contextlib.contextmanager
  def _connect(self) -> Any:
    conn = sqlite3.connect(self._db_path)
    conn.row_factory = sqlite3.Row
    try:
      with conn:
        yield conn
    finally:
      conn.close()

  def _init_db(self) -> None:
    with self._connect() as conn:
      conn.executescript(
          """
          CREATE TABLE IF NOT EXISTS allocations (
            id TEXT PRIMARY KEY,
            balc_name TEXT NOT NULL,
            balc_id TEXT NOT NULL,
            recipient_name TEXT NOT NULL,
            project_number TEXT NOT NULL,
            location TEXT NOT NULL DEFAULT 'global',
            recipient_admin_email TEXT NOT NULL,
            license_config_name TEXT NOT NULL DEFAULT '',
            allocated_seats INTEGER NOT NULL DEFAULT 0,
            pending_seats INTEGER NOT NULL DEFAULT 0,
            approval_nonce TEXT NOT NULL DEFAULT '',
            approval_expires_at TEXT NOT NULL DEFAULT '',
            staged_by TEXT NOT NULL DEFAULT '',
            decided_at TEXT NOT NULL DEFAULT '',
            decided_by TEXT NOT NULL DEFAULT '',
            assigned_seats INTEGER NOT NULL DEFAULT 0,
            active_30d_seats INTEGER NOT NULL DEFAULT 0,
            last_heartbeat_at TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL DEFAULT 'PENDING_APPROVAL',
            created_at TEXT NOT NULL,
            UNIQUE(balc_name, project_number, location)
          );

          CREATE TABLE IF NOT EXISTS retraction_queue (
            id TEXT PRIMARY KEY,
            balc_name TEXT NOT NULL,
            allocation_id TEXT NOT NULL,
            seats_to_retract INTEGER NOT NULL DEFAULT 0,
            full_retract INTEGER NOT NULL DEFAULT 0,
            reason TEXT NOT NULL,
            enqueued_by TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL DEFAULT 'QUEUED',
            detail TEXT NOT NULL DEFAULT '',
            claimed_at TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            executed_at TEXT NOT NULL DEFAULT '',
            FOREIGN KEY(allocation_id) REFERENCES allocations(id)
          );

          CREATE TABLE IF NOT EXISTS demo_pools (
            balc_id TEXT PRIMARY KEY,
            last_retraction_time TEXT,
            override_expiration_time TEXT
          );

          CREATE TABLE IF NOT EXISTS seat_grants (
            id TEXT PRIMARY KEY,
            allocation_id TEXT NOT NULL,
            project_number TEXT NOT NULL,
            seats INTEGER NOT NULL,
            accepted_at TEXT NOT NULL
          );
          """
      )
      self._ensure_columns(
          conn,
          "allocations",
          {
              "approval_expires_at": "TEXT NOT NULL DEFAULT ''",
              "staged_by": "TEXT NOT NULL DEFAULT ''",
              "decided_at": "TEXT NOT NULL DEFAULT ''",
              "decided_by": "TEXT NOT NULL DEFAULT ''",
          },
      )
      self._ensure_columns(
          conn,
          "retraction_queue",
          {
              "enqueued_by": "TEXT NOT NULL DEFAULT ''",
              "claimed_at": "TEXT NOT NULL DEFAULT ''",
          },
      )

  @staticmethod
  def _ensure_columns(
      conn: sqlite3.Connection, table: str, columns: Mapping[str, str]
  ) -> None:
    existing = {
        str(row["name"])
        for row in conn.execute(f"PRAGMA table_info({table})").fetchall()
    }
    for col_name, col_def in columns.items():
      if col_name not in existing:
        conn.execute(f"ALTER TABLE {table} ADD COLUMN {col_name} {col_def}")

  @staticmethod
  def _row_to_allocation(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": str(row["id"]),
        "balcName": str(row["balc_name"]),
        "balcId": str(row["balc_id"]),
        "recipientName": str(row["recipient_name"]),
        "projectNumber": str(row["project_number"]),
        "location": str(row["location"]),
        "recipientAdminEmail": str(row["recipient_admin_email"]),
        "licenseConfigName": str(row["license_config_name"]),
        "allocatedSeats": int(row["allocated_seats"]),
        "pendingSeats": int(row["pending_seats"]),
        "approvalNonce": str(row["approval_nonce"]),
        "approvalExpiresAt": str(row["approval_expires_at"]),
        "stagedBy": str(row["staged_by"]),
        "decidedAt": str(row["decided_at"]),
        "decidedBy": str(row["decided_by"]),
        "assignedSeats": int(row["assigned_seats"]),
        "active30dSeats": int(row["active_30d_seats"]),
        "lastHeartbeatAt": str(row["last_heartbeat_at"]),
        "status": str(row["status"]),
        "createdAt": str(row["created_at"]),
    }

  @staticmethod
  def _row_to_retraction(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": str(row["id"]),
        "balcName": str(row["balc_name"]),
        "allocationId": str(row["allocation_id"]),
        "seatsToRetract": int(row["seats_to_retract"]),
        "fullRetract": bool(row["full_retract"]),
        "reason": str(row["reason"]),
        "enqueuedBy": str(row["enqueued_by"]),
        "status": str(row["status"]),
        "detail": str(row["detail"]),
        "claimedAt": str(row["claimed_at"]),
        "createdAt": str(row["created_at"]),
        "executedAt": str(row["executed_at"]),
    }

  def list_allocations(self) -> list[dict[str, Any]]:
    with self._lock, self._connect() as conn:
      rows = conn.execute(
          "SELECT * FROM allocations ORDER BY created_at ASC, id ASC"
      ).fetchall()
    return [self._row_to_allocation(r) for r in rows]

  def get_allocation(self, allocation_id: str) -> dict[str, Any] | None:
    with self._lock, self._connect() as conn:
      row = conn.execute(
          "SELECT * FROM allocations WHERE id = ?", (allocation_id,)
      ).fetchone()
    return self._row_to_allocation(row) if row is not None else None

  def find_allocations_by_project(
      self, project_number: str, location: str
  ) -> list[dict[str, Any]]:
    with self._lock, self._connect() as conn:
      rows = conn.execute(
          "SELECT * FROM allocations "
          "WHERE project_number = ? AND location = ? "
          "ORDER BY created_at ASC, id ASC",
          (project_number, location),
      ).fetchall()
    return [self._row_to_allocation(r) for r in rows]

  def find_allocation_by_license_config(
      self, license_config_name: str
  ) -> dict[str, Any] | None:
    with self._lock, self._connect() as conn:
      row = conn.execute(
          "SELECT * FROM allocations WHERE license_config_name = ?",
          (license_config_name,),
      ).fetchone()
    return self._row_to_allocation(row) if row is not None else None

  def run_allocation_transaction(
      self,
      allocation_id: str,
      fn: Callable[[dict[str, Any] | None], tuple[dict[str, Any] | None, T]],
  ) -> T:
    with self._lock, self._connect() as conn:
      row = conn.execute(
          "SELECT * FROM allocations WHERE id = ?", (allocation_id,)
      ).fetchone()
      current = self._row_to_allocation(row) if row is not None else None
      updated, result = fn(current)
      if updated is not None:
        norm = _normalize_allocation(updated)
        conn.execute(
            """
            INSERT INTO allocations (
              id, balc_name, balc_id, recipient_name, project_number, location,
              recipient_admin_email, license_config_name, allocated_seats,
              pending_seats, approval_nonce, approval_expires_at, staged_by,
              decided_at, decided_by, assigned_seats, active_30d_seats,
              last_heartbeat_at, status, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              balc_name = excluded.balc_name,
              balc_id = excluded.balc_id,
              recipient_name = excluded.recipient_name,
              project_number = excluded.project_number,
              location = excluded.location,
              recipient_admin_email = excluded.recipient_admin_email,
              license_config_name = excluded.license_config_name,
              allocated_seats = excluded.allocated_seats,
              pending_seats = excluded.pending_seats,
              approval_nonce = excluded.approval_nonce,
              approval_expires_at = excluded.approval_expires_at,
              staged_by = excluded.staged_by,
              decided_at = excluded.decided_at,
              decided_by = excluded.decided_by,
              assigned_seats = excluded.assigned_seats,
              active_30d_seats = excluded.active_30d_seats,
              last_heartbeat_at = excluded.last_heartbeat_at,
              status = excluded.status
            """,
            (
                norm["id"],
                norm["balcName"],
                norm["balcId"],
                norm["recipientName"],
                norm["projectNumber"],
                norm["location"],
                norm["recipientAdminEmail"],
                norm["licenseConfigName"],
                norm["allocatedSeats"],
                norm["pendingSeats"],
                norm["approvalNonce"],
                norm["approvalExpiresAt"],
                norm["stagedBy"],
                norm["decidedAt"],
                norm["decidedBy"],
                norm["assignedSeats"],
                norm["active30dSeats"],
                norm["lastHeartbeatAt"],
                norm["status"],
                norm["createdAt"],
            ),
        )
      return result

  @staticmethod
  def _insert_retraction_conn(
      conn: sqlite3.Connection, norm: Mapping[str, Any]
  ) -> None:
    conn.execute(
        """
        INSERT INTO retraction_queue (
          id, balc_name, allocation_id, seats_to_retract, full_retract,
          reason, enqueued_by, status, detail, claimed_at, created_at,
          executed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            norm["id"],
            norm["balcName"],
            norm["allocationId"],
            norm["seatsToRetract"],
            1 if norm["fullRetract"] else 0,
            norm["reason"],
            norm["enqueuedBy"],
            norm["status"],
            norm["detail"],
            norm["claimedAt"],
            norm["createdAt"],
            norm["executedAt"],
        ),
    )

  def insert_retraction(self, record: Mapping[str, Any]) -> None:
    norm = _normalize_retraction(record)
    with self._lock, self._connect() as conn:
      self._insert_retraction_conn(conn, norm)

  def enqueue_retraction_tx(
      self,
      allocation_id: str,
      build_record: Callable[
          [dict[str, Any] | None, list[dict[str, Any]]], dict[str, Any]
      ],
  ) -> dict[str, Any]:
    with self._lock, self._connect() as conn:
      alloc_row = conn.execute(
          "SELECT * FROM allocations WHERE id = ?", (allocation_id,)
      ).fetchone()
      alloc = self._row_to_allocation(alloc_row) if alloc_row is not None else None
      pending_rows = conn.execute(
          "SELECT * FROM retraction_queue "
          "WHERE allocation_id = ? "
          "AND status IN ('QUEUED', 'QUEUED_NEXT_PST_DAY', 'IN_PROGRESS') "
          "ORDER BY created_at ASC, id ASC",
          (allocation_id,),
      ).fetchall()
      pending = [self._row_to_retraction(r) for r in pending_rows]
      record = _normalize_retraction(build_record(alloc, pending))
      self._insert_retraction_conn(conn, record)
      return record

  def list_retractions(self) -> list[dict[str, Any]]:
    with self._lock, self._connect() as conn:
      rows = conn.execute(
          "SELECT * FROM retraction_queue ORDER BY created_at ASC, id ASC"
      ).fetchall()
    return [self._row_to_retraction(r) for r in rows]

  def list_pending_retractions(
      self, balc_name: str = ""
  ) -> list[dict[str, Any]]:
    with self._lock, self._connect() as conn:
      if balc_name:
        rows = conn.execute(
            "SELECT * FROM retraction_queue "
            "WHERE status IN ('QUEUED', 'QUEUED_NEXT_PST_DAY', 'IN_PROGRESS') "
            "AND balc_name = ? ORDER BY created_at ASC, id ASC",
            (balc_name,),
        ).fetchall()
      else:
        rows = conn.execute(
            "SELECT * FROM retraction_queue "
            "WHERE status IN ('QUEUED', 'QUEUED_NEXT_PST_DAY', 'IN_PROGRESS') "
            "ORDER BY created_at ASC, id ASC"
        ).fetchall()
    return [self._row_to_retraction(r) for r in rows]

  def claim_retractions(
      self,
      queue_ids: Sequence[str],
      claimed_at: str,
      stale_before: str = "",
  ) -> list[str]:
    if not queue_ids:
      return []
    claimed: list[str] = []
    with self._lock, self._connect() as conn:
      for qid in queue_ids:
        row = conn.execute(
            "SELECT status, claimed_at FROM retraction_queue WHERE id = ?",
            (qid,),
        ).fetchone()
        if row is None:
          continue
        status = str(row["status"])
        prev_claimed = str(row["claimed_at"] or "")
        reclaimable_stale = bool(
            status == "IN_PROGRESS"
            and stale_before
            and (not prev_claimed or prev_claimed <= stale_before)
        )
        if status in _PENDING_RETRACTION_STATUSES or reclaimable_stale:
          conn.execute(
              "UPDATE retraction_queue SET status = 'IN_PROGRESS', "
              "detail = 'Processing retraction...', claimed_at = ? WHERE id = ?",
              (claimed_at, qid),
          )
          claimed.append(qid)
    return claimed

  def update_retractions(
      self,
      queue_ids: Sequence[str],
      status: str,
      detail: str,
      executed_at: str = "",
  ) -> None:
    if not queue_ids:
      return
    placeholders = ",".join("?" for _ in queue_ids)
    with self._lock, self._connect() as conn:
      conn.execute(
          f"UPDATE retraction_queue SET status = ?, detail = ?, "
          f"claimed_at = '', executed_at = ? WHERE id IN ({placeholders})",
          [status, detail, executed_at, *queue_ids],
      )

  def commit_retraction_execution(
      self,
      allocation_id: str,
      remaining_seats: int,
      new_allocation_status: str,
      queue_ids: Sequence[str],
      detail: str,
      executed_at: str,
  ) -> None:
    placeholders = ",".join("?" for _ in queue_ids)
    with self._lock, self._connect() as conn:
      conn.execute(
          "UPDATE allocations SET allocated_seats = ?, status = ? WHERE id = ?",
          (int(remaining_seats), new_allocation_status, allocation_id),
      )
      if queue_ids:
        conn.execute(
            f"UPDATE retraction_queue SET status = 'COMPLETED', detail = ?, "
            f"claimed_at = '', executed_at = ? WHERE id IN ({placeholders})",
            [detail, executed_at, *queue_ids],
        )

  def get_demo_pool_meta(self, balc_id: str) -> dict[str, Any]:
    with self._lock, self._connect() as conn:
      row = conn.execute(
          "SELECT last_retraction_time, override_expiration_time "
          "FROM demo_pools WHERE balc_id = ?",
          (balc_id,),
      ).fetchone()
    if row is None:
      return {"lastRetractionTime": None, "overrideExpirationTime": None}
    return {
        "lastRetractionTime": row["last_retraction_time"],
        "overrideExpirationTime": row["override_expiration_time"],
    }

  def set_demo_pool_meta(
      self, balc_id: str, data: Mapping[str, Any]
  ) -> None:
    with self._lock, self._connect() as conn:
      conn.execute(
          """
          INSERT INTO demo_pools (
            balc_id, last_retraction_time, override_expiration_time
          ) VALUES (?, ?, ?)
          ON CONFLICT(balc_id) DO UPDATE SET
            last_retraction_time = excluded.last_retraction_time,
            override_expiration_time = excluded.override_expiration_time
          """,
          (
              balc_id,
              data.get("lastRetractionTime"),
              data.get("overrideExpirationTime"),
          ),
      )

  def insert_seat_grant(self, record: Mapping[str, Any]) -> None:
    norm = _normalize_seat_grant(record)
    with self._lock, self._connect() as conn:
      conn.execute(
          "INSERT INTO seat_grants "
          "(id, allocation_id, project_number, seats, accepted_at) "
          "VALUES (?, ?, ?, ?, ?)",
          (
              norm["id"],
              norm["allocationId"],
              norm["projectNumber"],
              norm["seats"],
              norm["acceptedAt"],
          ),
      )

  def list_seat_grants(self, project_number: str) -> list[dict[str, Any]]:
    with self._lock, self._connect() as conn:
      rows = conn.execute(
          "SELECT * FROM seat_grants WHERE project_number = ? "
          "ORDER BY accepted_at ASC, id ASC",
          (project_number,),
      ).fetchall()
    return [
        {
            "id": str(row["id"]),
            "allocationId": str(row["allocation_id"]),
            "projectNumber": str(row["project_number"]),
            "seats": int(row["seats"]),
            "acceptedAt": str(row["accepted_at"]),
        }
        for row in rows
    ]

  def list_completed_retractions(
      self, allocation_ids: Sequence[str]
  ) -> list[dict[str, Any]]:
    """Finished seat returns for the given allocations only."""
    if not allocation_ids:
      return []
    placeholders = ",".join("?" for _ in allocation_ids)
    with self._lock, self._connect() as conn:
      rows = conn.execute(
          f"SELECT * FROM retraction_queue WHERE status = 'COMPLETED' "
          f"AND allocation_id IN ({placeholders}) "
          f"ORDER BY created_at ASC, id ASC",
          list(allocation_ids),
      ).fetchall()
    return [self._row_to_retraction(r) for r in rows]


class FirestoreRepository:
  """Named Firestore Native DB repository for production Cloud Run.

  Lazy-imports `google.cloud.firestore` on initialization (unless an injected
  `client` is supplied in tests) so the module remains importable in stdlib-only
  environments.
  """

  def __init__(
      self,
      database: str,
      project_id: str | None = None,
      client: Any | None = None,
      transactional_decorator: Any | None = None,
  ) -> None:
    if client is not None:
      self._client = client
      self._transactional = transactional_decorator
    else:
      from google.cloud import firestore  # pylint: disable=import-outside-toplevel

      self._client = firestore.Client(
          project=project_id or None, database=database
      )
      self._transactional = firestore.transactional

  def _alloc_col(self) -> Any:
    return self._client.collection(ALLOCATIONS_COLLECTION)

  def _queue_col(self) -> Any:
    return self._client.collection(RETRACTION_QUEUE_COLLECTION)

  def _demo_pools_col(self) -> Any:
    return self._client.collection(DEMO_POOLS_COLLECTION)

  def _run_tx(self, callback: Callable[[Any], T]) -> T:
    transaction = self._client.transaction()
    if self._transactional is not None:
      wrapped = self._transactional(callback)
      return wrapped(transaction)
    return callback(transaction)

  def list_allocations(self) -> list[dict[str, Any]]:
    docs = [_normalize_allocation(snap.to_dict()) for snap in self._alloc_col().stream()]
    docs.sort(key=lambda item: (item["createdAt"], item["id"]))
    return docs

  def get_allocation(self, allocation_id: str) -> dict[str, Any] | None:
    snap = self._alloc_col().document(allocation_id).get()
    if not snap.exists:
      return None
    return _normalize_allocation(snap.to_dict())

  def find_allocations_by_project(
      self, project_number: str, location: str
  ) -> list[dict[str, Any]]:
    # Filter in Python over projectNumber query to avoid requiring composite indexes.
    snaps = self._alloc_col().where("projectNumber", "==", project_number).stream()
    matches = [
        _normalize_allocation(snap.to_dict())
        for snap in snaps
        if snap.to_dict().get("location") == location
    ]
    matches.sort(key=lambda item: (item["createdAt"], item["id"]))
    return matches

  def find_allocation_by_license_config(
      self, license_config_name: str
  ) -> dict[str, Any] | None:
    snaps = (
        self._alloc_col()
        .where("licenseConfigName", "==", license_config_name)
        .stream()
    )
    for snap in snaps:
      return _normalize_allocation(snap.to_dict())
    return None

  def run_allocation_transaction(
      self,
      allocation_id: str,
      fn: Callable[[dict[str, Any] | None], tuple[dict[str, Any] | None, T]],
  ) -> T:
    doc_ref = self._alloc_col().document(allocation_id)

    def _op(transaction: Any) -> T:
      snap = doc_ref.get(transaction=transaction)
      current = _normalize_allocation(snap.to_dict()) if snap.exists else None
      updated, result = fn(current)
      if updated is not None:
        transaction.set(doc_ref, _normalize_allocation(updated))
      return result

    return self._run_tx(_op)

  def insert_retraction(self, record: Mapping[str, Any]) -> None:
    norm = _normalize_retraction(record)
    self._queue_col().document(norm["id"]).set(norm)

  def enqueue_retraction_tx(
      self,
      allocation_id: str,
      build_record: Callable[
          [dict[str, Any] | None, list[dict[str, Any]]], dict[str, Any]
      ],
  ) -> dict[str, Any]:
    alloc_ref = self._alloc_col().document(allocation_id)

    def _op(transaction: Any) -> dict[str, Any]:
      snap = alloc_ref.get(transaction=transaction)
      alloc = _normalize_allocation(snap.to_dict()) if snap.exists else None
      query = self._queue_col().where("allocationId", "==", allocation_id)
      try:
        snaps = query.stream(transaction=transaction)
      except TypeError:
        snaps = query.stream()
      pending = [
          _normalize_retraction(s.to_dict())
          for s in snaps
          if s.to_dict().get("status") in _ACTIVE_RETRACTION_STATUSES
      ]
      pending.sort(key=lambda item: (item["createdAt"], item["id"]))
      record = _normalize_retraction(build_record(alloc, pending))
      transaction.set(self._queue_col().document(record["id"]), record)
      return record

    return self._run_tx(_op)

  def list_retractions(self) -> list[dict[str, Any]]:
    docs = [_normalize_retraction(snap.to_dict()) for snap in self._queue_col().stream()]
    docs.sort(key=lambda item: (item["createdAt"], item["id"]))
    return docs

  def list_pending_retractions(
      self, balc_name: str = ""
  ) -> list[dict[str, Any]]:
    # Single-field `in` query avoids composite index requirements.
    snaps = (
        self._queue_col()
        .where("status", "in", list(_ACTIVE_RETRACTION_STATUSES))
        .stream()
    )
    docs = [_normalize_retraction(snap.to_dict()) for snap in snaps]
    if balc_name:
      docs = [d for d in docs if d["balcName"] == balc_name]
    docs.sort(key=lambda item: (item["createdAt"], item["id"]))
    return docs

  def claim_retractions(
      self,
      queue_ids: Sequence[str],
      claimed_at: str,
      stale_before: str = "",
  ) -> list[str]:
    if not queue_ids:
      return []
    refs = [(qid, self._queue_col().document(qid)) for qid in queue_ids]

    def _op(transaction: Any) -> list[str]:
      # Read all docs before writing (Firestore transaction rule).
      snaps = [(qid, ref, ref.get(transaction=transaction)) for qid, ref in refs]
      claimed: list[str] = []
      for qid, ref, snap in snaps:
        if not snap.exists:
          continue
        data = snap.to_dict()
        status = str(data.get("status", ""))
        prev_claimed = str(data.get("claimedAt", ""))
        reclaimable_stale = bool(
            status == "IN_PROGRESS"
            and stale_before
            and (not prev_claimed or prev_claimed <= stale_before)
        )
        if status in _PENDING_RETRACTION_STATUSES or reclaimable_stale:
          transaction.update(
              ref,
              {
                  "status": "IN_PROGRESS",
                  "detail": "Processing retraction...",
                  "claimedAt": claimed_at,
              },
          )
          claimed.append(qid)
      return claimed

    return self._run_tx(_op)

  def update_retractions(
      self,
      queue_ids: Sequence[str],
      status: str,
      detail: str,
      executed_at: str = "",
  ) -> None:
    if not queue_ids:
      return
    batch = self._client.batch()
    for qid in queue_ids:
      batch.update(
          self._queue_col().document(qid),
          {
              "status": status,
              "detail": detail,
              "claimedAt": "",
              "executedAt": executed_at,
          },
      )
    batch.commit()

  def commit_retraction_execution(
      self,
      allocation_id: str,
      remaining_seats: int,
      new_allocation_status: str,
      queue_ids: Sequence[str],
      detail: str,
      executed_at: str,
  ) -> None:
    alloc_ref = self._alloc_col().document(allocation_id)
    queue_refs = [self._queue_col().document(qid) for qid in queue_ids]

    def _op(transaction: Any) -> None:
      transaction.update(
          alloc_ref,
          {
              "allocatedSeats": int(remaining_seats),
              "status": new_allocation_status,
          },
      )
      for qref in queue_refs:
        transaction.update(
            qref,
            {
                "status": "COMPLETED",
                "detail": detail,
                "claimedAt": "",
                "executedAt": executed_at,
            },
        )

    self._run_tx(_op)

  def get_demo_pool_meta(self, balc_id: str) -> dict[str, Any]:
    snap = self._demo_pools_col().document(balc_id).get()
    if not snap.exists:
      return {"lastRetractionTime": None, "overrideExpirationTime": None}
    raw = snap.to_dict()
    return {
        "lastRetractionTime": raw.get("lastRetractionTime"),
        "overrideExpirationTime": raw.get("overrideExpirationTime"),
    }

  def set_demo_pool_meta(
      self, balc_id: str, data: Mapping[str, Any]
  ) -> None:
    self._demo_pools_col().document(balc_id).set({
        "lastRetractionTime": data.get("lastRetractionTime"),
        "overrideExpirationTime": data.get("overrideExpirationTime"),
    })

  def insert_seat_grant(self, record: Mapping[str, Any]) -> None:
    norm = _normalize_seat_grant(record)
    self._client.collection(SEAT_GRANTS_COLLECTION).document(norm["id"]).set(norm)

  def list_seat_grants(self, project_number: str) -> list[dict[str, Any]]:
    snaps = (
        self._client.collection(SEAT_GRANTS_COLLECTION)
        .where("projectNumber", "==", project_number)
        .stream()
    )
    docs = [_normalize_seat_grant(snap.to_dict()) for snap in snaps]
    docs.sort(key=lambda item: (item["acceptedAt"], item["id"]))
    return docs

  def list_completed_retractions(
      self, allocation_ids: Sequence[str]
  ) -> list[dict[str, Any]]:
    """Finished seat returns for the given allocations only."""
    docs: list[dict[str, Any]] = []
    for allocation_id in allocation_ids:
      # One single-field query per allocation: no composite index needed.
      snaps = self._queue_col().where("allocationId", "==", allocation_id).stream()
      docs.extend(
          _normalize_retraction(snap.to_dict())
          for snap in snaps
          if snap.to_dict().get("status") == "COMPLETED"
      )
    docs.sort(key=lambda item: (item["createdAt"], item["id"]))
    return docs
