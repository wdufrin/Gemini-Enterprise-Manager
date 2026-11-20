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

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  generatePrivateModeScript,
  generatePublicModeScript,
  type PrivateModeScriptArgs,
  type PublicModeScriptArgs,
} from './vanityBuildScript';
import { deleteVanityUrl } from '../../../services/api/networking';
import * as coreApi from '../../../services/api/core';
import * as cloudBuildApi from '../../../services/api/cloudBuild';

const privateDefaults: PrivateModeScriptArgs = {
  pscIpName: 'psc-ip-default-testengine',
  pscRuleName: 'pscrldefatestengine',
  customPscIp: '10.128.0.100',
  autoAllocatePscIp: false,
  vpcNetwork: 'default',
  useVpcScBundle: false,
  automatePrivateDns: true,
  customDomain: 'assistant.example.com',
  serviceName: 'assistant-test-engine',
  location: 'us-central1',
  widgetConfigId: 'cid_test_widget_123',
  vpcSubnet: 'default',
};

const publicDefaults: PublicModeScriptArgs = {
  serviceName: 'assistant-test-engine',
  customDomain: 'assistant.example.com',
  widgetConfigId: 'cid_test_widget_123',
  automateDNS: true,
};

const bodyOf = (step: any): string => step.args[1];

/**
 * Cloud Build substitutes `$$` with a literal `$` before handing the string to
 * bash, so the syntax check has to run against the de-escaped form -- checking
 * the raw template would validate a script that never actually executes.
 */
const asExecutedByBash = (script: string): string => script.replace(/\$\$/g, '$');

const assertValidBash = (script: string) => {
  const dir = mkdtempSync(join(tmpdir(), 'vanity-script-'));
  const file = join(dir, 'step.sh');
  writeFileSync(file, asExecutedByBash(script));
  // `bash -n` parses without executing. Throws (non-zero exit) on a syntax error.
  execFileSync('bash', ['-n', file], { stdio: 'pipe' });
};

describe('vanityBuildScript', () => {
  const variants: Array<[string, () => string]> = [
    ['private, dns + custom domain', () => bodyOf(generatePrivateModeScript(privateDefaults))],
    [
      'private, auto-allocated PSC IP',
      () => bodyOf(generatePrivateModeScript({ ...privateDefaults, autoAllocatePscIp: true })),
    ],
    [
      'private, no dns automation',
      () => bodyOf(generatePrivateModeScript({ ...privateDefaults, automatePrivateDns: false })),
    ],
    [
      'private, no custom domain',
      () => bodyOf(generatePrivateModeScript({ ...privateDefaults, customDomain: '' })),
    ],
    ['public, dns automation on', () => bodyOf(generatePublicModeScript(publicDefaults))],
    [
      'public, dns automation off',
      () => bodyOf(generatePublicModeScript({ ...publicDefaults, automateDNS: false })),
    ],
    [
      'public, cross-project dnsProjectId',
      () =>
        bodyOf(
          generatePublicModeScript({
            ...publicDefaults,
            dnsProjectId: 'central-dns-host-proj',
          }),
        ),
    ],
    [
      'private, cross-project dnsProjectId',
      () =>
        bodyOf(
          generatePrivateModeScript({
            ...privateDefaults,
            dnsProjectId: 'central-dns-host-proj',
          }),
        ),
    ],
  ];

  it.each(variants)('emits syntactically valid bash for %s', (_label, build) => {
    assertValidBash(build());
  });

  // A `|| true` makes the Cloud Build step exit 0 even when the certificate,
  // forwarding rule or DNS record was never created. The build then reports
  // SUCCESS and the operator only finds out the redirect is missing when a
  // user hits the domain.
  it.each(variants)('never suppresses a failure with `|| true` in %s', (_label, build) => {
    expect(build()).not.toContain('|| true');
  });

  it.each(variants)('fails the build when any step failed in %s', (_label, build) => {
    const script = build();
    expect(script).toContain('FAILURES=0');
    expect(script).toMatch(/if \[ "\$\$FAILURES" -gt 0 \]; then/);
    expect(script).toContain('exit 1');
  });

  // `gcloud dns record-sets delete` prompts for confirmation. Without --quiet
  // it aborts with a non-interactive shell --
  // which the old `|| true` silently hid, so the stale record was never
  // removed and the subsequent create failed as ALREADY_EXISTS.
  it.each(variants)('passes --quiet to every record-sets delete in %s', (_label, build) => {
    const deletes = build()
      .split('\n')
      .filter((line) => line.includes('record-sets delete'));
    for (const line of deletes) {
      expect(line, line).toContain('--quiet');
    }
  });

  it('does not write a DNS record when the load balancer IP could not be resolved', () => {
    const script = bodyOf(generatePrivateModeScript(privateDefaults));
    expect(script).toMatch(/if \[ -z "\$\$ILB_IP" \]; then/);
    expect(script).toContain('fail_step');
  });

  it('still classifies an already-existing resource as non-fatal', () => {
    // Re-running a deploy against a partially provisioned project must not be
    // reported as a failure, otherwise the fix above breaks every retry.
    const script = bodyOf(generatePublicModeScript(publicDefaults));
    expect(script).toMatch(/already exists\|ALREADY_EXISTS\|alreadyExists/);
    expect(script).toMatch(/was not found\|NOT_FOUND\|notFound/);
  });

  it('passes --project=<dnsProjectId> to all gcloud dns commands when dnsProjectId is set', () => {
    const pubScript = bodyOf(
      generatePublicModeScript({
        ...publicDefaults,
        dnsProjectId: 'ge-dufrin-dns-host',
      }),
    );
    expect(pubScript).toContain('ensure_api "dns.googleapis.com" "ge-dufrin-dns-host"');
    const dnsLines = pubScript
      .split('\n')
      .filter((line) => line.includes('gcloud dns '));
    expect(dnsLines.length).toBe(4);
    for (const line of dnsLines) {
      expect(line, line).toContain('--project=ge-dufrin-dns-host');
    }
  });
});

describe('deleteVanityUrl dynamic VPC teardown', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('discovers custom VPC networks via Compute Engine API and emits valid bash that tears down non-default VPC PSC rules', async () => {
    const gapiSpy = vi.spyOn(coreApi, 'gapiRequest').mockResolvedValueOnce({
      items: [{ name: 'corp-shared-vpc' }, { name: 'prod-mesh-net' }],
    });
    const buildSpy = vi.spyOn(cloudBuildApi, 'createCloudBuild').mockResolvedValueOnce({
      metadata: { build: { id: 'teardown-build-1' } },
    } as any);

    const buildId = await deleteVanityUrl('my-proj', 'assistant-eng-1', 'europe-west4');
    expect(buildId).toBe('teardown-build-1');
    expect(gapiSpy).toHaveBeenCalledWith(
      'https://compute.googleapis.com/compute/v1/projects/my-proj/global/networks',
      'GET',
      'my-proj',
    );

    const buildConfig = buildSpy.mock.calls[0][1] as any;
    const script: string = buildConfig.steps[0].args[1];
    assertValidBash(script);
    expect(script).toContain('"corp-shared-vpc"');
    expect(script).toContain('"prod-mesh-net"');
    expect(script).toContain('gcloud compute networks list --format="value(name)"');
    expect(script).not.toContain('pscrltest');
  });

  it('falls back to in-build gcloud VPC network discovery when browser networks API fails', async () => {
    vi.spyOn(coreApi, 'gapiRequest').mockRejectedValueOnce(new Error('403 compute.networks.list'));
    const buildSpy = vi.spyOn(cloudBuildApi, 'createCloudBuild').mockResolvedValueOnce({
      metadata: { build: { id: 'teardown-build-2' } },
    } as any);

    await deleteVanityUrl('my-proj', 'pscrlcorpeng1', 'us-central1', 'custom-vpc');
    const script: string = (buildSpy.mock.calls[0][1] as any).steps[0].args[1];
    assertValidBash(script);
    expect(script).toContain('"custom-vpc"');
    expect(script).toContain('PSC Forwarding Rule (direct)');
  });

  it('rejects hostile shell metacharacters in vpcNetwork, serviceName, and location', async () => {
    await expect(
      deleteVanityUrl('my-proj', 'assistant-eng', 'us-central1', 'corp; rm -rf /'),
    ).rejects.toThrow(/VPC network/i);
    await expect(
      deleteVanityUrl('my-proj', 'bad$(whoami)', 'us-central1'),
    ).rejects.toThrow(/Service name/i);
    await expect(
      deleteVanityUrl('my-proj', 'assistant-eng', 'us-central1; id'),
    ).rejects.toThrow(/Region/i);
  });
});
