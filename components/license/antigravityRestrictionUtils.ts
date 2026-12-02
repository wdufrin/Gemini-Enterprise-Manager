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

import { IamDenyPolicy, IamPolicy } from '../../types';
import { CUSTOM_RESTRICTED_END_USER_ROLE_ID } from '../../utils/iamPolicy';

export const DEFAULT_DENY_POLICY_ID = 'deny-antigravity-non-developers';
export const DEFAULT_DENY_POLICY_DISPLAY_NAME =
  'Deny Antigravity outside approved developer groups';

export const BUSINESS_AI_CODE_WILDCARD_PERMISSION =
  'businessaicode.googleapis.com/locations.*';

export const BUSINESS_AI_CODE_EXPLICIT_PERMISSIONS = [
  'businessaicode.googleapis.com/locations.fetchQuotaStatus',
  'businessaicode.googleapis.com/locations.generateContent',
  'businessaicode.googleapis.com/locations.queryConfiguration',
  'businessaicode.googleapis.com/locations.selfAssignLicense',
  'businessaicode.googleapis.com/locations.sendTelemetry',
] as const;

export const ANTIGRAVITY_PROJECT_PERMISSIONS = [
  'iam.denypolicies.get',
  'iam.denypolicies.create',
  'iam.denypolicies.update',
  'iam.denypolicies.delete',
  'resourcemanager.projects.getIamPolicy',
  'resourcemanager.projects.setIamPolicy',
  'iam.roles.get',
  'iam.roles.create',
  'iam.roles.update',
  'discoveryengine.engines.setIamPolicy',
  'discoveryengine.dataStores.setIamPolicy',
  'discoveryengine.projects.update',
  'serviceusage.services.enable',
] as const;

export const ANTIGRAVITY_ORG_PERMISSIONS = [
  'resourcemanager.organizations.get',
  'resourcemanager.organizations.getIamPolicy',
  'resourcemanager.organizations.setIamPolicy',
  'iam.denypolicies.get',
  'iam.denypolicies.create',
  'iam.denypolicies.update',
  'iam.denypolicies.delete',
] as const;

export const BROAD_BYPASS_ROLES = [
  'roles/discoveryengine.agentspaceUser',
  'roles/discoveryengine.user',
  'roles/discoveryengine.viewer',
  'roles/viewer',
  'roles/editor',
] as const;

export type DenyScopeMode = 'cloud_identity' | 'workforce_pool' | 'custom';
export type ExceptionPrincipalType =
  | 'google_group'
  | 'google_user'
  | 'wif_group'
  | 'wif_subject'
  | 'service_account'
  | 'raw';

export type PermissionMode = 'wildcard' | 'explicit';

const VALID_POLICY_ID_REGEX = /^[a-z0-9][a-z0-9-]{0,62}$/;
const VALID_CUSTOMER_ID_REGEX = /^C[a-zA-Z0-9]{6,20}$/;
const VALID_WORKFORCE_POOL_ID_REGEX = /^[a-z0-9][a-z0-9-]{2,62}$/;
const VALID_PRINCIPAL_IDENTIFIER_REGEX = /^(principal|principalSet):\/\/[^\s]+$/;

export function extractWorkforcePoolId(poolNameOrId: string): string {
  const trimmed = (poolNameOrId || '').trim();
  if (!trimmed) return '';
  const match = trimmed.match(/workforcePools\/([^/]+)/);
  if (match && match[1]) return match[1];
  return trimmed;
}

export function formatDeniedPrincipal(
  mode: DenyScopeMode,
  rawValue: string,
): string {
  const trimmed = (rawValue || '').trim();
  if (!trimmed) return '';

  if (mode === 'cloud_identity') {
    if (trimmed.startsWith('principalSet://goog/cloudIdentityCustomerId/')) {
      return trimmed;
    }
    return `principalSet://goog/cloudIdentityCustomerId/${trimmed}`;
  }

  if (mode === 'workforce_pool') {
    if (trimmed.startsWith('principalSet://iam.googleapis.com/locations/global/workforcePools/')) {
      return trimmed;
    }
    const poolId = extractWorkforcePoolId(trimmed);
    return poolId
      ? `principalSet://iam.googleapis.com/locations/global/workforcePools/${poolId}/*`
      : '';
  }

  return trimmed;
}

export function formatExceptionPrincipal(
  type: ExceptionPrincipalType,
  rawValue: string,
  workforcePoolId?: string,
): string {
  const trimmed = (rawValue || '').trim();
  if (!trimmed) return '';

  if (trimmed.startsWith('principal://') || trimmed.startsWith('principalSet://')) {
    return trimmed;
  }

  const strippedPrefix = trimmed.replace(/^(group:|user:|serviceAccount:)/i, '');

  switch (type) {
    case 'google_group':
      return `principalSet://goog/group/${strippedPrefix}`;
    case 'google_user':
      return `principal://goog/subject/${strippedPrefix}`;
    case 'service_account':
      return `principal://iam.googleapis.com/projects/-/serviceAccounts/${strippedPrefix}`;
    case 'wif_group': {
      const poolId = extractWorkforcePoolId(workforcePoolId || '');
      if (!poolId) return '';
      return `principalSet://iam.googleapis.com/locations/global/workforcePools/${poolId}/group/${strippedPrefix}`;
    }
    case 'wif_subject': {
      const poolId = extractWorkforcePoolId(workforcePoolId || '');
      if (!poolId) return '';
      return `principal://iam.googleapis.com/locations/global/workforcePools/${poolId}/subject/${strippedPrefix}`;
    }
    case 'raw':
    default:
      return trimmed;
  }
}

export interface DenyPolicyValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

export function validateAntigravityDenyConfig(params: {
  policyId: string;
  displayName: string;
  scopeMode: DenyScopeMode;
  scopeValue: string;
  deniedPrincipals: string[];
  exceptionPrincipals: string[];
  deniedPermissions: string[];
  allowPublicAllOverride?: boolean;
}): DenyPolicyValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  const trimmedPolicyId = (params.policyId || '').trim();
  if (!VALID_POLICY_ID_REGEX.test(trimmedPolicyId)) {
    errors.push(
      'Policy ID must be 1–63 lowercase letters, digits, or hyphens and start with a letter or digit.',
    );
  }

  if (!params.displayName.trim()) {
    errors.push('Display name is required.');
  }

  if (params.scopeMode === 'cloud_identity') {
    const rawCustomer = params.scopeValue
      .trim()
      .replace(/^principalSet:\/\/goog\/cloudIdentityCustomerId\//, '');
    if (!rawCustomer) {
      errors.push('Cloud Identity Customer ID is required (e.g., C01Abc35).');
    } else if (!VALID_CUSTOMER_ID_REGEX.test(rawCustomer)) {
      warnings.push(
        `Customer ID "${rawCustomer}" does not match the typical Google Cloud Identity format (starts with "C", e.g., C01Abc35). Verify before deploying.`,
      );
    }
  } else if (params.scopeMode === 'workforce_pool') {
    const poolId = extractWorkforcePoolId(params.scopeValue);
    if (!poolId) {
      errors.push('Workforce Identity Pool ID is required.');
    } else if (!VALID_WORKFORCE_POOL_ID_REGEX.test(poolId)) {
      warnings.push(`Verify Workforce Pool ID "${poolId}" matches your organization pool ID.`);
    }
  }

  if (params.deniedPrincipals.length === 0) {
    errors.push('At least one denied principal set is required.');
  }

  for (const principal of params.deniedPrincipals) {
    if (!VALID_PRINCIPAL_IDENTIFIER_REGEX.test(principal)) {
      errors.push(`Invalid denied principal format: "${principal}". Must start with principal:// or principalSet://.`);
    }
    if (principal === 'principalSet://goog/public:all' && !params.allowPublicAllOverride) {
      errors.push(
        'Using principalSet://goog/public:all blocks GCP service accounts and Google-managed service agents. Scope to your Cloud Identity Customer ID or Workforce Pool instead.',
      );
    }
  }

  for (const exception of params.exceptionPrincipals) {
    if (!VALID_PRINCIPAL_IDENTIFIER_REGEX.test(exception)) {
      errors.push(`Invalid exception principal format: "${exception}". Must start with principal:// or principalSet://.`);
    }
  }

  if (params.deniedPermissions.length === 0) {
    errors.push('At least one businessaicode.googleapis.com permission must be denied.');
  }

  if (params.exceptionPrincipals.length === 0) {
    warnings.push(
      'No exception principals are configured. This will block Antigravity for ALL users in the domain, including developers and Gemini Enterprise admins.',
    );
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
  };
}

export function buildAntigravityDenyPolicy(params: {
  displayName: string;
  deniedPrincipals: string[];
  exceptionPrincipals: string[];
  deniedPermissions: string[];
  etag?: string;
}): IamDenyPolicy {
  const uniqueDenied = Array.from(new Set(params.deniedPrincipals.filter(Boolean)));
  const uniqueExceptions = Array.from(new Set(params.exceptionPrincipals.filter(Boolean)));
  const uniquePermissions = Array.from(new Set(params.deniedPermissions.filter(Boolean)));

  return {
    displayName: params.displayName.trim() || DEFAULT_DENY_POLICY_DISPLAY_NAME,
    ...(params.etag ? { etag: params.etag } : {}),
    rules: [
      {
        description:
          'Block Antigravity (Business AI Code API) for non-developers while preserving Gemini Enterprise App access.',
        denyRule: {
          deniedPrincipals: uniqueDenied,
          ...(uniqueExceptions.length > 0 ? { exceptionPrincipals: uniqueExceptions } : {}),
          deniedPermissions: uniquePermissions,
        },
      },
    ],
  };
}

/**
 * Finds an existing project IAM deny policy whose rules target `businessaicode.googleapis.com`.
 */
export function findAntigravityDenyPolicy(
  policies: IamDenyPolicy[],
): IamDenyPolicy | null {
  for (const policy of policies) {
    const matches = (policy.rules || []).some((rule) =>
      (rule.denyRule?.deniedPermissions || []).some((perm) =>
        perm.toLowerCase().startsWith('businessaicode.googleapis.com/'),
      ),
    );
    if (matches) {
      return policy;
    }
  }
  return null;
}

/**
 * Extracts Google Groups or WIF groups currently holding Gemini Enterprise Admin roles
 * on the project so they can be suggested as exception principals.
 */
export function extractSuggestedAdminExceptions(
  projectPolicy: IamPolicy | null | undefined,
): string[] {
  if (!projectPolicy?.bindings) return [];
  const adminRoles = new Set([
    'roles/discoveryengine.agentspaceAdmin',
    'roles/discoveryengine.admin',
  ]);
  const suggestions = new Set<string>();

  for (const binding of projectPolicy.bindings) {
    if (!adminRoles.has(binding.role)) continue;
    for (const member of binding.members || []) {
      if (member.startsWith('group:')) {
        suggestions.add(`principalSet://goog/group/${member.slice('group:'.length)}`);
      } else if (
        member.startsWith('principalSet://iam.googleapis.com/locations/global/workforcePools/') &&
        member.includes('/group/')
      ) {
        suggestions.add(member);
      }
    }
  }
  return Array.from(suggestions);
}

export interface BroadBypassBinding {
  role: string;
  members: string[];
}

/**
 * Identifies non-service-account principals holding broad project-level roles that bypass
 * Gemini Enterprise Restricted User & resource-level IAM isolation.
 */
export function extractBroadBypassBindings(
  projectPolicy: IamPolicy | null | undefined,
): BroadBypassBinding[] {
  if (!projectPolicy?.bindings) return [];
  const broadRoleSet = new Set<string>(BROAD_BYPASS_ROLES);
  const grouped = new Map<string, Set<string>>();

  for (const binding of projectPolicy.bindings) {
    if (!broadRoleSet.has(binding.role)) continue;
    const humanMembers = (binding.members || []).filter(
      (m) => !m.startsWith('serviceAccount:') && !m.includes('gserviceaccount.com'),
    );
    if (humanMembers.length === 0) continue;
    const bucket = grouped.get(binding.role) || new Set<string>();
    humanMembers.forEach((m) => bucket.add(m));
    grouped.set(binding.role, bucket);
  }

  return Array.from(grouped.entries()).map(([role, members]) => ({
    role,
    members: Array.from(members),
  }));
}

function shellSingleQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

export function generateDenyPolicyGcloudCommand(params: {
  projectIdOrNumber: string;
  policyId: string;
  policy: IamDenyPolicy;
  isUpdate: boolean;
}): string {
  const payloadObj: IamDenyPolicy = {
    displayName: params.policy.displayName,
    ...(params.isUpdate && params.policy.etag ? { etag: params.policy.etag } : {}),
    rules: params.policy.rules,
  };
  const jsonPayload = JSON.stringify(payloadObj, null, 2);
  const verb = params.isUpdate ? 'update' : 'create';
  const attachment = `cloudresourcemanager.googleapis.com/projects/${params.projectIdOrNumber}`;

  return [
    `cat <<'EOF' > antigravity-deny-policy.json`,
    jsonPayload,
    `EOF`,
    ``,
    `gcloud iam policies ${verb} ${shellSingleQuote(params.policyId)} \\`,
    `  --attachment-point=${shellSingleQuote(attachment)} \\`,
    `  --kind=denypolicies \\`,
    `  --policy-file=antigravity-deny-policy.json`,
  ].join('\n');
}

export function generateOrgRoleGrantGcloudCommand(
  organizationId: string,
  userEmail: string,
  role: string,
): string {
  const org = organizationId.trim().replace(/^organizations\//, '') || 'ORGANIZATION_ID';
  const email = userEmail.trim() || 'YOUR_ADMIN_EMAIL@example.com';
  return [
    `gcloud organizations add-iam-policy-binding ${shellSingleQuote(org)} \\`,
    `  --member=${shellSingleQuote(`user:${email}`)} \\`,
    `  --role=${shellSingleQuote(role)}`,
  ].join('\n');
}

export function generateProjectRoleGrantGcloudCommand(
  projectIdOrNumber: string,
  userEmail: string,
  role: string,
): string {
  const project = projectIdOrNumber.trim() || 'PROJECT_ID';
  const email = userEmail.trim() || 'YOUR_ADMIN_EMAIL@example.com';
  return [
    `gcloud projects add-iam-policy-binding ${shellSingleQuote(project)} \\`,
    `  --member=${shellSingleQuote(`user:${email}`)} \\`,
    `  --role=${shellSingleQuote(role)}`,
  ].join('\n');
}

export function generateOption2GranularGcloudCommands(params: {
  projectId: string;
  allUsersGroup: string;
  developerGroup: string;
  notebookLmGroup?: string;
  useCustomRestrictedRole: boolean;
}): string {
  const project = params.projectId.trim() || 'PROJECT_ID';
  const allUsersMember = formatIamV1GroupMember(params.allUsersGroup, 'group:ge-users@example.com');
  const devMember = formatIamV1GroupMember(params.developerGroup, 'group:antigravity-devs@example.com');
  const nlmMember = params.notebookLmGroup?.trim()
    ? formatIamV1GroupMember(params.notebookLmGroup, '')
    : '';

  const restrictedRole = params.useCustomRestrictedRole
    ? `projects/${project}/roles/${CUSTOM_RESTRICTED_END_USER_ROLE_ID}`
    : 'roles/discoveryengine.agentspaceRestrictedUser';

  const lines: string[] = [];

  if (params.useCustomRestrictedRole) {
    lines.push(
      `# 1. Create custom restricted role (excludes dataStores.get / collections.get)`,
      `gcloud iam roles create ${CUSTOM_RESTRICTED_END_USER_ROLE_ID} \\`,
      `  --project=${shellSingleQuote(project)} \\`,
      `  --title="Gemini Enterprise Restricted End User" \\`,
      `  --permissions=discoveryengine.devToolsConfigs.get,discoveryengine.locations.buildAuthorizationUrl`,
      ``,
    );
  }

  lines.push(
    `# ${params.useCustomRestrictedRole ? '2' : '1'}. Grant project-level restricted role to all licensed users`,
    `gcloud projects add-iam-policy-binding ${shellSingleQuote(project)} \\`,
    `  --member=${shellSingleQuote(allUsersMember)} \\`,
    `  --role=${shellSingleQuote(restrictedRole)}`,
    ``,
    `# ${params.useCustomRestrictedRole ? '3' : '2'}. Grant Antigravity (Business AI Code API) roles ONLY to developers`,
    `for ROLE in roles/businessaicode.user roles/cloudaicompanion.user; do`,
    `  gcloud projects add-iam-policy-binding ${shellSingleQuote(project)} \\`,
    `    --member=${shellSingleQuote(devMember)} \\`,
    `    --role="$ROLE"`,
    `done`,
  );

  if (nlmMember) {
    lines.push(
      ``,
      `# Grant NotebookLM access to NotebookLM users`,
      `gcloud projects add-iam-policy-binding ${shellSingleQuote(project)} \\`,
      `  --member=${shellSingleQuote(nlmMember)} \\`,
      `  --role="roles/discoveryengine.notebookLmUser"`,
    );
  }

  lines.push(
    ``,
    `# Final cutover (ONLY AFTER granting app + data store bindings and testing):`,
    `# Remove broad project-level roles (roles/discoveryengine.agentspaceUser, Viewer, Editor)`,
    `gcloud projects remove-iam-policy-binding ${shellSingleQuote(project)} \\`,
    `  --member=${shellSingleQuote(allUsersMember)} \\`,
    `  --role="roles/discoveryengine.agentspaceUser"`,
  );

  return lines.join('\n');
}

export function formatIamV1GroupMember(raw: string, fallback: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return fallback;
  if (
    trimmed.startsWith('group:') ||
    trimmed.startsWith('user:') ||
    trimmed.startsWith('principalSet://') ||
    trimmed.startsWith('principal://')
  ) {
    return trimmed;
  }
  return `group:${trimmed}`;
}
