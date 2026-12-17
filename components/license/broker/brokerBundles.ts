/**
 * Copyright 2026 Google LLC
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

import JSZip from 'jszip';
import {
  assertValidBucketPath,
  assertValidGcpResourceName,
  assertValidOpaqueId,
  assertValidProjectIdentifier,
} from '../../../services/shellSafety';
import { validateBrokerUrl } from '../../../services/api/licenseBroker';

// Direct Vite ?raw imports keep broker/ as the single source of truth (zero template drift).
import buyerMainTf from '../../../broker/terraform/buyer_broker/main.tf?raw';
import buyerVariablesTf from '../../../broker/terraform/buyer_broker/variables.tf?raw';
import buyerOutputsTf from '../../../broker/terraform/buyer_broker/outputs.tf?raw';
import buyerReadmeMd from '../../../broker/terraform/buyer_broker/README.md?raw';

import targetMainTf from '../../../broker/terraform/target_project/main.tf?raw';
import targetVariablesTf from '../../../broker/terraform/target_project/variables.tf?raw';
import targetOutputsTf from '../../../broker/terraform/target_project/outputs.tf?raw';
import targetReadmeMd from '../../../broker/terraform/target_project/README.md?raw';

import brokerAuthPy from '../../../broker/auth.py?raw';
import brokerServerPy from '../../../broker/broker_server.py?raw';
import brokerDemoModePy from '../../../broker/demo_mode.py?raw';
import brokerDiscoveryClientPy from '../../../broker/discovery_engine_client.py?raw';
import brokerReaperPy from '../../../broker/reaper.py?raw';
import brokerStoragePy from '../../../broker/storage.py?raw';
import brokerApproveHtml from '../../../broker/static/approve.html?raw';
import brokerSeatsHtml from '../../../broker/static/seats.html?raw';
import brokerRequirementsTxt from '../../../broker/requirements.txt?raw';
import brokerDockerfile from '../../../broker/Dockerfile?raw';

export const BROKER_CLOUD_BUILD_REQUIRED_ROLES = [
  'roles/run.admin',
  'roles/artifactregistry.writer',
  'roles/iam.serviceAccountUser',
] as const;

const BILLING_ACCOUNT_PATTERN = /^[A-Za-z0-9]{6}-[A-Za-z0-9]{6}-[A-Za-z0-9]{6}$/;
const NUMERIC_ID_PATTERN = /^\d{1,20}$/;
const TEXT_PROJECT_ID_PATTERN = /^[a-z][-a-z0-9]{4,28}[a-z0-9]$/;
const CONTAINER_IMAGE_PATTERN = /^[a-z0-9][a-z0-9._/:@-]{2,255}$/i;
const LICENSE_CONFIG_NAME_PATTERN =
  /^projects\/[a-z0-9-]+\/locations\/(global|us|eu)\/licenseConfigs\/[A-Za-z0-9_-]+$/;
const HMAC_SECRET_PATTERN = /^[A-Za-z0-9_-]{8,128}$/;
const VALID_GE_LOCATIONS = new Set(['global', 'us', 'eu']);

function hclString(value: string): string {
  const clean = value.replace(/[\r\n]/g, '').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  return `"${clean}"`;
}

function assertValidBillingAccountId(value: string, fieldName: string): string {
  const trimmed = value.trim();
  if (!BILLING_ACCOUNT_PATTERN.test(trimmed)) {
    throw new Error(
      `${fieldName} must match Billing Account ID format (e.g. 012345-6789AB-CDEF01).`,
    );
  }
  return trimmed;
}

function assertValidContainerImage(value: string, fieldName: string): string {
  const trimmed = value.trim();
  if (!CONTAINER_IMAGE_PATTERN.test(trimmed) || trimmed.includes('..')) {
    throw new Error(
      `${fieldName} must be a valid container image address with no spaces or special characters.`,
    );
  }
  return trimmed;
}

function assertValidOriginList(rawOrigins: string): string[] {
  const entries = rawOrigins
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  if (entries.length === 0) {
    throw new Error('At least one HTTPS web address is required in Allowed GEM Origins.');
  }
  return entries.map((entry) => {
    const { normalizedUrl } = validateBrokerUrl(entry);
    return new URL(normalizedUrl).origin;
  });
}

export interface BuyerBrokerBundleInput {
  hostProjectId: string;
  billingAccountId: string;
  region: string;
  serviceName: string;
  firestoreDatabaseId: string;
  firestoreLocation: string;
  allowedOrigins: string;
  brokerContainerImage: string;
  demoMode: boolean;
  /** Web OAuth client ID for client Google sign-in on the accept page. Empty until created in Cloud Console. */
  recipientOauthClientId?: string;
  /** Require clients to sign in with Google to accept. Defaults to true. */
  requireRecipientSignin?: boolean;
}

export interface ValidatedBuyerBrokerBundleInput {
  hostProjectId: string;
  billingAccountId: string;
  region: string;
  serviceName: string;
  firestoreDatabaseId: string;
  firestoreLocation: string;
  allowedOrigins: string[];
  brokerContainerImage: string;
  demoMode: boolean;
  recipientOauthClientId: string;
  requireRecipientSignin: boolean;
}

const OAUTH_CLIENT_ID_PATTERN = /^[A-Za-z0-9_-]+\.apps\.googleusercontent\.com$/;

function assertValidOptionalOauthClientId(value: string | undefined): string {
  const trimmed = (value ?? '').trim();
  if (!trimmed) return '';
  if (trimmed.length > 200 || !OAUTH_CLIENT_ID_PATTERN.test(trimmed)) {
    throw new Error(
      'Client Sign-In OAuth Client ID must look like 1234567890-abc.apps.googleusercontent.com.',
    );
  }
  return trimmed;
}

export function validateBuyerBrokerInput(
  input: BuyerBrokerBundleInput,
): ValidatedBuyerBrokerBundleInput {
  const hostProjectId = assertValidProjectIdentifier(input.hostProjectId, 'Host Project ID');
  const billingAccountId = assertValidBillingAccountId(
    input.billingAccountId,
    'Your Billing Account',
  );
  const region = assertValidGcpResourceName(input.region, 'Region');
  const serviceName = assertValidGcpResourceName(input.serviceName, 'Service Name');
  const firestoreDatabaseId = assertValidGcpResourceName(
    input.firestoreDatabaseId,
    'Firestore DB',
  );
  const firestoreLocation = assertValidGcpResourceName(
    input.firestoreLocation,
    'Firestore Location',
  );
  const allowedOrigins = assertValidOriginList(input.allowedOrigins);
  const brokerContainerImage = assertValidContainerImage(
    input.brokerContainerImage,
    'Container Image URI',
  );

  return {
    hostProjectId,
    billingAccountId,
    region,
    serviceName,
    firestoreDatabaseId,
    firestoreLocation,
    allowedOrigins,
    brokerContainerImage,
    demoMode: Boolean(input.demoMode),
    recipientOauthClientId: assertValidOptionalOauthClientId(input.recipientOauthClientId),
    requireRecipientSignin: input.requireRecipientSignin !== false,
  };
}

export function buildBuyerBrokerTfvars(input: BuyerBrokerBundleInput): string {
  const valid = validateBuyerBrokerInput(input);
  const originsHcl = valid.allowedOrigins.map((o) => hclString(o)).join(', ');

  return [
    '# Generated by Gemini Enterprise Manager (License Broker tab)',
    `host_project_id        = ${hclString(valid.hostProjectId)}`,
    `billing_account_id     = ${hclString(valid.billingAccountId)}`,
    `region                 = ${hclString(valid.region)}`,
    `service_name           = ${hclString(valid.serviceName)}`,
    `firestore_database_id  = ${hclString(valid.firestoreDatabaseId)}`,
    `firestore_location     = ${hclString(valid.firestoreLocation)}`,
    `broker_container_image = ${hclString(valid.brokerContainerImage)}`,
    `allowed_origins        = [${originsHcl}]`,
    `demo_mode              = ${valid.demoMode ? 'true' : 'false'}`,
    '',
    '# Client Google sign-in on /approve and standalone /seats.',
    '# While sign-in is required and recipient_oauth_client_id is empty, nobody can',
    '# accept or decline an offer. Create the OAuth client ID in Cloud Console after',
    '# the first deploy (it needs the Broker URL), fill it in here, and apply again.',
    `require_recipient_signin  = ${valid.requireRecipientSignin ? 'true' : 'false'}`,
    `recipient_oauth_client_id = ${hclString(valid.recipientOauthClientId)}`,
    '',
  ].join('\n');
}

function addBrokerFilesToZip(zip: JSZip, prefix = ''): void {
  const p = prefix ? `${prefix.replace(/\/+$/, '')}/` : '';
  zip.file(`${p}Dockerfile`, brokerDockerfile);
  zip.file(`${p}requirements.txt`, brokerRequirementsTxt);
  zip.file(`${p}auth.py`, brokerAuthPy);
  zip.file(`${p}broker_server.py`, brokerServerPy);
  zip.file(`${p}demo_mode.py`, brokerDemoModePy);
  zip.file(`${p}discovery_engine_client.py`, brokerDiscoveryClientPy);
  zip.file(`${p}reaper.py`, brokerReaperPy);
  zip.file(`${p}storage.py`, brokerStoragePy);
  zip.file(`${p}static/approve.html`, brokerApproveHtml);
  zip.file(`${p}static/seats.html`, brokerSeatsHtml);
}

export async function createBrokerSourceZip(): Promise<Blob> {
  const zip = new JSZip();
  addBrokerFilesToZip(zip);
  return zip.generateAsync({ type: 'blob' });
}

export async function createBuyerBrokerZip(input: BuyerBrokerBundleInput): Promise<Blob> {
  const valid = validateBuyerBrokerInput(input);
  const tfvars = buildBuyerBrokerTfvars(input);

  const zip = new JSZip();
  zip.file('terraform/main.tf', buyerMainTf);
  zip.file('terraform/variables.tf', buyerVariablesTf);
  zip.file('terraform/outputs.tf', buyerOutputsTf);
  zip.file('terraform/README.md', buyerReadmeMd);
  zip.file('terraform/terraform.tfvars', tfvars);

  addBrokerFilesToZip(zip, 'broker');

  const guide = [
    '# License Broker Setup Package',
    '',
    '## 1. Build & Push Broker Container Image',
    '```bash',
    `gcloud builds submit ./broker --project ${valid.hostProjectId} --tag ${valid.brokerContainerImage}`,
    '```',
    '',
    '## 2. Apply Terraform as a Billing Account Administrator',
    '```bash',
    'cd terraform',
    'terraform init',
    'terraform apply',
    '```',
    '',
    '## 3. Connect Gemini Enterprise Manager',
    'Copy the `broker_url` Terraform output and paste it into **Licenses -> License Broker -> Share Seats**.',
    '',
  ].join('\n');
  zip.file('README.md', guide);

  return zip.generateAsync({ type: 'blob' });
}

export interface BrokerCloudBuildUpdateInput {
  hostProjectId: string;
  region: string;
  serviceName: string;
  imageUri: string;
  stagingBucket: string;
  sourceObjectName: string;
}

/**
 * Builds a Cloud Build config that ONLY builds/pushes the Broker container image
 * and updates the image on the existing Terraform-provisioned Cloud Run service.
 * Never grants roles/billing.admin or modifies IAM policies.
 */
export function buildBrokerCloudBuildConfig(
  input: BrokerCloudBuildUpdateInput,
): Record<string, unknown> {
  const hostProjectId = assertValidProjectIdentifier(input.hostProjectId, 'Host Project ID');
  const region = assertValidGcpResourceName(input.region, 'Cloud Run Region');
  const serviceName = assertValidGcpResourceName(input.serviceName, 'Cloud Run Service Name');
  const imageUri = assertValidContainerImage(input.imageUri, 'Broker Container Image');
  const stagingBucket = assertValidBucketPath(input.stagingBucket, 'Cloud Build Staging Bucket')
    .replace(/^gs:\/\//i, '')
    .split('/')[0];

  return {
    source: {
      storageSource: {
        bucket: stagingBucket,
        object: input.sourceObjectName,
      },
    },
    steps: [
      {
        name: 'gcr.io/cloud-builders/docker',
        args: ['build', '-t', imageUri, '.'],
      },
      {
        name: 'gcr.io/cloud-builders/docker',
        args: ['push', imageUri],
      },
      {
        name: 'gcr.io/google.com/cloudsdktool/cloud-sdk',
        args: [
          'gcloud',
          'run',
          'services',
          'update',
          serviceName,
          '--image',
          imageUri,
          '--region',
          region,
          '--project',
          hostProjectId,
          '--quiet',
        ],
      },
    ],
    images: [imageUri],
    timeout: '600s',
  };
}

export interface Org2TargetBundleInput {
  recipientOrgId: string;
  recipientBillingAccountId: string;
  projectId: string;
  allocationSlug: string;
  geLocation: string;
  cloudRunRegion: string;
  reaperContainerImage: string;
  brokerUrl: string;
  idleDaysThreshold: number;
  neverActivatedDays?: number;
  licenseConfigName: string;
  webhookHmacSecret: string;
}

export interface ValidatedOrg2TargetBundleInput {
  recipientOrgId: string;
  recipientBillingAccountId: string;
  projectId: string;
  allocationSlug: string;
  geLocation: 'global' | 'us' | 'eu';
  cloudRunRegion: string;
  reaperContainerImage: string;
  brokerUrl: string;
  idleDaysThreshold: number;
  neverActivatedDays: number;
  licenseConfigName: string;
  webhookHmacSecret: string;
}

export function validateOrg2TargetInput(
  input: Org2TargetBundleInput,
): ValidatedOrg2TargetBundleInput {
  const recipientOrgId = input.recipientOrgId.trim();
  if (!NUMERIC_ID_PATTERN.test(recipientOrgId)) {
    throw new Error('Client Org ID must be a numeric Google Cloud Organization ID.');
  }

  const recipientBillingAccountId = assertValidBillingAccountId(
    input.recipientBillingAccountId,
    'Client Billing Account',
  );
  const trimmedProjectId = input.projectId.trim();
  if (!TEXT_PROJECT_ID_PATTERN.test(trimmedProjectId)) {
    throw new Error(
      'Client Project ID must be a text Project ID (for example "client-gemini-seats"), not a numeric Project Number.',
    );
  }
  const projectId = assertValidProjectIdentifier(trimmedProjectId, 'Client Project ID');
  const allocationSlug = assertValidGcpResourceName(input.allocationSlug, 'Allocation Slug');

  const geLocation = input.geLocation.trim().toLowerCase();
  if (!VALID_GE_LOCATIONS.has(geLocation)) {
    throw new Error('Region must be one of: Global, US, or EU.');
  }

  const cloudRunRegion = assertValidGcpResourceName(input.cloudRunRegion, 'Reaper Region');
  const reaperContainerImage = assertValidContainerImage(
    input.reaperContainerImage,
    'Cleanup Image URI',
  );

  let brokerUrl = '';
  if (input.brokerUrl.trim()) {
    brokerUrl = validateBrokerUrl(input.brokerUrl).normalizedUrl;
  }

  const idleDays = Number(input.idleDaysThreshold);
  if (!Number.isInteger(idleDays) || idleDays < 1 || idleDays > 365) {
    throw new Error('Idle Days must be a whole number between 1 and 365.');
  }

  const neverActivatedDays =
    input.neverActivatedDays === undefined ? 7 : Number(input.neverActivatedDays);
  if (
    !Number.isInteger(neverActivatedDays) ||
    neverActivatedDays < 0 ||
    neverActivatedDays > 365
  ) {
    throw new Error('Never-Activated Days must be a whole number between 0 and 365.');
  }

  const licenseConfigName = input.licenseConfigName.trim();
  if (licenseConfigName && !LICENSE_CONFIG_NAME_PATTERN.test(licenseConfigName)) {
    throw new Error(
      'License Config Name must match projects/{project}/locations/{global|us|eu}/licenseConfigs/{id}.',
    );
  }

  const webhookHmacSecret = input.webhookHmacSecret.trim();
  if (webhookHmacSecret && !HMAC_SECRET_PATTERN.test(webhookHmacSecret)) {
    throw new Error(
      'Reporting Secret contains invalid characters. Paste the exact secret from the Broker or leave it blank.',
    );
  }

  // Ensure slug/id stays shell-safe for filenames and commands
  assertValidOpaqueId(allocationSlug, 'Allocation Slug');

  return {
    recipientOrgId,
    recipientBillingAccountId,
    projectId,
    allocationSlug,
    geLocation: geLocation as 'global' | 'us' | 'eu',
    cloudRunRegion,
    reaperContainerImage,
    brokerUrl,
    idleDaysThreshold: idleDays,
    neverActivatedDays,
    licenseConfigName,
    webhookHmacSecret,
  };
}

export function buildTargetProjectTfvars(input: Org2TargetBundleInput): string {
  const valid = validateOrg2TargetInput(input);
  const lines = [
    '# Generated by Gemini Enterprise Manager for optional Client Auto-Cleanup & Usage Sync',
    `recipient_org_id             = ${hclString(valid.recipientOrgId)}`,
    `recipient_billing_account_id = ${hclString(valid.recipientBillingAccountId)}`,
    `project_id                   = ${hclString(valid.projectId)}`,
    `allocation_slug              = ${hclString(valid.allocationSlug)}`,
    `ge_location                  = ${hclString(valid.geLocation)}`,
    `cloud_run_region             = ${hclString(valid.cloudRunRegion)}`,
    `reaper_container_image       = ${hclString(valid.reaperContainerImage)}`,
    `broker_url                   = ${hclString(valid.brokerUrl)}`,
    `idle_days_threshold          = ${valid.idleDaysThreshold}`,
    `never_activated_days         = ${valid.neverActivatedDays}`,
  ];
  if (valid.licenseConfigName) {
    lines.push(`license_config_name          = ${hclString(valid.licenseConfigName)}`);
  }
  if (valid.webhookHmacSecret) {
    lines.push(`webhook_hmac_secret          = ${hclString(valid.webhookHmacSecret)}`);
  } else {
    lines.push('# Set webhook_hmac_secret via Secret Manager after terraform apply:');
    lines.push('# gcloud secrets versions add ge-broker-heartbeat-hmac --data-file=-');
  }
  lines.push('');
  return lines.join('\n');
}

const REAPER_STDLIB_DOCKERFILE = [
  'FROM python:3.12-slim',
  'ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1',
  'RUN useradd --create-home --uid 10001 appuser',
  'WORKDIR /app',
  'COPY reaper.py discovery_engine_client.py demo_mode.py /app/',
  'USER appuser',
  'ENTRYPOINT ["python3", "/app/reaper.py"]',
  '',
].join('\n');

export async function createTargetProjectZip(input: Org2TargetBundleInput): Promise<Blob> {
  const valid = validateOrg2TargetInput(input);
  const tfvars = buildTargetProjectTfvars(input);

  const zip = new JSZip();
  zip.file('terraform/main.tf', targetMainTf);
  zip.file('terraform/variables.tf', targetVariablesTf);
  zip.file('terraform/outputs.tf', targetOutputsTf);
  zip.file('terraform/README.md', targetReadmeMd);
  zip.file('terraform/terraform.tfvars', tfvars);

  zip.file('reaper/reaper.py', brokerReaperPy);
  zip.file('reaper/discovery_engine_client.py', brokerDiscoveryClientPy);
  zip.file('reaper/demo_mode.py', brokerDemoModePy);
  zip.file('reaper/Dockerfile', REAPER_STDLIB_DOCKERFILE);

  const guide = [
    `# Optional Client Auto-Cleanup & Usage Sync Kit (${valid.allocationSlug})`,
    '',
    'This package runs strictly inside the client project with zero IAM access to the sharing organization.',
    `The daily cleanup job unassigns seats never activated after ${valid.neverActivatedDays} day(s) (0 = match idle threshold) and seats inactive for ${valid.idleDaysThreshold} day(s) using a 3-permission custom role (\`geIdleSeatReaper\`), and never transmits employee emails.`,
    '',
    'Note: Clients do not need this kit just to receive or view seats — view seats anytime in GEM (**Licenses -> License Broker -> Seats Received**) or on the Broker `/seats` page.',
    '',
    '## Steps for Client IT Admin',
    '1. Build and push the stdlib-only cleanup container into your Artifact Registry:',
    '```bash',
    `gcloud builds submit ./reaper --project ${valid.projectId} --tag ${valid.reaperContainerImage}`,
    '```',
    '2. Provision the isolated project, 3-permission custom role, and daily Cloud Run Job:',
    '```bash',
    'cd terraform',
    'terraform init',
    'terraform apply',
    '```',
    '3. To accept pending seats, open the separate `/approve` invite link sent by the sharing organization.',
    '',
  ].join('\n');
  zip.file('README.md', guide);

  return zip.generateAsync({ type: 'blob' });
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
