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

import { Config } from '../../../types';

export const generatePythonScript = (
  config: Config,
  datasetId: string,
  baseTableId: string,
): string => `import functions_framework
import json
import traceback
import urllib.request
import urllib.error
from datetime import datetime, timezone
import google.auth
import google.auth.transport.requests

@functions_framework.http
def auto_backup_metrics(request):
    try:
        credentials, project = google.auth.default(
            scopes=["https://www.googleapis.com/auth/cloud-platform"]
        )
        auth_req = google.auth.transport.requests.Request()
        credentials.refresh(auth_req)
        
        PROJECT_ID = ${JSON.stringify(config.projectId || '')}
        LOCATION = ${JSON.stringify(config.appLocation || 'global')}
        COLLECTION_ID = ${JSON.stringify(config.collectionId || 'default_collection')}
        APP_ID = ${JSON.stringify(config.appId || '')}
        DATASET_ID = ${JSON.stringify(datasetId || 'YOUR_DATASET_ID')}
        BASE_TABLE_ID = ${JSON.stringify(baseTableId || 'metrics_backup')}
        
        current_date = datetime.now(timezone.utc)
        table_id = f"{BASE_TABLE_ID}_{current_date.strftime('%Y_%m')}"
        
        base_url = f"https://{LOCATION}-discoveryengine.googleapis.com" if LOCATION != "global" else "https://discoveryengine.googleapis.com"
        url = f"{base_url}/v1alpha/projects/{PROJECT_ID}/locations/{LOCATION}/collections/{COLLECTION_ID}/engines/{APP_ID}/analytics:exportMetrics"
        
        payload = {
            "outputConfig": {
                "bigqueryDestination": {
                    "datasetId": DATASET_ID,
                    "tableId": table_id
                }
            }
        }
        
        req = urllib.request.Request(
            url, 
            data=json.dumps(payload).encode('utf-8'),
            headers={
                "Authorization": f"Bearer {credentials.token}",
                "Content-Type": "application/json"
            },
            method="POST"
        )
        
        with urllib.request.urlopen(req, timeout=30) as response:
            result = json.loads(response.read().decode())
            return (f"Export initiated to {DATASET_ID}.{table_id}. Operation: {result.get('name')}", 200)

    except urllib.error.HTTPError as e:
        error_msg = e.read().decode()
        return (f"HTTPError: {e.code} {e.reason}: {error_msg}", 500)
    except Exception as e:
        return (f"Exception: {str(e)}\\n{traceback.format_exc()}", 500)
`;

export const generateRequirementsTxt = (): string => `functions-framework==3.*
google-auth==2.*`;

export const generateDeploySh = (backupDay: number): string => `#!/bin/bash
set -e
echo "Deploying Auto-Backup Cloud Function to \${REGION}..."
gcloud functions deploy auto-backup-metrics \\
  --runtime python312 \\
  --trigger-http \\
  --entry-point auto_backup_metrics \\
  --region \${REGION} \\
  --project \${PROJECT_ID} \\
  --source .

COMPUTE_SA="\${PROJECT_NUMBER}-compute@developer.gserviceaccount.com"
echo "Granting invoker role to Compute Engine default Service Account: \${COMPUTE_SA}"

# The function lands on Cloud Functions (Gen1) or Cloud Run (Gen2) depending on
# the project's gcloud defaults, and only the matching command works -- so one
# of these two failing is expected and harmless. BOTH failing is not: Cloud
# Scheduler would be unable to invoke the function, and the scheduled backup
# would silently never run until someone needed a restore.
INVOKER_GRANTED=0

if gcloud functions add-iam-policy-binding auto-backup-metrics \\
  --region \${REGION} \\
  --project \${PROJECT_ID} \\
  --member="serviceAccount:\${COMPUTE_SA}" \\
  --role="roles/cloudfunctions.invoker" >/dev/null 2>&1; then
  echo "  Granted roles/cloudfunctions.invoker (1st gen function)."
  INVOKER_GRANTED=1
fi

if gcloud run services add-iam-policy-binding auto-backup-metrics \\
  --region \${REGION} \\
  --project \${PROJECT_ID} \\
  --member="serviceAccount:\${COMPUTE_SA}" \\
  --role="roles/run.invoker" >/dev/null 2>&1; then
  echo "  Granted roles/run.invoker (2nd gen function)."
  INVOKER_GRANTED=1
fi

if [ "\${INVOKER_GRANTED}" -eq 0 ]; then
  echo "ERROR: Could not grant an invoker role to \${COMPUTE_SA} through either the" >&2
  echo "Cloud Functions or the Cloud Run API. Cloud Scheduler will NOT be able to" >&2
  echo "trigger auto-backup-metrics, which means scheduled backups would never run." >&2
  echo "Re-run this command without the output redirect to see the underlying error:" >&2
  echo "  gcloud run services add-iam-policy-binding auto-backup-metrics --region \${REGION} --project \${PROJECT_ID} --member=\\"serviceAccount:\${COMPUTE_SA}\\" --role=\\"roles/run.invoker\\"" >&2
  exit 1
fi

echo "Creating Cloud Scheduler Job..."
if gcloud scheduler jobs describe trigger-auto-backup --location \${REGION} --project \${PROJECT_ID} > /dev/null 2>&1; then
  echo "Job exists. Updating..."
  gcloud scheduler jobs update http trigger-auto-backup \\
    --location \${REGION} \\
    --project \${PROJECT_ID} \\
    --schedule="0 0 ${backupDay} * *" \\
    --uri="https://\${REGION}-\${PROJECT_ID}.cloudfunctions.net/auto-backup-metrics" \\
    --http-method=POST \\
    --oidc-service-account-email=\${COMPUTE_SA}
else
  gcloud scheduler jobs create http trigger-auto-backup \\
    --location \${REGION} \\
    --project \${PROJECT_ID} \\
    --schedule="0 0 ${backupDay} * *" \\
    --uri="https://\${REGION}-\${PROJECT_ID}.cloudfunctions.net/auto-backup-metrics" \\
    --http-method=POST \\
    --oidc-service-account-email=\${COMPUTE_SA}
fi
echo "Done."
`;

export const generateCloudbuildYaml = (
  cfLocation: string,
  projectId: string,
  backupDay: number,
  serviceAccountEmail?: string,
): string => {
  const oidcServiceAccount =
    serviceAccountEmail || '${PROJECT_NUMBER}-compute@developer.gserviceaccount.com';
  return `steps:
  - name: 'gcr.io/google.com/cloudsdktool/cloud-sdk'
    args:
      - gcloud
      - functions
      - deploy
      - auto-backup-metrics
      - --runtime=python312
      - --trigger-http
      - --entry-point=auto_backup_metrics
      - --region=${cfLocation}
      - --project=${projectId}
  - name: 'gcr.io/google.com/cloudsdktool/cloud-sdk'
    entrypoint: bash
    args:
      - -c
      - |
        set -e
        INVOKER_GRANTED=0
        if gcloud functions add-iam-policy-binding auto-backup-metrics \\
          --region=${cfLocation} \\
          --project=${projectId} \\
          --member="serviceAccount:${oidcServiceAccount}" \\
          --role="roles/cloudfunctions.invoker"; then
          INVOKER_GRANTED=1
        fi
        if gcloud run services add-iam-policy-binding auto-backup-metrics \\
          --region=${cfLocation} \\
          --project=${projectId} \\
          --member="serviceAccount:${oidcServiceAccount}" \\
          --role="roles/run.invoker"; then
          INVOKER_GRANTED=1
        fi
        if [ "$\${INVOKER_GRANTED}" -eq 0 ]; then
          echo "ERROR: Could not grant roles/cloudfunctions.invoker or roles/run.invoker to ${oidcServiceAccount}" >&2
          exit 1
        fi
  - name: 'gcr.io/google.com/cloudsdktool/cloud-sdk'
    args:
      - gcloud
      - scheduler
      - jobs
      - create
      - http
      - trigger-auto-backup
      - --schedule=0 0 ${backupDay} * *
      - --uri=https://${cfLocation}-${projectId}.cloudfunctions.net/auto-backup-metrics
      - --http-method=POST
      - --oidc-service-account-email=${oidcServiceAccount}
      - --location=${cfLocation}
      - --project=${projectId}
options:
  logging: CLOUD_LOGGING_ONLY`;
};

export const generateDeployCommand = (
  deployMethod: 'gcloud' | 'cloud-build',
  cfLocation: string,
  projectId: string,
  backupDay: number,
  projectNumber?: string,
): string => {
  if (deployMethod === 'cloud-build') {
    return `gcloud builds submit . --config cloudbuild.yaml --project ${projectId}`;
  }

  const trimmedProjectNumber = projectNumber?.trim();
  const saSetupBlock = trimmedProjectNumber
    ? `COMPUTE_SA="${trimmedProjectNumber}-compute@developer.gserviceaccount.com"`
    : `PROJECT_NUMBER="$(gcloud projects describe ${projectId} --format='value(projectNumber)')"
COMPUTE_SA="\${PROJECT_NUMBER}-compute@developer.gserviceaccount.com"`;

  return `${saSetupBlock}

gcloud functions deploy auto-backup-metrics \\
  --runtime python312 \\
  --trigger-http \\
  --entry-point auto_backup_metrics \\
  --region ${cfLocation} \\
  --project ${projectId}

INVOKER_GRANTED=0
if gcloud functions add-iam-policy-binding auto-backup-metrics \\
  --region ${cfLocation} \\
  --project ${projectId} \\
  --member="serviceAccount:\${COMPUTE_SA}" \\
  --role="roles/cloudfunctions.invoker"; then
  INVOKER_GRANTED=1
fi
if gcloud run services add-iam-policy-binding auto-backup-metrics \\
  --region ${cfLocation} \\
  --project ${projectId} \\
  --member="serviceAccount:\${COMPUTE_SA}" \\
  --role="roles/run.invoker"; then
  INVOKER_GRANTED=1
fi
if [ "\${INVOKER_GRANTED}" -eq 0 ]; then
  echo "ERROR: Could not grant roles/cloudfunctions.invoker or roles/run.invoker to \${COMPUTE_SA}" >&2
  exit 1
fi

gcloud scheduler jobs create http trigger-auto-backup \\
  --schedule "0 0 ${backupDay} * *" \\
  --uri "https://${cfLocation}-${projectId}.cloudfunctions.net/auto-backup-metrics" \\
  --http-method POST \\
  --oidc-service-account-email "\${COMPUTE_SA}" \\
  --location ${cfLocation} \\
  --project ${projectId}`;
};

export const generateGrantPermissionsCommand = (
  projectId: string,
  projectNumber: string,
): string => {
  const cloudBuildSa = `${projectNumber}@cloudbuild.gserviceaccount.com`;
  return `# Scoped least-privilege roles for Cloud Build auto-backup deployment (avoids project-wide projectIamAdmin):
# - roles/cloudfunctions.admin: deploy Cloud Functions (Gen1/Gen2) and bind function-level invoker IAM
# - roles/run.admin: deploy Gen2 Cloud Run service and bind service-level roles/run.invoker IAM
# - roles/cloudscheduler.admin: create/update the monthly Cloud Scheduler HTTP trigger
# - roles/iam.serviceAccountUser: attach the runtime & OIDC invoker service account
gcloud projects add-iam-policy-binding ${projectId} \\
  --member="serviceAccount:${cloudBuildSa}" \\
  --role="roles/cloudfunctions.admin"

gcloud projects add-iam-policy-binding ${projectId} \\
  --member="serviceAccount:${cloudBuildSa}" \\
  --role="roles/run.admin"

gcloud projects add-iam-policy-binding ${projectId} \\
  --member="serviceAccount:${cloudBuildSa}" \\
  --role="roles/cloudscheduler.admin"

gcloud projects add-iam-policy-binding ${projectId} \\
  --member="serviceAccount:${cloudBuildSa}" \\
  --role="roles/iam.serviceAccountUser"`;
};
