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

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import * as api from '../../services/apiService';
import {
  IamDenyPolicy,
  IamPolicy,
  OrganizationMetadata,
  Page,
  UserProfile,
  WorkloadIdentityPool,
} from '../../types';
import { useToast } from '../../context/ToastContext';
import { toErrorMessage } from '../../utils/errors';
import {
  addMemberToRoles,
  buildCustomRestrictedRoleName,
  CUSTOM_RESTRICTED_END_USER_ROLE_ID,
  ensureCustomRestrictedProjectRole,
  extractDataStoreAccessControlEnabled,
  retryIamReadModifyWrite,
} from '../../utils/iamPolicy';
import ConfirmationModal from '../ConfirmationModal';
import Spinner from '../Spinner';
import {
  ANTIGRAVITY_ORG_PERMISSIONS,
  ANTIGRAVITY_PROJECT_PERMISSIONS,
  BroadBypassBinding,
  buildAntigravityDenyPolicy,
  BUSINESS_AI_CODE_EXPLICIT_PERMISSIONS,
  BUSINESS_AI_CODE_WILDCARD_PERMISSION,
  DEFAULT_DENY_POLICY_DISPLAY_NAME,
  DEFAULT_DENY_POLICY_ID,
  DenyScopeMode,
  ExceptionPrincipalType,
  extractBroadBypassBindings,
  extractSuggestedAdminExceptions,
  extractWorkforcePoolId,
  findAntigravityDenyPolicy,
  formatDeniedPrincipal,
  formatExceptionPrincipal,
  formatIamV1GroupMember,
  generateDenyPolicyGcloudCommand,
  generateOption2GranularGcloudCommands,
  generateOrgRoleGrantGcloudCommand,
  generateProjectRoleGrantGcloudCommand,
  PermissionMode,
  validateAntigravityDenyConfig,
} from './antigravityRestrictionUtils';

export interface RestrictAntigravityTabProps {
  projectNumber: string;
  projectId?: string;
  appLocation: string;
  userProfile?: UserProfile | null;
  onNavigate?: (page: Page, context?: unknown) => void;
}

type StrategyOption = 'deny_policy' | 'restricted_user';

interface PermissionGap {
  id: string;
  title: string;
  scope: 'organization' | 'project' | 'api';
  missingPermissions: string[];
  requiredRole?: string;
  affectedActions: string;
  canAutoFix: boolean;
  fixCommand: string;
  autoFixLabel?: string;
}

interface PendingAutoFix {
  gap: PermissionGap;
  targetEmail: string;
}

export const RestrictAntigravityTab: React.FC<RestrictAntigravityTabProps> = ({
  projectNumber,
  projectId,
  appLocation,
  userProfile,
  onNavigate,
}) => {
  const { toast } = useToast();
  const effectiveProject = (projectId || projectNumber || '').trim();
  const denyAttachmentTarget = (projectNumber || projectId || '').trim();

  // --- Active strategy ---
  const [strategy, setStrategy] = useState<StrategyOption>('deny_policy');

  // --- Pre-flight & Discovery state ---
  const [isCheckingPreflight, setIsCheckingPreflight] = useState(false);
  const [preflightError, setPreflightError] = useState<string | null>(null);
  const [grantedProjectPerms, setGrantedProjectPerms] = useState<Set<string>>(new Set());
  const [grantedOrgPerms, setGrantedOrgPerms] = useState<Set<string>>(new Set());
  const [projectPermCheckRan, setProjectPermCheckRan] = useState(false);
  const [orgId, setOrgId] = useState<string | null>(null);
  const [orgMetadata, setOrgMetadata] = useState<OrganizationMetadata | null>(null);
  const [workforcePools, setWorkforcePools] = useState<WorkloadIdentityPool[]>([]);
  const [detectedIdpType, setDetectedIdpType] = useState<'GSUITE' | 'THIRD_PARTY' | 'UNKNOWN'>('UNKNOWN');
  const [devToolsEnabled, setDevToolsEnabled] = useState<boolean | null>(null);
  const [iamApiEnabled, setIamApiEnabled] = useState<boolean | null>(null);
  const [dataStoreAclEnabled, setDataStoreAclEnabled] = useState<boolean | null>(null);
  const [projectIamPolicy, setProjectIamPolicy] = useState<IamPolicy | null>(null);

  // --- Option 1: IAM Deny Policy state ---
  const [existingDenyPolicy, setExistingDenyPolicy] = useState<IamDenyPolicy | null>(null);
  const [policyId, setPolicyId] = useState(DEFAULT_DENY_POLICY_ID);
  const [displayName, setDisplayName] = useState(DEFAULT_DENY_POLICY_DISPLAY_NAME);
  const [scopeMode, setScopeMode] = useState<DenyScopeMode>('cloud_identity');
  const [customerIdInput, setCustomerIdInput] = useState('');
  const [selectedWorkforcePoolId, setSelectedWorkforcePoolId] = useState('');
  const [customDeniedPrincipalInput, setCustomDeniedPrincipalInput] = useState('');
  const [exceptionPrincipals, setExceptionPrincipals] = useState<string[]>([]);
  const [newExceptionType, setNewExceptionType] = useState<ExceptionPrincipalType>('google_group');
  const [newExceptionInput, setNewExceptionInput] = useState('');
  const [permissionMode, setPermissionMode] = useState<PermissionMode>('wildcard');
  const [isDeployingDeny, setIsDeployingDeny] = useState(false);
  const [showDeployDenyConfirm, setShowDeployDenyConfirm] = useState(false);
  const [isDeletingDeny, setIsDeletingDeny] = useState(false);
  const [showDeleteDenyConfirm, setShowDeleteDenyConfirm] = useState(false);
  const [showCliPreview, setShowCliPreview] = useState(false);

  // --- Option 2: Granular Restricted User state ---
  const [allUsersGroup, setAllUsersGroup] = useState('');
  const [developerGroup, setDeveloperGroup] = useState('');
  const [notebookLmGroup, setNotebookLmGroup] = useState('');
  const [useCustomRestrictedRole, setUseCustomRestrictedRole] = useState(false);
  const [isCreatingCustomRole, setIsCreatingCustomRole] = useState(false);
  const [isApplyingOption2Roles, setIsApplyingOption2Roles] = useState(false);
  const [isUpdatingRac, setIsUpdatingRac] = useState(false);
  const [showOption2ApplyConfirm, setShowOption2ApplyConfirm] = useState(false);

  // --- Auto-Fix Modal state ---
  const [pendingAutoFix, setPendingAutoFix] = useState<PendingAutoFix | null>(null);
  const [autoFixEmailInput, setAutoFixEmailInput] = useState(userProfile?.email || '');
  const [isRunningAutoFix, setIsRunningAutoFix] = useState(false);

  useEffect(() => {
    if (userProfile?.email && !autoFixEmailInput) {
      setAutoFixEmailInput(userProfile.email);
    }
  }, [userProfile?.email, autoFixEmailInput]);

  // Derived capability booleans (merge project & parent-org testIamPermissions for org-scoped deny permissions)
  const hasDenyPermission = useCallback(
    (perm: string) => grantedProjectPerms.has(perm) || grantedOrgPerms.has(perm),
    [grantedProjectPerms, grantedOrgPerms],
  );
  const canGetDenyPolicies = hasDenyPermission('iam.denypolicies.get');
  const canCreateDenyPolicies = hasDenyPermission('iam.denypolicies.create');
  const canUpdateDenyPolicies = hasDenyPermission('iam.denypolicies.update');
  const canDeleteDenyPolicies = hasDenyPermission('iam.denypolicies.delete');
  const canManageDenyPolicies = existingDenyPolicy
    ? canUpdateDenyPolicies
    : canCreateDenyPolicies;

  const canReadProjectIam = grantedProjectPerms.has('resourcemanager.projects.getIamPolicy');
  const canEditProjectIam = grantedProjectPerms.has('resourcemanager.projects.setIamPolicy');
  const canManageCustomRoles =
    grantedProjectPerms.has('iam.roles.create') && grantedProjectPerms.has('iam.roles.get');
  const canUpdateRac = grantedProjectPerms.has('discoveryengine.projects.update');
  const canEnableApis = grantedProjectPerms.has('serviceusage.services.enable');
  const canEditOrgIam =
    Boolean(orgId) &&
    grantedOrgPerms.has('resourcemanager.organizations.getIamPolicy') &&
    grantedOrgPerms.has('resourcemanager.organizations.setIamPolicy');

  const hydrateFromExistingDenyPolicy = useCallback((policy: IamDenyPolicy) => {
    const extractedId = api.extractDenyPolicyId(policy.name);
    if (extractedId) setPolicyId(extractedId);
    if (policy.displayName) setDisplayName(policy.displayName);

    const matchingRule = (policy.rules || []).find((r) =>
      (r.denyRule?.deniedPermissions || []).some((p) =>
        p.toLowerCase().startsWith('businessaicode.googleapis.com/'),
      ),
    );
    const denyRule = matchingRule?.denyRule;
    if (!denyRule) return;

    const firstDenied = denyRule.deniedPrincipals?.[0] || '';
    if (firstDenied.startsWith('principalSet://goog/cloudIdentityCustomerId/')) {
      setScopeMode('cloud_identity');
      setCustomerIdInput(
        firstDenied.slice('principalSet://goog/cloudIdentityCustomerId/'.length),
      );
      setNewExceptionType('google_group');
    } else if (
      firstDenied.startsWith('principalSet://iam.googleapis.com/locations/global/workforcePools/')
    ) {
      setScopeMode('workforce_pool');
      setSelectedWorkforcePoolId(extractWorkforcePoolId(firstDenied));
      setNewExceptionType('wif_group');
    } else if (firstDenied) {
      setScopeMode('custom');
      setCustomDeniedPrincipalInput(firstDenied);
    }

    setExceptionPrincipals(denyRule.exceptionPrincipals || []);
    const perms = denyRule.deniedPermissions || [];
    if (perms.includes(BUSINESS_AI_CODE_WILDCARD_PERMISSION) || perms.includes('businessaicode.googleapis.com/*.*')) {
      setPermissionMode('wildcard');
    } else if (perms.length > 0) {
      setPermissionMode('explicit');
    }
  }, []);

  const runPreflightAndDiscovery = useCallback(async () => {
    if (!effectiveProject) return;
    setIsCheckingPreflight(true);
    setPreflightError(null);

    try {
      const [
        projPermsRes,
        orgIdRes,
        aclRes,
        devToolsRes,
        apiCheckRes,
        projConfigRes,
      ] = await Promise.allSettled([
        api.testProjectIamPermissions(effectiveProject, [...ANTIGRAVITY_PROJECT_PERMISSIONS]),
        api.getProjectOrganizationId(effectiveProject),
        api.getAclConfig({
          projectId: effectiveProject,
          appLocation,
          collectionId: 'default_collection',
          appId: '',
        }),
        api.getDevToolsConfig({ projectId: effectiveProject, appLocation }, true),
        api.validateEnabledApis(effectiveProject),
        api.getDiscoveryProjectConfig(effectiveProject, appLocation),
      ]);

      let nextProjPerms = new Set<string>();
      if (projPermsRes.status === 'fulfilled') {
        nextProjPerms = new Set(projPermsRes.value);
        setGrantedProjectPerms(nextProjPerms);
        setProjectPermCheckRan(true);
      } else {
        setProjectPermCheckRan(false);
        setPreflightError(
          `Could not run project permission pre-flight check: ${toErrorMessage(projPermsRes.reason)}`,
        );
      }

      if (apiCheckRes.status === 'fulfilled') {
        setIamApiEnabled(apiCheckRes.value.enabled.includes('iam.googleapis.com'));
      } else {
        setIamApiEnabled(null);
      }

      if (devToolsRes.status === 'fulfilled') {
        setDevToolsEnabled(Boolean(devToolsRes.value?.devToolsEnabled));
      } else {
        setDevToolsEnabled(null);
      }

      if (projConfigRes.status === 'fulfilled') {
        setDataStoreAclEnabled(extractDataStoreAccessControlEnabled(projConfigRes.value));
      } else {
        setDataStoreAclEnabled(null);
      }

      let idpType: 'GSUITE' | 'THIRD_PARTY' | 'UNKNOWN' = 'UNKNOWN';
      let aclWorkforcePoolId = '';
      if (aclRes.status === 'fulfilled') {
        const rawType = aclRes.value?.idpConfig?.idpType;
        if (rawType === 'THIRD_PARTY') {
          idpType = 'THIRD_PARTY';
          const extCfg = aclRes.value?.idpConfig?.externalIdpConfig;
          if (extCfg?.workforcePoolName) {
            aclWorkforcePoolId = extractWorkforcePoolId(extCfg.workforcePoolName);
          }
        } else if (rawType === 'GSUITE') {
          idpType = 'GSUITE';
        }
      }
      setDetectedIdpType(idpType);

      const resolvedOrgId = orgIdRes.status === 'fulfilled' ? orgIdRes.value : null;
      setOrgId(resolvedOrgId);

      // Follow-up discovery that depends on orgId and granted project permissions
      const secondaryPromises: Promise<void>[] = [];
      let nextOrgPerms = new Set<string>();

      if (resolvedOrgId) {
        secondaryPromises.push(
          api
            .testOrganizationIamPermissions(
              resolvedOrgId,
              [...ANTIGRAVITY_ORG_PERMISSIONS],
              effectiveProject,
            )
            .then((perms) => {
              nextOrgPerms = new Set(perms);
              setGrantedOrgPerms(nextOrgPerms);
            })
            .catch((err) => {
              console.warn('[RestrictAntigravity] Org permission check failed:', err);
              setGrantedOrgPerms(new Set());
            }),
        );

        secondaryPromises.push(
          api
            .getOrganizationMetadata(resolvedOrgId, effectiveProject)
            .then((meta) => {
              setOrgMetadata(meta);
              if (meta.directoryCustomerId) {
                setCustomerIdInput((prev) => prev || meta.directoryCustomerId || '');
              }
            })
            .catch((err) => {
              console.warn('[RestrictAntigravity] Org metadata lookup failed:', err);
              setOrgMetadata(null);
            }),
        );

        secondaryPromises.push(
          api
            .listWorkforcePools(effectiveProject)
            .then((pools) => {
              setWorkforcePools(pools);
              if (aclWorkforcePoolId) {
                setSelectedWorkforcePoolId((prev) => prev || aclWorkforcePoolId);
              } else if (pools.length > 0) {
                const firstId = extractWorkforcePoolId(pools[0].name);
                setSelectedWorkforcePoolId((prev) => prev || firstId);
              }
            })
            .catch((err) => {
              console.warn('[RestrictAntigravity] Workforce pool listing failed:', err);
              setWorkforcePools([]);
            }),
        );
      } else {
        setGrantedOrgPerms(new Set());
        setOrgMetadata(null);
        setWorkforcePools([]);
      }

      if (nextProjPerms.has('resourcemanager.projects.getIamPolicy')) {
        secondaryPromises.push(
          api
            .getProjectIamPolicy(effectiveProject)
            .then((policy) => setProjectIamPolicy(policy))
            .catch((err) => {
              console.warn('[RestrictAntigravity] Project IAM policy fetch failed:', err);
              setProjectIamPolicy(null);
            }),
        );
      } else {
        setProjectIamPolicy(null);
      }

      await Promise.all(secondaryPromises);

      // Check existing deny policies after both project & org permission checks finish
      let foundExistingPolicy: IamDenyPolicy | null = null;
      if (
        (nextProjPerms.has('iam.denypolicies.get') || nextOrgPerms.has('iam.denypolicies.get')) &&
        denyAttachmentTarget
      ) {
        try {
          const policies = await api.listProjectDenyPolicies(denyAttachmentTarget);
          foundExistingPolicy = findAntigravityDenyPolicy(policies);
          setExistingDenyPolicy(foundExistingPolicy);
          if (foundExistingPolicy) {
            hydrateFromExistingDenyPolicy(foundExistingPolicy);
          }
        } catch (err) {
          console.warn('[RestrictAntigravity] Deny policies list failed:', err);
          setExistingDenyPolicy(null);
        }
      } else {
        setExistingDenyPolicy(null);
      }

      // If no existing policy overrides scopeMode, align default mode with detected IdP
      if (!foundExistingPolicy && idpType === 'THIRD_PARTY') {
        setScopeMode('workforce_pool');
        setNewExceptionType('wif_group');
        if (aclWorkforcePoolId) {
          setSelectedWorkforcePoolId((prev) => prev || aclWorkforcePoolId);
        }
      }
    } finally {
      setIsCheckingPreflight(false);
    }
  }, [effectiveProject, denyAttachmentTarget, appLocation, hydrateFromExistingDenyPolicy]);

  useEffect(() => {
    void runPreflightAndDiscovery();
  }, [runPreflightAndDiscovery]);

  // --- Computed permission gaps ---
  const permissionGaps = useMemo<PermissionGap[]>(() => {
    if (!projectPermCheckRan) return [];
    const gaps: PermissionGap[] = [];
    const callerEmail = autoFixEmailInput || userProfile?.email || 'YOUR_ADMIN_EMAIL@example.com';

    if (iamApiEnabled === false) {
      gaps.push({
        id: 'iam_api_disabled',
        title: 'Identity and Access Management (IAM) API is disabled',
        scope: 'api',
        missingPermissions: ['iam.googleapis.com'],
        affectedActions: 'Deploying IAM Deny Policies and managing custom IAM roles',
        canAutoFix: canEnableApis,
        autoFixLabel: 'Enable iam.googleapis.com',
        fixCommand: `gcloud services enable iam.googleapis.com --project=${effectiveProject || 'PROJECT_ID'}`,
      });
    }

    const missingDenyPerms = [
      'iam.denypolicies.get',
      'iam.denypolicies.create',
      'iam.denypolicies.update',
      'iam.denypolicies.delete',
    ].filter((p) => !hasDenyPermission(p));

    if (missingDenyPerms.length > 0) {
      gaps.push({
        id: 'deny_admin',
        title: 'Missing IAM Deny Admin (roles/iam.denyAdmin)',
        scope: 'organization',
        missingPermissions: missingDenyPerms,
        requiredRole: 'roles/iam.denyAdmin',
        affectedActions:
          'Option 1 live actions (Deploy, Update, and Delete IAM Deny Policies). Note: Project Owner (roles/owner) only includes read-only iam.denypolicies.get/list — Google Cloud requires roles/iam.denyAdmin granted at the Organization level to create or modify deny policies. Policy builder & gcloud CLI export remain available.',
        canAutoFix: canEditOrgIam,
        autoFixLabel: orgId ? `Grant roles/iam.denyAdmin on org ${orgId}` : undefined,
        fixCommand: generateOrgRoleGrantGcloudCommand(
          orgId || 'ORGANIZATION_ID',
          callerEmail,
          'roles/iam.denyAdmin',
        ),
      });
    }

    const missingProjIamPerms = [
      'resourcemanager.projects.getIamPolicy',
      'resourcemanager.projects.setIamPolicy',
    ].filter((p) => !grantedProjectPerms.has(p));

    if (missingProjIamPerms.length > 0) {
      gaps.push({
        id: 'project_iam_admin',
        title: 'Missing Project IAM Admin (roles/resourcemanager.projectIamAdmin)',
        scope: 'project',
        missingPermissions: missingProjIamPerms,
        requiredRole: 'roles/resourcemanager.projectIamAdmin',
        affectedActions:
          'Option 2 broad-role audit, admin group suggestions, and 1-click project role bindings.',
        canAutoFix: false,
        fixCommand: generateProjectRoleGrantGcloudCommand(
          effectiveProject,
          callerEmail,
          'roles/resourcemanager.projectIamAdmin',
        ),
      });
    }

    const missingRoleAdminPerms = ['iam.roles.get', 'iam.roles.create'].filter(
      (p) => !grantedProjectPerms.has(p),
    );
    if (missingRoleAdminPerms.length > 0) {
      gaps.push({
        id: 'role_admin',
        title: 'Missing Role Administrator (roles/iam.roleAdmin)',
        scope: 'project',
        missingPermissions: missingRoleAdminPerms,
        requiredRole: 'roles/iam.roleAdmin',
        affectedActions:
          'Option 2 optional customRestrictedEndUser role creation.',
        canAutoFix: canEditProjectIam,
        autoFixLabel: 'Grant roles/iam.roleAdmin on project',
        fixCommand: generateProjectRoleGrantGcloudCommand(
          effectiveProject,
          callerEmail,
          'roles/iam.roleAdmin',
        ),
      });
    }

    const missingGeAdminPerms = [
      'discoveryengine.projects.update',
      'discoveryengine.engines.setIamPolicy',
      'discoveryengine.dataStores.setIamPolicy',
    ].filter((p) => !grantedProjectPerms.has(p));
    if (missingGeAdminPerms.length > 0) {
      gaps.push({
        id: 'ge_admin',
        title: 'Missing Gemini Enterprise Admin (roles/discoveryengine.agentspaceAdmin)',
        scope: 'project',
        missingPermissions: missingGeAdminPerms,
        requiredRole: 'roles/discoveryengine.agentspaceAdmin',
        affectedActions:
          'Option 2 Resource Access Control toggle and app/data-store entitlement bindings.',
        canAutoFix: canEditProjectIam,
        autoFixLabel: 'Grant roles/discoveryengine.agentspaceAdmin on project',
        fixCommand: generateProjectRoleGrantGcloudCommand(
          effectiveProject,
          callerEmail,
          'roles/discoveryengine.agentspaceAdmin',
        ),
      });
    }

    return gaps;
  }, [
    projectPermCheckRan,
    iamApiEnabled,
    canEnableApis,
    effectiveProject,
    grantedProjectPerms,
    hasDenyPermission,
    canEditOrgIam,
    orgId,
    canEditProjectIam,
    autoFixEmailInput,
    userProfile?.email,
  ]);

  // --- Computed Option 1 policy payload & validation ---
  const activeScopeValue =
    scopeMode === 'cloud_identity'
      ? customerIdInput
      : scopeMode === 'workforce_pool'
        ? selectedWorkforcePoolId
        : customDeniedPrincipalInput;

  const formattedDeniedPrincipal = useMemo(
    () => formatDeniedPrincipal(scopeMode, activeScopeValue),
    [scopeMode, activeScopeValue],
  );

  const deniedPermissions = useMemo(
    () =>
      permissionMode === 'wildcard'
        ? [BUSINESS_AI_CODE_WILDCARD_PERMISSION]
        : [...BUSINESS_AI_CODE_EXPLICIT_PERMISSIONS],
    [permissionMode],
  );

  const denyValidation = useMemo(
    () =>
      validateAntigravityDenyConfig({
        policyId,
        displayName,
        scopeMode,
        scopeValue: activeScopeValue,
        deniedPrincipals: formattedDeniedPrincipal ? [formattedDeniedPrincipal] : [],
        exceptionPrincipals,
        deniedPermissions,
      }),
    [
      policyId,
      displayName,
      scopeMode,
      activeScopeValue,
      formattedDeniedPrincipal,
      exceptionPrincipals,
      deniedPermissions,
    ],
  );

  const builtDenyPolicy = useMemo(
    () =>
      buildAntigravityDenyPolicy({
        displayName,
        deniedPrincipals: formattedDeniedPrincipal ? [formattedDeniedPrincipal] : [],
        exceptionPrincipals,
        deniedPermissions,
        etag: existingDenyPolicy?.etag,
      }),
    [
      displayName,
      formattedDeniedPrincipal,
      exceptionPrincipals,
      deniedPermissions,
      existingDenyPolicy?.etag,
    ],
  );

  const denyPolicyCliCommand = useMemo(
    () =>
      generateDenyPolicyGcloudCommand({
        projectIdOrNumber: effectiveProject || 'PROJECT_ID',
        policyId: policyId.trim() || DEFAULT_DENY_POLICY_ID,
        policy: builtDenyPolicy,
        isUpdate: Boolean(existingDenyPolicy),
      }),
    [effectiveProject, policyId, builtDenyPolicy, existingDenyPolicy],
  );

  const suggestedAdminExceptions = useMemo(
    () =>
      extractSuggestedAdminExceptions(projectIamPolicy).filter(
        (suggestion) => !exceptionPrincipals.includes(suggestion),
      ),
    [projectIamPolicy, exceptionPrincipals],
  );

  const broadBypassBindings = useMemo<BroadBypassBinding[]>(
    () => extractBroadBypassBindings(projectIamPolicy),
    [projectIamPolicy],
  );

  const option2CliCommands = useMemo(
    () =>
      generateOption2GranularGcloudCommands({
        projectId: effectiveProject || 'PROJECT_ID',
        allUsersGroup,
        developerGroup,
        notebookLmGroup,
        useCustomRestrictedRole,
      }),
    [effectiveProject, allUsersGroup, developerGroup, notebookLmGroup, useCustomRestrictedRole],
  );

  // --- Clipboard helper ---
  const handleCopy = useCallback(
    async (text: string, label: string) => {
      try {
        await navigator.clipboard.writeText(text);
        toast.success(`${label} copied to clipboard`);
      } catch (err) {
        toast.error(`Clipboard copy failed: ${toErrorMessage(err)}`);
      }
    },
    [toast],
  );

  // --- Exception principal handlers ---
  const handleAddException = useCallback(() => {
    const formatted = formatExceptionPrincipal(
      newExceptionType,
      newExceptionInput,
      selectedWorkforcePoolId,
    );
    if (!formatted) {
      toast.error(
        newExceptionType.startsWith('wif_') && !selectedWorkforcePoolId
          ? 'Select or enter a Workforce Pool ID first.'
          : 'Enter a valid group email, user email, or principal identifier.',
      );
      return;
    }
    if (exceptionPrincipals.includes(formatted)) {
      toast.info('Principal is already in the exception list.');
      return;
    }
    setExceptionPrincipals((prev) => [...prev, formatted]);
    setNewExceptionInput('');
  }, [newExceptionType, newExceptionInput, selectedWorkforcePoolId, exceptionPrincipals, toast]);

  const handleRemoveException = useCallback((principal: string) => {
    setExceptionPrincipals((prev) => prev.filter((item) => item !== principal));
  }, []);

  // --- Auto-fix execution ---
  const handleTriggerAutoFix = useCallback(
    async (gap: PermissionGap) => {
      if (gap.scope === 'api') {
        setIsRunningAutoFix(true);
        try {
          await api.batchEnableApis(effectiveProject, ['iam.googleapis.com']);
          toast.success('Enabled iam.googleapis.com API. Re-checking permissions...');
          await runPreflightAndDiscovery();
        } catch (err) {
          toast.error(`Failed to enable iam.googleapis.com: ${toErrorMessage(err)}`);
        } finally {
          setIsRunningAutoFix(false);
        }
        return;
      }

      setPendingAutoFix({
        gap,
        targetEmail: autoFixEmailInput || userProfile?.email || '',
      });
    },
    [effectiveProject, autoFixEmailInput, userProfile?.email, toast, runPreflightAndDiscovery],
  );

  const handleConfirmAutoFix = useCallback(async () => {
    if (!pendingAutoFix?.gap.requiredRole) return;
    const email = (autoFixEmailInput || pendingAutoFix.targetEmail || '').trim();
    if (!email || !email.includes('@')) {
      toast.error('Please enter a valid user email address to grant the missing role.');
      return;
    }

    const member = `user:${email}`;
    const role = pendingAutoFix.gap.requiredRole;
    setIsRunningAutoFix(true);

    try {
      if (pendingAutoFix.gap.scope === 'organization') {
        if (!orgId) {
          throw new Error('Parent organization ID could not be resolved for this project.');
        }
        await retryIamReadModifyWrite({
          getPolicy: () => api.getOrganizationIamPolicy(orgId, effectiveProject),
          setPolicy: (policy) => api.setOrganizationIamPolicy(orgId, policy, effectiveProject),
          modify: (current) => addMemberToRoles(current, [role], member, { caseInsensitive: true }),
        });
        toast.success(`Granted ${role} to ${email} on organization ${orgId}.`);
      } else {
        await retryIamReadModifyWrite({
          getPolicy: () => api.getProjectIamPolicy(effectiveProject),
          setPolicy: (policy) => api.setProjectIamPolicy(effectiveProject, policy),
          modify: (current) => addMemberToRoles(current, [role], member, { caseInsensitive: true }),
        });
        toast.success(`Granted ${role} to ${email} on project ${effectiveProject}.`);
      }

      setPendingAutoFix(null);
      await runPreflightAndDiscovery();
    } catch (err) {
      toast.error(`Auto-fix failed: ${toErrorMessage(err)}`);
    } finally {
      setIsRunningAutoFix(false);
    }
  }, [pendingAutoFix, autoFixEmailInput, orgId, effectiveProject, toast, runPreflightAndDiscovery]);

  // --- Option 1: Live Deploy / Update / Delete Deny Policy ---
  const handleDeployOrUpdateDenyPolicy = useCallback(async () => {
    if (!canManageDenyPolicies || !denyValidation.valid || !denyAttachmentTarget) return;
    setIsDeployingDeny(true);
    try {
      const saved = existingDenyPolicy
        ? await api.updateProjectDenyPolicy(denyAttachmentTarget, policyId.trim(), builtDenyPolicy)
        : await api.createProjectDenyPolicy(denyAttachmentTarget, policyId.trim(), builtDenyPolicy);

      setExistingDenyPolicy(saved);
      hydrateFromExistingDenyPolicy(saved);
      setShowDeployDenyConfirm(false);
      toast.success(
        existingDenyPolicy
          ? `Updated IAM Deny Policy "${policyId.trim()}". Allow a few minutes for IAM propagation.`
          : `Deployed IAM Deny Policy "${policyId.trim()}" to project ${effectiveProject}.`,
      );
    } catch (err) {
      toast.error(`Failed to save IAM Deny Policy: ${toErrorMessage(err)}`);
    } finally {
      setIsDeployingDeny(false);
    }
  }, [
    canManageDenyPolicies,
    denyValidation.valid,
    denyAttachmentTarget,
    existingDenyPolicy,
    policyId,
    builtDenyPolicy,
    hydrateFromExistingDenyPolicy,
    effectiveProject,
    toast,
  ]);

  const handleDeleteDenyPolicy = useCallback(async () => {
    if (!existingDenyPolicy || !canDeleteDenyPolicies || !denyAttachmentTarget) return;
    const idToDelete = api.extractDenyPolicyId(existingDenyPolicy.name) || policyId.trim();
    setIsDeletingDeny(true);
    try {
      await api.deleteProjectDenyPolicy(denyAttachmentTarget, idToDelete, existingDenyPolicy.etag);
      setExistingDenyPolicy(null);
      setShowDeleteDenyConfirm(false);
      toast.success(`Deleted IAM Deny Policy "${idToDelete}".`);
    } catch (err) {
      toast.error(`Failed to delete IAM Deny Policy: ${toErrorMessage(err)}`);
    } finally {
      setIsDeletingDeny(false);
    }
  }, [existingDenyPolicy, canDeleteDenyPolicies, denyAttachmentTarget, policyId, toast]);

  // --- Option 2: Live Actions ---
  const handleEnsureCustomRestrictedRole = useCallback(async () => {
    if (!canManageCustomRoles || !effectiveProject) return;
    setIsCreatingCustomRole(true);
    try {
      const res = await ensureCustomRestrictedProjectRole({
        projectId: effectiveProject,
        persona: 'endUser',
        getCustomRole: api.getCustomRole,
        createCustomRole: api.createCustomRole,
        updateCustomRole: api.updateCustomRole,
        undeleteCustomRole: api.undeleteCustomRole,
      });
      toast.success(`Custom role "${res.roleName}" ${res.action}.`);
    } catch (err) {
      toast.error(`Failed to create/verify custom restricted role: ${toErrorMessage(err)}`);
    } finally {
      setIsCreatingCustomRole(false);
    }
  }, [canManageCustomRoles, effectiveProject, toast]);

  const handleApplyOption2AdditiveRoles = useCallback(async () => {
    if (!canEditProjectIam || !effectiveProject) return;
    if (!allUsersGroup.trim() && !developerGroup.trim() && !notebookLmGroup.trim()) {
      toast.error('Enter at least one group (All Users, Developers, or NotebookLM) first.');
      return;
    }

    setIsApplyingOption2Roles(true);
    try {
      const restrictedRole = useCustomRestrictedRole
        ? buildCustomRestrictedRoleName(effectiveProject, 'endUser')
        : 'roles/discoveryengine.agentspaceRestrictedUser';

      await retryIamReadModifyWrite({
        getPolicy: () => api.getProjectIamPolicy(effectiveProject),
        setPolicy: (policy) => api.setProjectIamPolicy(effectiveProject, policy),
        modify: (current) => {
          let working = current;
          let changed = false;

          if (allUsersGroup.trim()) {
            const member = formatIamV1GroupMember(allUsersGroup, '');
            const r = addMemberToRoles(working, [restrictedRole], member, {
              caseInsensitive: true,
            });
            working = r.policy;
            changed = changed || r.changed;
          }

          if (developerGroup.trim()) {
            const devMember = formatIamV1GroupMember(developerGroup, '');
            const r = addMemberToRoles(
              working,
              ['roles/businessaicode.user', 'roles/cloudaicompanion.user'],
              devMember,
              { caseInsensitive: true },
            );
            working = r.policy;
            changed = changed || r.changed;
          }

          if (notebookLmGroup.trim()) {
            const nlmMember = formatIamV1GroupMember(notebookLmGroup, '');
            const r = addMemberToRoles(
              working,
              ['roles/discoveryengine.notebookLmUser'],
              nlmMember,
              { caseInsensitive: true },
            );
            working = r.policy;
            changed = changed || r.changed;
          }

          return { policy: working, changed };
        },
      });

      setShowOption2ApplyConfirm(false);
      toast.success('Applied additive project-level roles. Broad roles were left intact until cutover.');
      await runPreflightAndDiscovery();
    } catch (err) {
      toast.error(`Failed to apply project IAM bindings: ${toErrorMessage(err)}`);
    } finally {
      setIsApplyingOption2Roles(false);
    }
  }, [
    canEditProjectIam,
    effectiveProject,
    allUsersGroup,
    developerGroup,
    notebookLmGroup,
    useCustomRestrictedRole,
    toast,
    runPreflightAndDiscovery,
  ]);

  const handleEnableResourceAccessControl = useCallback(async () => {
    if (!canUpdateRac || !effectiveProject) return;
    setIsUpdatingRac(true);
    try {
      await api.updateDataStoreAccessControlConfig(effectiveProject, true, appLocation);
      setDataStoreAclEnabled(true);
      toast.success(
        'Enabled Resource Access Control (dataStoreAccessControlEnabled = true). Wait ~5 minutes for propagation.',
      );
    } catch (err) {
      toast.error(`Failed to enable Resource Access Control: ${toErrorMessage(err)}`);
    } finally {
      setIsUpdatingRac(false);
    }
  }, [canUpdateRac, effectiveProject, appLocation, toast]);

  if (!effectiveProject) {
    return (
      <div className="bg-gray-800 border border-gray-700 rounded-xl p-6 text-sm text-gray-300">
        Select a Google Cloud project above to configure Antigravity access restrictions.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Auto-Fix Confirmation Modal */}
      {pendingAutoFix && (
        <div
          className="fixed inset-0 bg-black/70 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="autofix-modal-title"
        >
          <div className="bg-gray-800 border border-gray-700 rounded-xl shadow-2xl w-full max-w-lg p-6 space-y-4">
            <h3 id="autofix-modal-title" className="text-lg font-bold text-gray-100">
              Confirm IAM Permission Auto-Fix
            </h3>
            <p className="text-sm text-gray-300">
              This will grant{' '}
              <code className="px-1.5 py-0.5 rounded bg-gray-900 text-blue-300 text-xs">
                {pendingAutoFix.gap.requiredRole}
              </code>{' '}
              on{' '}
              <span className="font-semibold text-gray-100">
                {pendingAutoFix.gap.scope === 'organization'
                  ? `organization organizations/${orgId}`
                  : `project ${effectiveProject}`}
              </span>
              .
            </p>
            {pendingAutoFix.gap.scope === 'organization' && (
              <div className="bg-amber-900/30 border border-amber-700/60 rounded-lg p-3 text-xs text-amber-200">
                <strong>Organization-level IAM change:</strong> GCP requires{' '}
                <code>roles/iam.denyAdmin</code> to be granted at the organization level so you can
                manage project IAM deny policies.
              </div>
            )}
            <div>
              <label
                htmlFor="autoFixUserEmail"
                className="block text-xs font-semibold uppercase tracking-wider text-gray-400 mb-1"
              >
                Your Google Account Email
              </label>
              <input
                id="autoFixUserEmail"
                type="email"
                value={autoFixEmailInput}
                onChange={(e) => setAutoFixEmailInput(e.target.value)}
                placeholder="admin@example.com"
                className="w-full h-9 bg-gray-900 border border-gray-700 rounded-lg px-3 text-sm text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setPendingAutoFix(null)}
                disabled={isRunningAutoFix}
                className="px-4 py-2 text-sm rounded-lg bg-gray-700 hover:bg-gray-600 text-gray-200 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmAutoFix()}
                disabled={isRunningAutoFix || !autoFixEmailInput.trim()}
                className="px-4 py-2 text-sm font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-50"
              >
                {isRunningAutoFix ? 'Granting Role...' : 'Confirm & Grant Role'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Deploy / Update Deny Policy Confirmation Modal */}
      <ConfirmationModal
        isOpen={showDeployDenyConfirm}
        onClose={() => setShowDeployDenyConfirm(false)}
        onConfirm={() => void handleDeployOrUpdateDenyPolicy()}
        title={
          existingDenyPolicy
            ? 'Update Antigravity IAM Deny Policy?'
            : 'Deploy Antigravity IAM Deny Policy?'
        }
        confirmText={
          isDeployingDeny
            ? existingDenyPolicy
              ? 'Updating...'
              : 'Deploying...'
            : existingDenyPolicy
              ? 'Confirm & Update Policy'
              : 'Confirm & Deploy Policy'
        }
        isConfirming={isDeployingDeny}
      >
        <div className="space-y-2 text-sm text-gray-300">
          <p>
            This will {existingDenyPolicy ? 'update' : 'attach'} IAM Deny Policy{' '}
            <code className="px-1.5 py-0.5 bg-gray-900 rounded text-blue-300">
              {policyId.trim()}
            </code>{' '}
            on project <strong>{effectiveProject}</strong>, blocking{' '}
            <code className="break-all">{deniedPermissions.join(', ')}</code> for{' '}
            <code className="break-all">{formattedDeniedPrincipal}</code> (overrides all allow
            roles, including <code>roles/owner</code>).
          </p>
          {exceptionPrincipals.length > 0 ? (
            <p className="text-xs text-gray-400">
              Exempted principals ({exceptionPrincipals.length}):{' '}
              <code className="break-all">{exceptionPrincipals.join(', ')}</code>
            </p>
          ) : (
            <p className="text-xs text-amber-300">
              Warning: No exception principals are configured — ALL domain users (including
              developers and Project Owners) will be blocked from Antigravity.
            </p>
          )}
        </div>
      </ConfirmationModal>

      {/* Delete Deny Policy Confirmation Modal */}
      <ConfirmationModal
        isOpen={showDeleteDenyConfirm}
        onClose={() => setShowDeleteDenyConfirm(false)}
        onConfirm={() => void handleDeleteDenyPolicy()}
        title="Delete Antigravity IAM Deny Policy?"
        confirmText={isDeletingDeny ? 'Deleting...' : 'Delete Policy'}
        isConfirming={isDeletingDeny}
      >
        <div className="space-y-2 text-sm text-gray-300">
          <p>
            Deleting{' '}
            <code className="px-1.5 py-0.5 bg-gray-900 rounded text-red-300">
              {api.extractDenyPolicyId(existingDenyPolicy?.name) || policyId}
            </code>{' '}
            will allow all licensed users holding{' '}
            <code>roles/discoveryengine.agentspaceUser</code> to sign in to Antigravity again if AI
            Developer Tools is enabled.
          </p>
        </div>
      </ConfirmationModal>

      {/* Option 2 Additive Bindings Confirmation Modal */}
      <ConfirmationModal
        isOpen={showOption2ApplyConfirm}
        onClose={() => setShowOption2ApplyConfirm(false)}
        onConfirm={() => void handleApplyOption2AdditiveRoles()}
        title="Apply Additive Project IAM Bindings?"
        confirmText={isApplyingOption2Roles ? 'Applying...' : 'Apply Additive Roles'}
        isConfirming={isApplyingOption2Roles}
      >
        <div className="space-y-2 text-sm text-gray-300">
          <p>
            This safely adds the new project-level bindings without removing existing broad roles
            (so current Gemini Enterprise App users are not disrupted before cutover):
          </p>
          <ul className="list-disc pl-5 space-y-1 text-xs text-gray-300">
            {allUsersGroup.trim() && (
              <li>
                <code>{formatIamV1GroupMember(allUsersGroup, '')}</code> →{' '}
                <code>
                  {useCustomRestrictedRole
                    ? buildCustomRestrictedRoleName(effectiveProject, 'endUser')
                    : 'roles/discoveryengine.agentspaceRestrictedUser'}
                </code>
              </li>
            )}
            {developerGroup.trim() && (
              <li>
                <code>{formatIamV1GroupMember(developerGroup, '')}</code> →{' '}
                <code>roles/businessaicode.user</code>, <code>roles/cloudaicompanion.user</code>
              </li>
            )}
            {notebookLmGroup.trim() && (
              <li>
                <code>{formatIamV1GroupMember(notebookLmGroup, '')}</code> →{' '}
                <code>roles/discoveryengine.notebookLmUser</code>
              </li>
            )}
          </ul>
        </div>
      </ConfirmationModal>

      {/* Top Pre-flight & Permissions Status Card */}
      <div className="bg-gray-800 border border-gray-700 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-gray-100">
              Restrict Google Antigravity to Developers
            </h2>
            <p className="text-sm text-gray-400 mt-1">
              Limit Antigravity desktop, CLI, and IDE extension access (
              <code className="text-gray-300">businessaicode.googleapis.com</code>) to approved
              developer groups while keeping the rest of your organization working normally in the
              Gemini Enterprise App.
            </p>
          </div>
          <div className="flex items-center gap-2">
            {onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate(Page.DEV_TOOLS)}
                className="px-3 py-1.5 text-xs font-medium rounded-lg bg-gray-700 hover:bg-gray-600 text-gray-200 transition-colors"
              >
                Open AI Developer Tools
              </button>
            )}
            <button
              type="button"
              onClick={() => void runPreflightAndDiscovery()}
              disabled={isCheckingPreflight}
              className="px-3 py-1.5 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-50 transition-colors"
            >
              {isCheckingPreflight ? 'Checking...' : 'Re-check Permissions'}
            </button>
          </div>
        </div>

        {/* Live Environment Telemetry Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
          <div className="bg-gray-900/70 border border-gray-700/80 rounded-lg px-3 py-2.5">
            <div className="text-[11px] uppercase tracking-wider text-gray-400">
              Detected Identity Scope
            </div>
            <div className="text-xs font-medium text-gray-100 mt-1 truncate">
              {isCheckingPreflight
                ? 'Detecting...'
                : detectedIdpType === 'THIRD_PARTY'
                  ? `Workforce Identity (${workforcePools.length} pool${workforcePools.length === 1 ? '' : 's'})`
                  : orgMetadata?.directoryCustomerId
                    ? `Cloud Identity (${orgMetadata.directoryCustomerId})`
                    : orgId
                      ? `Org ${orgId} (Customer ID manual)`
                      : 'No parent org detected'}
            </div>
          </div>

          <div className="bg-gray-900/70 border border-gray-700/80 rounded-lg px-3 py-2.5">
            <div className="text-[11px] uppercase tracking-wider text-gray-400">
              AI Developer Tools
            </div>
            <div className="text-xs font-medium mt-1">
              {devToolsEnabled === true ? (
                <span className="text-green-300">Enabled ({appLocation})</span>
              ) : devToolsEnabled === false ? (
                <span className="text-gray-300">Disabled ({appLocation})</span>
              ) : (
                <span className="text-gray-400">Unknown / Not readable</span>
              )}
            </div>
          </div>

          <div className="bg-gray-900/70 border border-gray-700/80 rounded-lg px-3 py-2.5">
            <div className="text-[11px] uppercase tracking-wider text-gray-400">
              Antigravity Deny Policy
            </div>
            <div className="text-xs font-medium mt-1 truncate">
              {!canGetDenyPolicies && projectPermCheckRan ? (
                <span className="text-amber-300">No read permission</span>
              ) : existingDenyPolicy ? (
                <span className="text-green-300">
                  Active ({api.extractDenyPolicyId(existingDenyPolicy.name)})
                </span>
              ) : (
                <span className="text-gray-300">Not configured</span>
              )}
            </div>
          </div>

          <div className="bg-gray-900/70 border border-gray-700/80 rounded-lg px-3 py-2.5">
            <div className="text-[11px] uppercase tracking-wider text-gray-400">
              Resource Access Control
            </div>
            <div className="text-xs font-medium mt-1">
              {dataStoreAclEnabled === true ? (
                <span className="text-green-300">Enabled</span>
              ) : dataStoreAclEnabled === false ? (
                <span className="text-gray-300">Disabled</span>
              ) : (
                <span className="text-gray-400">Unknown</span>
              )}
            </div>
          </div>
        </div>

        {/* Pre-flight Loading / Error / Missing Permissions Notification */}
        {isCheckingPreflight && (
          <div className="flex items-center gap-2 text-xs text-gray-400">
            <Spinner />
            <span>Validating project &amp; organization IAM permissions and discovering identity settings...</span>
          </div>
        )}

        {preflightError && (
          <div
            role="alert"
            className="bg-red-900/40 border border-red-700/70 rounded-lg p-3 text-xs text-red-200"
          >
            {preflightError}
          </div>
        )}

        {!isCheckingPreflight && projectPermCheckRan && permissionGaps.length === 0 && (
          <div className="bg-green-900/30 border border-green-700/60 rounded-lg px-4 py-2.5 text-xs text-green-200 flex items-center justify-between gap-3">
            <span>
              <strong>All permissions verified:</strong> You can deploy/update IAM Deny Policies and
              execute granular Option 2 actions directly from this tab.
            </span>
          </div>
        )}

        {!isCheckingPreflight && permissionGaps.length > 0 && (
          <div
            role="status"
            aria-label="Missing permissions notification"
            className="bg-amber-900/25 border border-amber-700/60 rounded-xl p-4 space-y-3"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-amber-200">
                  Missing IAM Permissions ({permissionGaps.length}) — Some live actions are disabled
                </h3>
                <p className="text-xs text-amber-100/80 mt-0.5">
                  Actions you lack permission for are greyed out below. You can still configure
                  policies and copy the generated <code>gcloud</code> commands, or use{' '}
                  <strong>Auto-Fix</strong> where you have sufficient IAM admin privileges.
                </p>
              </div>
            </div>

            <div className="space-y-2.5">
              {permissionGaps.map((gap) => (
                <div
                  key={gap.id}
                  className="bg-gray-900/80 border border-gray-700/80 rounded-lg p-3 space-y-2"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-0.5">
                      <div className="text-xs font-semibold text-gray-100 flex items-center gap-2">
                        <span>{gap.title}</span>
                        <span className="px-1.5 py-0.5 rounded bg-gray-800 border border-gray-700 text-[10px] uppercase text-gray-300">
                          {gap.scope}
                        </span>
                      </div>
                      <p className="text-xs text-gray-400">{gap.affectedActions}</p>
                      <p className="text-[11px] text-gray-500">
                        Missing: <code>{gap.missingPermissions.join(', ')}</code>
                      </p>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {gap.canAutoFix && gap.autoFixLabel && (
                        <button
                          type="button"
                          onClick={() => void handleTriggerAutoFix(gap)}
                          disabled={isRunningAutoFix}
                          className="px-3 py-1.5 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-50"
                        >
                          Auto-Fix: {gap.autoFixLabel}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleCopy(gap.fixCommand, 'Fix command')}
                        className="px-2.5 py-1.5 text-xs font-medium rounded-lg bg-gray-800 hover:bg-gray-700 border border-gray-600 text-gray-200"
                      >
                        Copy Fix CLI
                      </button>
                    </div>
                  </div>
                  <pre className="bg-gray-950 border border-gray-800 rounded p-2 text-[11px] text-gray-300 overflow-x-auto">
                    {gap.fixCommand}
                  </pre>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Strategy Comparison Selector */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <button
          type="button"
          onClick={() => setStrategy('deny_policy')}
          aria-pressed={strategy === 'deny_policy'}
          className={`text-left rounded-xl p-4 border transition-colors ${
            strategy === 'deny_policy'
              ? 'bg-blue-950/40 border-blue-500 ring-1 ring-blue-500/60'
              : 'bg-gray-800 border-gray-700 hover:border-gray-600'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-semibold text-gray-100">
              Option 1: IAM Deny Policy
            </span>
            <span className="px-2 py-0.5 text-[11px] font-medium rounded-full bg-green-900/70 text-green-200 border border-green-700/60">
              Recommended · Quickest
            </span>
          </div>
          <p className="text-xs text-gray-400 mt-1.5">
            Everyone keeps <code>roles/discoveryengine.agentspaceUser</code>. One project deny
            policy blocks <code>businessaicode.googleapis.com</code> for your org domain/WIF pool
            except approved developer &amp; admin groups. Zero disruption to GE App, Canvas,
            connectors, or service accounts.
          </p>
        </button>

        <button
          type="button"
          onClick={() => setStrategy('restricted_user')}
          aria-pressed={strategy === 'restricted_user'}
          className={`text-left rounded-xl p-4 border transition-colors ${
            strategy === 'restricted_user'
              ? 'bg-blue-950/40 border-blue-500 ring-1 ring-blue-500/60'
              : 'bg-gray-800 border-gray-700 hover:border-gray-600'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-semibold text-gray-100">
              Option 2: Granular Restricted User + Direct Entitlements
            </span>
            <span className="px-2 py-0.5 text-[11px] font-medium rounded-full bg-gray-700 text-gray-200 border border-gray-600">
              Defense-in-Depth
            </span>
          </div>
          <p className="text-xs text-gray-400 mt-1.5">
            Replace broad project <code>agentspaceUser</code> with{' '}
            <code>agentspaceRestrictedUser</code> (or <code>customRestrictedEndUser</code>), grant{' '}
            <code>roles/businessaicode.user</code> only to developers, and assign app &amp; data
            store entitlements per group. Can be paired with Option 1 as a backstop.
          </p>
        </button>
      </div>

      {/* OPTION 1: IAM DENY POLICY */}
      {strategy === 'deny_policy' && (
        <div className="bg-gray-800 border border-gray-700 rounded-xl p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-700 pb-4">
            <div>
              <h3 className="text-base font-semibold text-gray-100">
                Option 1: Project IAM Deny Policy Builder
              </h3>
              <p className="text-xs text-gray-400 mt-0.5">
                Denies Antigravity API permissions for your organization identity scope while
                exempting approved developer and admin groups.
              </p>
            </div>
            {existingDenyPolicy && (
              <button
                type="button"
                onClick={() => setShowDeleteDenyConfirm(true)}
                disabled={!canDeleteDenyPolicies || isDeletingDeny}
                title={
                  !canDeleteDenyPolicies
                    ? 'Requires iam.denypolicies.delete (roles/iam.denyAdmin on Organization)'
                    : 'Remove this deny policy from the project'
                }
                className="px-3 py-1.5 text-xs font-medium rounded-lg bg-red-900/60 hover:bg-red-800 text-red-200 border border-red-700/70 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                Delete Active Policy
              </button>
            )}
          </div>

          {/* Policy Metadata */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="denyPolicyId"
                className="block text-xs font-semibold uppercase tracking-wider text-gray-400 mb-1"
              >
                Policy ID
              </label>
              <input
                id="denyPolicyId"
                type="text"
                value={policyId}
                onChange={(e) => setPolicyId(e.target.value)}
                disabled={Boolean(existingDenyPolicy)}
                className="w-full h-9 bg-gray-900 border border-gray-700 rounded-lg px-3 text-sm text-gray-100 disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
            <div>
              <label
                htmlFor="denyPolicyDisplayName"
                className="block text-xs font-semibold uppercase tracking-wider text-gray-400 mb-1"
              >
                Display Name
              </label>
              <input
                id="denyPolicyDisplayName"
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="w-full h-9 bg-gray-900 border border-gray-700 rounded-lg px-3 text-sm text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          </div>

          {/* Step 1: Denied Principal Scope */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-semibold uppercase tracking-wider text-gray-300">
                1. Default Denied Identity Scope (keeps service accounts untouched)
              </label>
              <div className="inline-flex rounded-lg bg-gray-900 p-0.5 border border-gray-700 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setScopeMode('cloud_identity');
                    setNewExceptionType('google_group');
                  }}
                  className={`px-2.5 py-1 rounded-md ${
                    scopeMode === 'cloud_identity'
                      ? 'bg-blue-600 text-white font-medium'
                      : 'text-gray-400 hover:text-gray-200'
                  }`}
                >
                  Cloud Identity / Workspace
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setScopeMode('workforce_pool');
                    setNewExceptionType('wif_group');
                  }}
                  className={`px-2.5 py-1 rounded-md ${
                    scopeMode === 'workforce_pool'
                      ? 'bg-blue-600 text-white font-medium'
                      : 'text-gray-400 hover:text-gray-200'
                  }`}
                >
                  Workforce Identity Pool (WIF)
                </button>
                <button
                  type="button"
                  onClick={() => setScopeMode('custom')}
                  className={`px-2.5 py-1 rounded-md ${
                    scopeMode === 'custom'
                      ? 'bg-blue-600 text-white font-medium'
                      : 'text-gray-400 hover:text-gray-200'
                  }`}
                >
                  Custom PrincipalSet
                </button>
              </div>
            </div>

            {scopeMode === 'cloud_identity' && (
              <div className="space-y-1.5">
                <div className="flex items-center gap-2">
                  <input
                    id="cloudIdentityCustomerId"
                    aria-label="Cloud Identity Customer ID"
                    type="text"
                    value={customerIdInput}
                    onChange={(e) => setCustomerIdInput(e.target.value)}
                    placeholder="C01Abc35"
                    className="flex-1 h-9 bg-gray-900 border border-gray-700 rounded-lg px-3 text-sm text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                  {orgMetadata?.directoryCustomerId && (
                    <span className="px-2.5 py-1 text-xs rounded-lg bg-green-900/40 border border-green-700/60 text-green-200 whitespace-nowrap">
                      Auto-detected ({orgMetadata.displayName || orgMetadata.organizationId})
                    </span>
                  )}
                </div>
                <p className="text-xs text-gray-400">
                  Target principal set:{' '}
                  <code className="text-blue-300">
                    {formattedDeniedPrincipal || 'principalSet://goog/cloudIdentityCustomerId/CUSTOMER_ID'}
                  </code>
                  {!orgMetadata?.directoryCustomerId && (
                    <span className="ml-2 text-gray-500">
                      (Find via <code>gcloud organizations list</code> → DIRECTORY_CUSTOMER_ID)
                    </span>
                  )}
                </p>
              </div>
            )}

            {scopeMode === 'workforce_pool' && (
              <div className="space-y-2">
                {workforcePools.length > 0 ? (
                  <select
                    aria-label="Workforce Identity Pool"
                    value={selectedWorkforcePoolId}
                    onChange={(e) => setSelectedWorkforcePoolId(e.target.value)}
                    className="w-full h-9 bg-gray-900 border border-gray-700 rounded-lg px-3 text-sm text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    <option value="">Select a Workforce Identity Pool...</option>
                    {workforcePools.map((pool) => {
                      const id = extractWorkforcePoolId(pool.name);
                      return (
                        <option key={pool.name} value={id}>
                          {pool.displayName ? `${pool.displayName} (${id})` : id}
                        </option>
                      );
                    })}
                  </select>
                ) : (
                  <input
                    aria-label="Workforce Pool ID"
                    type="text"
                    value={selectedWorkforcePoolId}
                    onChange={(e) => setSelectedWorkforcePoolId(e.target.value)}
                    placeholder="my-workforce-pool-id"
                    className="w-full h-9 bg-gray-900 border border-gray-700 rounded-lg px-3 text-sm text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                )}
                <p className="text-xs text-gray-400">
                  Target principal set:{' '}
                  <code className="text-blue-300">
                    {formattedDeniedPrincipal ||
                      'principalSet://iam.googleapis.com/locations/global/workforcePools/POOL_ID/*'}
                  </code>
                </p>
              </div>
            )}

            {scopeMode === 'custom' && (
              <div className="space-y-1.5">
                <input
                  aria-label="Custom Denied PrincipalSet"
                  type="text"
                  value={customDeniedPrincipalInput}
                  onChange={(e) => setCustomDeniedPrincipalInput(e.target.value)}
                  placeholder="principalSet://goog/cloudIdentityCustomerId/C01Abc35"
                  className="w-full h-9 bg-gray-900 border border-gray-700 rounded-lg px-3 text-sm text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                <p className="text-xs text-amber-300/90">
                  Avoid <code>principalSet://goog/public:all</code> — it blocks GCP service accounts
                  and Google-managed service agents.
                </p>
              </div>
            )}
          </div>

          {/* Step 2: Exception Principals (Developers & Admins) */}
          <div className="space-y-3">
            <div>
              <label className="text-xs font-semibold uppercase tracking-wider text-gray-300">
                2. Exception Principals (Approved Developer Groups &amp; GE Admin Group)
              </label>
              <p className="text-xs text-gray-400 mt-0.5">
                Exceptions are not blocked by the deny rule (they still require a Gemini Enterprise
                license and user role). Include your GE admin group so admins can manage AI
                Developer Tools settings and metrics.
              </p>
            </div>

            {suggestedAdminExceptions.length > 0 && (
              <div className="bg-blue-950/30 border border-blue-800/60 rounded-lg p-3 space-y-2">
                <div className="text-xs font-medium text-blue-200">
                  Suggested Admin Groups from Project IAM (click to exempt):
                </div>
                <div className="flex flex-wrap gap-2">
                  {suggestedAdminExceptions.map((suggestion) => (
                    <button
                      key={suggestion}
                      type="button"
                      onClick={() =>
                        setExceptionPrincipals((prev) =>
                          prev.includes(suggestion) ? prev : [...prev, suggestion],
                        )
                      }
                      className="px-2.5 py-1 text-xs rounded-full bg-blue-900/60 hover:bg-blue-800 text-blue-100 border border-blue-700"
                    >
                      + {suggestion.replace('principalSet://goog/group/', '')}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="flex flex-col sm:flex-row gap-2">
              <select
                aria-label="Exception Principal Type"
                value={newExceptionType}
                onChange={(e) => setNewExceptionType(e.target.value as ExceptionPrincipalType)}
                className="h-9 bg-gray-900 border border-gray-700 rounded-lg px-3 text-xs text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="google_group">Google Group</option>
                <option value="google_user">Google User</option>
                <option value="wif_group">WIF Group ID</option>
                <option value="wif_subject">WIF Subject</option>
                <option value="service_account">Service Account</option>
                <option value="raw">Raw PrincipalSet / Principal</option>
              </select>
              <input
                aria-label="Exception Principal Value"
                type="text"
                value={newExceptionInput}
                onChange={(e) => setNewExceptionInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddException();
                  }
                }}
                placeholder={
                  newExceptionType === 'google_group'
                    ? 'antigravity-devs@example.com'
                    : newExceptionType === 'google_user'
                      ? 'dev@example.com'
                      : newExceptionType === 'wif_group'
                        ? 'eng-developers'
                        : 'principalSet://goog/group/devs@example.com'
                }
                className="flex-1 h-9 bg-gray-900 border border-gray-700 rounded-lg px-3 text-sm text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <button
                type="button"
                onClick={handleAddException}
                className="px-4 h-9 text-xs font-medium rounded-lg bg-gray-700 hover:bg-gray-600 text-gray-100 shrink-0"
              >
                Add Exception
              </button>
            </div>

            {exceptionPrincipals.length > 0 ? (
              <ul className="space-y-1.5">
                {exceptionPrincipals.map((principal) => (
                  <li
                    key={principal}
                    className="flex items-center justify-between gap-2 bg-gray-900 border border-gray-700/80 rounded-lg px-3 py-2 text-xs"
                  >
                    <code className="text-gray-200 break-all">{principal}</code>
                    <button
                      type="button"
                      onClick={() => handleRemoveException(principal)}
                      className="text-red-400 hover:text-red-300 font-medium shrink-0"
                    >
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="text-xs text-gray-500 italic">
                No exception principals added yet. Add your developer and admin groups above.
              </div>
            )}
          </div>

          {/* Step 3: Denied Permissions */}
          <div className="space-y-2">
            <label className="text-xs font-semibold uppercase tracking-wider text-gray-300">
              3. Denied Business AI Code API Permissions
            </label>
            <div className="flex flex-wrap gap-3 text-xs">
              <label className="flex items-center gap-2 text-gray-200 cursor-pointer">
                <input
                  type="radio"
                  name="denyPermMode"
                  checked={permissionMode === 'wildcard'}
                  onChange={() => setPermissionMode('wildcard')}
                />
                <span>
                  Wildcard <code>{BUSINESS_AI_CODE_WILDCARD_PERMISSION}</code> (Recommended)
                </span>
              </label>
              <label className="flex items-center gap-2 text-gray-200 cursor-pointer">
                <input
                  type="radio"
                  name="denyPermMode"
                  checked={permissionMode === 'explicit'}
                  onChange={() => setPermissionMode('explicit')}
                />
                <span>Explicit 5 permissions</span>
              </label>
            </div>
          </div>

          {/* Validation Errors / Warnings */}
          {denyValidation.errors.length > 0 && (
            <div className="bg-red-900/35 border border-red-700/60 rounded-lg p-3 space-y-1">
              {denyValidation.errors.map((err) => (
                <div key={err} className="text-xs text-red-200">
                  • {err}
                </div>
              ))}
            </div>
          )}
          {denyValidation.warnings.length > 0 && (
            <div className="bg-amber-900/25 border border-amber-700/50 rounded-lg p-3 space-y-1">
              {denyValidation.warnings.map((warn) => (
                <div key={warn} className="text-xs text-amber-200">
                  • {warn}
                </div>
              ))}
            </div>
          )}

          {/* Action Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-gray-700">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowDeployDenyConfirm(true)}
                disabled={!canManageDenyPolicies || !denyValidation.valid || isDeployingDeny}
                title={
                  !canManageDenyPolicies
                    ? 'Missing roles/iam.denyAdmin on parent organization. Use Auto-Fix above or copy the gcloud CLI.'
                    : !denyValidation.valid
                      ? 'Fix configuration errors above before deploying.'
                      : undefined
                }
                className="px-4 py-2 text-sm font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              >
                {isDeployingDeny
                  ? existingDenyPolicy
                    ? 'Updating Policy...'
                    : 'Deploying Policy...'
                  : existingDenyPolicy
                    ? 'Update Deny Policy'
                    : 'Deploy Deny Policy to Project'}
              </button>

              {!canManageDenyPolicies && projectPermCheckRan && (
                <span className="text-xs text-amber-300">
                  Disabled — requires <code>roles/iam.denyAdmin</code> on organization
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowCliPreview((prev) => !prev)}
                className="px-3 py-1.5 text-xs font-medium rounded-lg bg-gray-700 hover:bg-gray-600 text-gray-200"
              >
                {showCliPreview ? 'Hide JSON / gcloud CLI' : 'Show JSON / gcloud CLI'}
              </button>
              <button
                type="button"
                onClick={() => void handleCopy(denyPolicyCliCommand, 'gcloud deny policy command')}
                className="px-3 py-1.5 text-xs font-medium rounded-lg bg-gray-900 hover:bg-gray-700 border border-gray-600 text-gray-200"
              >
                Copy gcloud CLI
              </button>
            </div>
          </div>

          {showCliPreview && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-gray-400">
                  Policy JSON &amp; gcloud Command
                </span>
                <button
                  type="button"
                  onClick={() =>
                    void handleCopy(JSON.stringify(builtDenyPolicy, null, 2), 'Policy JSON')
                  }
                  className="text-xs text-blue-400 hover:text-blue-300"
                >
                  Copy JSON only
                </button>
              </div>
              <pre className="bg-gray-950 border border-gray-800 rounded-lg p-3 text-xs text-gray-200 overflow-x-auto">
                {denyPolicyCliCommand}
              </pre>
            </div>
          )}
        </div>
      )}

      {/* OPTION 2: GRANULAR RESTRICTED USER + DIRECT ENTITLEMENTS */}
      {strategy === 'restricted_user' && (
        <div className="bg-gray-800 border border-gray-700 rounded-xl p-5 space-y-5">
          <div className="border-b border-gray-700 pb-4">
            <h3 className="text-base font-semibold text-gray-100">
              Option 2: Granular Restricted User &amp; Direct Entitlements
            </h3>
            <p className="text-xs text-gray-400 mt-0.5">
              Replace project-level <code>roles/discoveryengine.agentspaceUser</code> with{' '}
              <code>roles/discoveryengine.agentspaceRestrictedUser</code> (or{' '}
              <code>customRestrictedEndUser</code>), assign app &amp; data-store bindings per group,
              and grant <code>roles/businessaicode.user</code> only to developers.
            </p>
          </div>

          {/* Pitfall Warning */}
          <div className="bg-red-900/25 border border-red-700/60 rounded-lg p-3.5 text-xs text-red-200 space-y-1">
            <div className="font-semibold text-red-100">
              Do NOT clone roles/discoveryengine.agentspaceUser in the Cloud Console
            </div>
            <p>
              Cloning <code>roles/discoveryengine.agentspaceUser</code> in the Console to strip{' '}
              <code>businessaicode.*</code> silently drops hidden ALPHA permissions required for
              Canvas (<code>discoveryengine.immersiveArtifacts.*</code>) and connector SSO (
              <code>discoveryengine.locations.buildAuthorizationUrl</code>). Use Option 1 (IAM Deny
              Policy) or this Restricted User model instead.
            </p>
          </div>

          {/* Broad Role Readiness Audit */}
          <div className="bg-gray-900/80 border border-gray-700 rounded-lg p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-gray-300">
                Live Broad-Role Bypass Audit (Project IAM)
              </h4>
              <span className="text-xs text-gray-400">
                {!canReadProjectIam
                  ? 'Missing resourcemanager.projects.getIamPolicy'
                  : broadBypassBindings.length === 0
                    ? 'No non-SA broad bypass bindings detected'
                    : `${broadBypassBindings.length} broad role(s) found`}
              </span>
            </div>

            {canReadProjectIam && broadBypassBindings.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs text-amber-200">
                  Any human principal keeping these project-level roles bypasses app/data-store
                  restrictions and keeps Antigravity permissions. Remove them{' '}
                  <strong>only as the final step</strong> after testing direct entitlements.
                </p>
                <div className="space-y-1.5">
                  {broadBypassBindings.map((binding) => (
                    <div
                      key={binding.role}
                      className="bg-gray-950/70 border border-gray-800 rounded p-2.5 text-xs"
                    >
                      <div className="font-semibold text-amber-300">{binding.role}</div>
                      <div className="text-gray-400 mt-0.5 break-all">
                        {binding.members.join(', ')}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Sequenced Workflow */}
          <div className="space-y-4">
            {/* Step 1: Groups & Role Model */}
            <div className="bg-gray-900/60 border border-gray-700/80 rounded-lg p-4 space-y-3">
              <div className="text-xs font-semibold uppercase tracking-wider text-blue-300">
                Step 1: Define Target Groups &amp; Restricted Base Role
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <label
                    htmlFor="opt2AllUsersGroup"
                    className="block text-xs text-gray-400 mb-1"
                  >
                    All Licensed Users Group
                  </label>
                  <input
                    id="opt2AllUsersGroup"
                    type="text"
                    value={allUsersGroup}
                    onChange={(e) => setAllUsersGroup(e.target.value)}
                    placeholder="ge-users@example.com"
                    className="w-full h-9 bg-gray-900 border border-gray-700 rounded-lg px-3 text-xs text-gray-100"
                  />
                </div>
                <div>
                  <label
                    htmlFor="opt2DevGroup"
                    className="block text-xs text-gray-400 mb-1"
                  >
                    Approved Developer Group
                  </label>
                  <input
                    id="opt2DevGroup"
                    type="text"
                    value={developerGroup}
                    onChange={(e) => setDeveloperGroup(e.target.value)}
                    placeholder="antigravity-devs@example.com"
                    className="w-full h-9 bg-gray-900 border border-gray-700 rounded-lg px-3 text-xs text-gray-100"
                  />
                </div>
                <div>
                  <label
                    htmlFor="opt2NotebookLmGroup"
                    className="block text-xs text-gray-400 mb-1"
                  >
                    NotebookLM Users Group (Optional)
                  </label>
                  <input
                    id="opt2NotebookLmGroup"
                    type="text"
                    value={notebookLmGroup}
                    onChange={(e) => setNotebookLmGroup(e.target.value)}
                    placeholder="notebooklm-users@example.com"
                    className="w-full h-9 bg-gray-900 border border-gray-700 rounded-lg px-3 text-xs text-gray-100"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <label className="flex items-center gap-2 text-xs text-gray-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={useCustomRestrictedRole}
                    onChange={(e) => setUseCustomRestrictedRole(e.target.checked)}
                  />
                  <span>
                    Use strict <code>{CUSTOM_RESTRICTED_END_USER_ROLE_ID}</code> custom role
                    (excludes <code>dataStores.get</code> &amp; <code>collections.get</code>)
                  </span>
                </label>

                {useCustomRestrictedRole && (
                  <button
                    type="button"
                    onClick={() => void handleEnsureCustomRestrictedRole()}
                    disabled={!canManageCustomRoles || isCreatingCustomRole}
                    title={
                      !canManageCustomRoles
                        ? 'Requires iam.roles.create & iam.roles.get (roles/iam.roleAdmin)'
                        : undefined
                    }
                    className="px-3 py-1.5 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    {isCreatingCustomRole
                      ? 'Ensuring Role...'
                      : `Create / Verify ${CUSTOM_RESTRICTED_END_USER_ROLE_ID}`}
                  </button>
                )}
              </div>
            </div>

            {/* Step 2: Apply Additive Project Bindings */}
            <div className="bg-gray-900/60 border border-gray-700/80 rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-xs font-semibold uppercase tracking-wider text-blue-300">
                  Step 2: Add Project-Level Restricted &amp; Developer Roles (Safe / Additive)
                </div>
                <p className="text-xs text-gray-400 mt-0.5">
                  Grants Restricted User to all users and <code>roles/businessaicode.user</code> +{' '}
                  <code>roles/cloudaicompanion.user</code> only to developers without removing
                  existing roles yet.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowOption2ApplyConfirm(true)}
                disabled={
                  !canEditProjectIam ||
                  isApplyingOption2Roles ||
                  (!allUsersGroup.trim() && !developerGroup.trim() && !notebookLmGroup.trim())
                }
                title={
                  !canEditProjectIam
                    ? 'Requires resourcemanager.projects.setIamPolicy (roles/resourcemanager.projectIamAdmin)'
                    : undefined
                }
                className="px-3.5 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
              >
                Apply Additive Project Roles
              </button>
            </div>

            {/* Step 3: Direct App/DataStore Entitlements + Resource Access Control */}
            <div className="bg-gray-900/60 border border-gray-700/80 rounded-lg p-4 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="text-xs font-semibold uppercase tracking-wider text-blue-300">
                    Step 3: Grant Direct App &amp; Data Store Bindings + Enable Resource Access Control
                  </div>
                  <p className="text-xs text-gray-400 mt-0.5">
                    Grant <code>roles/discoveryengine.agentspaceUser</code> on each Gemini
                    Enterprise App and on each backing Data Store. For connectors, bind both the{' '}
                    <strong>connector collection</strong> and each{' '}
                    <strong>entity data store</strong> under it (missing either hides search
                    results).
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {onNavigate && (
                    <>
                      <button
                        type="button"
                        onClick={() => onNavigate(Page.ASSISTANT)}
                        className="px-3 py-1.5 text-xs rounded-lg bg-gray-800 hover:bg-gray-700 border border-gray-600 text-gray-200"
                      >
                        Manage Apps
                      </button>
                      <button
                        type="button"
                        onClick={() => onNavigate(Page.DATA_STORES)}
                        className="px-3 py-1.5 text-xs rounded-lg bg-gray-800 hover:bg-gray-700 border border-gray-600 text-gray-200"
                      >
                        Manage Data Stores
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleEnableResourceAccessControl()}
                    disabled={!canUpdateRac || dataStoreAclEnabled === true || isUpdatingRac}
                    title={
                      dataStoreAclEnabled === true
                        ? 'Resource Access Control is already enabled'
                        : !canUpdateRac
                          ? 'Requires discoveryengine.projects.update (roles/discoveryengine.agentspaceAdmin)'
                          : undefined
                    }
                    className="px-3 py-1.5 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    {dataStoreAclEnabled === true
                      ? 'Resource Access Control Enabled'
                      : isUpdatingRac
                        ? 'Enabling...'
                        : 'Enable Resource Access Control'}
                  </button>
                </div>
              </div>
            </div>

            {/* Step 4: Test & Final Cutover CLI */}
            <div className="bg-gray-900/60 border border-gray-700/80 rounded-lg p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold uppercase tracking-wider text-blue-300">
                    Step 4: Test &amp; Final Cutover Commands
                  </div>
                  <p className="text-xs text-gray-400 mt-0.5">
                    Wait ~5 minutes after enabling Resource Access Control, test with a business
                    user (sees apps &amp; connectors, blocked from Antigravity) and developer
                    (Antigravity works), then remove broad project roles last.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleCopy(option2CliCommands, 'Option 2 gcloud commands')}
                  className="px-3 py-1.5 text-xs font-medium rounded-lg bg-gray-800 hover:bg-gray-700 border border-gray-600 text-gray-200 shrink-0"
                >
                  Copy All CLI
                </button>
              </div>
              <pre className="bg-gray-950 border border-gray-800 rounded-lg p-3 text-xs text-gray-200 overflow-x-auto">
                {option2CliCommands}
              </pre>
            </div>
          </div>
        </div>
      )}

      {/* Shared Quota & Endpoint Guardrails */}
      <div className="bg-gray-800/80 border border-gray-700 rounded-xl p-4 space-y-2">
        <h4 className="text-xs font-semibold uppercase tracking-wider text-gray-300">
          Recommended Companion Guardrails
        </h4>
        <ul className="text-xs text-gray-400 space-y-1 list-disc pl-5">
          <li>
            <strong className="text-gray-200">Quota &amp; Spend Controls:</strong> Set your
            single-user weekly quota multiplier in Cloud Console (
            <em>Gemini Enterprise &gt; Usage &amp; spend &gt; Usage</em>) and leave pay-as-you-go
            overages and 3P models disabled unless approved before turning on AI Developer Tools.
          </li>
          <li>
            <strong className="text-gray-200">Prevent Consumer Antigravity Bypass:</strong> GCP IAM
            policies block enterprise project sign-in, not personal/consumer installs. Pair this
            with MDM software allowlisting (distribute Antigravity desktop/CLI/IDE extensions only
            to developer devices) and Workspace access controls.
          </li>
        </ul>
      </div>
    </div>
  );
};

export default RestrictAntigravityTab;
