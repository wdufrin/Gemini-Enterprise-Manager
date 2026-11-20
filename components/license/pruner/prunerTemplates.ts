/**
 * Copyright 2024 Google LLC
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

export const generateMainPy = (
  pruneDays: number,
  location: string,
  userStoreId: string,
): string => `
import os
import time
import logging
from datetime import datetime, timezone, timedelta
from flask import Flask, jsonify
import google.auth
from google.auth.transport.requests import AuthorizedSession

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)
logger.info("Container starting...")

app = Flask(__name__)

# Configuration defaults
PROJECT_ID = os.environ.get("GOOGLE_CLOUD_PROJECT")
LOCATION = os.environ.get("LOCATION", "${location}")
USER_STORE_ID = os.environ.get("USER_STORE_ID", "${userStoreId}")
PRUNE_DAYS = int(os.environ.get("PRUNE_DAYS", ${pruneDays}))


def parse_iso_utc(timestamp_str):
    """Parse an ISO-8601 timestamp into a timezone-aware UTC datetime without corrupting non-UTC offsets."""
    parsed = datetime.fromisoformat(timestamp_str.replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        return parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def list_all_licenses(session, base_url, parent):
    """Helper to fetch all licenses with pagination"""
    all_licenses = []
    next_page_token = None

    while True:
        list_url = f"{base_url}/{parent}/userLicenses?pageSize=1000"
        if next_page_token:
            list_url += f"&pageToken={next_page_token}"

        resp = session.get(list_url)

        if resp.status_code != 200:
            raise RuntimeError(f"Failed to list licenses (HTTP {resp.status_code}): {resp.text}")

        data = resp.json()
        licenses_page = data.get("userLicenses", [])
        all_licenses.extend(licenses_page)

        next_page_token = data.get("nextPageToken")
        if not next_page_token:
            break
    return all_licenses


def poll_operation(session, base_url, op_name, poll_interval=2, timeout_seconds=300):
    """Poll a Discovery Engine long-running operation until done == True."""
    op_url = f"{base_url}/{op_name.lstrip('/')}"
    deadline = time.monotonic() + timeout_seconds

    while True:
        op_resp = session.get(op_url)
        if op_resp.status_code != 200:
            raise RuntimeError(
                f"Failed to poll operation {op_name} (HTTP {op_resp.status_code}): {op_resp.text}"
            )
        op_data = op_resp.json()
        if op_data.get("done") is True:
            return op_data
        if time.monotonic() >= deadline:
            raise TimeoutError(
                f"Timed out waiting for operation {op_name} after {timeout_seconds}s"
            )
        time.sleep(poll_interval)


@app.route("/", methods=["POST"])
def prune_licenses():
    logger.info(
        "Starting prune job. Project: %s, Location: %s, Store: %s, Days: %s",
        PROJECT_ID,
        LOCATION,
        USER_STORE_ID,
        PRUNE_DAYS,
    )

    if not PROJECT_ID:
        logger.error("GOOGLE_CLOUD_PROJECT environment variable is missing.")
        return jsonify({"status": "error", "message": "GOOGLE_CLOUD_PROJECT environment variable is missing."}), 500

    try:
        # 1. Setup Authenticated Session
        scopes = ['https://www.googleapis.com/auth/cloud-platform']
        credentials, project = google.auth.default(scopes=scopes)
        authed_session = AuthorizedSession(credentials)
        authed_session.headers.update({"X-Goog-User-Project": str(PROJECT_ID)})

        # Base URLs - Using regional Discovery Engine v1 endpoint when LOCATION != "global"
        normalized_loc = (LOCATION or "global").strip().lower()
        v1_base = (
            "https://discoveryengine.googleapis.com/v1"
            if normalized_loc == "global"
            else f"https://{normalized_loc}-discoveryengine.googleapis.com/v1"
        )
        parent = f"projects/{PROJECT_ID}/locations/{normalized_loc}/userStores/{USER_STORE_ID}"

        logger.info("Listing licenses from: %s/%s/userLicenses", v1_base, parent)

        # 2. Fetch all current licenses
        all_licenses = list_all_licenses(authed_session, v1_base, parent)
        logger.info("Successfully retrieved %d total licenses.", len(all_licenses))

        # 3. Identify Inactive ASSIGNED Licenses
        cutoff_date = datetime.now(timezone.utc) - timedelta(days=PRUNE_DAYS)
        logger.info("Cutoff Date for Inactivity (Prune if lastLogin < this): %s", cutoff_date.isoformat())

        licenses_to_revoke = []
        for lic in all_licenses:
            user_principal = lic.get("userPrincipal")
            resource_name = lic.get("name")
            assignment_state = lic.get("licenseAssignmentState")
            last_login = lic.get("lastLoginTime")

            if assignment_state != "ASSIGNED":
                logger.info("Skipping: %s (State: %s)", user_principal, assignment_state or "UNKNOWN")
                continue

            should_prune = False
            if last_login:
                try:
                    login_dt = parse_iso_utc(last_login)
                    if login_dt < cutoff_date:
                        logger.info("Marking for revoke: %s (Last login: %s)", user_principal, last_login)
                        should_prune = True
                    else:
                        logger.info("Keeping: %s (Last login: %s)", user_principal, last_login)
                except ValueError:
                    logger.warning("Could not parse date for %s (%s). Keeping.", user_principal, last_login)
            else:
                logger.info("Keeping: %s (No last login time)", user_principal)

            if should_prune:
                licenses_to_revoke.append({
                    "userPrincipal": user_principal,
                    "name": resource_name
                })

        if not licenses_to_revoke:
            logger.info("No inactive assigned licenses found.")
            return jsonify({
                "status": "success",
                "message": "No inactive licenses found.",
                "revoked_count": 0
            }), 200

        logger.info("Found %d inactive assigned licenses to revoke.", len(licenses_to_revoke))

        # 4. Perform Chunked Batch Update (batches of 100 per :batchUpdateUserLicenses API limit)
        batch_url = f"{v1_base}/{parent}:batchUpdateUserLicenses"
        inactive_principals = [item["userPrincipal"] for item in licenses_to_revoke if item.get("userPrincipal")]
        CHUNK_SIZE = 100
        operations = []

        for idx in range(0, len(inactive_principals), CHUNK_SIZE):
            chunk = inactive_principals[idx : idx + CHUNK_SIZE]
            payload = {
                "inlineSource": {
                    "userLicenses": [{"userPrincipal": p} for p in chunk],
                    "updateMask": {
                        "paths": ["userPrincipal", "licenseConfig"]
                    }
                },
                "deleteUnassignedUserLicenses": False
            }

            chunk_num = idx // CHUNK_SIZE + 1
            logger.info("Sending batch update chunk %d (%d users) to %s...", chunk_num, len(chunk), batch_url)
            resp = authed_session.post(batch_url, json=payload)

            if resp.status_code != 200:
                logger.error("Batch update chunk %d failed: HTTP %d - %s", chunk_num, resp.status_code, resp.text)
                return jsonify({
                    "status": "error",
                    "message": f"Batch update failed on chunk {chunk_num} with status {resp.status_code}",
                    "processed_before_failure": idx,
                }), 500

            op_payload = resp.json()
            op_name = op_payload.get("name")
            if op_name:
                operations.append(op_name)
                if op_payload.get("done") is not True:
                    op_payload = poll_operation(authed_session, v1_base, op_name)

            if op_payload.get("error"):
                logger.error("Batch update operation %s failed on chunk %d: %s", op_name, chunk_num, op_payload.get("error"))
                return jsonify({
                    "status": "error",
                    "message": f"Batch update operation failed on chunk {chunk_num}",
                    "operation": op_name,
                    "processed_before_failure": idx,
                }), 500

            logger.info("Batch update chunk %d completed successfully (operation: %s).", chunk_num, op_name)

        return jsonify({
            "status": "success",
            "message": f"Revoked licenses for {len(inactive_principals)} inactive users across {len(operations) or 1} batch chunk(s).",
            "count": len(inactive_principals),
            "operations": operations,
            "operation": operations[0] if operations else None
        }), 200

    except Exception:
        logger.exception("FATAL ERROR during license pruning")
        return jsonify({
            "status": "error",
            "message": "Internal server error while pruning licenses. Check Cloud Run logs for details."
        }), 500

if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.environ.get("PORT", 8080)))
`;

export const generateDeploySh = (
  projectId: string,
  location: string,
  userStoreId: string,
  days: number,
  region: string,
  customSaEmail?: string,
  skipProjectIam: boolean = false,
): string => {
  let saSetupBlock = '';
  if (customSaEmail) {
    saSetupBlock = `
# Using manually configured Service Account
SA_EMAIL="${customSaEmail}"
echo "Using provided Service Account: $SA_EMAIL"
`;
  } else {
    saSetupBlock = `
# 1. Setup Service Account
echo "Checking if Service Account \${SA_NAME} exists..."
FOUND_SA_EMAIL=$(gcloud iam service-accounts list --project "$PROJECT_ID" --filter="email:\${SA_NAME}@" --format="value(email)" | head -n 1)

if [ -n "$FOUND_SA_EMAIL" ]; then
  echo "✅ Service Account found: $FOUND_SA_EMAIL. Skipping creation."
  SA_EMAIL=$FOUND_SA_EMAIL
else
  echo "Creating Service Account \${SA_NAME}..."
  gcloud iam service-accounts create $SA_NAME --project $PROJECT_ID --display-name "License Pruner Service Account"
  
  echo "Waiting 30s for Service Account propagation..."
  sleep 30
  
  SA_EMAIL=$(gcloud iam service-accounts list --project "$PROJECT_ID" --filter="email:\${SA_NAME}@" --format="value(email)" | head -n 1)
fi

if [ -z "$SA_EMAIL" ]; then
  echo "⚠️  Could not dynamically resolve SA email. Constructing it manually..."
  SA_EMAIL="\${SA_NAME}@\${PROJECT_ID}.iam.gserviceaccount.com"
fi
echo "Using Service Account Email: $SA_EMAIL"
`;
  }

  let iamBlock = '';
  if (skipProjectIam && customSaEmail) {
    iamBlock = `
echo "Skipping project-level IAM bindings (verified in UI)..."
`;
  } else {
    iamBlock = `
# 3. Grant Permissions
echo "Granting IAM permissions..."

gcloud projects add-iam-policy-binding $PROJECT_ID \\
    --member="serviceAccount:$SA_EMAIL" \\
    --role="roles/discoveryengine.editor" --condition=None

gcloud projects add-iam-policy-binding $PROJECT_ID \\
    --member="serviceAccount:$SA_EMAIL" \\
    --role="roles/logging.logWriter" --condition=None

gcloud projects add-iam-policy-binding $PROJECT_ID \\
    --member="serviceAccount:$SA_EMAIL" \\
    --role="roles/serviceusage.serviceUsageConsumer" --condition=None

echo "Waiting 30s for IAM policy propagation..."
sleep 30
`;
  }

  return `#!/bin/bash
set -e

# Configuration
PROJECT_ID="${projectId}"
REGION="${region}" # Cloud Run Region
SA_NAME="license-pruner-sa"

# App Config
APP_LOCATION="${location}" # Discovery Engine Location
USER_STORE_ID="${userStoreId}"
PRUNE_DAYS="${days}"

# Namespaced Resources
SERVICE_NAME="prune-licenses-\${APP_LOCATION}"
JOB_NAME="prune-licenses-\${APP_LOCATION}-daily"

if [[ "$PROJECT_ID" =~ ^[0-9]+$ ]]; then
  echo "⚠️  WARNING: PROJECT_ID '$PROJECT_ID' appears to be a Project Number."
  echo "   'gcloud run deploy' requires the Project ID string (e.g., 'my-project-id')."
  echo "   The script will proceed, but it may fail."
  echo ""
fi

${saSetupBlock}

${iamBlock}

# 4. Deploy Cloud Run Service
echo "Deploying Cloud Run Service: $SERVICE_NAME..."
gcloud run deploy $SERVICE_NAME \\
    --source . \\
    --project $PROJECT_ID \\
    --region $REGION \\
    --service-account $SA_EMAIL \\
    --no-allow-unauthenticated \\
    --set-env-vars="GOOGLE_CLOUD_PROJECT=$PROJECT_ID,LOCATION=$APP_LOCATION,USER_STORE_ID=$USER_STORE_ID,PRUNE_DAYS=$PRUNE_DAYS"

# 5. Grant Invoker Permission
echo "Granting Invoker permission to Service Account..."
gcloud run services add-iam-policy-binding $SERVICE_NAME \\
    --member="serviceAccount:$SA_EMAIL" \\
    --role="roles/run.invoker" \\
    --region $REGION \\
    --project $PROJECT_ID

# 6. Create Cloud Scheduler Job
SERVICE_URL=$(gcloud run services describe $SERVICE_NAME --project $PROJECT_ID --region $REGION --format='value(status.url)')

echo "Creating/Updating Cloud Scheduler Job: $JOB_NAME targeting $SERVICE_URL..."

if gcloud scheduler jobs describe $JOB_NAME --location $REGION --project $PROJECT_ID > /dev/null 2>&1; then
    gcloud scheduler jobs update http $JOB_NAME \\
        --location $REGION \\
        --project $PROJECT_ID \\
        --schedule="0 3 * * *" \\
        --uri="$SERVICE_URL" \\
        --http-method=POST \\
        --oidc-service-account-email=$SA_EMAIL \\
        --attempt-deadline=600s
else
    gcloud scheduler jobs create http $JOB_NAME \\
        --location $REGION \\
        --project $PROJECT_ID \\
        --schedule="0 3 * * *" \\
        --uri="$SERVICE_URL" \\
        --http-method=POST \\
        --oidc-service-account-email=$SA_EMAIL \\
        --attempt-deadline=600s
fi

echo "✅ Deployment Complete!"
echo "You can manually trigger the job via:"
echo "gcloud scheduler jobs run $JOB_NAME --location $REGION --project $PROJECT_ID"
`;
};

export const requirementsTxt = `Flask>=3.1.0
gunicorn>=23.0.0
google-auth>=2.22.0
requests>=2.31.0`;

export const dockerfile = `FROM python:3.12-slim
ENV PYTHONUNBUFFERED True
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY . .
CMD ["gunicorn", "--bind", "0.0.0.0:8080", "--workers", "1", "--threads", "8", "--timeout", "0", "main:app"]`;
