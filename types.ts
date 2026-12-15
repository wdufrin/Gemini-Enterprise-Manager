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

// FIX: Replaced incorrect component code with proper type definitions.
export enum Page {
  AGENTS = 'GE Agent Manager',
  SKILLS_REGISTRY = 'Skills Registry',
  ASSISTANT = 'Engines & Assistants',
  AUTHORIZATIONS = 'Authorizations',
  AGENT_PERMISSIONS = 'Agent Permissions',
  AGENT_ENGINES = 'Agent Runtimes',
  A2A_TESTER = 'A2A Tester',
  AGENT_BUILDER = 'ADK Studio',
  DEV_TOOLS = 'AI Developer Tools',
  CLOUD_RUN_AGENTS = 'Cloud Run Agents',
  DIALOGFLOW_AGENTS = 'Dialogflow Agents',
  CHAT = 'Test G.E. Agent',
  DATA_STORES = 'Connectors & Data Stores',
  MCP_SERVERS = 'MCP Servers',
  MODEL_ARMOR = 'Model Armor',
  OBSERVABILITY = 'Observability',
  BACKUP_RECOVERY = 'Backup & Recovery',
  ARCHITECTURE = 'Architecture',
  LICENSE = 'Licenses',
  GE_QUOTA_USAGE = 'Quota & Cost Estimator',
  CONFIG_AUDIT = 'App Config Audit',
  LATENCY_LAB = 'Latency Testing Lab',
}

export type SortableAgentKey = 'displayName' | 'state' | 'owner' | 'name' | 'updateTime' | 'agentType';
export type SortDirection = 'asc' | 'desc';

export interface UserProfile { name: string; email: string; picture: string; oid?: string; }

export interface SortConfig { key: SortableAgentKey; direction: SortDirection; }

export interface Config {
  projectId: string;
  appLocation: string;
  collectionId: string;
  appId: string;
  assistantId?: string;
  dataStoreId?: string;
  reasoningEngineLocation?: string;
  reasoningEngineId?: string;
  suppressErrorLog?: boolean;
}

export interface ResolvedModel {
  modelId?: string; // Optional because "Auto" has no modelId
  displayName: string;
  icon?: string;
  description?: string;
  isPreview?: boolean;
  adminView?: {
    adminOverridable?: boolean;
    enabledByDefault?: boolean;
    regions?: string[];
  };
}

export interface ModelConfigInfo {
  resolvedModels?: ResolvedModel[];
  defaultModelId?: string;
}

export interface WidgetConfig {
  name: string;
  configId?: string;
  accessSettings?: {
    enableWebApp?: boolean;
    workforceIdentityPoolProvider?: string;
    [key: string]: unknown;
  };
  uiSettings?: {
    enableAutocomplete?: boolean;
    enableQualityFeedback?: boolean;
    enablePeopleSearch?: boolean;
    disableUserEventsCollection?: boolean;
    sourceAdminDisplayNameEnabled?: boolean;
    features?: Record<string, string>;
    modelConfigs?: Record<string, string>;
    modelConfigInfo?: ModelConfigInfo;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface StarterPrompt { text: string; }

export interface CannedQuery {
  name: string;
  displayName?: string;
  enabled?: boolean;
  googleDefined?: boolean;
  defaultTexts?: { title?: string; description?: string };
  [key: string]: unknown;
}

export interface AuthorizationConfig {
  oauth2ClientId?: string; // Made optional as it might be replaced by toolAuthorizations
  toolAuthorizations?: string[];
  agentAuthorization?: string;
}

export interface AgentIdentityInfo {
  spiffeIdType?: 'SPIFFE_ID_TYPE_UNSPECIFIED' | 'DEFAULT' | 'REGISTRY' | 'USER' | string;
  spiffeId?: string;
}

export interface AgentIamProposal {
  name: string;
  principal: string;
  role: string;
  state?: 'STATE_UNSPECIFIED' | 'ACTIVE' | 'APPROVED' | 'REJECTED' | 'ALREADY_FULFILLED' | 'CANCELLED' | string;
  createTime?: string;
  closeTime?: string;
  expireTime?: string;
  rejectionReason?: string;
}

export interface AgentDataStoreSpec {
  dataStore: string;
  [key: string]: unknown;
}

export interface AgentDataStoreSpecs {
  specs?: AgentDataStoreSpec[];
  [key: string]: unknown;
}

export interface AgentDataConnectorRef {
  name: string;
  dataSource?: string;
  tag?: string;
  [key: string]: unknown;
}

export interface LowCodeLlmAgentNode {
  model?: string;
  instruction?: string;
  dataStoreSpecs?: AgentDataStoreSpecs;
  dataConnectors?: AgentDataConnectorRef[];
  selectedTools?: {
    tool?: Array<{ name?: string; [key: string]: unknown }>;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface LowCodeAgentNode {
  id?: string;
  displayName?: string;
  llmAgentNode?: LowCodeLlmAgentNode;
  [key: string]: unknown;
}

export interface LowCodeValidationError {
  field?: string;
  message?: string;
}

export interface LowCodeAgentDefinition {
  nodes?: LowCodeAgentNode[];
  deployedNodes?: LowCodeAgentNode[];
  rootAgentId?: string;
  deployedRootAgentId?: string;
  draftDisplayName?: string;
  draftDescription?: string;
  draftIcon?: { uri: string };
  ownerName?: string;
  validationErrors?: LowCodeValidationError[];
  [key: string]: unknown;
}

export interface WorkflowConnectorToolSelection {
  dataConnector?: AgentDataConnectorRef;
  enabled?: boolean;
  mutateEnabled?: boolean;
  searchToolEnabled?: boolean;
  tools?: Array<{ name?: string; [key: string]: unknown }>;
  [key: string]: unknown;
}

export interface WorkflowKnowledgeSource {
  dataStoreKnowledgeSource?: {
    dataStoreSpecs?: AgentDataStoreSpecs;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface WorkflowAgentNode {
  model?: string;
  instruction?: string;
  dataStoreSpecs?: AgentDataStoreSpecs;
  connectorToolSelections?: WorkflowConnectorToolSelection[];
  knowledgeSources?: WorkflowKnowledgeSource[];
  [key: string]: unknown;
}

export interface WorkflowConnectorNode {
  dataConnector?: AgentDataConnectorRef;
  dataStoreSpecs?: AgentDataStoreSpecs;
  action?: string;
  [key: string]: unknown;
}

export interface WorkflowConnectorEventTrigger {
  dataConnector?: AgentDataConnectorRef;
  eventSubscription?: string;
  [key: string]: unknown;
}

export interface WorkflowMcpNode {
  dataConnector?: AgentDataConnectorRef;
  [key: string]: unknown;
}

export interface WorkflowAgentFlowNode {
  id?: string;
  title?: string;
  displayName?: string;
  agentNode?: WorkflowAgentNode;
  connectorNode?: WorkflowConnectorNode;
  connectorEventTrigger?: WorkflowConnectorEventTrigger;
  mcpNode?: WorkflowMcpNode;
  forLoopNode?: {
    subAgentFlow?: {
      nodes?: WorkflowAgentFlowNode[];
      [key: string]: unknown;
    };
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface WorkflowAgentDefinition {
  agentFlow?: {
    nodes?: WorkflowAgentFlowNode[];
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface Agent {
  name: string;
  id?: string;
  displayName: string;
  description?: string;
  icon?: { uri: string };
  starterPrompts?: StarterPrompt[];
  adkAgentDefinition?: {
    toolSettings?: { toolDescription: string };
    provisionedReasoningEngine?: { reasoningEngine: string };
  };
  a2aAgentDefinition?: { jsonAgentCard: string };
  lowCodeAgentDefinition?: LowCodeAgentDefinition;
  noCodeAgentDefinition?: Record<string, unknown>;
  managedAgentDefinition?: Record<string, unknown>;
  workflowAgentDefinition?: WorkflowAgentDefinition;
  agentDesignerAgentDefinition?: Record<string, unknown>;
  skillAgentDefinition?: SkillAgentDefinition;
  dataStoreSpecs?: AgentDataStoreSpecs;
  dataConnectors?: AgentDataConnectorRef[];
  authorizations?: string[]; // Deprecated
  authorizationConfig?: AuthorizationConfig;
  observabilityConfig?: {
    observabilityEnabled?: boolean;
    sensitiveLoggingEnabled?: boolean;
    artifactGcsBucket?: string;
    userPrincipalLoggingEnabled?: boolean;
  };
  agentIdentityInfo?: AgentIdentityInfo;
  suspensionReason?: string;
  rejectionReason?: string;
  defaultPinned?: boolean;
  hasActiveIamProposals?: boolean;
  servingConfig?: {
    thinkingOutputDisabled?: boolean;
    tableExportDisabled?: boolean;
  };
  entitlements?: unknown[];
  iamPolicy?: IamPolicy;
  state?: 'ENABLED' | 'DISABLED' | 'PRIVATE' | 'CONFIGURED' | 'DEPLOYING' | 'DEPLOYMENT_FAILED' | 'SUSPENDED' | 'CREATING' | 'CREATION_FAILED' | string;
  sharingConfig?: { scope?: 'PRIVATE' | 'RESTRICTED' | 'ALL_USERS' | string };
  defaultAgentUserData?: AgentUserData | null;
  longRunningOperationsEnabled?: boolean;
  activeRevision?: string;
  createTime?: string;
  updateTime?: string;
  agentType?: string;
  agentOrigin?: string;
}

export interface AgentUserData {
  installed?: boolean;
  disabled?: boolean;
}

export type PreviousOwnerDisposition = 'KEEP_AS_AGENT_USER' | 'REMOVE';

export interface TransferAgentOwnerRequest {
  currentUser?: Record<string, never>;
  targetPrincipal?: {
    principal: string;
  };
  previousOwnerDisposition?: PreviousOwnerDisposition;
}

export interface TransferAgentOwnerOptions {
  toSelf: boolean;
  targetPrincipal?: string;
  previousOwnerDisposition?: PreviousOwnerDisposition;
}

export interface AdminPublishAndShareOptions {
  targetOwnerPrincipal?: string;
  keepAdminAsOwner?: boolean;
  previousOwnerDisposition?: PreviousOwnerDisposition;
  sharingScope?: 'PRIVATE' | 'RESTRICTED' | 'ALL_USERS';
  sharedPrincipals?: string[];
  deleteOriginalPrivateAgent?: boolean;
  displayName?: string;
  onProgress?: (step: string) => void;
}

export interface AdminPublishAndShareResult {
  agent: Agent;
  clonedFrom?: string;
  wasCloned: boolean;
  deletedOriginal: boolean;
  transferredTo?: string;
  publishSkippedDueToConsent?: boolean;
  warning?: string;
  stepsCompleted: string[];
}

export interface AgentOwnerRemapCsvParseResult {
  matchedMap: Record<string, string>; // key: full agent.name -> formatted or raw target owner email/principal
  matchedAgentNames: string[];
  unmatchedRows: string[];
  validationErrors: string[];
}

export interface AgentBulkFieldCsvParseResult {
  ownerRemapByAgent: Record<string, string>;
  displayNameRemapByAgent: Record<string, string>;
  descriptionRemapByAgent: Record<string, string>;
  lowCodeModelRemapByAgent: Record<string, string>;
  matchedAgentNames: string[];
  unmatchedRows: string[];
  validationErrors: string[];
}

export interface BulkEditSharePublishOptions {
  // 1. Publish & Lifecycle State
  publishDrafts?: boolean;
  lifecycleAction?: 'NONE' | 'ENABLE' | 'DISABLE';
  autoClaimOwnershipOn403?: boolean;
  claimOwnershipOn403?: boolean;
  deleteOriginalPrivateClone?: boolean;

  // 2. Sharing Scope, IAM Bindings & Owner Remapping
  sharingScope?: 'UNCHANGED' | 'ALL_USERS' | 'RESTRICTED' | 'PRIVATE';
  sharedPrincipals?: string[];
  sharedPrincipalMode?: 'APPEND' | 'REPLACE';
  ownerRemapByAgent?: Record<string, string>; // Map of agent.name, trailing agentId, or displayName -> target owner email/principal
  defaultTargetOwner?: string; // Optional uniform target owner applied if not overridden in ownerRemapByAgent
  previousOwnerDisposition?: PreviousOwnerDisposition;

  // 3. Bulk Edit Metadata & Settings (Global or Per-Agent / CSV overrides)
  displayNameRemapByAgent?: Record<string, string>;
  descriptionRemapByAgent?: Record<string, string>;
  descriptionMode?: 'UNCHANGED' | 'PREFIX' | 'SUFFIX' | 'REPLACE';
  descriptionText?: string;
  observabilityEnabled?: 'UNCHANGED' | 'ENABLE' | 'DISABLE';
  sensitiveLoggingEnabled?: 'UNCHANGED' | 'ENABLE' | 'DISABLE';
  lowCodeModel?: string; // '__UNCHANGED__' or undefined means unchanged; '' means reset to Auto; string model ID sets node models
  lowCodeModelRemapByAgent?: Record<string, string>;

  onProgress?: (
    completed: number,
    total: number,
    latest: BulkEditSharePublishAgentOutcome,
  ) => void;
}

export interface BulkEditSharePublishAgentOutcome {
  agentName: string;
  displayName: string;
  status: 'updated' | 'skipped' | 'failed';
  actionsApplied: string[];
  wasCloned?: boolean;
  ownershipClaimed?: boolean;
  warning?: string;
  error?: string;
}

export interface BulkEditSharePublishResult {
  total: number;
  updated: number;
  skipped: number;
  failed: number;
  outcomes: BulkEditSharePublishAgentOutcome[];
}


export interface AgentViewResponse {
  agentView?: {
    agentType?: string;
    agentOrigin?: string;
    [key: string]: unknown;
  };
  agent?: Agent;
  [key: string]: unknown;
}

export interface Oauth2Config {
    clientId: string;
    clientSecret?: string; // Often write-only
    authorizationUri: string;
    tokenUri: string;
}

export interface Authorization {
  name: string;
  displayName?: string;
  serverSideOauth2?: Oauth2Config;
  serverClientId?: string;
}

export interface ReasoningEnginePscInterfaceConfig {
  networkAttachment?: string;
  dnsPeeringConfigs?: Array<{
    domain?: string;
    targetProject?: string;
    targetNetwork?: string;
  }>;
}

export interface ReasoningEngine {
  name: string;
  displayName: string;
  sessionCount?: number;
  encryptionSpec?: {
    kmsKeyName?: string;
  };
  spec?: {
    packageSpec?: {
      pickleObjectGcsUri?: string;
      dependencyFilesGcsUri?: string;
      requirementsGcsUri?: string;
      pythonVersion?: string;
    };
    deploymentSpec?: {
      env?: EnvVar[];
      pscInterfaceConfig?: ReasoningEnginePscInterfaceConfig;
    };
    agentFramework?: string;
    serviceAccount?: string;
  };
  createTime?: string;
  updateTime?: string;
}

export interface DialogflowAgent {
  name: string;
  displayName: string;
  description?: string;
  avatarUri?: string;
  timeZone?: string;
  defaultLanguageCode?: string;
  createTime?: string;
  updateTime?: string;
  startFlow?: string;
  startPlaybook?: string;
  genAppBuilderSettings?: { engine?: string };
  speechToTextSettings?: { enableSpeechAdaptation?: boolean };
  advancedSettings?: {
    loggingSettings?: Record<string, unknown>;
    speechSettings?: Record<string, unknown>;
    audioExportGcsDestination?: Record<string, unknown>;
  };
}

export interface PlanPart {
  executableCode?: { code: string };
  codeExecutionResult?: { output?: string };
  [key: string]: unknown;
}

export interface PlannerStep {
  planStep?: {
    parts?: PlanPart[];
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface CitationItem {
  documentMetadata?: {
    document?: string;
  };
  [key: string]: unknown;
}

export interface GroundingChunkItem {
  retrieved_context?: {
    document_name?: string;
  };
  [key: string]: unknown;
}

export interface GroundingMetadataItem {
  grounding_chunks?: GroundingChunkItem[];
  [key: string]: unknown;
}

export interface AnswerDetails {
  diagnostics?: {
    plannerSteps?: PlannerStep[];
    [key: string]: unknown;
  } | Record<string, unknown>;
  citations?: CitationItem[] | unknown[];
  groundingMetadata?: GroundingMetadataItem | Record<string, unknown>;
  [key: string]: unknown;
}

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  answerDetails?: AnswerDetails;
}

// Types for Discovery Resources
export interface Collection {
    name: string;
    displayName?: string;
    description?: string;
    engines?: AppEngine[]; // For backup structure
    dataStores?: DataStore[]; // For backup structure
    [key: string]: unknown;
}
export interface SearchEngineConfig {
  searchTier?: string;
  searchAddOns?: string[];
  requiredSubscriptionTier?: string;
  [key: string]: unknown;
}

export interface CmekSingleRegionKey {
  kmsKey: string;
}

export interface CmekConfig {
  name?: string;
  kmsKey?: string;
  kmsKeyVersion?: string;
  state?: string;
  isDefault?: boolean;
  lastRotationTimestamp?: string;
  singleRegionKeys?: CmekSingleRegionKey[];
  [key: string]: unknown;
}

export interface EngineFeaturePolicyMember {
  type: 'USER' | 'GROUP' | string;
  id: string;
  displayName?: string;
  verification?: string;
}

export interface EngineFeaturePolicy {
  allowedMembers?: EngineFeaturePolicyMember[];
  deniedMembers?: EngineFeaturePolicyMember[];
  defaultAccess?: 'DEFAULT_ACCESS_UNSPECIFIED' | 'ALLOW' | 'DENY' | string;
}

export interface AppEngine { // Renamed from Engine to avoid conflict with ReasoningEngine
    name: string;
    displayName: string;
    solutionType?: string;
    assistants?: Assistant[]; // For backup structure
    dataStoreIds?: string[];
    // Add missing properties based on API response
    industryVertical?: string;
    appType?: string; // e.g. APP_TYPE_INTRANET
    searchEngineConfig?: SearchEngineConfig;
    observabilityConfig?: {
      observabilityEnabled?: boolean;
      sensitiveLoggingEnabled?: boolean;
      artifactGcsBucket?: string;
      userPrincipalLoggingEnabled?: boolean;
    };
  features?: Record<string, string>; // Map of feature name to 'FEATURE_STATE_ON'|'FEATURE_STATE_OFF'
  effectiveFeatures?: Record<string, string>; // Resolved effective features from Discovery Engine backend
  modelConfigs?: Record<string, string>; // Map of model name to 'MODEL_ENABLED'|'MODEL_DISABLED'
  mobileDeeplinkUrl?: string;
  widgetConfigConfigId?: string;
  commonConfig?: { companyName?: string; [key: string]: unknown };
  isExternalIdp?: boolean;
  cid?: string;
  disableAnalytics?: boolean;
  includeCrossDomainDocuments?: boolean;
  marketplaceAgentVisibility?: string;
  procurementContactEmails?: string[];
  agentGatewaySetting?: {
    defaultEgressAgentGateway?: {
      name?: string;
    };
  };
  associatedAgentRegistry?: string;
  cmekConfig?: CmekConfig;
  featurePolicies?: Record<string, EngineFeaturePolicy>;
  sessionConfig?: {
    sessionManagementPolicy?: string;
    sessionTtl?: {
      days?: number;
      indefinite?: boolean;
    };
  };
  personalizationConfig?: EnginePersonalizationConfig;
  agentCreationConfig?: EngineAgentCreationConfig;
  agentControlConfig?: EngineAgentControlConfig;
  globalFeatureToggleState?: EngineGlobalFeatureToggleState;
  adminEmailNotificationsConfig?: EngineAdminEmailNotificationsConfig;
  [key: string]: unknown;
}

// ---- GOOGLE_INTERNAL top-level Engine controls (google3 v1main/engine.proto fields 49, 51, 52, 54, 56) ----

/** Engine.GlobalFeatureToggleState — release channel for features not explicitly set in `features`. */
export type EngineGlobalFeatureToggleState =
  | 'GLOBAL_FEATURE_TOGGLE_STATE_UNSPECIFIED'
  | 'DELAYED'
  | 'SCHEDULED'
  | 'GENERAL'
  | 'EARLY';

export interface EnginePersonalizationConfig {
  /** Keys observed in Cloud Console: 'workspace_enterprise', 'data_cloud'. */
  crossProductIntelligenceClientEnabledMap?: Record<string, boolean>;
}

export interface EngineAgentCreationConfig {
  /** int64 in proto — serialized as a decimal string in proto3 JSON. */
  maxUserAgentCount?: string | number;
  maxInstanceAgentCount?: string | number;
}

export type EngineAgentApprovalMode = 'APPROVAL_MODE_UNSPECIFIED' | 'ALWAYS' | 'ABOVE_THRESHOLD' | 'NEVER';

export interface EngineAgentSharingControl {
  sharingEnabled?: boolean;
  groupSharingEnabled?: boolean;
  approvalMode?: EngineAgentApprovalMode;
  approvalThresholdUserCount?: number;
}

export interface EngineAgentControlConfig {
  personal?: { creationEnabled?: boolean };
  coworker?: {
    creationEnabled?: boolean;
    /** e.g. 'user:alice@example.com', 'group:admins@example.com' */
    allowedPrincipals?: string[];
    sharing?: EngineAgentSharingControl;
  };
}

export type EngineDigestFrequency = 'DIGEST_FREQUENCY_UNSPECIFIED' | 'OFF' | 'DAILY' | 'WEEKLY';

export interface EngineAdminEmailNotificationsConfig {
  digestFrequency?: EngineDigestFrequency;
}

export interface ScimTenant {
  name: string;
  displayName?: string;
  state?: string;
  serviceAgent?: string;
  baseUri?: string;
  claimMapping?: Record<string, string>;
  [key: string]: unknown;
}

export interface IdpConfig {
  idpType?: 'IDP_TYPE_UNSPECIFIED' | 'GSUITE' | 'THIRD_PARTY' | string;
  workforcePoolName?: string;
  externalIdpConfig?: {
    workforcePoolName?: string;
  };
  [key: string]: unknown;
}

export type BannedPhraseMatchType =
  | 'BANNED_PHRASE_MATCH_TYPE_UNSPECIFIED'
  | 'SIMPLE_STRING_MATCH'
  | 'WORD_BOUNDARY_STRING_MATCH';

export interface BannedPhrase {
  phrase: string;
  matchType?: BannedPhraseMatchType | string;
  ignoreDiacritics?: boolean;
}

export interface DataProtectionPolicy {
  sensitiveDataProtectionPolicy?: {
    policy?: string;
  };
}

export interface CustomerPolicy {
  modelArmorConfig?: {
    userPromptTemplate?: string;
    responseTemplate?: string;
    failureMode?: string;
    [key: string]: unknown;
  };
  bannedPhrases?: BannedPhrase[] | {
    bannedPhrases?: string[];
    [key: string]: unknown;
  };
  dataProtectionPolicy?: DataProtectionPolicy;
  agentReasoningHidden?: boolean;
  [key: string]: unknown;
}

export interface AclConfig {
  name: string;
  idpConfig?: IdpConfig;
  [key: string]: unknown;
}

export interface Operation<T = Record<string, unknown>> {
  name: string;
  metadata?: Record<string, unknown>;
  done?: boolean;
  error?: {
    code?: number;
    message?: string;
    details?: unknown[];
  };
  response?: T;
}

export interface IamBinding {
  role: string;
  members?: string[];
  condition?: { title?: string; description?: string; expression?: string };
}

export interface IamPolicy {
  version?: number;
  bindings?: IamBinding[];
  etag?: string;
  auditConfigs?: unknown[];
}

export interface IamDenyRule {
  deniedPrincipals?: string[];
  exceptionPrincipals?: string[];
  deniedPermissions?: string[];
  exceptionPermissions?: string[];
  denialCondition?: {
    title?: string;
    description?: string;
    expression: string;
    location?: string;
  };
}

export interface IamDenyPolicyRule {
  description?: string;
  denyRule?: IamDenyRule;
}

export interface IamDenyPolicy {
  name?: string;
  uid?: string;
  kind?: string;
  displayName?: string;
  annotations?: Record<string, string>;
  etag?: string;
  createTime?: string;
  updateTime?: string;
  deleteTime?: string;
  rules: IamDenyPolicyRule[];
}

export interface OrganizationMetadata {
  organizationId: string;
  displayName?: string;
  directoryCustomerId?: string;
}

export interface ServiceAccount {
  name: string;
  projectId?: string;
  uniqueId?: string;
  email: string;
  displayName?: string;
  etag?: string;
  description?: string;
  oauth2ClientId?: string;
  disabled?: boolean;
}

export interface WorkloadIdentityPool {
  name: string;
  displayName?: string;
  description?: string;
  state?: string;
  disabled?: boolean;
}

export interface WorkloadIdentityProvider {
  name: string;
  displayName?: string;
  description?: string;
  state?: string;
  disabled?: boolean;
  attributeCondition?: string;
  attributeMapping?: Record<string, string>;
  oidc?: { clientId?: string; issuerUri?: string; [key: string]: unknown };
  saml?: { entityId?: string; [key: string]: unknown };
  [key: string]: unknown;
}

export interface CustomRole {
  name?: string;
  title: string;
  description?: string;
  includedPermissions: string[];
  stage?: string;
  etag?: string;
  deleted?: boolean;
}

export interface VertexAiAgentConfig {
    displayName: string;
    name: string;
    toolDescription: string;
}

export interface EnabledAction {
    actionInfo: {
        actionName: string;
        actionDisplayName: string;
    }[];
}

export interface EnabledTool {
    toolInfo: {
        toolName: string;
        toolDisplayName: string;
    }[];
}

export interface Assistant {
    name: string;
    displayName?: string;
    description?: string;
    agents?: Agent[]; // For backup structure
    styleAndFormattingInstructions?: string;
    generationConfig?: {
        systemInstruction?: {
            additionalSystemInstruction?: string;
        };
        defaultLanguage?: string;
        defaultModelId?: string;
        allowedModelIds?: string[];
    };
    googleSearchGroundingEnabled?: boolean;
    webGroundingType?: string;
    defaultWebGroundingToggleOff?: boolean;
    mapsGroundingType?: string;
    defaultMapsGroundingToggleOff?: boolean;
    knowledgeCatalogEnabled?: boolean;
    customerPolicy?: CustomerPolicy;
    vertexAiAgentConfigs?: VertexAiAgentConfig[];
    enabledActions?: Record<string, EnabledAction>;
    enabledTools?: Record<string, EnabledTool>;
    vertexAiSearchToolConfig?: object;
    agentConfigs?: object[];
    enableEndUserAgentCreation?: boolean;
    disableLocationContext?: boolean;
}

export interface DataStore {
    name: string;
    displayName: string;
    industryVertical?: string;
    solutionTypes?: string[];
    contentConfig?: string;
    [key: string]: unknown;
}

export interface Document {
    name: string;
    id: string;
    displayName?: string;
    content?: {
        uri: string;
    };
    jsonData?: string;
    structData?: Record<string, unknown>;

}

export interface ModelArmorFilterResult {
  filterType?: string;
  outcome?: string;
  matchMetadata?: unknown;
  [key: string]: unknown;
}

export interface ModelArmorSanitizationResult {
  filterResults?: ModelArmorFilterResult[] | Record<string, unknown>;
  sanitizationVerdict?: string;
  sanitizationVerdictReason?: string;
  [key: string]: unknown;
}

export interface ModelArmorPayload {
  sanitizationResult?: ModelArmorSanitizationResult;
  sanitizationInput?: {
    text?: string;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface LogEntry {
  logName?: string;
  receiveTimestamp?: string;
  timestamp?: string;
  severity?: 'ERROR' | 'WARNING' | 'INFO' | 'DEBUG' | 'DEFAULT' | string;
  protoPayload?: Record<string, unknown>;
  jsonPayload?: ModelArmorPayload | Record<string, unknown>;
  textPayload?: string;
  httpRequest?: {
    requestMethod?: string;
    requestUrl?: string;
    userAgent?: string;
    status?: number;
    latency?: string;
    [key: string]: unknown;
  };
  resource?: {
    type?: string;
    labels?: { [key: string]: string };
  };
  labels?: { [key: string]: string };
  [key: string]: unknown;
}

// GCS Types
export interface GcsBucket { id: string; name: string; }

export interface GcsObject { name: string; bucket: string; }

// Cloud Run Types
export interface EnvVar {
    name: string;
    value?: string;
    valueSource?: {
        secretKeyRef: {
            secret: string;
            version: string;
        }
    };
}

export interface Container {
    image: string;
    env: EnvVar[];
    resources?: {
        limits?: { [key: string]: string };
    };
}

export interface ServiceTemplate {
    containers: Container[];
    serviceAccount?: string;
    scaling?: Record<string, unknown>;
}

export interface CloudRunVpcAccess {
    connector?: string;
    egress?: string;
    networkInterfaces?: Array<{
        network?: string;
        subnetwork?: string;
        tags?: string[];
    }>;
}

export interface CloudRunService {
    name: string;
    uri: string;
    location: string;
    ingress?: string;
    labels?: Record<string, string>;
    createTime: string;
    updateTime: string;
    template?: ServiceTemplate & {
        vpcAccess?: CloudRunVpcAccess;
        encryptionKey?: string;
        serviceAccount?: string;
    };
}

// --- Compute & Security Networking Resources ---
export interface GlobalForwardingRule {
    name: string;
    selfLink?: string;
    IPAddress: string;
    target: string;
    network?: string;
    subnetwork?: string;
    region?: string;
    loadBalancingScheme?: string;
    pscConnectionId?: string;
    pscConnectionStatus?: string;
    creationTimestamp: string;
    description?: string;
}

export interface NetworkAttachment {
    name: string;
    selfLink?: string;
    region?: string;
    network?: string;
    subnetworks?: string[];
    connectionPreference?: string;
    connectionEndpoints?: Array<{
        status?: string;
        projectIdOrNum?: string;
        subnetwork?: string;
        ipAddress?: string;
    }>;
    description?: string;
    creationTimestamp?: string;
}

export interface CloudArmorSecurityPolicy {
    name: string;
    selfLink?: string;
    type?: string;
    description?: string;
    rules?: Array<{
        priority?: number;
        action?: string;
        description?: string;
    }>;
    creationTimestamp?: string;
}

export interface AgentGatewayResource {
    name: string;
    description?: string;
    createTime?: string;
    updateTime?: string;
    protocols?: string[];
    networkConfig?: {
        egress?: Record<string, unknown>;
        dnsPeeringConfig?: {
            domains?: string[];
            targetProject?: string;
            targetNetwork?: string;
        };
        [key: string]: unknown;
    };
    googleManaged?: Record<string, unknown>;
    selfManaged?: Record<string, unknown>;
    [key: string]: unknown;
}

export interface AuthzPolicyResource {
    name: string;
    description?: string;
    action?: string;
    target?: {
        loadBalancingScheme?: string;
        resources?: string[];
    };
    httpRules?: unknown[];
    createTime?: string;
    updateTime?: string;
    [key: string]: unknown;
}

export interface VpcScPerimeterConfig {
    resources?: string[];
    restrictedServices?: string[];
    accessLevels?: string[];
    vpcAccessibleServices?: {
        enableRestriction?: boolean;
        allowedServices?: string[];
    };
    ingressPolicies?: unknown[];
    egressPolicies?: unknown[];
}

export interface VpcScPerimeter {
    name: string;
    title?: string;
    description?: string;
    perimeterType?: string;
    useExplicitDryRunSpec?: boolean;
    status?: VpcScPerimeterConfig;
    spec?: VpcScPerimeterConfig;
}

export interface RegistryMcpServer {
    name: string;
    displayName?: string;
    description?: string;
    mcpServerId?: string;
    interfaces?: Array<{
        url?: string;
        protocolBinding?: string;
    }>;
    tools?: Array<{
        name?: string;
        description?: string;
    }>;
    createTime?: string;
    updateTime?: string;
    [key: string]: unknown;
}

export interface RegistryAgent {
    name: string;
    displayName?: string;
    description?: string;
    agentId?: string;
    version?: string;
    protocols?: Array<{
        type?: string;
        interfaces?: Array<{ url?: string; protocolBinding?: string }>;
    }>;
    createTime?: string;
    updateTime?: string;
    [key: string]: unknown;
}

export interface RegistryEndpoint {
    name: string;
    displayName?: string;
    description?: string;
    endpointId?: string;
    interfaces?: Array<{
        url?: string;
        protocolBinding?: string;
    }>;
    createTime?: string;
    updateTime?: string;
    [key: string]: unknown;
}

export interface ManagedSslCertificate {
    name: string;
    type: string;
    managed?: {
        domains: string[];
        status: string;
    };
    creationTimestamp: string;
}

export interface CitationRolePointers {
  items?: string;
  uri?: string;
  title?: string;
  snippet?: string;
  id?: string;
}

export type CitationMappings = Record<string, CitationRolePointers>;

export interface DataConnectorActionParams {
  mcp_server_description?: string;
  mcp_agent_instructions?: string;
  instance_uri?: string;
  auth_type?: string;
  scopes?: string;
  auth_uri?: string;
  token_uri?: string;
  auth_uri_params?: string;
  client_id?: string;
  client_secret?: string;
  pkce_support_enabled?: boolean;
  client_secret_basic_override?: boolean;
  use_agent_gateway_egress?: boolean;
  agent_gateway_engine?: string;
  egress_fqdns?: string;
  mcp_server_source?: string;
  registry_mcp_server_name?: string;
  citation_mappings?: CitationMappings;
  [key: string]: unknown;
}

export interface DataConnectorActionConfig {
  actionParams?: DataConnectorActionParams;
  serviceName?: string;
  [key: string]: unknown;
}

export interface DataConnectorToolAnnotations {
  title?: string;
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

export type ConnectorToolHitlMode =
  | 'HITL_MODE_UNSPECIFIED'
  | 'HITL_MODE_DISABLED'
  | 'HITL_MODE_ALWAYS'
  | 'HITL_MODE_IF_UNSAFE';

export interface DataConnectorToolInfo {
  name: string;
  title?: string;
  description?: string;
  enabled?: boolean;
  available?: boolean;
  hitlMode?: ConnectorToolHitlMode | string;
  annotations?: DataConnectorToolAnnotations;
  [key: string]: unknown;
}

export interface DataConnectorBapConfig {
  enabledActions?: string[];
  [key: string]: unknown;
}

export interface DataConnectorDynamicTool {
  name: string;
  displayName?: string;
  description?: string;
  enabled?: boolean;
  [key: string]: unknown;
}

export interface DataConnectorParams {
  instance_uri?: string;
  static_ip_enabled?: boolean;
  structured_search_filter?: Record<string, unknown>;
  admin_filter?: Record<string, unknown>;
  structured_exclusion_search_filter?: Record<string, unknown>;
  admin_exclusion_filter?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface DataConnector {
  name?: string;
  dataSource?: string;
  state?: string;
  displayName?: string;
  description?: string;
  actionConfig?: DataConnectorActionConfig;
  bapConfig?: DataConnectorBapConfig;
  dynamicTools?: DataConnectorDynamicTool[];
  connectorTools?: DataConnectorToolInfo[];
  params?: DataConnectorParams;
  refreshInterval?: string;
  staticIpEnabled?: boolean;
  latestRun?: {
    error?: {
      message?: string;
      code?: number;
      [key: string]: unknown;
    };
    [key: string]: unknown;
  };
  errorConfig?: {
    error?: {
      message?: string;
      code?: number;
      [key: string]: unknown;
    };
    [key: string]: unknown;
  };
  entities?: Array<{
    name?: string;
    params?: {
      inclusion_filters?: unknown;
      exclusion_filters?: unknown;
      [key: string]: unknown;
    };
    [key: string]: unknown;
  }>;
  [key: string]: unknown;
}

export type CollectionItem = Collection;

export interface ListResourcesResponse<T = unknown> {
  engines?: AppEngine[];
  collections?: Collection[];
  assistants?: Assistant[];
  agents?: Agent[];
  dataStores?: DataStore[];
  resources?: T[];
  nextPageToken?: string;
  [key: string]: unknown;
}

// Architecture Graph Types
export type NodeType =
  | 'Project'
  | 'Location'
  | 'Collection'
  | 'DomainBox'
  | 'Cluster'
  | 'IdentityProvider'
  | 'LicensePool'
  | 'VanityDomain'
  | 'DnsZone'
  | 'VpcScPerimeter'
  | 'VpcNetwork'
  | 'NetworkAttachment'
  | 'PscEndpoint'
  | 'CloudArmorPolicy'
  | 'AuthzPolicy'
  | 'Engine'
  | 'Assistant'
  | 'Agent'
  | 'Skill'
  | 'RegistrySkill'
  | 'RegistryMcpServer'
  | 'RegistryAgent'
  | 'RegistryEndpoint'
  | 'ReasoningEngine'
  | 'DataStore'
  | 'DataConnector'
  | 'Authorization'
  | 'CloudRunService'
  | 'ModelArmorTemplate'
  | 'CmekKey'
  | 'AgentGateway'
  | 'TelemetrySink'
  | 'ExternalTarget';

export type GraphEdgeRelation =
  | 'contains'
  | 'invokes'
  | 'grounded_by'
  | 'authenticates'
  | 'guarded_by'
  | 'uses_skill'
  | 'entitled_by'
  | 'logs_to'
  | 'cross_region'
  | 'broken';

export interface GraphNode {
  id: string; // full resource name
  type: NodeType;
  label: string; // short display name
  data: unknown; // full resource object
  location?: string;
  subtype?: string;
  badges?: string[];
  status?: 'healthy' | 'warning' | 'error' | 'orphan';
}

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  relation?: GraphEdgeRelation;
  label?: string;
}

export interface ArchitectureFinding {
  id: string;
  severity: 'critical' | 'warning' | 'info';
  category:
    | 'unprotected_assistant'
    | 'broken_link'
    | 'cross_region_drift'
    | 'orphan_resource'
    | 'public_runtime'
    | 'vpc_sc_gap'
    | 'missing_cmek'
    | 'ungoverned_egress';
  title: string;
  detail: string;
  nodeIds: string[];
}

export interface ArchitectureScanWarning {
  scope: string;
  message: string;
}

// Chat History Types
export interface DiscoverySession {
  name: string;
  state?: string;
  userPseudoId?: string;
  startTime?: string;
  endTime?: string;
  turns?: DiscoveryTurn[];
}

export interface DiscoveryTurn {
  query: {
    text: string;
  };
  assistAnswer?: string;
  answer: string | {
    reply: {
      replytext?: string;
      replyText?: string;
      summary?: {
        summaryText?: string;
        summarytext?: string;
      }
    };
    citations?: unknown[];
    references?: unknown[];
    answerText?: string; // For hydrated answers
    steps?: unknown[];
  };
}

export interface DiscoveryAnswerStep {
  description?: string;
  thought?: string;
  [key: string]: unknown;
}

export interface DiscoveryAnswer {
  answerText?: string;
  answer_text?: string;
  steps?: DiscoveryAnswerStep[];
  reply?: {
    replyText?: string;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface ReasoningEngineSession {
  name: string;
  createTime?: string;
  updateTime?: string;
  history?: {
    role: string;
    parts: { text: string }[];
  }[];
}

export interface ServiceAgentValidation {
  email: string;
  exists: boolean;
  hasRequiredRole: boolean;
  requiredRole: string;
  assignedRoles: string[];
  missingRecommendedRoles: string[];
  status: 'READY' | 'MISSING_ROLE' | 'NOT_FOUND' | 'PERMISSION_DENIED';
  errorMessage?: string;
}

export interface UserPermissionItem {
  permission: string;
  category: 'Discovery Engine Admin' | 'IAM & Security' | 'Service Management' | 'Vertex AI / Reasoning';
  granted: boolean;
  description: string;
  recommendedRole: string;
}

export interface UserPermissionsValidation {
  tested: boolean;
  canInspectIam: boolean;
  hasAdminAccess: boolean;
  grantedCount: number;
  totalCount: number;
  items: UserPermissionItem[];
  missingCritical: string[];
  notice?: string;
}

export type EnrollmentCategoryId =
  | 'googleInternal'
  | 'trustedTester'
  | 'notebookLmApiUser'
  | 'agentRegistryEnabled'
  | 'geminiAgentSaas';

export interface ProjectEnrollmentCategory {
  id: EnrollmentCategoryId;
  label: string;
  visibilityTag: string;
  enrolled: boolean;
  probed: boolean;
  reason: string;
  gatedFeatures: string[];
}

export interface ProjectEnrollmentStatus {
  projectId: string;
  checkedAt: string;
  googleInternal: boolean;
  trustedTester: boolean;
  notebookLmApiUser: boolean;
  agentRegistryEnabled: boolean;
  geminiAgentSaas?: boolean;
  geminiAgentSaasEngineName?: string;
  categories: ProjectEnrollmentCategory[];
}

export interface ComprehensiveValidationResult {
  apis: { enabled: string[]; disabled: string[] };
  serviceAgent: ServiceAgentValidation | null;
  userPermissions: UserPermissionsValidation | null;
  enrollment?: ProjectEnrollmentStatus | null;
}

export interface UserMemory {
  name: string;
  fact?: string;
  description?: string;
  content?: string;
  createTime?: string;
  updateTime?: string;
  originalResourcePath?: string;
  [key: string]: unknown;
}

export interface ListMemoriesResponse {
  memories?: UserMemory[];
  nextPageToken?: string;
}

export interface SkillFile {
  fileName: string;
  mimeType?: string;
  content?: string;
}

export interface GeminiEnterpriseSkillConfig {
  dataConnectorSkillConfig?: {
    dependentTools?: string[];
    enabled?: boolean;
    dependentDataConnectorSourceOptions?: string[];
    skillKey?: string;
  };
  workspaceSkillConfig?: Record<string, unknown>;
  piperSkill?: boolean;
}

export interface SkillAgentDefinition {
  gcsUri?: string;
  importUri?: string;
  owner?: string;
  instruction?: string;
  dependentSkillAgents?: string[];
  geminiEnterpriseSkillConfig?: GeminiEnterpriseSkillConfig;
  session?: string;
  subfiles?: SkillFile[];
  agentRegistrySkill?: string;
  skillRegistrySkill?: string;
  zippedFilesystem?: string;
  contentDigest?: string;
}

export type SkillScope = 'ORGANIZATIONAL' | 'USER_CREATED' | 'FIRST_PARTY';

export interface SkillItem {
  agent: Agent;
  scope: SkillScope;
  sourceType: 'AGENT_REGISTRY' | 'GCS' | 'INLINE_INSTRUCTION' | '1P_CONNECTOR' | 'CUSTOM';
  sourceLocation?: string;
}

export interface RegistrySkillFrontmatter {
  name?: string;
  description?: string;
  packageId?: string;
  license?: string;
  [key: string]: unknown;
}

export type SkillScanningPolicy = 'ENABLED_BLOCKING' | 'ENABLED_NONBLOCKING' | 'DISABLED';

export interface RegistrySkillScanningConfig {
  policy?: SkillScanningPolicy | string;
}

export type RegistrySkillScanState =
  | 'SUCCEEDED'
  | 'RUNNING'
  | 'DISABLED'
  | 'UNSUPPORTED_FORMAT'
  | 'FAILED';

export interface RegistrySkillScanResult {
  scanState?: RegistrySkillScanState | string;
  scanTime?: string;
  findings?: string[];
  errorMessage?: string;
}

export interface RegistrySkillFindingFile {
  path: string;
  lineNumber?: string | number;
}

export interface RegistrySkillFinding {
  name: string;
  uid?: string;
  createTime?: string;
  updateTime?: string;
  resource: string;
  severity?:
    | 'SEVERITY_CRITICAL'
    | 'SEVERITY_HIGH'
    | 'SEVERITY_MEDIUM'
    | 'SEVERITY_LOW'
    | 'SEVERITY_UNSPECIFIED'
    | string;
  findingClass?: 'VULNERABILITY' | 'SECRET' | string;
  files?: RegistrySkillFindingFile[];
  detail?: string;
}

export interface RegistrySkillRevision {
  name: string;
  state?: string;
  sha256Hash?: string;
  frontmatter?: RegistrySkillFrontmatter;
  createTime?: string;
  sizeBytes?: string;
  uid?: string;
  scanResult?: RegistrySkillScanResult;
  archiveUploadSource?: { archiveContent?: string; [key: string]: unknown };
  gcsSource?: { uri: string; [key: string]: unknown };
  [key: string]: unknown;
}

export interface RegistrySkill {
  name: string; // projects/{project}/locations/{location}/skills/{skill}
  uid?: string;
  displayName: string;
  description?: string;
  type?: 'SIMPLE' | 'COMPOSITE' | string;
  state?: 'STATE_ACTIVE' | 'STATE_DRAFT' | 'STATE_DISABLED' | 'STATE_DEPRECATED' | 'STATE_DECOMMISSIONED' | string;
  targetState?: 'TARGET_STATE_ACTIVE' | 'TARGET_STATE_DRAFT' | 'TARGET_STATE_DISABLED' | 'TARGET_STATE_DEPRECATED' | string;
  defaultRevision?: string;
  publisher?: string;
  skillId?: string; // urn:skill:...
  createTime?: string;
  updateTime?: string;
  frontmatter?: RegistrySkillFrontmatter;
  scanningConfig?: RegistrySkillScanningConfig;
  initialRevision?: {
    frontmatter?: RegistrySkillFrontmatter;
    archiveUploadSource?: { archiveContent?: string; [key: string]: unknown };
    gcsSource?: { uri: string; [key: string]: unknown };
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface ListRegistrySkillsResponse { skills?: RegistrySkill[]; nextPageToken?: string; }
export interface ListRegistrySkillRevisionsResponse { skillRevisions?: RegistrySkillRevision[]; nextPageToken?: string; }
export interface ListRegistryFindingsResponse { findings?: RegistrySkillFinding[]; nextPageToken?: string; }

export interface ConfigAuditItem {
  id: string;
  category: 'Engine & IdP' | 'Grounding DataStores' | 'Skills & Tools' | 'Licenses & Quotas' | 'Authorizations';
  name: string;
  sourceValue?: string | number | boolean | null;
  targetValue?: string | number | boolean | null;
  status: 'MATCH' | 'DRIFT' | 'MISSING_IN_TARGET' | 'INFO' | 'UNKNOWN';
  details?: string;
  remediation?: string;
  severity: 'OK' | 'WARNING' | 'ERROR';
}

export interface ConfigAuditSummary {
  overallScore: number | null;
  totalChecks: number;
  unknownCount: number;
  matchedCount: number;
  driftCount: number;
  missingCount: number;
  sourceProject: string;
  targetProject: string;
  sourceEngine: string;
  targetEngine: string;
  items: ConfigAuditItem[];
  timestamp: string;
}

export interface DistributeModalData { billingAccountId: string; billingAccountLicenseConfigId: string; currentProjectNumber: string; }
export interface RetractModalData { billingAccountId: string; billingAccountLicenseConfigId: string; licenseConfigName: string; allocatedCount: number; currentProjectNumber: string; }
export interface GroupLicensingEditConfig {
  billing_account_id?: string;
  projects?: Record<string, Array<{ subscription_tier?: string; groups?: string[]; location?: string }>>;
  _editMeta?: {
    runRegion?: string;
    bucket?: string;
    sku?: string;
    location?: string;
    userStoreId?: string;
    projectId?: string;
    ingress?: 'internal' | 'internal-and-cloud-load-balancing' | 'all';
    vpcEgress?: '' | 'private-ranges-only' | 'all-traffic';
    vpcNetwork?: string;
    vpcSubnet?: string;
    vpcConnector?: string;
  };
}
export type DevToolsFileAccessPolicy =
  | 'FILE_ACCESS_POLICY_UNSPECIFIED'
  | 'FILE_ACCESS_POLICY_DENY'
  | 'FILE_ACCESS_POLICY_ALWAYS_ASK'
  | 'FILE_ACCESS_POLICY_NOT_ENFORCED';

export type DevToolsTerminalAutoExecutionPolicy =
  | 'TERMINAL_COMMAND_AUTO_EXECUTION_POLICY_UNSPECIFIED'
  | 'TERMINAL_COMMAND_AUTO_EXECUTION_POLICY_REQUIRE_REVIEW'
  | 'TERMINAL_COMMAND_AUTO_EXECUTION_POLICY_PROCEED_IN_SANDBOX'
  | 'TERMINAL_COMMAND_AUTO_EXECUTION_POLICY_NOT_ENFORCED';

export type DevToolsJavascriptExecutionPolicy =
  | 'JAVASCRIPT_EXECUTION_POLICY_UNSPECIFIED'
  | 'JAVASCRIPT_EXECUTION_POLICY_DISABLED'
  | 'JAVASCRIPT_EXECUTION_POLICY_REQUEST_REVIEW'
  | 'JAVASCRIPT_EXECUTION_POLICY_NOT_ENFORCED';

export interface DevToolsConfig {
  name?: string;
  devToolsEnabled?: boolean;
  agentConfig?: {
    sandboxModeEnabled?: boolean;
    outsideWorkspaceFileAccessPolicy?: DevToolsFileAccessPolicy | string;
    terminalCommandAutoExecutionPolicy?: DevToolsTerminalAutoExecutionPolicy | string;
  };
  mcpConfig?: {
    mcpEnabled?: boolean;
    mcpAllowlist?: Record<string, unknown>;
  };
  loggingConfig?: {
    metadataLoggingEnabled?: boolean;
    promptAndResponseLoggingEnabled?: boolean;
  };
  featureConfig?: {
    remoteControlEnabled?: boolean;
    multiagentConfig?: {
      boostCommandDisabled?: boolean;
      teamworkPreviewCommandDisabled?: boolean;
    };
  };
  browserConfig?: {
    browserEnabled?: boolean;
    javascriptExecutionPolicy?: DevToolsJavascriptExecutionPolicy | string;
    actuationAllowedUrls?: string[];
  };
  modelConfig?: {
    allowedModels?: string[];
    allowedThirdPartyModels?: string[];
  };
  residencyConfig?: {
    fallbackEnabledLocationIds?: string[];
  };
  pluginConfig?: {
    pluginsDisabled?: boolean;
    marketplaceDisabled?: boolean;
  };
}

export interface LicenseAssignmentTierRule {
  subscriptionTier: string;
  licenseConfig: string;
  allowedUserGroups?: string[];
}

export interface UserStore {
  name: string;
  displayName?: string;
  cmekConfig?: CmekConfig;
  defaultLicenseConfig?: string;
  enableLicenseAutoRegister?: boolean;
  enableExpiredLicenseAutoUpdate?: boolean;
  licenseAutoRegisterAllowedGroups?: string[];
  licenseAssignmentTierRules?: LicenseAssignmentTierRule[];
}

export interface TierOverageConfig {
  subscriptionTier: string;
  priorityPaygEnabled?: boolean;
}

export interface ProjectOverageConfig {
  name?: string;
  tierOverageConfigs?: TierOverageConfig[];
  prepayWalletRequired?: boolean;
}

export type { UserLicense, LicenseConfig, BillingAccount, BillingAccountLicenseConfig } from './components/license/types';
export type { TimeSeries, TimeSeriesPoint, LoggingSink } from './services/api/monitoring';
