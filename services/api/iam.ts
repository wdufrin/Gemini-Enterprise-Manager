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

import {
  Config,
  CustomRole,
  IamDenyPolicy,
  IamPolicy,
  Operation,
  OrganizationMetadata,
  ServiceAccount,
  WorkloadIdentityPool,
  WorkloadIdentityProvider,
} from "../../types";
import { gapiRequest, getDiscoveryEngineUrl, DISCOVERY_API_VERSION } from "./core";

const ROLE_PERMISSION_PREFIX_MAP: Record<string, string[]> = {
  "roles/owner": ["*"],
  "roles/editor": ["*"],
  "roles/viewer": [
    "discoveryengine.dataStores.get",
    "discoveryengine.collections.get",
    "bigquery.tables.get",
    "bigquery.datasets.get",
    "storage.objects.get",
    "storage.objects.list",
    "storage.buckets.get",
    "alloydb.instances.get",
    "cloudsql.instances.get",
    "spanner.databases.get",
    "bigtable.tables.get",
    "datastore.entities.get",
    "monitoring.timeSeries.list",
    "serviceconsumermanagement.quota.get",
  ],
  "roles/discoveryengine.serviceAgent": ["discoveryengine.", "bigquery."],
  "roles/discoveryengine.agentspaceAdmin": [
    "discoveryengine.",
    "monitoring.timeSeries.list",
    "serviceconsumermanagement.quota.get",
  ],
  "roles/discoveryengine.admin": [
    "discoveryengine.",
    "monitoring.timeSeries.list",
    "serviceconsumermanagement.quota.get",
  ],
  "roles/discoveryengine.editor": ["discoveryengine."],
  "roles/discoveryengine.viewer": [
    "discoveryengine.dataStores.get",
    "discoveryengine.collections.get",
    "monitoring.timeSeries.list",
    "serviceconsumermanagement.quota.get",
  ],
  "roles/bigquery.admin": ["bigquery."],
  "roles/bigquery.dataEditor": ["bigquery.tables.", "bigquery.datasets.get"],
  "roles/bigquery.dataViewer": [
    "bigquery.tables.get",
    "bigquery.tables.getData",
    "bigquery.tables.list",
    "bigquery.datasets.get",
  ],
  "roles/bigquery.jobUser": ["bigquery.jobs.create"],
  "roles/bigquery.user": ["bigquery.jobs.create", "bigquery.datasets.get", "bigquery.tables.list"],
  "roles/storage.admin": ["storage."],
  "roles/storage.objectAdmin": ["storage.objects.", "storage.buckets.get"],
  "roles/storage.objectCreator": ["storage.objects.create"],
  "roles/storage.objectViewer": ["storage.objects.get", "storage.objects.list", "storage.buckets.get"],
  "roles/alloydb.admin": ["alloydb."],
  "roles/alloydb.client": ["alloydb."],
  "roles/alloydb.viewer": ["alloydb.instances.get", "alloydb.instances.list", "alloydb.clusters.get"],
  "roles/alloydb.databaseUser": ["alloydb.instances.get", "alloydb.databases."],
  "roles/cloudsql.admin": ["cloudsql."],
  "roles/cloudsql.client": ["cloudsql."],
  "roles/cloudsql.viewer": ["cloudsql.instances.get", "cloudsql.instances.list"],
  "roles/cloudsql.instanceUser": ["cloudsql.instances.get", "cloudsql.instances.login"],
  "roles/spanner.admin": ["spanner."],
  "roles/spanner.databaseUser": ["spanner.databases.", "spanner.instances.get"],
  "roles/spanner.databaseReader": [
    "spanner.databases.get",
    "spanner.databases.read",
    "spanner.databases.select",
    "spanner.databases.beginReadOnlyTransaction",
    "spanner.sessions.",
  ],
  "roles/spanner.viewer": ["spanner.databases.get", "spanner.instances.get"],
  "roles/bigtable.admin": ["bigtable."],
  "roles/bigtable.user": ["bigtable.tables.", "bigtable.instances.get", "bigtable.clusters.get"],
  "roles/bigtable.reader": [
    "bigtable.tables.get",
    "bigtable.tables.readRows",
    "bigtable.tables.list",
    "bigtable.instances.get",
  ],
  "roles/bigtable.viewer": ["bigtable.tables.get", "bigtable.tables.list", "bigtable.instances.get"],
  "roles/datastore.owner": ["datastore."],
  "roles/datastore.importExportAdmin": ["datastore."],
  "roles/datastore.user": ["datastore.entities.", "datastore.databases.get", "datastore.indexes."],
  "roles/datastore.viewer": [
    "datastore.entities.get",
    "datastore.entities.list",
    "datastore.databases.get",
  ],
};

const roleGrantsRequirement = (boundRoles: Set<string>, requirement: string): boolean => {
  if (requirement.startsWith("roles/")) {
    return (
      boundRoles.has(requirement) ||
      boundRoles.has("roles/owner") ||
      boundRoles.has("roles/editor")
    );
  }
  for (const role of boundRoles) {
    const patterns = ROLE_PERMISSION_PREFIX_MAP[role];
    if (!patterns) continue;
    for (const pattern of patterns) {
      if (pattern === "*" || pattern === requirement || (pattern.endsWith(".") && requirement.startsWith(pattern))) {
        return true;
      }
    }
  }
  return false;
};

export const checkServiceAccountPermissions = async (
  projectId: string,
  saEmail: string,
  permissions: string[],
): Promise<{ hasAll: boolean; missing: string[]; diagnosticReason?: string }> => {
  const hasRoleIdentifiers = permissions.some((p) => p.startsWith("roles/"));
  const trimmedSaEmail = (saEmail || "").trim();

  if (trimmedSaEmail || hasRoleIdentifiers) {
    let resolvedSaEmail = trimmedSaEmail;
    if (trimmedSaEmail === "discoveryengine-service-agent") {
      if (/^\d+$/.test(projectId)) {
        resolvedSaEmail = `service-${projectId}@gcp-sa-discoveryengine.iam.gserviceaccount.com`;
      } else {
        try {
          const proj = await gapiRequest<{ projectNumber?: string }>(
            `https://cloudresourcemanager.googleapis.com/v1/projects/${projectId}`,
            "GET",
            projectId,
          );
          if (proj?.projectNumber) {
            resolvedSaEmail = `service-${proj.projectNumber}@gcp-sa-discoveryengine.iam.gserviceaccount.com`;
          }
        } catch (projErr: unknown) {
          console.warn(
            `[IAM] Could not resolve projectNumber for ${projectId}; falling back to @gcp-sa-discoveryengine.iam.gserviceaccount.com suffix matching:`,
            projErr,
          );
        }
      }
    }

    let policy: IamPolicy;
    try {
      policy = await getProjectIamPolicy(projectId);
    } catch (err: unknown) {
      const detail = err instanceof Error ? err.message : String(err);
      const targetDesc = resolvedSaEmail || "project IAM bindings";
      throw new Error(
        `Unable to read project IAM policy for ${targetDesc} on project "${projectId}": ${detail}. ` +
          `Grant resourcemanager.projects.getIamPolicy to verify service account permissions (will not fall back to caller testIamPermissions).`,
      );
    }

    const boundRoles = new Set<string>();
    for (const binding of policy.bindings || []) {
      const members = binding.members || [];
      const matchesPrincipal = resolvedSaEmail
        ? members.some((m) =>
            resolvedSaEmail === "discoveryengine-service-agent"
              ? m.endsWith("@gcp-sa-discoveryengine.iam.gserviceaccount.com")
              : m === `serviceAccount:${resolvedSaEmail}` || m === resolvedSaEmail,
          )
        : true;
      if (matchesPrincipal && binding.role) {
        boundRoles.add(binding.role);
      }
    }

    if (boundRoles.size === 0) {
      return {
        hasAll: false,
        missing: [...permissions],
        diagnosticReason: resolvedSaEmail
          ? `No project IAM role bindings found for service account "${resolvedSaEmail}" on project "${projectId}".`
          : `No matching project IAM role bindings found on project "${projectId}".`,
      };
    }

    const missing = permissions.filter((req) => !roleGrantsRequirement(boundRoles, req));
    return {
      hasAll: missing.length === 0,
      missing,
      ...(missing.length > 0
        ? {
            diagnosticReason: `Service account "${resolvedSaEmail || "principal"}" is missing required permissions: ${missing.join(", ")} (bound roles: ${Array.from(boundRoles).join(", ")}).`,
          }
        : {}),
    };
  }

  // Only when no saEmail and no role identifiers are specified: test the human caller's own permissions.
  const response = await gapiRequest<{ permissions?: string[] }>(
    `https://cloudresourcemanager.googleapis.com/v1/projects/${projectId}:testIamPermissions`,
    "POST",
    projectId,
    undefined,
    { permissions },
  );
  const granted = new Set(response.permissions || []);
  const missing = permissions.filter((p) => !granted.has(p));
  return { hasAll: missing.length === 0, missing };
};

export const listServiceAccounts = async (
  projectId: string,
): Promise<ServiceAccount[]> => {
  let allAccounts: ServiceAccount[] = [];
  let pageToken = "";
  do {
    let url = `https://iam.googleapis.com/v1/projects/${projectId}/serviceAccounts?pageSize=100`;
    if (pageToken) url += `&pageToken=${encodeURIComponent(pageToken)}`;
    const response = await gapiRequest<{ accounts?: ServiceAccount[]; nextPageToken?: string }>(url, "GET", projectId);
    if (response.accounts) {
      allAccounts = allAccounts.concat(response.accounts);
    }
    pageToken = response.nextPageToken || "";
  } while (pageToken);
  return allAccounts;
};

export const listWorkloadIdentityPools = async (
  projectId: string,
): Promise<WorkloadIdentityPool[]> => {
  let allPools: WorkloadIdentityPool[] = [];
  let pageToken = "";
  do {
    let url = `https://iam.googleapis.com/v1/projects/${projectId}/locations/global/workloadIdentityPools?pageSize=50`;
    if (pageToken) url += `&pageToken=${encodeURIComponent(pageToken)}`;
    const response = await gapiRequest<{
      workloadIdentityPools?: WorkloadIdentityPool[];
      workforcePools?: WorkloadIdentityPool[];
      nextPageToken?: string;
    }>(url, "GET", projectId);
    const pools = response.workloadIdentityPools || response.workforcePools;
    if (pools) {
      allPools = allPools.concat(
        pools.filter((p) => p.state !== "DELETED"),
      );
    }
    pageToken = response.nextPageToken || "";
  } while (pageToken);
  return allPools;
};

export const getProjectOrganizationId = async (
  projectId: string,
): Promise<string | null> => {
  const ancestry = await gapiRequest<{
    ancestor?: Array<{ resourceId?: { type?: string; id?: string } }>;
  }>(
    `https://cloudresourcemanager.googleapis.com/v1/projects/${encodeURIComponent(projectId)}:getAncestry`,
    "POST",
    projectId,
    undefined,
    {},
    undefined,
    true,
  );
  const orgEntry = (ancestry.ancestor || []).find(
    (a) => a.resourceId?.type === "organization" && a.resourceId?.id,
  );
  return orgEntry?.resourceId?.id || null;
};

export const getOrganizationMetadata = async (
  organizationId: string,
  quotaProjectId?: string,
): Promise<OrganizationMetadata> => {
  const trimmedOrgId = organizationId.trim().replace(/^organizations\//, "");
  if (!trimmedOrgId) {
    throw new Error("Organization ID is required to fetch organization metadata.");
  }
  const response = await gapiRequest<{
    name?: string;
    displayName?: string;
    directoryCustomerId?: string;
    owner?: { directoryCustomerId?: string };
  }>(
    `https://cloudresourcemanager.googleapis.com/v3/organizations/${encodeURIComponent(trimmedOrgId)}`,
    "GET",
    quotaProjectId,
    undefined,
    undefined,
    undefined,
    true,
  );
  return {
    organizationId: trimmedOrgId,
    displayName: response.displayName,
    directoryCustomerId:
      response.directoryCustomerId || response.owner?.directoryCustomerId,
  };
};

export const testOrganizationIamPermissions = async (
  organizationId: string,
  permissions: string[],
  quotaProjectId?: string,
): Promise<string[]> => {
  const trimmedOrgId = organizationId.trim().replace(/^organizations\//, "");
  if (!trimmedOrgId) {
    throw new Error("Organization ID is required to test organization IAM permissions.");
  }
  const response = await gapiRequest<{ permissions?: string[] }>(
    `https://cloudresourcemanager.googleapis.com/v3/organizations/${encodeURIComponent(trimmedOrgId)}:testIamPermissions`,
    "POST",
    quotaProjectId,
    undefined,
    { permissions },
    undefined,
    true,
  );
  return response.permissions || [];
};

export const getOrganizationIamPolicy = async (
  organizationId: string,
  quotaProjectId?: string,
): Promise<IamPolicy> => {
  const trimmedOrgId = organizationId.trim().replace(/^organizations\//, "");
  if (!trimmedOrgId) {
    throw new Error("Organization ID is required to fetch organization IAM policy.");
  }
  return gapiRequest<IamPolicy>(
    `https://cloudresourcemanager.googleapis.com/v3/organizations/${encodeURIComponent(trimmedOrgId)}:getIamPolicy`,
    "POST",
    quotaProjectId,
    undefined,
    { options: { requestedPolicyVersion: 3 } },
  );
};

export const setOrganizationIamPolicy = async (
  organizationId: string,
  policy: IamPolicy,
  quotaProjectId?: string,
): Promise<IamPolicy> => {
  const trimmedOrgId = organizationId.trim().replace(/^organizations\//, "");
  if (!trimmedOrgId) {
    throw new Error("Organization ID is required to update organization IAM policy.");
  }
  return gapiRequest<IamPolicy>(
    `https://cloudresourcemanager.googleapis.com/v3/organizations/${encodeURIComponent(trimmedOrgId)}:setIamPolicy`,
    "POST",
    quotaProjectId,
    undefined,
    { policy },
  );
};

export const listWorkforcePools = async (
  projectId: string,
): Promise<WorkloadIdentityPool[]> => {
  const orgId = await getProjectOrganizationId(projectId);
  if (!orgId) {
    return [];
  }

  let allPools: WorkloadIdentityPool[] = [];
  let pageToken = "";
  do {
    let url = `https://iam.googleapis.com/v1/locations/global/workforcePools?parent=organizations/${encodeURIComponent(orgId)}&pageSize=50`;
    if (pageToken) url += `&pageToken=${encodeURIComponent(pageToken)}`;
    const response = await gapiRequest<{
      workforcePools?: WorkloadIdentityPool[];
      nextPageToken?: string;
    }>(url, "GET", projectId);
    if (response.workforcePools) {
      allPools = allPools.concat(
        response.workforcePools.filter((p) => p.state !== "DELETED"),
      );
    }
    pageToken = response.nextPageToken || "";
  } while (pageToken);
  return allPools;
};

export const listWorkloadIdentityProviders = async (
  poolName: string,
  projectId: string,
): Promise<WorkloadIdentityProvider[]> => {
  let allProviders: WorkloadIdentityProvider[] = [];
  let pageToken = "";
  do {
    let url = `https://iam.googleapis.com/v1/${poolName}/providers?pageSize=50`;
    if (pageToken) url += `&pageToken=${encodeURIComponent(pageToken)}`;
    const response = await gapiRequest<{
      workloadIdentityProviders?: WorkloadIdentityProvider[];
      workforcePoolProviders?: WorkloadIdentityProvider[];
      nextPageToken?: string;
    }>(url, "GET", projectId);
    const providers = response.workloadIdentityProviders || response.workforcePoolProviders;
    if (providers) {
      allProviders = allProviders.concat(
        providers.filter((p) => p.state !== "DELETED"),
      );
    }
    pageToken = response.nextPageToken || "";
  } while (pageToken);
  return allProviders;
};

export const getServiceAccountIamPolicy = async (
  saEmail: string,
  projectId: string,
): Promise<IamPolicy> => {
  const url = `https://iam.googleapis.com/v1/projects/-/serviceAccounts/${saEmail}:getIamPolicy`;
  return gapiRequest<IamPolicy>(url, "POST", projectId, undefined, {});
};

export const getProjectIamPolicy = async (projectId: string): Promise<IamPolicy> => {
  const url = `https://cloudresourcemanager.googleapis.com/v1/projects/${projectId}:getIamPolicy`;
  return gapiRequest<IamPolicy>(url, "POST", projectId, undefined, {
    options: { requestedPolicyVersion: 3 },
  });
};

export const setProjectIamPolicy = async (
  projectId: string,
  policy: IamPolicy,
): Promise<IamPolicy> => {
  const url = `https://cloudresourcemanager.googleapis.com/v1/projects/${projectId}:setIamPolicy`;
  return gapiRequest<IamPolicy>(url, "POST", projectId, undefined, { policy });
};

export const getCustomRole = async (
  projectId: string,
  roleId: string,
): Promise<CustomRole> => {
  const url = `https://iam.googleapis.com/v1/projects/${projectId}/roles/${roleId}`;
  return gapiRequest<CustomRole>(url, "GET", projectId, undefined, undefined, undefined, true);
};

export const createCustomRole = async (
  projectId: string,
  roleId: string,
  roleData: {
    title: string;
    description: string;
    stage?: string;
    includedPermissions: string[];
  },
): Promise<CustomRole> => {
  const url = `https://iam.googleapis.com/v1/projects/${projectId}/roles`;
  return gapiRequest<CustomRole>(url, "POST", projectId, undefined, {
    roleId,
    role: {
      title: roleData.title,
      description: roleData.description,
      stage: roleData.stage || "GA",
      includedPermissions: roleData.includedPermissions,
    },
  });
};

export const updateCustomRole = async (
  projectId: string,
  roleId: string,
  roleData: {
    title: string;
    description: string;
    stage?: string;
    includedPermissions: string[];
    etag?: string;
  },
): Promise<CustomRole> => {
  const updateMask = "title,description,stage,includedPermissions";
  const url = `https://iam.googleapis.com/v1/projects/${projectId}/roles/${roleId}?updateMask=${updateMask}`;
  return gapiRequest<CustomRole>(url, "PATCH", projectId, undefined, {
    title: roleData.title,
    description: roleData.description,
    stage: roleData.stage || "GA",
    includedPermissions: roleData.includedPermissions,
    ...(roleData.etag ? { etag: roleData.etag } : {}),
  });
};

export const undeleteCustomRole = async (
  projectId: string,
  roleId: string,
): Promise<CustomRole> => {
  const url = `https://iam.googleapis.com/v1/projects/${projectId}/roles/${roleId}:undelete`;
  return gapiRequest<CustomRole>(url, "POST", projectId, undefined, {});
};

export const testProjectIamPermissions = async (
  projectId: string,
  permissions: string[],
): Promise<string[]> => {
  const response = await gapiRequest<{ permissions?: string[] }>(
    `https://cloudresourcemanager.googleapis.com/v1/projects/${projectId}:testIamPermissions`,
    "POST",
    projectId,
    undefined,
    { permissions },
    undefined,
    true,
  );
  return response.permissions || [];
};

export const getAgentIamPolicy = async (name: string, config: Config): Promise<IamPolicy> => {
  const baseUrl = getDiscoveryEngineUrl(config.appLocation);
  const url = `${baseUrl}/${DISCOVERY_API_VERSION}/${name}:getIamPolicy`;
  return gapiRequest<IamPolicy>(url, "GET", config.projectId);
};

export const setAgentIamPolicy = async (
  name: string,
  policy: IamPolicy,
  config: Config,
): Promise<IamPolicy> => {
  const baseUrl = getDiscoveryEngineUrl(config.appLocation);
  const url = `${baseUrl}/${DISCOVERY_API_VERSION}/${name}:setIamPolicy`;

  // Read-modify-write concurrency protection: if etag is missing, fetch current policy first to obtain etag.
  // Propagate non-404 errors rather than silently overwriting concurrent IAM policy changes without an etag.
  let finalPolicy: IamPolicy = { ...policy };
  if (!finalPolicy.etag) {
    try {
      const current = await getAgentIamPolicy(name, config);
      if (current?.etag) {
        finalPolicy = { ...finalPolicy, etag: current.etag };
      }
    } catch (fetchErr: unknown) {
      const status =
        typeof fetchErr === "object" && fetchErr !== null && "status" in fetchErr
          ? (fetchErr as { status?: number }).status
          : undefined;
      if (status !== 404) {
        throw new Error(
          `Failed to read current agent IAM policy etag before setIamPolicy: ${
            fetchErr instanceof Error ? fetchErr.message : String(fetchErr)
          }`,
        );
      }
    }
  }

  return gapiRequest<IamPolicy>(url, "POST", config.projectId, undefined, { policy: finalPolicy });
};

const VALID_DENY_POLICY_ID_REGEX = /^[a-z0-9][a-z0-9-]{0,62}$/;

/**
 * Builds the URL-encoded IAM v2 attachment point for a GCP project
 * (`cloudresourcemanager.googleapis.com%2Fprojects%2F{projectIdOrNumber}`).
 */
export const buildProjectDenyPolicyAttachmentPoint = (
  projectIdOrNumber: string,
): string => {
  const trimmed = (projectIdOrNumber || "").trim();
  if (!trimmed) {
    throw new Error("Project ID or number is required for IAM deny policy operations.");
  }
  return encodeURIComponent(`cloudresourcemanager.googleapis.com/projects/${trimmed}`);
};

/**
 * Extracts the trailing `policyId` segment from an IAM v2 policy resource name
 * (`policies/{attachmentPoint}/denypolicies/{policyId}`).
 */
export const extractDenyPolicyId = (policyName?: string): string => {
  if (!policyName) return "";
  const parts = policyName.split("/");
  return parts[parts.length - 1] || "";
};

const validateDenyPolicyId = (policyId: string): string => {
  const trimmed = (policyId || "").trim();
  if (!VALID_DENY_POLICY_ID_REGEX.test(trimmed)) {
    throw new Error(
      `Invalid IAM deny policy ID "${policyId}". Policy IDs must be 1-63 lowercase letters, digits, or hyphens and start with a letter or digit.`,
    );
  }
  return trimmed;
};

/**
 * Polls an IAM v2 Long-Running Operation (`policies/.../operations/...`) until completion.
 */
export const pollIamV2Operation = async <T = IamDenyPolicy>(
  operation: Operation<T>,
  quotaProjectId: string,
  maxAttempts: number = 25,
  delayMs: number = 1000,
): Promise<T | undefined> => {
  let current = operation;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (current.done) {
      if (current.error) {
        throw new Error(
          current.error.message ||
            `IAM deny policy operation failed (code ${current.error.code ?? "unknown"}).`,
        );
      }
      return current.response;
    }
    if (!current.name) {
      throw new Error("IAM v2 operation response is missing an operation name.");
    }
    if (delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
    const opPath = current.name.replace(/^\/+/, "");
    current = await gapiRequest<Operation<T>>(
      `https://iam.googleapis.com/v2/${opPath}`,
      "GET",
      quotaProjectId,
    );
  }
  if (current.done) {
    if (current.error) {
      throw new Error(
        current.error.message ||
          `IAM deny policy operation failed (code ${current.error.code ?? "unknown"}).`,
      );
    }
    return current.response;
  }
  throw new Error(
    `Timed out waiting for IAM deny policy operation "${current.name}" to complete.`,
  );
};

/**
 * Lists all IAM v2 Deny Policies attached to the specified GCP project.
 *
 * NOTE: IAM v2 `policies.listPolicies` only returns policy metadata (`name`, `uid`,
 * `displayName`, timestamps) and omits `rules` and `etag`. When `hydrateRules` is
 * `true` (default), each policy lacking `rules` is fetched via `getProjectDenyPolicy`
 * so callers receive full `rules` and `etag` values (GCP limits projects to <=5 deny policies).
 */
export const listProjectDenyPolicies = async (
  projectIdOrNumber: string,
  options?: { hydrateRules?: boolean },
): Promise<IamDenyPolicy[]> => {
  const attachmentPoint = buildProjectDenyPolicyAttachmentPoint(projectIdOrNumber);
  const hydrateRules = options?.hydrateRules !== false;
  let allPolicies: IamDenyPolicy[] = [];
  let pageToken = "";
  do {
    let url = `https://iam.googleapis.com/v2/policies/${attachmentPoint}/denypolicies?pageSize=50`;
    if (pageToken) url += `&pageToken=${encodeURIComponent(pageToken)}`;
    const response = await gapiRequest<{
      policies?: IamDenyPolicy[];
      nextPageToken?: string;
    }>(url, "GET", projectIdOrNumber);
    if (response.policies) {
      allPolicies = allPolicies.concat(response.policies);
    }
    pageToken = response.nextPageToken || "";
  } while (pageToken);

  if (!hydrateRules || allPolicies.length === 0) {
    return allPolicies;
  }

  return Promise.all(
    allPolicies.map(async (policy) => {
      if (Array.isArray(policy.rules) && policy.etag) {
        return policy;
      }
      const policyId = extractDenyPolicyId(policy.name);
      if (!policyId) {
        return policy;
      }
      return getProjectDenyPolicy(projectIdOrNumber, policyId);
    }),
  );
};

/**
 * Fetches a single IAM v2 Deny Policy attached to the specified GCP project.
 */
export const getProjectDenyPolicy = async (
  projectIdOrNumber: string,
  policyId: string,
): Promise<IamDenyPolicy> => {
  const attachmentPoint = buildProjectDenyPolicyAttachmentPoint(projectIdOrNumber);
  const validId = validateDenyPolicyId(policyId);
  const url = `https://iam.googleapis.com/v2/policies/${attachmentPoint}/denypolicies/${encodeURIComponent(validId)}`;
  return gapiRequest<IamDenyPolicy>(url, "GET", projectIdOrNumber);
};

/**
 * Creates a new IAM v2 Deny Policy on the specified GCP project and waits for the LRO.
 */
export const createProjectDenyPolicy = async (
  projectIdOrNumber: string,
  policyId: string,
  policy: IamDenyPolicy,
): Promise<IamDenyPolicy> => {
  const attachmentPoint = buildProjectDenyPolicyAttachmentPoint(projectIdOrNumber);
  const validId = validateDenyPolicyId(policyId);
  const url = `https://iam.googleapis.com/v2/policies/${attachmentPoint}/denypolicies?policyId=${encodeURIComponent(validId)}`;
  const op = await gapiRequest<Operation<IamDenyPolicy>>(
    url,
    "POST",
    projectIdOrNumber,
    undefined,
    policy,
  );
  const resolved = await pollIamV2Operation<IamDenyPolicy>(op, projectIdOrNumber);
  return resolved || (await getProjectDenyPolicy(projectIdOrNumber, validId));
};

/**
 * Updates an existing IAM v2 Deny Policy on the specified GCP project with etag protection
 * and waits for the LRO.
 */
export const updateProjectDenyPolicy = async (
  projectIdOrNumber: string,
  policyId: string,
  policy: IamDenyPolicy,
): Promise<IamDenyPolicy> => {
  const attachmentPoint = buildProjectDenyPolicyAttachmentPoint(projectIdOrNumber);
  const validId = validateDenyPolicyId(policyId);
  let payload: IamDenyPolicy = { ...policy };
  if (!payload.etag) {
    const existing = await getProjectDenyPolicy(projectIdOrNumber, validId);
    if (existing?.etag) {
      payload = { ...payload, etag: existing.etag };
    }
  }
  const url = `https://iam.googleapis.com/v2/policies/${attachmentPoint}/denypolicies/${encodeURIComponent(validId)}`;
  const op = await gapiRequest<Operation<IamDenyPolicy>>(
    url,
    "PUT",
    projectIdOrNumber,
    undefined,
    payload,
  );
  const resolved = await pollIamV2Operation<IamDenyPolicy>(op, projectIdOrNumber);
  return resolved || (await getProjectDenyPolicy(projectIdOrNumber, validId));
};

/**
 * Deletes an IAM v2 Deny Policy attached to the specified GCP project and waits for the LRO.
 */
export const deleteProjectDenyPolicy = async (
  projectIdOrNumber: string,
  policyId: string,
  etag?: string,
): Promise<void> => {
  const attachmentPoint = buildProjectDenyPolicyAttachmentPoint(projectIdOrNumber);
  const validId = validateDenyPolicyId(policyId);
  let url = `https://iam.googleapis.com/v2/policies/${attachmentPoint}/denypolicies/${encodeURIComponent(validId)}`;
  if (etag) {
    url += `?etag=${encodeURIComponent(etag)}`;
  }
  const op = await gapiRequest<Operation<Record<string, unknown>>>(
    url,
    "DELETE",
    projectIdOrNumber,
  );
  await pollIamV2Operation(op, projectIdOrNumber);
};
