import React from 'react';
import { execFileSync } from 'node:child_process';
import { render, screen, waitFor } from '@testing-library/react';
import { renderHook, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  generateMainPy,
  generateDeploySh,
  requirementsTxt,
  dockerfile,
} from './prunerTemplates';
import { usePrunerDeployment } from '../../../hooks/usePrunerDeployment';
import RetractLicenseModal from '../RetractLicenseModal';
import * as api from '../../../services/apiService';

vi.mock('../../../services/apiService', () => ({
  getProject: vi.fn(),
  listBuckets: vi.fn(),
  checkServiceAccountPermissions: vi.fn(),
  uploadFileToGcs: vi.fn(),
  createCloudBuild: vi.fn(),
  listUserLicenses: vi.fn(),
  listLicenseConfigsUsageStats: vi.fn(),
  revokeUserLicenses: vi.fn(),
  retractLicense: vi.fn(),
}));

/**
 * Executes the generated pruner main.py inside Python 3 with stubbed Flask and
 * google.auth modules so we verify actual runtime behavior (not just regexes).
 */
function runGeneratedPrunerPython(
  mainPySource: string,
  harnessScript: string,
): Record<string, unknown> {
  const runner = `
import json, os, sys, types

# Provide lightweight stubs for flask & google.auth so main.py runs hermetically
flask_mod = types.ModuleType("flask")
class FakeFlask:
    def __init__(self, name):
        self.routes = {}
    def route(self, path, methods=None):
        def decorator(fn):
            self.routes[path] = fn
            return fn
        return decorator
    def run(self, *args, **kwargs):
        pass
flask_mod.Flask = FakeFlask
flask_mod.jsonify = lambda payload: payload
sys.modules["flask"] = flask_mod

google_mod = types.ModuleType("google")
google_auth_mod = types.ModuleType("google.auth")
google_auth_mod.default = lambda scopes=None: (object(), "stub-project")
google_auth_transport = types.ModuleType("google.auth.transport")
google_auth_requests = types.ModuleType("google.auth.transport.requests")

class FakeAuthorizedSession:
    handler = None
    def __init__(self, creds):
        self.headers = {}
    def get(self, url):
        return FakeAuthorizedSession.handler("GET", url, None)
    def post(self, url, json=None):
        return FakeAuthorizedSession.handler("POST", url, json)

google_auth_requests.AuthorizedSession = FakeAuthorizedSession
google_auth_transport.requests = google_auth_requests
google_auth_mod.transport = google_auth_transport
google_mod.auth = google_auth_mod
sys.modules["google"] = google_mod
sys.modules["google.auth"] = google_auth_mod
sys.modules["google.auth.transport"] = google_auth_transport
sys.modules["google.auth.transport.requests"] = google_auth_requests

os.environ["GOOGLE_CLOUD_PROJECT"] = "ent-prod-project"
ns = {}
source = sys.stdin.read()
exec(compile(source, "main.py", "exec"), ns)
${harnessScript}
`;

  const stdout = execFileSync('python3', ['-c', runner], {
    input: mainPySource,
    encoding: 'utf8',
    timeout: 15000,
  });
  return JSON.parse(stdout.trim()) as Record<string, unknown>;
}

describe('prunerTemplates', () => {
  it('generates safe main.py with deleteUnassignedUserLicenses=False, ASSIGNED guard, LRO polling, and no traceback leak', () => {
    const mainPy = generateMainPy(30, 'global', 'default_user_store');

    expect(mainPy).toContain('"deleteUnassignedUserLicenses": False');
    expect(mainPy).not.toContain('"deleteUnassignedUserLicenses": True');
    expect(mainPy).toContain('assignment_state != "ASSIGNED"');
    expect(mainPy).toContain('def poll_operation(');
    expect(mainPy).toContain('datetime.fromisoformat(timestamp_str.replace("Z", "+00:00"))');
    expect(mainPy).not.toContain('traceback.format_exc');
    expect(mainPy).not.toContain('import traceback');
    expect(mainPy).toContain('logger.exception(');
  });

  it('executes generated main.py in Python: skips non-ASSIGNED users, preserves non-UTC offsets, revokes with deleteUnassignedUserLicenses=False, and polls LRO until done', () => {
    const mainPy = generateMainPy(30, 'global', 'default_user_store');
    const result = runGeneratedPrunerPython(
      mainPy,
      `
class Resp:
    def __init__(self, code, data):
        self.status_code = code
        self._data = data
        self.text = json.dumps(data)
    def json(self):
        return self._data

posted_payloads = []
polled_urls = []
poll_count = {"n": 0}

def handler(method, url, payload):
    if method == "GET" and "/userLicenses" in url:
        return Resp(200, {
            "userLicenses": [
                {
                    "userPrincipal": "inactive-assigned@corp.com",
                    "name": "lic/1",
                    "licenseAssignmentState": "ASSIGNED",
                    "lastLoginTime": "2020-01-01T00:00:00Z",
                },
                {
                    "userPrincipal": "already-unassigned@corp.com",
                    "name": "lic/2",
                    "licenseAssignmentState": "UNASSIGNED",
                    "lastLoginTime": "2020-01-01T00:00:00Z",
                },
                {
                    "userPrincipal": "pending-user@corp.com",
                    "name": "lic/3",
                    "licenseAssignmentState": "PENDING",
                    "lastLoginTime": "2020-01-01T00:00:00Z",
                },
                {
                    "userPrincipal": "active-user@corp.com",
                    "name": "lic/4",
                    "licenseAssignmentState": "ASSIGNED",
                    "lastLoginTime": "2099-01-01T00:00:00Z",
                },
            ]
        })
    if method == "POST" and ":batchUpdateUserLicenses" in url:
        posted_payloads.append(payload)
        return Resp(200, {"name": "projects/ent-prod-project/locations/global/operations/op-1", "done": False})
    if method == "GET" and "/operations/op-1" in url:
        polled_urls.append(url)
        poll_count["n"] += 1
        return Resp(200, {"name": "projects/ent-prod-project/locations/global/operations/op-1", "done": poll_count["n"] >= 2})
    raise AssertionError(f"Unexpected request: {method} {url}")

FakeAuthorizedSession.handler = staticmethod(handler)
ns["time"].sleep = lambda _: None

# Verify non-UTC offset conversion is accurate (+05:30 -> 04:30 UTC, NOT 10:00 UTC!)
parsed_offset = ns["parse_iso_utc"]("2026-01-01T10:00:00+05:30").isoformat()
body, status = ns["prune_licenses"]()
print(json.dumps({
    "status": status,
    "body": body,
    "posted_payloads": posted_payloads,
    "polled_urls": polled_urls,
    "parsed_offset": parsed_offset,
}))
`,
    );

    expect(result.status).toBe(200);
    expect(result.parsed_offset).toBe('2026-01-01T04:30:00+00:00');
    expect(result.polled_urls).toHaveLength(2);
    expect(result.posted_payloads).toEqual([
      {
        inlineSource: {
          userLicenses: [{ userPrincipal: 'inactive-assigned@corp.com' }],
          updateMask: { paths: ['userPrincipal', 'licenseConfig'] },
        },
        deleteUnassignedUserLicenses: false,
      },
    ]);
  });

  it('executes generated main.py in Python: fails HTTP 500 when LRO finishes with an error and never leaks tracebacks on fatal exceptions', () => {
    const mainPy = generateMainPy(30, 'global', 'default_user_store');

    const lroErrResult = runGeneratedPrunerPython(
      mainPy,
      `
class Resp:
    def __init__(self, code, data):
        self.status_code = code
        self._data = data
        self.text = json.dumps(data)
    def json(self):
        return self._data

def handler(method, url, payload):
    if method == "GET" and "/userLicenses" in url:
        return Resp(200, {
            "userLicenses": [{
                "userPrincipal": "stale@corp.com",
                "licenseAssignmentState": "ASSIGNED",
                "lastLoginTime": "2020-01-01T00:00:00Z",
            }]
        })
    if method == "POST":
        return Resp(200, {"name": "projects/ent-prod-project/locations/global/operations/op-fail", "done": False})
    if method == "GET" and "/operations/op-fail" in url:
        return Resp(200, {"name": "projects/ent-prod-project/locations/global/operations/op-fail", "done": True, "error": {"code": 7, "message": "PERMISSION_DENIED"}})
    raise AssertionError(url)

FakeAuthorizedSession.handler = staticmethod(handler)
ns["time"].sleep = lambda _: None
body, status = ns["prune_licenses"]()
print(json.dumps({"status": status, "body": body}))
`,
    );

    expect(lroErrResult.status).toBe(500);
    expect((lroErrResult.body as { status: string }).status).toBe('error');

    const crashResult = runGeneratedPrunerPython(
      mainPy,
      `
def handler(method, url, payload):
    raise RuntimeError("SECRET_INTERNAL_TOKEN_XYZ_999")

FakeAuthorizedSession.handler = staticmethod(handler)
body, status = ns["prune_licenses"]()
print(json.dumps({"status": status, "body": body}))
`,
    );

    expect(crashResult.status).toBe(500);
    const serialized = JSON.stringify(crashResult.body);
    expect(serialized).not.toContain('SECRET_INTERNAL_TOKEN_XYZ_999');
    expect(serialized).not.toContain('Traceback');
    expect(crashResult.body).not.toHaveProperty('trace');
  });

  it('adds --attempt-deadline=600s to Cloud Scheduler create/update and upgrades Dockerfile/deps', () => {
    const deploySh = generateDeploySh(
      'ent-prod',
      'global',
      'default_user_store',
      30,
      'us-central1',
    );
    const deadlineMatches = deploySh.match(/--attempt-deadline=600s/g) || [];
    expect(deadlineMatches).toHaveLength(2);
    expect(dockerfile).toContain('FROM python:3.12-slim');
    expect(dockerfile).not.toContain('python:3.11-slim');
    expect(requirementsTxt).toContain('Flask>=3.1.0');
    expect(requirementsTxt).toContain('gunicorn>=23.0.0');
  });
});

describe('usePrunerDeployment handleCopy validation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.getProject).mockResolvedValue({ projectId: 'safe-project' } as never);
    vi.mocked(api.listBuckets).mockResolvedValue({ items: [] });
  });

  it('blocks copying when shell-unsafe projectId is entered and reports deployError', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    const stableConfig = {
      appLocation: 'global',
      userStoreId: 'default_user_store',
    };
    const onClose = vi.fn();

    const { result } = renderHook(() =>
      usePrunerDeployment(true, onClose, '123456', stableConfig),
    );

    await waitFor(() => {
      expect(result.current.config.projectId).toBe('safe-project');
    });

    act(() => {
      result.current.setConfig((prev) => ({
        ...prev,
        projectId: 'evil-proj; rm -rf /',
      }));
    });

    act(() => {
      result.current.handleCopy(result.current.deploySh);
    });

    expect(writeText).not.toHaveBeenCalled();
    expect(result.current.deployError).toMatch(/Project ID/i);
  });
});

describe('RetractLicenseModal usage stats precedence', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('prefers assignedCount over activeCount and usedLicenseCount consistently', async () => {
    const licenseConfigName =
      'projects/12345/locations/global/licenseConfigs/ent-seats';

    vi.mocked(api.listUserLicenses).mockResolvedValue({ userLicenses: [] });
    vi.mocked(api.listLicenseConfigsUsageStats).mockResolvedValue({
      licenseConfigUsageStats: [
        {
          licenseConfig: licenseConfigName,
          assignedCount: '7',
          activeCount: '2',
          usedLicenseCount: '1',
        },
      ],
    });

    render(
      <RetractLicenseModal
        isOpen={true}
        onClose={vi.fn()}
        billingAccountId="012345-6789AB-CDEF01"
        billingAccountLicenseConfigId="balc-1"
        licenseConfigName={licenseConfigName}
        allocatedCount={10}
        currentProjectNumber="12345"
        onSuccess={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('7')).toBeInTheDocument();
      expect(screen.getByText('3')).toBeInTheDocument();
    });
  });

  it('falls back to activeCount when assignedCount is absent', async () => {
    const licenseConfigName =
      'projects/12345/locations/global/licenseConfigs/ent-seats-2';

    vi.mocked(api.listUserLicenses).mockResolvedValue({ userLicenses: [] });
    vi.mocked(api.listLicenseConfigsUsageStats).mockResolvedValue({
      licenseConfigUsageStats: [
        {
          licenseConfig: licenseConfigName,
          activeCount: 4,
          usedLicenseCount: 1,
        },
      ],
    });

    render(
      <RetractLicenseModal
        isOpen={true}
        onClose={vi.fn()}
        billingAccountId="012345-6789AB-CDEF01"
        billingAccountLicenseConfigId="balc-1"
        licenseConfigName={licenseConfigName}
        allocatedCount={10}
        currentProjectNumber="12345"
        onSuccess={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('4')).toBeInTheDocument();
      expect(screen.getByText('6')).toBeInTheDocument();
    });
  });
});
