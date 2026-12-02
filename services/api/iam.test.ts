// @vitest-environment node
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

import { beforeEach, describe, expect, it, vi } from "vitest";

const gapiRequestMock = vi.fn();

vi.mock("./core", () => ({
  gapiRequest: (...args: unknown[]) => gapiRequestMock(...args),
  getDiscoveryEngineUrl: (loc: string) =>
    loc === "global"
      ? "https://discoveryengine.googleapis.com"
      : `https://${loc}-discoveryengine.googleapis.com`,
  DISCOVERY_API_VERSION: "v1alpha",
}));

import {
  buildProjectDenyPolicyAttachmentPoint,
  checkServiceAccountPermissions,
  createProjectDenyPolicy,
  deleteProjectDenyPolicy,
  extractDenyPolicyId,
  getOrganizationMetadata,
  getProjectOrganizationId,
  listProjectDenyPolicies,
  updateProjectDenyPolicy,
} from "./iam";

describe("checkServiceAccountPermissions", () => {
  beforeEach(() => {
    gapiRequestMock.mockReset();
  });

  it("does NOT fabricate roles/discoveryengine.serviceAgent when service agent only holds an unrelated role", async () => {
    const saEmail = "service-123456@gcp-sa-discoveryengine.iam.gserviceaccount.com";
    gapiRequestMock.mockResolvedValueOnce({
      bindings: [
        {
          role: "roles/storage.objectViewer",
          members: [`serviceAccount:${saEmail}`],
        },
      ],
    });

    const result = await checkServiceAccountPermissions("123456", saEmail, [
      "discoveryengine.dataStores.get",
      "bigquery.tables.get",
      "storage.objects.get",
    ]);

    expect(result.hasAll).toBe(false);
    expect(result.missing).toEqual([
      "discoveryengine.dataStores.get",
      "bigquery.tables.get",
    ]);
    expect(result.diagnosticReason).toMatch(/missing required permissions/i);

    // Must inspect getIamPolicy once and NEVER call :testIamPermissions
    expect(gapiRequestMock).toHaveBeenCalledTimes(1);
    expect(String(gapiRequestMock.mock.calls[0][0])).toContain(":getIamPolicy");
  });

  it("returns hasAll=false without falling back to caller testIamPermissions when service agent has zero bindings", async () => {
    const saEmail = "service-999999@gcp-sa-discoveryengine.iam.gserviceaccount.com";
    gapiRequestMock.mockResolvedValueOnce({
      bindings: [
        {
          role: "roles/owner",
          members: ["user:admin@example.com"],
        },
      ],
    });

    const result = await checkServiceAccountPermissions("999999", saEmail, [
      "discoveryengine.dataStores.get",
      "storage.objects.list",
    ]);

    expect(result.hasAll).toBe(false);
    expect(result.missing).toEqual([
      "discoveryengine.dataStores.get",
      "storage.objects.list",
    ]);
    expect(result.diagnosticReason).toMatch(/No project IAM role bindings found/i);

    // Crucial: MUST NOT fall back to projects/:testIamPermissions (which evaluates human token)
    expect(gapiRequestMock).toHaveBeenCalledTimes(1);
    expect(String(gapiRequestMock.mock.calls[0][0])).not.toContain(":testIamPermissions");
  });

  it("throws an explicit error (no human-token fallback) when getProjectIamPolicy fails with 403 for a service account", async () => {
    const saEmail = "service-123456@gcp-sa-discoveryengine.iam.gserviceaccount.com";
    gapiRequestMock.mockRejectedValueOnce(
      new Error("403 PERMISSION_DENIED: Caller does not have resourcemanager.projects.getIamPolicy"),
    );

    await expect(
      checkServiceAccountPermissions("my-project", saEmail, [
        "discoveryengine.dataStores.get",
      ]),
    ).rejects.toThrow(/Unable to read project IAM policy.*will not fall back to caller testIamPermissions/i);

    expect(gapiRequestMock).toHaveBeenCalledTimes(1);
    expect(String(gapiRequestMock.mock.calls[0][0])).toContain(":getIamPolicy");
  });

  it("returns hasAll=true when the service agent explicitly holds the required roles in project IAM policy", async () => {
    const saEmail = "service-123456@gcp-sa-discoveryengine.iam.gserviceaccount.com";
    gapiRequestMock.mockResolvedValueOnce({
      bindings: [
        {
          role: "roles/discoveryengine.serviceAgent",
          members: [`serviceAccount:${saEmail}`],
        },
        {
          role: "roles/storage.objectViewer",
          members: [`serviceAccount:${saEmail}`],
        },
      ],
    });

    const result = await checkServiceAccountPermissions("123456", saEmail, [
      "discoveryengine.dataStores.get",
      "bigquery.tables.get",
      "storage.objects.list",
    ]);

    expect(result.hasAll).toBe(true);
    expect(result.missing).toEqual([]);
    expect(gapiRequestMock).toHaveBeenCalledTimes(1);
  });

  it("uses projects:testIamPermissions only when checking the human caller (empty saEmail and raw permissions)", async () => {
    gapiRequestMock.mockResolvedValueOnce({
      permissions: ["discoveryengine.dataStores.get"],
    });

    const result = await checkServiceAccountPermissions("my-project", "", [
      "discoveryengine.dataStores.get",
      "discoveryengine.dataStores.create",
    ]);

    expect(result.hasAll).toBe(false);
    expect(result.missing).toEqual(["discoveryengine.dataStores.create"]);
    expect(gapiRequestMock).toHaveBeenCalledTimes(1);
    expect(String(gapiRequestMock.mock.calls[0][0])).toContain(":testIamPermissions");
  });
});

describe("IAM v2 Deny Policy & Organization metadata helpers", () => {
  beforeEach(() => {
    gapiRequestMock.mockReset();
  });

  it("encodes project attachment point and rejects empty project IDs", () => {
    expect(buildProjectDenyPolicyAttachmentPoint("123456789")).toBe(
      "cloudresourcemanager.googleapis.com%2Fprojects%2F123456789",
    );
    expect(() => buildProjectDenyPolicyAttachmentPoint("   ")).toThrow(
      /Project ID or number is required/i,
    );
    expect(
      extractDenyPolicyId(
        "policies/cloudresourcemanager.googleapis.com%2Fprojects%2F123/denypolicies/deny-agy",
      ),
    ).toBe("deny-agy");
  });

  it("resolves parent organization ID and extracts directoryCustomerId", async () => {
    gapiRequestMock
      .mockResolvedValueOnce({
        ancestor: [
          { resourceId: { type: "project", id: "my-proj" } },
          { resourceId: { type: "organization", id: "987654321" } },
        ],
      })
      .mockResolvedValueOnce({
        displayName: "example.com",
        owner: { directoryCustomerId: "C01Abc35" },
      });

    const orgId = await getProjectOrganizationId("my-proj");
    expect(orgId).toBe("987654321");

    const meta = await getOrganizationMetadata("987654321", "my-proj");
    expect(meta).toEqual({
      organizationId: "987654321",
      displayName: "example.com",
      directoryCustomerId: "C01Abc35",
    });
    expect(String(gapiRequestMock.mock.calls[1][0])).toBe(
      "https://cloudresourcemanager.googleapis.com/v3/organizations/987654321",
    );
    expect(gapiRequestMock.mock.calls[1][1]).toBe("GET");
  });

  it("paginates listProjectDenyPolicies and hydrates rules + etag via GetPolicy (IAM v2 ListPolicies omits rules)", async () => {
    gapiRequestMock
      // Page 1 of listPolicies (metadata only, matching real IAM v2 behavior)
      .mockResolvedValueOnce({
        policies: [
          {
            name: "policies/cloudresourcemanager.googleapis.com%2Fprojects%2F123456789/denypolicies/p1",
            displayName: "Policy 1",
          },
        ],
        nextPageToken: "next-tok",
      })
      // Page 2 of listPolicies (metadata only)
      .mockResolvedValueOnce({
        policies: [
          {
            name: "policies/cloudresourcemanager.googleapis.com%2Fprojects%2F123456789/denypolicies/p2",
            displayName: "Policy 2",
          },
        ],
      })
      // Hydration GET for p1
      .mockResolvedValueOnce({
        name: "policies/cloudresourcemanager.googleapis.com%2Fprojects%2F123456789/denypolicies/p1",
        displayName: "Policy 1",
        etag: "etag-p1",
        rules: [
          {
            denyRule: {
              deniedPrincipals: ["principalSet://goog/cloudIdentityCustomerId/C02uo0u3u"],
              deniedPermissions: ["businessaicode.googleapis.com/locations.*"],
            },
          },
        ],
      })
      // Hydration GET for p2
      .mockResolvedValueOnce({
        name: "policies/cloudresourcemanager.googleapis.com%2Fprojects%2F123456789/denypolicies/p2",
        displayName: "Policy 2",
        etag: "etag-p2",
        rules: [],
      });

    const policies = await listProjectDenyPolicies("123456789");
    expect(policies).toHaveLength(2);
    expect(policies[0].etag).toBe("etag-p1");
    expect(policies[0].rules).toHaveLength(1);
    expect(policies[1].etag).toBe("etag-p2");
    expect(String(gapiRequestMock.mock.calls[0][0])).toBe(
      "https://iam.googleapis.com/v2/policies/cloudresourcemanager.googleapis.com%2Fprojects%2F123456789/denypolicies?pageSize=50",
    );
    expect(String(gapiRequestMock.mock.calls[1][0])).toContain("pageToken=next-tok");
    expect(String(gapiRequestMock.mock.calls[2][0])).toBe(
      "https://iam.googleapis.com/v2/policies/cloudresourcemanager.googleapis.com%2Fprojects%2F123456789/denypolicies/p1",
    );
    expect(String(gapiRequestMock.mock.calls[3][0])).toBe(
      "https://iam.googleapis.com/v2/policies/cloudresourcemanager.googleapis.com%2Fprojects%2F123456789/denypolicies/p2",
    );
  });

  it("creates a deny policy, polls the IAM v2 LRO, and throws explicitly if the LRO returns an error", async () => {
    const policyPayload = {
      displayName: "Deny Antigravity",
      rules: [
        {
          denyRule: {
            deniedPrincipals: ["principalSet://goog/cloudIdentityCustomerId/C01Abc35"],
            deniedPermissions: ["businessaicode.googleapis.com/locations.*"],
          },
        },
      ],
    };

    // Happy path: LRO already done
    gapiRequestMock.mockResolvedValueOnce({
      name: "policies/x/operations/op-1",
      done: true,
      response: { ...policyPayload, name: "policies/x/denypolicies/deny-agy", etag: "etag-1" },
    });

    const created = await createProjectDenyPolicy("123456", "deny-agy", policyPayload);
    expect(created.etag).toBe("etag-1");
    expect(String(gapiRequestMock.mock.calls[0][0])).toContain(
      "/denypolicies?policyId=deny-agy",
    );

    // Negative path: LRO returns error
    gapiRequestMock.mockResolvedValueOnce({
      name: "policies/x/operations/op-2",
      done: true,
      error: { code: 7, message: "PERMISSION_DENIED: missing iam.denypolicies.create" },
    });

    await expect(
      createProjectDenyPolicy("123456", "deny-agy", policyPayload),
    ).rejects.toThrow(/missing iam\.denypolicies\.create/i);
  });

  it("rejects malformed deny policy IDs before issuing network calls", async () => {
    const dummyPolicy = { displayName: "Bad", rules: [] };
    await expect(
      createProjectDenyPolicy("123456", "Invalid_Upper", dummyPolicy),
    ).rejects.toThrow(/Invalid IAM deny policy ID/i);
    await expect(
      updateProjectDenyPolicy("123456", "../traversal", dummyPolicy),
    ).rejects.toThrow(/Invalid IAM deny policy ID/i);
    await expect(deleteProjectDenyPolicy("123456", "-leading-dash")).rejects.toThrow(
      /Invalid IAM deny policy ID/i,
    );
    expect(gapiRequestMock).not.toHaveBeenCalled();
  });

  it("fetches etag when missing on updateProjectDenyPolicy and passes etag on deleteProjectDenyPolicy", async () => {
    gapiRequestMock
      .mockResolvedValueOnce({
        name: "policies/x/denypolicies/deny-agy",
        etag: "server-etag-42",
        rules: [],
      })
      .mockResolvedValueOnce({
        name: "policies/x/operations/op-upd",
        done: true,
        response: {
          name: "policies/x/denypolicies/deny-agy",
          etag: "server-etag-43",
          rules: [],
        },
      });

    const updated = await updateProjectDenyPolicy("123456", "deny-agy", {
      displayName: "Updated",
      rules: [],
    });
    expect(updated.etag).toBe("server-etag-43");
    expect(gapiRequestMock.mock.calls[1][1]).toBe("PUT");
    expect((gapiRequestMock.mock.calls[1][4] as { etag?: string }).etag).toBe("server-etag-42");

    gapiRequestMock.mockResolvedValueOnce({
      name: "policies/x/operations/op-del",
      done: true,
      response: {},
    });
    await deleteProjectDenyPolicy("123456", "deny-agy", "server-etag-43");
    expect(gapiRequestMock.mock.calls[2][1]).toBe("DELETE");
    expect(String(gapiRequestMock.mock.calls[2][0])).toContain("etag=server-etag-43");
  });
});
