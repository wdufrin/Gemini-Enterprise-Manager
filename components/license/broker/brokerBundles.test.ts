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

import { describe, it, expect } from 'vitest';
import JSZip from 'jszip';
import {
  BROKER_CLOUD_BUILD_REQUIRED_ROLES,
  buildBrokerCloudBuildConfig,
  buildBuyerBrokerTfvars,
  buildTargetProjectTfvars,
  createBuyerBrokerZip,
  createTargetProjectZip,
} from './brokerBundles';

async function blobToArrayBuffer(blob: Blob): Promise<ArrayBuffer> {
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

describe('components/license/broker/brokerBundles', () => {
  const validBuyerInput = {
    hostProjectId: 'org1-broker-host',
    billingAccountId: '012345-6789AB-CDEF01',
    region: 'us-central1',
    serviceName: 'ge-license-broker',
    firestoreDatabaseId: 'ge-license-broker',
    firestoreLocation: 'nam5',
    allowedOrigins: 'https://gem.example.com, https://gem-staging.example.com/',
    brokerContainerImage: 'us-central1-docker.pkg.dev/org1-broker-host/broker/app:v1',
    demoMode: false,
  };

  const validOrg2Input = {
    recipientOrgId: '987654321098',
    recipientBillingAccountId: '01ABCD-23EF45-6789AB',
    projectId: 'org2-gemini-seats',
    allocationSlug: 'northwind-fin',
    geLocation: 'global',
    cloudRunRegion: 'us-central1',
    reaperContainerImage: 'us-central1-docker.pkg.dev/org2-gemini-seats/reaper/app:v1',
    brokerUrl: 'https://ge-license-broker-abc-uc.a.run.app',
    idleDaysThreshold: 30,
    licenseConfigName: 'projects/200000000101/locations/global/licenseConfigs/lc-std',
    webhookHmacSecret: 'whsec_0123456789abcdef0123456789abcdef',
  };

  it('builds valid Buyer terraform.tfvars and packages raw broker/ TF + Python files into a zip', async () => {
    const tfvars = buildBuyerBrokerTfvars(validBuyerInput);
    expect(tfvars).toContain('host_project_id        = "org1-broker-host"');
    expect(tfvars).toContain('billing_account_id     = "012345-6789AB-CDEF01"');
    expect(tfvars).toContain(
      'allowed_origins        = ["https://gem.example.com", "https://gem-staging.example.com"]',
    );
    expect(tfvars).toContain('demo_mode              = false');

    const blob = await createBuyerBrokerZip(validBuyerInput);
    const zip = await JSZip.loadAsync(await blobToArrayBuffer(blob));
    expect(zip.file('terraform/main.tf')).toBeTruthy();
    expect(zip.file('terraform/variables.tf')).toBeTruthy();
    expect(zip.file('terraform/outputs.tf')).toBeTruthy();
    expect(zip.file('terraform/terraform.tfvars')).toBeTruthy();
    expect(zip.file('broker/broker_server.py')).toBeTruthy();
    expect(zip.file('broker/auth.py')).toBeTruthy();
    expect(zip.file('broker/storage.py')).toBeTruthy();
    expect(zip.file('broker/static/approve.html')).toBeTruthy();
    expect(zip.file('broker/static/seats.html')).toBeTruthy();
    expect(zip.file('broker/Dockerfile')).toBeTruthy();

    const buyerGuide = await zip.file('README.md')?.async('string');
    expect(buyerGuide).toContain('`broker_url`');
    expect(buyerGuide).toContain('Share Seats');
    expect(buyerGuide).not.toContain('broker_service_url');
    expect(buyerGuide).not.toContain('Org-1 / BA-1');
  });

  it('writes client sign-in settings into Buyer terraform.tfvars and rejects a malformed OAuth client ID', () => {
    // Defaults: sign-in required, client ID not yet created.
    const defaults = buildBuyerBrokerTfvars(validBuyerInput);
    expect(defaults).toContain('require_recipient_signin  = true');
    expect(defaults).toContain('recipient_oauth_client_id = ""');

    const configured = buildBuyerBrokerTfvars({
      ...validBuyerInput,
      recipientOauthClientId: ' 000000000000-example.apps.googleusercontent.com ',
      requireRecipientSignin: false,
    });
    expect(configured).toContain('require_recipient_signin  = false');
    expect(configured).toContain(
      'recipient_oauth_client_id = "000000000000-example.apps.googleusercontent.com"',
    );

    for (const bad of ['not-a-client-id', 'x"; rm -rf /.apps.googleusercontent.com']) {
      expect(() =>
        buildBuyerBrokerTfvars({ ...validBuyerInput, recipientOauthClientId: bad }),
      ).toThrow(/OAuth Client ID/i);
    }
  });

  it('rejects shell metacharacters and non-HTTPS origins in Buyer and Org-2 inputs', () => {
    expect(() =>
      buildBuyerBrokerTfvars({
        ...validBuyerInput,
        hostProjectId: 'proj; rm -rf /',
      }),
    ).toThrow();

    expect(() =>
      buildBuyerBrokerTfvars({
        ...validBuyerInput,
        allowedOrigins: 'http://insecure.example.com',
      }),
    ).toThrow();

    expect(() =>
      buildTargetProjectTfvars({
        ...validOrg2Input,
        allocationSlug: 'bad;slug$(id)',
      }),
    ).toThrow();

    expect(() =>
      buildTargetProjectTfvars({
        ...validOrg2Input,
        reaperContainerImage: 'us-central1-docker.pkg.dev/p/r:latest && curl evil',
      }),
    ).toThrow();

    // Numeric project numbers must be rejected as Client Project ID (plain-English error)
    expect(() =>
      buildTargetProjectTfvars({
        ...validOrg2Input,
        projectId: '200000000101',
      }),
    ).toThrow(/text Project ID/i);
  });

  it('builds valid client auto-cleanup zip with stdlib Reaper Dockerfile, never_activated_days, and tfvars', async () => {
    const tfvars = buildTargetProjectTfvars(validOrg2Input);
    expect(tfvars).toContain('recipient_org_id             = "987654321098"');
    expect(tfvars).toContain('allocation_slug              = "northwind-fin"');
    expect(tfvars).toContain('idle_days_threshold          = 30');
    expect(tfvars).toContain('never_activated_days         = 7');
    expect(tfvars).toContain('webhook_hmac_secret          = "whsec_0123456789abcdef0123456789abcdef"');

    // Explicit never_activated_days = 0 is valid (falls back to idle_days_threshold)
    const zeroNeverActivated = buildTargetProjectTfvars({
      ...validOrg2Input,
      neverActivatedDays: 0,
    });
    expect(zeroNeverActivated).toContain('never_activated_days         = 0');

    expect(() =>
      buildTargetProjectTfvars({ ...validOrg2Input, neverActivatedDays: -1 }),
    ).toThrow(/Never-Activated Days/i);
    expect(() =>
      buildTargetProjectTfvars({ ...validOrg2Input, neverActivatedDays: 400 }),
    ).toThrow(/Never-Activated Days/i);

    const blob = await createTargetProjectZip(validOrg2Input);
    const zip = await JSZip.loadAsync(await blobToArrayBuffer(blob));
    expect(zip.file('terraform/main.tf')).toBeTruthy();
    expect(zip.file('terraform/variables.tf')).toBeTruthy();
    expect(zip.file('terraform/outputs.tf')).toBeTruthy();
    expect(zip.file('terraform/terraform.tfvars')).toBeTruthy();
    expect(zip.file('reaper/reaper.py')).toBeTruthy();
    expect(zip.file('reaper/discovery_engine_client.py')).toBeTruthy();
    expect(zip.file('reaper/demo_mode.py')).toBeTruthy();
    expect(zip.file('reaper/Dockerfile')).toBeTruthy();

    const reaperDockerfile = await zip.file('reaper/Dockerfile')?.async('string');
    expect(reaperDockerfile).toContain('ENTRYPOINT ["python3", "/app/reaper.py"]');
    expect(reaperDockerfile).not.toContain('pip install');

    const clientGuide = await zip.file('README.md')?.async('string');
    expect(clientGuide).toContain('Seats Received');
    expect(clientGuide).toContain('never activated after 7 day(s)');
    expect(clientGuide).not.toContain('#token=');
    expect(clientGuide).not.toContain('Org-2 / BA-2');
  });

  it('Cloud Build container update never grants roles/billing.admin and avoids bash -c', () => {
    expect(BROKER_CLOUD_BUILD_REQUIRED_ROLES).not.toContain('roles/billing.admin');

    const config = buildBrokerCloudBuildConfig({
      hostProjectId: 'org1-broker-host',
      region: 'us-central1',
      serviceName: 'ge-license-broker',
      imageUri: 'us-central1-docker.pkg.dev/org1-broker-host/broker/app:v2',
      stagingBucket: 'my-staging-bucket',
      sourceObjectName: 'source/ge-license-broker-123.zip',
    });

    const serialized = JSON.stringify(config);
    expect(serialized).not.toContain('billing.admin');
    expect(serialized).not.toContain('add-iam-policy-binding');
    expect(serialized).not.toContain('bash');
    expect(serialized).toContain('services');
    expect(serialized).toContain('update');

    expect(() =>
      buildBrokerCloudBuildConfig({
        hostProjectId: 'org1-broker-host',
        region: 'us-central1',
        serviceName: 'ge-license-broker',
        imageUri: 'us-central1-docker.pkg.dev/org1-broker-host/broker/app:v2',
        stagingBucket: 'bad;bucket$(id)',
        sourceObjectName: 'source/ge-license-broker-123.zip',
      }),
    ).toThrow();
  });
});
