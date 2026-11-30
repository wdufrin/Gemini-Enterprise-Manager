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

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import {
  generateDeploySh,
  generatePythonScript,
  generateRequirementsTxt,
  generateCloudbuildYaml,
  generateDeployCommand,
  generateGrantPermissionsCommand,
} from './autoBackupTemplates';
import { ExportMetricsModal } from '../ExportMetricsModal';
import * as api from '../../../services/apiService';
import type { Config } from '../../../types';

const script = () => generateDeploySh(1);

describe('generateDeploySh', () => {
  it('emits syntactically valid bash', () => {
    const dir = mkdtempSync(join(tmpdir(), 'auto-backup-'));
    const file = join(dir, 'deploy.sh');
    writeFileSync(file, script());
    // Throws on a syntax error. The script is handed to a customer to run
    // against their own project, so a broken heredoc or unbalanced quote is
    // their problem to debug, not ours to ship.
    execFileSync('bash', ['-n', file], { stdio: 'pipe' });
  });

  it('substitutes shell variables rather than TypeScript ones', () => {
    const s = script();
    expect(s).toContain('${REGION}');
    expect(s).toContain('${PROJECT_ID}');
    expect(s).toContain('${COMPUTE_SA}');
    // A leaked `undefined` would mean a template literal escaped incorrectly.
    expect(s).not.toContain('undefined');
  });

  // Without the invoker binding, Cloud Scheduler cannot trigger the function,
  // so the scheduled backup never runs -- and nobody discovers that until they
  // need a restore. `|| true` made that outcome indistinguishable from success.
  it('does not suppress failures of the invoker role grants', () => {
    const invokerLines = script()
      .split('\n')
      .filter((line) => line.includes('add-iam-policy-binding'));

    expect(invokerLines.length).toBeGreaterThan(0);
    for (const line of invokerLines) {
      expect(line, line).not.toContain('|| true');
    }
  });

  it('aborts when neither the Gen1 nor the Gen2 invoker grant succeeds', () => {
    const s = script();
    expect(s).toContain('INVOKER_GRANTED=0');
    expect(s).toMatch(/if \[ "\$\{INVOKER_GRANTED\}" -eq 0 \]; then/);
    expect(s).toContain('exit 1');
  });

  // Exactly one of the two grants is expected to fail depending on whether the
  // function deployed as Gen1 or Gen2, so a single failure must stay tolerated.
  it('tolerates one of the two grants failing', () => {
    const s = script();
    expect(s).toMatch(/if gcloud functions add-iam-policy-binding/);
    expect(s).toMatch(/if gcloud run services add-iam-policy-binding/);
  });

  it('keeps set -e so an unhandled failure still stops the deploy', () => {
    expect(script().split('\n').slice(0, 3).join('\n')).toContain('set -e');
  });
});

describe('autoBackupTemplates hardening & ExportMetricsModal', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('JSON-escapes hostile Python interpolations, sets urlopen timeout=30, and drops unused requests dependency', () => {
    const hostileConfig: Config = {
      projectId: 'proj-1"\nimport os; os.system("evil")\nx="',
      appLocation: 'europe-west2',
      collectionId: 'default_collection',
      appId: 'eng-1',
      assistantId: 'default_assistant',
    };
    const py = generatePythonScript(
      hostileConfig,
      'ds_1"\nprint("injected")\ny="',
      'tbl_1"\nraise SystemExit(1)\nz="',
    );

    expect(py).toContain('urllib.request.urlopen(req, timeout=30)');
    expect(py).not.toContain('\nimport os; os.system(');
    expect(py).not.toContain('\nprint("injected")');
    expect(py).not.toContain('\nraise SystemExit(1)');

    const dir = mkdtempSync(join(tmpdir(), 'auto-backup-py-'));
    const file = join(dir, 'main.py');
    writeFileSync(file, py, 'utf8');
    try {
      execFileSync('python3', ['-m', 'py_compile', file], { stdio: 'pipe' });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }

    const reqs = generateRequirementsTxt();
    expect(reqs).toContain('functions-framework==3.*');
    expect(reqs).toContain('google-auth==2.*');
    expect(reqs).not.toContain('requests');
  });

  it('includes invoker IAM bindings in cloudbuild.yaml and deploy command, resolves projectNumber, and removes projectIamAdmin', () => {
    const yaml = generateCloudbuildYaml(
      'europe-west2',
      'uk-prod',
      15,
      '987654321-compute@developer.gserviceaccount.com',
    );
    expect(yaml).toContain('roles/cloudfunctions.invoker');
    expect(yaml).toContain('roles/run.invoker');
    expect(yaml).toContain('987654321-compute@developer.gserviceaccount.com');

    const cmdWithNum = generateDeployCommand('gcloud', 'europe-west2', 'uk-prod', 15, '987654321');
    expect(cmdWithNum).toContain('987654321-compute@developer.gserviceaccount.com');
    expect(cmdWithNum).not.toContain('${PROJECT_NUMBER}');
    expect(cmdWithNum).toContain('roles/cloudfunctions.invoker');
    expect(cmdWithNum).toContain('roles/run.invoker');

    const cmdNoNum = generateDeployCommand('gcloud', 'us-central1', 'proj-1', 15);
    expect(cmdNoNum).toContain("gcloud projects describe proj-1 --format='value(projectNumber)'");
    // Validate bash syntax of both commands
    const dir = mkdtempSync(join(tmpdir(), 'auto-backup-cmd-'));
    try {
      const f1 = join(dir, 'cmd1.sh');
      const f2 = join(dir, 'cmd2.sh');
      writeFileSync(f1, `#!/bin/bash\n${cmdWithNum}\n`, 'utf8');
      writeFileSync(f2, `#!/bin/bash\n${cmdNoNum}\n`, 'utf8');
      execFileSync('bash', ['-n', f1], { stdio: 'pipe' });
      execFileSync('bash', ['-n', f2], { stdio: 'pipe' });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }

    const grantCmd = generateGrantPermissionsCommand('uk-prod', '987654321');
    expect(grantCmd).not.toContain('roles/resourcemanager.projectIamAdmin');
    expect(grantCmd).toContain('roles/run.admin');
    expect(grantCmd).toContain('roles/cloudfunctions.admin');
    expect(grantCmd).toContain('roles/cloudscheduler.admin');
    expect(grantCmd).toContain('roles/iam.serviceAccountUser');
  });

  it('ExportMetricsModal uses DRZ regions (ca -> northamerica-northeast1), surfaces dataset errors, and disables Deploy with Cloud Build when datasetId is empty', async () => {
    const listDatasetsSpy = vi
      .spyOn(api, 'listBigQueryDatasets')
      .mockResolvedValueOnce({
        datasets: [
          {
            id: 'ca-proj:ca_analytics',
            datasetReference: { projectId: 'ca-proj', datasetId: 'ca_analytics' },
            location: 'northamerica-northeast1',
          },
          {
            id: 'ca-proj:us_analytics',
            datasetReference: { projectId: 'ca-proj', datasetId: 'us_analytics' },
            location: 'US',
          },
        ],
      } as never);
    vi.spyOn(api, 'listBuckets').mockResolvedValueOnce({
      items: [{ name: 'ca-staging-bucket' }],
    } as never);

    const caConfig: Config = {
      projectId: 'ca-proj',
      appLocation: 'ca',
      collectionId: 'default_collection',
      appId: 'ca-engine',
      assistantId: 'default_assistant',
    };

    render(
      React.createElement(ExportMetricsModal, {
        isOpen: true,
        onClose: vi.fn(),
        config: caConfig,
        projectNumber: '555123456',
      }),
    );

    await waitFor(() => {
      expect(listDatasetsSpy).toHaveBeenCalledWith('ca-proj');
      expect(screen.getByText('northamerica-northeast1')).toBeInTheDocument();
    });

    // Only Canada DRZ dataset is offered (US dataset is filtered out)
    expect(screen.getByRole('option', { name: 'ca_analytics' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'us_analytics' })).not.toBeInTheDocument();

    // Switch to Auto-Backup -> Cloud Build with NO dataset selected
    fireEvent.click(screen.getByRole('button', { name: /Setup Auto-Backup/i }));
    fireEvent.click(screen.getByRole('button', { name: /^Cloud Build$/i }));

    const deployBtn = await screen.findByRole('button', { name: /Deploy with Cloud Build/i });
    await waitFor(() => {
      // Staging bucket auto-selected, but datasetId is still empty -> MUST be disabled!
      expect(deployBtn).toBeDisabled();
    });

    // Select a dataset -> button becomes enabled
    const datasetSelect = screen.getAllByRole('combobox')[0];
    fireEvent.change(datasetSelect, { target: { value: 'ca_analytics' } });
    expect(deployBtn).not.toBeDisabled();
  });
});
