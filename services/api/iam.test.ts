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

import { checkServiceAccountPermissions } from "./iam";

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
