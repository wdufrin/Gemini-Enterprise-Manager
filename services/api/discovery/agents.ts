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
  Agent,
  AgentIamProposal,
  Config,
  CannedQuery,
  AgentViewResponse,
  TransferAgentOwnerRequest,
  TransferAgentOwnerOptions,
  AdminPublishAndShareOptions,
  AdminPublishAndShareResult,
  BulkEditSharePublishOptions,
  BulkEditSharePublishAgentOutcome,
  BulkEditSharePublishResult,
  AgentOwnerRemapCsvParseResult,
  AgentBulkFieldCsvParseResult,
  IamPolicy,
  LowCodeAgentDefinition,
  LowCodeValidationError,
} from "../../../types";
import {
  gapiRequest,
  getDiscoveryEngineUrl,
  DISCOVERY_API_VERSION,
} from "../core";
import { getEngine, updateEngine } from "./engines";
import { getAgentIamPolicy, setAgentIamPolicy } from "../iam";
import {
  sanitizeSkillDescription,
  sanitizeSkillDisplayName,
} from "../../../utils/skillExportUtils";

export const getAgent = async (name: string, config: Config) => {
  const baseUrl = getDiscoveryEngineUrl(config.appLocation);
  const agentName = resolveFullAgentResourceName(name, config);
  return gapiRequest<Agent>(
    `${baseUrl}/${DISCOVERY_API_VERSION}/${agentName}`,
    "GET",
    config.projectId,
  );
};

export const getAgentView = async (name: string, config: Config): Promise<AgentViewResponse> => {
  const baseUrl = getDiscoveryEngineUrl(config.appLocation);
  return gapiRequest<AgentViewResponse>(
    `${baseUrl}/${DISCOVERY_API_VERSION}/${name}:getAgentView`,
    "GET",
    config.projectId,
    undefined,
    undefined,
    undefined,
    true,
  );
};

export const createAgent = async (
  payload: Partial<Agent> | Record<string, unknown>,
  config: Config,
  agentId?: string,
  suppressErrorLog?: boolean,
) => {
  const { projectId, appLocation, collectionId, appId, assistantId } = config;
  const baseUrl = getDiscoveryEngineUrl(appLocation);
  let url = `${baseUrl}/${DISCOVERY_API_VERSION}/projects/${projectId}/locations/${appLocation}/collections/${collectionId}/engines/${appId}/assistants/${assistantId}/agents`;
  if (agentId) {
    url += `?agentId=${agentId}`;
  }
  return gapiRequest<Agent>(url, "POST", projectId, undefined, payload, undefined, suppressErrorLog);
};

export const createDiscoveryAgent = createAgent;

const resolveFullAgentResourceName = (name: string, config: Config): string => {
  if (name && name.startsWith("projects/")) {
    return name;
  }
  return `projects/${config.projectId}/locations/${config.appLocation}/collections/${config.collectionId || "default_collection"}/engines/${config.appId}/assistants/${config.assistantId || "default_assistant"}/agents/${name.split("/").pop() || name}`;
};

/**
 * Formats `lowCodeAgentDefinition.validationErrors` (populated by Discovery Engine's
 * `UpdateLowCodeAgentValidationStatus` in `agent_validator.cc`) into a human-readable string.
 */
export const formatLowCodeValidationErrors = (
  agent: Partial<Agent> | null | undefined,
): string | null => {
  const rawDef = agent?.lowCodeAgentDefinition as Record<string, unknown> | undefined;
  if (!rawDef) return null;
  const rawErrors = Array.isArray(rawDef.validationErrors)
    ? rawDef.validationErrors
    : Array.isArray(rawDef.validation_errors)
      ? rawDef.validation_errors
      : [];
  if (rawErrors.length === 0) return null;
  const parts = rawErrors
    .map((err: unknown) => {
      if (!err || typeof err !== "object") return String(err);
      const e = err as Record<string, unknown>;
      const field = typeof e.field === "string" ? e.field : "";
      const message = typeof e.message === "string" ? e.message : "";
      if (field && message) return `${field}: ${message}`;
      return field || message || "";
    })
    .filter(Boolean);
  return parts.length > 0 ? parts.join("; ") : null;
};

export interface NormalizedLowCodeDefinitionResult {
  lowCodeAgentDefinition: LowCodeAgentDefinition;
  needsPatch: boolean;
  repairedFields: string[];
  existingValidationErrors: LowCodeValidationError[];
}

const VALID_LOW_CODE_NODE_ID_REGEX = /^[a-zA-Z0-9_-]+$/;

/**
 * Normalizes and repairs a `lowCodeAgentDefinition` so that it satisfies all
 * Discovery Engine `UpdateLowCodeAgentValidationStatus` (`agent_validator.cc`)
 * and `kLowCodeAgentImmutableSubFields` requirements:
 * - Promotes `deployedNodes` -> `nodes` when `nodes` is empty.
 * - Initializes a default root `llmAgentNode` if both `nodes` and `deployedNodes` are empty
 *   (which occurs when a brand-new draft is created in Agent Designer before saving a flow).
 * - Ensures every node has a valid unique `id` (`[a-zA-Z0-9_-]+`, not `"user"`) and non-empty `displayName`.
 * - Ensures `rootAgentId` is non-empty and matches a node `id` in `nodes`.
 * - Ensures every `llmAgentNode` has a non-empty `instruction` (falling back to the agent's
 *   `description` / `draftDescription` or display name).
 * - Strips server-rejected output-only fields (`deployedNodes`, `deployedRootAgentId`,
 *   `deployedSchedules`, `deploymentInfo`, `validationErrors`, `owner`, `ownerName`, `session`).
 */
export const normalizeLowCodeAgentDefinitionForDeploy = (
  agent: Partial<Agent>,
  options?: { displayName?: string; description?: string },
): NormalizedLowCodeDefinitionResult => {
  const rawDef = (agent.lowCodeAgentDefinition || {}) as Record<string, unknown>;
  const rawErrors = Array.isArray(rawDef.validationErrors)
    ? rawDef.validationErrors
    : Array.isArray(rawDef.validation_errors)
      ? rawDef.validation_errors
      : [];
  const existingValidationErrors: LowCodeValidationError[] = rawErrors
    .filter((e): e is Record<string, unknown> => Boolean(e && typeof e === "object"))
    .map((e) => ({
      field: typeof e.field === "string" ? e.field : undefined,
      message: typeof e.message === "string" ? e.message : undefined,
    }));

  const lowCodeClone: Record<string, unknown> = JSON.parse(JSON.stringify(rawDef));
  const repairedFields: string[] = [];

  const fallbackDisplayName =
    (
      options?.displayName ||
      (typeof agent.displayName === "string" ? agent.displayName : "") ||
      (typeof lowCodeClone.draftDisplayName === "string"
        ? lowCodeClone.draftDisplayName
        : "") ||
      (typeof lowCodeClone.draft_display_name === "string"
        ? (lowCodeClone.draft_display_name as string)
        : "") ||
      "Main Agent"
    ).trim() || "Main Agent";

  const fallbackDescription = (
    options?.description ||
    (typeof agent.description === "string" ? agent.description : "") ||
    (typeof lowCodeClone.draftDescription === "string"
      ? lowCodeClone.draftDescription
      : "") ||
    (typeof lowCodeClone.draft_description === "string"
      ? (lowCodeClone.draft_description as string)
      : "") ||
    ""
  ).trim();

  const fallbackInstruction =
    fallbackDescription ||
    `You are ${fallbackDisplayName}, a helpful enterprise assistant.`;

  const isValidNodeId = (id: string): boolean =>
    Boolean(id) && id !== "user" && VALID_LOW_CODE_NODE_ID_REGEX.test(id);

  const rawRootId = (
    (typeof lowCodeClone.rootAgentId === "string" ? lowCodeClone.rootAgentId : "") ||
    (typeof lowCodeClone.root_agent_id === "string"
      ? (lowCodeClone.root_agent_id as string)
      : "") ||
    (typeof lowCodeClone.deployedRootAgentId === "string"
      ? lowCodeClone.deployedRootAgentId
      : "") ||
    (typeof lowCodeClone.deployed_root_agent_id === "string"
      ? (lowCodeClone.deployed_root_agent_id as string)
      : "") ||
    ""
  ).trim();

  const draftNodes = Array.isArray(lowCodeClone.nodes)
    ? (lowCodeClone.nodes as Array<Record<string, unknown>>)
    : [];
  const deployedNodes = Array.isArray(lowCodeClone.deployedNodes)
    ? (lowCodeClone.deployedNodes as Array<Record<string, unknown>>)
    : Array.isArray(lowCodeClone.deployed_nodes)
      ? (lowCodeClone.deployed_nodes as Array<Record<string, unknown>>)
      : [];

  let nodes: Array<Record<string, unknown>> = draftNodes;
  if (nodes.length === 0 && deployedNodes.length > 0) {
    nodes = JSON.parse(JSON.stringify(deployedNodes));
    lowCodeClone.nodes = nodes;
    repairedFields.push("lowCodeAgentDefinition.nodes");
  }

  if (nodes.length === 0) {
    const rootId = isValidNodeId(rawRootId) ? rawRootId : "root_agent";
    nodes = [
      {
        id: rootId,
        displayName: fallbackDisplayName,
        llmAgentNode: {
          instruction: fallbackInstruction,
        },
      },
    ];
    lowCodeClone.nodes = nodes;
    lowCodeClone.rootAgentId = rootId;
    repairedFields.push("lowCodeAgentDefinition.nodes[0]");
    repairedFields.push("lowCodeAgentDefinition.rootAgentId");
  }

  const seenNodeIds = new Set<string>();
  nodes.forEach((rawNode, idx) => {
    const node: Record<string, unknown> = { ...(rawNode || {}) };
    nodes[idx] = node;

    const rawId = typeof node.id === "string" ? node.id.trim() : "";
    let nodeId = rawId;
    if (!isValidNodeId(nodeId) || seenNodeIds.has(nodeId)) {
      nodeId =
        idx === 0 && isValidNodeId(rawRootId) && !seenNodeIds.has(rawRootId)
          ? rawRootId
          : idx === 0 && !seenNodeIds.has("root_agent")
            ? "root_agent"
            : `node_${idx + 1}`;
      node.id = nodeId;
      repairedFields.push(`lowCodeAgentDefinition.nodes[${idx}].id`);
    }
    seenNodeIds.add(nodeId);

    const rawNodeDisplay = (
      (typeof node.displayName === "string" ? node.displayName : "") ||
      (typeof node.display_name === "string" ? (node.display_name as string) : "")
    ).trim();
    if (!rawNodeDisplay) {
      node.displayName = idx === 0 ? fallbackDisplayName : nodeId;
      delete node.display_name;
      repairedFields.push(`lowCodeAgentDefinition.nodes[${idx}].displayName`);
    } else if (!node.displayName && node.display_name) {
      node.displayName = rawNodeDisplay;
      delete node.display_name;
    }

    const hasOtherNodeType = Boolean(
      node.loopAgentNode ||
        node.loop_agent_node ||
        node.parallelAgentNode ||
        node.parallel_agent_node ||
        node.sequentialAgentNode ||
        node.sequential_agent_node,
    );

    if (!hasOtherNodeType) {
      const existingLlm =
        (node.llmAgentNode as Record<string, unknown> | undefined) ||
        (node.llm_agent_node as Record<string, unknown> | undefined);
      const llmNode: Record<string, unknown> = existingLlm
        ? { ...existingLlm }
        : {};
      if (!existingLlm) {
        repairedFields.push(`lowCodeAgentDefinition.nodes[${idx}].llmAgentNode`);
      }
      delete node.llm_agent_node;

      const currentInstruction =
        typeof llmNode.instruction === "string" ? llmNode.instruction.trim() : "";
      if (!currentInstruction) {
        llmNode.instruction = fallbackInstruction;
        repairedFields.push(
          `lowCodeAgentDefinition.nodes[${idx}].llmAgentNode.instruction`,
        );
      }

      if (
        llmNode.selectedTools &&
        typeof llmNode.selectedTools === "object" &&
        Array.isArray((llmNode.selectedTools as Record<string, unknown>).tool)
      ) {
        const tools = (
          (llmNode.selectedTools as Record<string, unknown>).tool as Array<
            Record<string, unknown>
          >
        ).filter((t) => typeof t?.name === "string" && t.name.trim().length > 0);
        llmNode.selectedTools = {
          ...(llmNode.selectedTools as Record<string, unknown>),
          tool: tools,
        };
      }

      if (Array.isArray(llmNode.dataConnectors)) {
        llmNode.dataConnectors = (
          llmNode.dataConnectors as Array<Record<string, unknown>>
        ).filter((dc) => typeof dc?.name === "string" && dc.name.trim().length > 0);
      }

      node.llmAgentNode = llmNode;
    }
  });

  const effectiveRootId =
    isValidNodeId(rawRootId) && seenNodeIds.has(rawRootId)
      ? rawRootId
      : String(nodes[0].id);
  if (lowCodeClone.rootAgentId !== effectiveRootId) {
    lowCodeClone.rootAgentId = effectiveRootId;
    repairedFields.push("lowCodeAgentDefinition.rootAgentId");
  }
  delete lowCodeClone.root_agent_id;

  const draftSchedules = Array.isArray(lowCodeClone.draftSchedules)
    ? lowCodeClone.draftSchedules
    : Array.isArray(lowCodeClone.deployedSchedules)
      ? lowCodeClone.deployedSchedules
      : [];
  if (draftSchedules.length > 0) {
    lowCodeClone.draftSchedules = draftSchedules.map(
      (sched: Record<string, unknown>) => {
        const cleanSched = { ...sched };
        delete cleanSched.disabled;
        return cleanSched;
      },
    );
  }
  if (Array.isArray(lowCodeClone.schedules)) {
    lowCodeClone.schedules = (
      lowCodeClone.schedules as Array<Record<string, unknown>>
    ).map((sched) => {
      const cleanSched = { ...sched };
      delete cleanSched.disabled;
      return cleanSched;
    });
  }

  delete lowCodeClone.deployedNodes;
  delete lowCodeClone.deployed_nodes;
  delete lowCodeClone.deploymentInfo;
  delete lowCodeClone.deployment_info;
  delete lowCodeClone.deployedRootAgentId;
  delete lowCodeClone.deployed_root_agent_id;
  delete lowCodeClone.deployedSchedules;
  delete lowCodeClone.deployed_schedules;
  delete lowCodeClone.validationErrors;
  delete lowCodeClone.validation_errors;
  delete lowCodeClone.owner;
  delete lowCodeClone.ownerName;
  delete lowCodeClone.owner_name;
  delete lowCodeClone.session;

  return {
    lowCodeAgentDefinition: lowCodeClone as LowCodeAgentDefinition,
    needsPatch: repairedFields.length > 0 || existingValidationErrors.length > 0,
    repairedFields,
    existingValidationErrors,
  };
};

/**
 * Returns true if the agent record contains deprecated `agent.authorizations`
 * or `adkAgentDefinition.authorizations` fields that trigger Discovery Engine's
 * `ValidateDeprecatedAuthorizationFieldsAreNotSet` error during `UpdateAgent` (`PATCH`).
 */
export const hasLegacyAgentAuthorizations = (
  agent: Partial<Agent> | null | undefined,
): boolean => {
  if (!agent) return false;
  if (Array.isArray(agent.authorizations) && agent.authorizations.length > 0) {
    return true;
  }
  const adkAuths = (agent.adkAgentDefinition as Record<string, unknown> | undefined)
    ?.authorizations;
  if (Array.isArray(adkAuths) && adkAuths.length > 0) {
    return true;
  }
  return false;
};

/**
 * Returns true if an error from Discovery Engine is caused by the deprecated
 * `agent.authorizations` or `adk_agent_definition.authorizations` field validation.
 */
export const isLegacyAuthorizationsDeprecationError = (err: unknown): boolean => {
  const msg = ((err as Error)?.message || String(err)).toLowerCase();
  return (
    msg.includes("authorizations") &&
    (msg.includes("deprecated") || msg.includes("authorization_config"))
  );
};

/**
 * Returns true if an error from Discovery Engine `:publish` indicates that
 * the agent owner (or caller) lacks per-engine `_agent_execution_grant_` consent
 * required for Workflow schedule triggers, connector event triggers, or scheduled chat triggers.
 */
export const isAgentExecutionConsentError = (err: unknown): boolean => {
  const msg = ((err as Error)?.message || String(err)).toLowerCase();
  return (
    msg.includes("agent execution consent not granted") ||
    msg.includes("grant consent to allow the agent to run on your behalf")
  );
};

/**
 * Mirrors Discovery Engine `HasTriggersThatNeedCredentials` (`auth_utils.cc`):
 * returns true if a Workflow / Long-Running agent contains a schedule trigger,
 * connector event trigger, or chat trigger with schedules (even if currently disabled).
 */
export const hasWorkflowExecutionConsentTriggers = (
  agent: Partial<Agent> | null | undefined,
): boolean => {
  if (!agent) return false;
  const agentRec = agent as Record<string, unknown>;
  if (
    agentRec.longRunningAgentDefinition ||
    agentRec.long_running_agent_definition
  ) {
    return true;
  }
  const wf = (agent.workflowAgentDefinition ||
    agentRec.workflow_agent_definition) as Record<string, unknown> | undefined;
  const flow = (wf?.agentFlow || wf?.agent_flow) as
    | Record<string, unknown>
    | undefined;
  const nodes = Array.isArray(flow?.nodes)
    ? (flow.nodes as Array<Record<string, unknown>>)
    : [];

  return nodes.some((node) => {
    if (!node || typeof node !== "object") return false;
    if (
      node.scheduleTrigger ||
      node.schedule_trigger ||
      node.connectorEventTrigger ||
      node.connector_event_trigger
    ) {
      return true;
    }
    const chatTrigger = (node.chatTrigger || node.chat_trigger) as
      | Record<string, unknown>
      | undefined;
    const schedules = chatTrigger?.schedules;
    return Array.isArray(schedules) && schedules.length > 0;
  });
};

/**
 * Wraps a raw `Agent execution consent not granted` error with actionable root-cause
 * context (per-engine `_agent_execution_grant_` consent, 3P/Entra ID WIF limitations,
 * and workflow ownership transfer behavior).
 */
export const formatAgentExecutionConsentError = (
  err: unknown,
  context?: {
    appLocation?: string;
    appId?: string;
    isTransferring?: boolean;
    targetOwnerPrincipal?: string;
  },
): Error => {
  const appHint =
    context?.appId || context?.appLocation
      ? `app "${context.appId || "this engine"}" (region: ${context.appLocation || "global"})`
      : "this specific Gemini Enterprise app and region";
  const transferHint = context?.isTransferring
    ? ` If you are transferring ownership${context.targetOwnerPrincipal ? ` to ${context.targetOwnerPrincipal}` : ""}, note that :transferAgentOwner automatically disables schedule/event triggers anyway so the new owner must open and re-publish the workflow in the Gemini Enterprise Web App.`
    : "";

  return Object.assign(
    new Error(
      `Agent execution consent not granted on ${appHint}. ` +
        `Why: This Workflow agent includes a Schedule Trigger, Connector Event Trigger, or scheduled Chat Trigger (Discovery Engine checks trigger presence during :publish even when triggers are disabled). ` +
        `For 1P Google owners, :publish requires Web App OAuth consent (_agent_execution_grant_) stored per-user and per-engine; on 3P Workforce Identity / Entra ID apps, users sign in to the Web App with Entra ID rather than Google 1P accounts, so a 1P Google Admin has no Google Web App consent on that engine.` +
        `${transferHint} ` +
        `How to resolve: Open the workflow agent in the Gemini Enterprise Web App for ${appHint} and click Publish there under your active Web App session (or remove the schedule/connector event trigger before publishing from GEM).`,
    ),
    { cause: err },
  );
};

export const updateAgent = async (
  agent: Partial<Agent> & { name: string },
  payload: Partial<Agent> | Record<string, unknown>,
  config: Config,
) => {
  const baseUrl = getDiscoveryEngineUrl(config.appLocation);
  const sanitizedPayload: Record<string, unknown> = { ...payload };

  // Never send deprecated `authorizations` in `PATCH` (`authorizations` is in `kPublicAgentImmutablePaths`
  // and fails `ValidateDeprecatedAuthorizationFieldsAreNotSet`). Migrate to `authorizationConfig`.
  if (Array.isArray(sanitizedPayload.authorizations)) {
    const legacyAuths = (sanitizedPayload.authorizations as string[]).filter(Boolean);
    if (!sanitizedPayload.authorizationConfig) {
      sanitizedPayload.authorizationConfig = {
        toolAuthorizations: legacyAuths,
      };
    }
    delete sanitizedPayload.authorizations;
  }

  // If `agent.adkAgentDefinition` had deprecated nested `.authorizations`, or `sanitizedPayload.adkAgentDefinition`
  // has `.authorizations`, strip it from `adkAgentDefinition` (which IS in `kPublicAgentMutablePaths`)
  // and migrate to `authorizationConfig.toolAuthorizations`.
  const existingAdkAuths = Array.isArray(
    (agent.adkAgentDefinition as Record<string, unknown> | undefined)?.authorizations,
  )
    ? ((agent.adkAgentDefinition as Record<string, unknown>).authorizations as string[])
    : [];
  if (
    sanitizedPayload.adkAgentDefinition ||
    existingAdkAuths.length > 0
  ) {
    const adkClone: Record<string, unknown> = {
      ...((agent.adkAgentDefinition as Record<string, unknown> | undefined) || {}),
      ...((sanitizedPayload.adkAgentDefinition as Record<string, unknown> | undefined) || {}),
    };
    const payloadAdkAuths = Array.isArray(adkClone.authorizations)
      ? (adkClone.authorizations as string[])
      : [];
    const mergedAdkAuths = Array.from(
      new Set([...existingAdkAuths, ...payloadAdkAuths].filter(Boolean)),
    );
    delete adkClone.authorizations;
    sanitizedPayload.adkAgentDefinition = adkClone;

    if (mergedAdkAuths.length > 0 && !sanitizedPayload.authorizationConfig) {
      const existingToolAuths =
        agent.authorizationConfig?.toolAuthorizations || [];
      sanitizedPayload.authorizationConfig = {
        toolAuthorizations: Array.from(
          new Set([...existingToolAuths, ...mergedAdkAuths]),
        ),
      };
    }
  }

  if (typeof sanitizedPayload.description === "string") {
    const isSkillUpdate =
      Boolean(sanitizedPayload.skillAgentDefinition) ||
      Boolean(agent.skillAgentDefinition) ||
      (agent.agentType || "").toUpperCase() === "SKILL";
    if (isSkillUpdate || Array.from(sanitizedPayload.description).length > 1024) {
      sanitizedPayload.description = sanitizeSkillDescription(sanitizedPayload.description);
    }
  }

  // `state` is in `kPublicAgentImmutablePaths` in Discovery Engine (`agent_validator.cc`)
  // and causes `Field "updateMask" contains an immutable path "state"` if included in PATCH.
  // State transitions on existing agents must use `:enableAgent`, `:disableAgent`, or `:suspendAgent`.
  const requestedState =
    typeof sanitizedPayload.state === "string"
      ? sanitizedPayload.state.trim().toUpperCase()
      : undefined;
  const requestedSuspensionReason =
    typeof sanitizedPayload.suspensionReason === "string"
      ? sanitizedPayload.suspensionReason
      : "";
  delete sanitizedPayload.state;
  delete sanitizedPayload.suspensionReason;

  const updateMask: string[] = [];
  if (sanitizedPayload.displayName) updateMask.push("display_name");
  if (sanitizedPayload.description !== undefined) updateMask.push("description");
  if (sanitizedPayload.icon) updateMask.push("icon");
  if (sanitizedPayload.starterPrompts) updateMask.push("starter_prompts");
  if (sanitizedPayload.adkAgentDefinition) updateMask.push("adk_agent_definition");
  if (sanitizedPayload.a2aAgentDefinition) updateMask.push("a2a_agent_definition");
  if (sanitizedPayload.lowCodeAgentDefinition)
    updateMask.push("low_code_agent_definition");
  if (sanitizedPayload.workflowAgentDefinition)
    updateMask.push("workflow_agent_definition");
  if (sanitizedPayload.agentDesignerAgentDefinition)
    updateMask.push("agent_designer_agent_definition");
  if (sanitizedPayload.skillAgentDefinition)
    updateMask.push("skill_agent_definition");
  if (sanitizedPayload.dataStoreSpecs) updateMask.push("data_store_specs");
  if (sanitizedPayload.dataConnectors) updateMask.push("data_connectors");
  if (sanitizedPayload.sharingConfig) updateMask.push("sharing_config");
  if (Object.prototype.hasOwnProperty.call(sanitizedPayload, "defaultAgentUserData")) {
    updateMask.push("default_agent_user_data");
    if (
      sanitizedPayload.defaultAgentUserData === null ||
      sanitizedPayload.defaultAgentUserData === undefined
    ) {
      delete sanitizedPayload.defaultAgentUserData;
    }
  }
  if (sanitizedPayload.authorizationConfig) updateMask.push("authorization_config");
  if (sanitizedPayload.observabilityConfig) updateMask.push("observabilityConfig");

  if (updateMask.length === 0 && requestedState) {
    if (requestedState === "ENABLED") {
      return enableAgent(agent.name, config);
    }
    if (requestedState === "DISABLED") {
      return disableAgent(agent.name, config);
    }
    if (requestedState === "SUSPENDED") {
      return suspendAgent(agent.name, requestedSuspensionReason, config);
    }
  }

  if (
    sanitizedPayload.lowCodeAgentDefinition &&
    typeof sanitizedPayload.lowCodeAgentDefinition === "object"
  ) {
    const normalized = normalizeLowCodeAgentDefinitionForDeploy({
      ...agent,
      ...(sanitizedPayload as Partial<Agent>),
      lowCodeAgentDefinition:
        sanitizedPayload.lowCodeAgentDefinition as LowCodeAgentDefinition,
    });
    sanitizedPayload.lowCodeAgentDefinition = normalized.lowCodeAgentDefinition;
  }

  const agentName = resolveFullAgentResourceName(agent.name, config);

  const url = `${baseUrl}/${DISCOVERY_API_VERSION}/${agentName}?updateMask=${updateMask.join(",")}`;
  return gapiRequest<Agent>(url, "PATCH", config.projectId, undefined, sanitizedPayload);
};

/**
 * Deploys the draft nodes of a Low-Code agent (`low_code_agent_definition.nodes` -> `deployed_nodes`)
 * via `POST /v1alpha/{name}:deployLowCode`.
 */
export const deployLowCodeAgent = async (
  name: string,
  config: Config,
  deployMode: "DEPLOY" | "REFRESH_CREDENTIALS_ONLY" = "DEPLOY",
): Promise<Record<string, unknown>> => {
  const baseUrl = getDiscoveryEngineUrl(config.appLocation);
  const agentName = resolveFullAgentResourceName(name, config);
  return gapiRequest<Record<string, unknown>>(
    `${baseUrl}/${DISCOVERY_API_VERSION}/${agentName}:deployLowCode`,
    "POST",
    config.projectId,
    undefined,
    { deployMode },
  );
};

/**
 * Publishes a Workflow / Agent Designer agent (`workflow_agent_definition`) to a new active revision
 * via `POST /v1alpha/{name}:publish`.
 */
export const publishAgent = async (
  name: string,
  config: Config,
  options?: {
    label?: string;
    revisionId?: string;
    publishMode?: "PUBLISH" | "REFRESH_CREDENTIALS_ONLY";
  },
): Promise<{ agent?: Agent; [key: string]: unknown }> => {
  const baseUrl = getDiscoveryEngineUrl(config.appLocation);
  const agentName = resolveFullAgentResourceName(name, config);
  const body: Record<string, unknown> = {
    publishMode: options?.publishMode || "PUBLISH",
  };
  if (options?.label) body.label = options.label;
  if (options?.revisionId) body.revisionId = options.revisionId;

  return gapiRequest<{ agent?: Agent; [key: string]: unknown }>(
    `${baseUrl}/${DISCOVERY_API_VERSION}/${agentName}:publish`,
    "POST",
    config.projectId,
    undefined,
    body,
  );
};

export interface BulkObservabilityResult {
  total: number;
  updated: number;
  alreadyCompliant: number;
  failed: number;
  errors: string[];
  legacyAuthCount: number;
}

export const bulkEnforceAgentsObservability = async (
  agents: Agent[],
  config: Config,
  options: {
    observabilityEnabled?: boolean;
    sensitiveLoggingEnabled?: boolean;
    userPrincipalLoggingEnabled?: boolean;
    artifactGcsBucket?: string;
  } = { observabilityEnabled: true },
): Promise<BulkObservabilityResult> => {
  const customAgents = agents.filter((a) => !isGoogleManagedAgent(a));
  const result: BulkObservabilityResult = {
    total: customAgents.length,
    updated: 0,
    alreadyCompliant: 0,
    failed: 0,
    errors: [],
    legacyAuthCount: 0,
  };

  const targetObs = options.observabilityEnabled !== false;
  const trimmedOptionBucket =
    typeof options.artifactGcsBucket === "string" ? options.artifactGcsBucket.trim() : "";

  for (const agent of customAgents) {
    const existingObs = agent.observabilityConfig || {};
    const currentObs = Boolean(existingObs.observabilityEnabled);
    const currentSensitive = Boolean(existingObs.sensitiveLoggingEnabled);
    const currentUserPrincipal = Boolean(existingObs.userPrincipalLoggingEnabled);
    const currentBucket = existingObs.artifactGcsBucket || "";

    const desiredSensitive =
      typeof options.sensitiveLoggingEnabled === "boolean"
        ? options.sensitiveLoggingEnabled
        : currentSensitive;
    const desiredUserPrincipal =
      typeof options.userPrincipalLoggingEnabled === "boolean"
        ? options.userPrincipalLoggingEnabled
        : currentUserPrincipal;
    const desiredBucket = trimmedOptionBucket || currentBucket;

    if (
      currentObs === targetObs &&
      currentSensitive === desiredSensitive &&
      currentUserPrincipal === desiredUserPrincipal &&
      currentBucket === desiredBucket
    ) {
      result.alreadyCompliant++;
      continue;
    }

    if (hasLegacyAgentAuthorizations(agent)) {
      result.failed++;
      result.legacyAuthCount++;
      result.errors.push(
        `${agent.displayName || agent.name.split("/").pop() || "Agent"}: Legacy Schema: Created with deprecated 'agent.authorizations' field. Google Cloud API blocks in-place updates to this resource until re-created with 'authorizationConfig'.`,
      );
      continue;
    }

    try {
      const nextObservabilityConfig: NonNullable<Agent["observabilityConfig"]> = {
        ...existingObs,
        observabilityEnabled: targetObs,
        sensitiveLoggingEnabled: desiredSensitive,
        ...(typeof options.userPrincipalLoggingEnabled === "boolean" ||
        existingObs.userPrincipalLoggingEnabled !== undefined
          ? { userPrincipalLoggingEnabled: desiredUserPrincipal }
          : {}),
        ...(desiredBucket ? { artifactGcsBucket: desiredBucket } : {}),
      };

      await updateAgent(
        agent,
        {
          observabilityConfig: nextObservabilityConfig,
        },
        config,
      );
      result.updated++;
    } catch (err: unknown) {
      result.failed++;
      const raw = (err as Error).message || String(err);
      let clean = raw;
      if (raw.includes("agent.authorizations") && raw.includes("deprecated")) {
        result.legacyAuthCount++;
        clean = "Legacy Schema: Created with deprecated 'agent.authorizations' field. Google Cloud API blocks in-place updates to this resource until re-created with 'authorizationConfig'.";
      } else if (clean.includes("[ORIGINAL ERROR]")) {
        clean = clean.split("[ORIGINAL ERROR]")[0].trim().replace(/\(\s*$/, "").trim();
      }
      result.errors.push(
        `${agent.displayName || agent.name.split("/").pop() || "Agent"}: ${clean}`,
      );
    }
  }

  return result;
};

export const initIamPolicy = async (
  name: string,
  config: Config,
): Promise<Record<string, unknown>> => {
  const baseUrl = getDiscoveryEngineUrl(config.appLocation);
  const agentName = resolveFullAgentResourceName(name, config);
  return gapiRequest<Record<string, unknown>>(
    `${baseUrl}/${DISCOVERY_API_VERSION}/${agentName}:initIamPolicy`,
    "POST",
    config.projectId,
    undefined,
    {},
  );
};

export const requestAgentReview = async (name: string, config: Config) => {
  const baseUrl = getDiscoveryEngineUrl(config.appLocation);
  const agentName = resolveFullAgentResourceName(name, config);
  return gapiRequest<Agent>(
    `${baseUrl}/${DISCOVERY_API_VERSION}/${agentName}:requestAgentReview`,
    "POST",
    config.projectId,
    undefined,
    {},
  );
};

export interface EnsureSkillSharingOptions {
  allowWithoutAdminApproval?: boolean;
  suppressErrors?: boolean;
}

export const ensureSkillSharingOnEngine = async (
  config: Config,
  options?: EnsureSkillSharingOptions,
): Promise<void> => {
  try {
    const { projectId, appLocation, collectionId = "default_collection", appId } = config;
    if (!appId) {
      throw new Error("Engine appId is required to enable engine skill features.");
    }
    const engine = await getEngine(appId, config);
    if (!engine) {
      throw new Error(`Engine "${appId}" was not found when attempting to enable skill features.`);
    }
    const features = { ...(engine.features || {}) };
    let needsUpdate = false;
    if (features["skills"] !== "FEATURE_STATE_ON") {
      features["skills"] = "FEATURE_STATE_ON";
      needsUpdate = true;
    }
    if (features["skill-sharing"] !== "FEATURE_STATE_ON") {
      features["skill-sharing"] = "FEATURE_STATE_ON";
      needsUpdate = true;
    }
    if (
      options?.allowWithoutAdminApproval === true &&
      features["skill-sharing-without-admin-approval"] !== "FEATURE_STATE_ON"
    ) {
      features["skill-sharing-without-admin-approval"] = "FEATURE_STATE_ON";
      needsUpdate = true;
    }
    if (needsUpdate) {
      const engineName =
        engine.name ||
        `projects/${projectId}/locations/${appLocation}/collections/${collectionId}/engines/${appId}`;
      await updateEngine(engineName, { features }, ["features"], config);
    }
  } catch (err: unknown) {
    if (options?.suppressErrors) {
      console.warn("Could not auto-enable skill-sharing features on engine:", err);
      return;
    }
    throw err;
  }
};

export const promoteSkillToOrg = async (agent: Agent, config: Config): Promise<Agent> => {
  await ensureSkillSharingOnEngine(config, { suppressErrors: true });

  if (agent.state === "PRIVATE" || !agent.state) {
    try {
      await requestAgentReview(agent.name, config);
    } catch (e) {
      console.warn("requestAgentReview failed, attempting direct state update:", e);
    }
  }

  try {
    const current = await getAgent(agent.name, config);
    if (current.state === "DISABLED" || current.state === "SUSPENDED") {
      await enableAgent(agent.name, config);
    }
  } catch (e) {
    console.warn("enableAgent failed, proceeding to sharing_config:", e);
  }

  await updateAgent(agent, { sharingConfig: { scope: "ALL_USERS" } }, config);

  return getAgent(agent.name, config);
};

export const demoteSkillToPersonal = async (agent: Agent, config: Config): Promise<Agent> => {
  await updateAgent(agent, { sharingConfig: { scope: "RESTRICTED" } }, config);
  return getAgent(agent.name, config);
};

/**
 * Configures whether an organization-wide skill is pre-installed and active by default
 * for all users via Discovery Engine `Agent.default_agent_user_data`
 * (`PATCH UpdateAgent` with `updateMask=default_agent_user_data`).
 *
 * Note: Discovery Engine `CreateAgent` rejects `default_agent_user_data`, so pre-install
 * must always be applied via `UpdateAgent` after creation/promotion.
 */
export const setSkillDefaultInstallForAllUsers = async (
  agent: Partial<Agent> & { name: string },
  preinstall: boolean,
  config: Config,
): Promise<Agent> => {
  if (!agent || !agent.name) {
    throw new Error("Cannot update default user installation: missing agent resource name.");
  }
  return updateAgent(
    agent,
    {
      defaultAgentUserData: preinstall ? { installed: true, disabled: false } : null,
    },
    config,
  );
};

export const createSkillAgent = async (
  payload: Partial<Agent> | Record<string, unknown>,
  config: Config,
  agentId?: string,
  isOrganizational: boolean = true,
  preinstallForAll: boolean = false,
) => {
  const sanitizedPayload: Record<string, unknown> = { ...payload };
  // Discovery Engine CreateAgent rejects `default_agent_user_data`; apply it via UpdateAgent after promotion.
  delete sanitizedPayload.defaultAgentUserData;
  if (typeof sanitizedPayload.displayName === "string") {
    sanitizedPayload.displayName = sanitizeSkillDisplayName(sanitizedPayload.displayName);
  }
  if (typeof sanitizedPayload.description === "string") {
    const rawDesc = sanitizedPayload.description;
    if (
      Array.from(rawDesc).length > 1024 &&
      sanitizedPayload.skillAgentDefinition &&
      typeof sanitizedPayload.skillAgentDefinition === "object"
    ) {
      const skillDef = {
        ...(sanitizedPayload.skillAgentDefinition as Record<string, unknown>),
      };
      const existingInst = typeof skillDef.instruction === "string" ? skillDef.instruction.trim() : "";
      if (!existingInst) {
        skillDef.instruction = rawDesc.trim();
      } else if (!existingInst.includes(rawDesc.trim().slice(0, 120))) {
        skillDef.instruction = `${existingInst}\n\n## Extended Trigger & Scope Details\n${rawDesc.trim()}`;
      }
      sanitizedPayload.skillAgentDefinition = skillDef;
    }
    sanitizedPayload.description = sanitizeSkillDescription(rawDesc);
  }
  const cleanAgentId = agentId
    ? agentId
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9-]/g, "-")
        .replace(/-+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 63)
        .replace(/^-+|-+$/g, "") || undefined
    : undefined;

  const agent = await createAgent(sanitizedPayload, config, cleanAgentId);
  if (isOrganizational || sanitizedPayload.state === "ENABLED") {
    try {
      const promoted = await promoteSkillToOrg(agent, config);
      if (preinstallForAll) {
        try {
          return await setSkillDefaultInstallForAllUsers(promoted, true, config);
        } catch (preinstallErr) {
          console.warn(
            "Could not automatically pre-install skill for all users after promotion:",
            preinstallErr,
          );
          (promoted as Agent & { promotionWarning?: string }).promotionWarning =
            `Skill promoted org-wide, but pre-install failed: ${
              preinstallErr instanceof Error ? preinstallErr.message : String(preinstallErr)
            }`;
        }
      }
      return promoted;
    } catch (e) {
      console.warn("Could not automatically promote skill to org-wide after creation:", e);
      (agent as Agent & { promotionWarning?: string }).promotionWarning =
        e instanceof Error ? e.message : String(e);
    }
  }
  return agent;
};

export const deleteSkillAgent = async (name: string, config: Config) => {
  const baseUrl = getDiscoveryEngineUrl(config.appLocation);
  const agentName = resolveFullAgentResourceName(name, config);
  return gapiRequest(
    `${baseUrl}/${DISCOVERY_API_VERSION}/${agentName}`,
    "DELETE",
    config.projectId,
  );
};

export const disableAgent = async (name: string, config: Config) => {
  const baseUrl = getDiscoveryEngineUrl(config.appLocation);
  const agentName = resolveFullAgentResourceName(name, config);
  await gapiRequest(
    `${baseUrl}/${DISCOVERY_API_VERSION}/${agentName}:disableAgent`,
    "POST",
    config.projectId,
  );
  return getAgent(agentName, config);
};

export const enableAgent = async (name: string, config: Config) => {
  const baseUrl = getDiscoveryEngineUrl(config.appLocation);
  const agentName = resolveFullAgentResourceName(name, config);
  await gapiRequest(
    `${baseUrl}/${DISCOVERY_API_VERSION}/${agentName}:enableAgent`,
    "POST",
    config.projectId,
  );
  return getAgent(agentName, config);
};

export function suspendAgent(
  name: string,
  suspensionReason: string,
  config: Config,
): Promise<Agent>;
export function suspendAgent(
  name: string,
  config: Config,
  suspensionReason: string,
): Promise<Agent>;
export async function suspendAgent(
  name: string,
  reasonOrConfig: string | Config,
  configOrReason?: Config | string,
): Promise<Agent> {
  const isCanonicalOrder = typeof reasonOrConfig === "string";
  const rawReason = isCanonicalOrder
    ? reasonOrConfig
    : typeof configOrReason === "string"
      ? configOrReason
      : "";
  const config = (isCanonicalOrder ? configOrReason : reasonOrConfig) as Config;

  const trimmedName = (name || "").trim();
  if (!trimmedName || /\s|\.\./.test(trimmedName)) {
    throw new Error("Agent resource name is required to suspend an agent.");
  }
  const trimmedReason = rawReason.trim();
  if (!trimmedReason) {
    throw new Error("Suspension reason is required to suspend an agent.");
  }

  const baseUrl = getDiscoveryEngineUrl(config.appLocation);
  const agentName = resolveFullAgentResourceName(trimmedName, config);
  const response = await gapiRequest<Agent>(
    `${baseUrl}/${DISCOVERY_API_VERSION}/${agentName}:suspendAgent`,
    "POST",
    config.projectId,
    undefined,
    {
      name: agentName,
      suspensionReason: trimmedReason,
    },
  );
  if (response && typeof response === "object" && "name" in response && response.name) {
    return response;
  }
  return getAgent(agentName, config);
}

export function rejectAgent(
  name: string,
  rejectionReason: string,
  config: Config,
): Promise<Agent>;
export function rejectAgent(
  name: string,
  config: Config,
  rejectionReason: string,
): Promise<Agent>;
export async function rejectAgent(
  name: string,
  reasonOrConfig: string | Config,
  configOrReason?: Config | string,
): Promise<Agent> {
  const isCanonicalOrder = typeof reasonOrConfig === "string";
  const rawReason = isCanonicalOrder
    ? reasonOrConfig
    : typeof configOrReason === "string"
      ? configOrReason
      : "";
  const config = (isCanonicalOrder ? configOrReason : reasonOrConfig) as Config;

  const trimmedName = (name || "").trim();
  if (!trimmedName || /\s|\.\./.test(trimmedName)) {
    throw new Error("Agent resource name is required to reject an agent.");
  }
  const trimmedReason = rawReason.trim();
  if (!trimmedReason) {
    throw new Error("Rejection reason is required to reject an agent.");
  }

  const baseUrl = getDiscoveryEngineUrl(config.appLocation);
  const agentName = resolveFullAgentResourceName(trimmedName, config);
  const response = await gapiRequest<Agent>(
    `${baseUrl}/${DISCOVERY_API_VERSION}/${agentName}:rejectAgent`,
    "POST",
    config.projectId,
    undefined,
    {
      name: agentName,
      rejectionReason: trimmedReason,
    },
  );
  if (response && typeof response === "object" && "name" in response && response.name) {
    return response;
  }
  return getAgent(agentName, config);
}

interface ListAgentIamProposalsApiResponse {
  iamProposals?: AgentIamProposal[];
  agentIamProposals?: AgentIamProposal[];
  nextPageToken?: string;
}

/**
 * Lists pending or historical IAM access/sharing proposals (`AgentIamProposal`)
 * for an agent via `GET /v1alpha/{agentName}/iamProposals`.
 */
export const listAgentIamProposals = async (
  agentName: string,
  config: Config,
): Promise<AgentIamProposal[]> => {
  const trimmedAgentName = (agentName || "").trim();
  if (!trimmedAgentName || /\s|\.\./.test(trimmedAgentName)) {
    throw new Error("Valid agent resource name is required to list IAM proposals.");
  }
  const baseUrl = getDiscoveryEngineUrl(config.appLocation);
  const resolvedAgentName = resolveFullAgentResourceName(trimmedAgentName, config);
  const endpoint = `${baseUrl}/${DISCOVERY_API_VERSION}/${resolvedAgentName}/iamProposals`;

  const proposals: AgentIamProposal[] = [];
  let pageToken: string | undefined;

  for (let page = 0; page < 20; page++) {
    const url = pageToken
      ? `${endpoint}?pageToken=${encodeURIComponent(pageToken)}`
      : endpoint;
    const response = await gapiRequest<ListAgentIamProposalsApiResponse>(
      url,
      "GET",
      config.projectId,
    );
    const items = Array.isArray(response?.iamProposals)
      ? response.iamProposals
      : Array.isArray(response?.agentIamProposals)
        ? response.agentIamProposals
        : [];
    proposals.push(...items);
    if (!response?.nextPageToken) {
      break;
    }
    pageToken = response.nextPageToken;
  }

  return proposals;
};

/**
 * Approves an `AgentIamProposal` via `POST /v1alpha/{proposalName}:approve`.
 */
export const approveAgentIamProposal = async (
  proposalName: string,
  config: Config,
): Promise<AgentIamProposal> => {
  const trimmedProposalName = (proposalName || "").trim();
  if (
    !trimmedProposalName ||
    /\s|\.\./.test(trimmedProposalName) ||
    !trimmedProposalName.includes("/iamProposals/")
  ) {
    throw new Error(
      `Invalid AgentIamProposal resource name "${String(proposalName)}". Expected projects/.../agents/{agent}/iamProposals/{proposal}.`,
    );
  }
  const baseUrl = getDiscoveryEngineUrl(config.appLocation);
  return gapiRequest<AgentIamProposal>(
    `${baseUrl}/${DISCOVERY_API_VERSION}/${trimmedProposalName}:approve`,
    "POST",
    config.projectId,
    undefined,
    {},
  );
};

/**
 * Rejects an `AgentIamProposal` with a mandatory `rejectionReason` via
 * `POST /v1alpha/{proposalName}:reject`.
 */
export const rejectAgentIamProposal = async (
  proposalName: string,
  rejectionReason: string,
  config: Config,
): Promise<AgentIamProposal> => {
  const trimmedProposalName = (proposalName || "").trim();
  if (
    !trimmedProposalName ||
    /\s|\.\./.test(trimmedProposalName) ||
    !trimmedProposalName.includes("/iamProposals/")
  ) {
    throw new Error(
      `Invalid AgentIamProposal resource name "${String(proposalName)}". Expected projects/.../agents/{agent}/iamProposals/{proposal}.`,
    );
  }
  const trimmedReason = (rejectionReason || "").trim();
  if (!trimmedReason) {
    throw new Error("Rejection reason is required to reject an IAM access proposal.");
  }
  const baseUrl = getDiscoveryEngineUrl(config.appLocation);
  return gapiRequest<AgentIamProposal>(
    `${baseUrl}/${DISCOVERY_API_VERSION}/${trimmedProposalName}:reject`,
    "POST",
    config.projectId,
    undefined,
    { rejectionReason: trimmedReason },
  );
};

/**
 * Returns true if a custom No-Code / Low-Code / Workflow / Agent Designer / Skill agent
 * has been published or deployed out of draft (`deployedRootAgentId` / `deployedNodes` or `activeRevision`).
 */
export const isNoCodeAgentPublished = (
  agent: Partial<Agent> | null | undefined,
): boolean => {
  if (!agent) return false;
  if (agent.lowCodeAgentDefinition) {
    const lc = agent.lowCodeAgentDefinition as Record<string, unknown>;
    const deployedNodes = Array.isArray(lc.deployedNodes)
      ? lc.deployedNodes
      : Array.isArray(lc.deployed_nodes)
        ? lc.deployed_nodes
        : [];
    return Boolean(
      lc.deployedRootAgentId ||
        lc.deployed_root_agent_id ||
        deployedNodes.length > 0,
    );
  }
  if (
    agent.workflowAgentDefinition ||
    agent.agentDesignerAgentDefinition ||
    agent.skillAgentDefinition
  ) {
    const wf = (agent.workflowAgentDefinition ||
      agent.agentDesignerAgentDefinition ||
      agent.skillAgentDefinition) as Record<string, unknown>;
    return Boolean(
      agent.activeRevision || wf.activeRevision || wf.active_revision,
    );
  }
  return agent.state === "ENABLED" || agent.state === "DISABLED";
};

const isLowCodeValidationError = (err: unknown): boolean => {
  const msg = ((err as Error)?.message || String(err)).toLowerCase();
  return (
    msg.includes("agent has validation errors") ||
    msg.includes("validation_errors")
  );
};

/**
 * Deploys a Low-Code agent (`:deployLowCode`), automatically repairing any missing draft defaults
 * (`rootAgentId`, `nodes`, `node.id`, `node.displayName`, `llmAgentNode.instruction`) via `PATCH`
 * (`updateAgent`) before or upon encountering Discovery Engine's `"Agent has validation errors."`
 * (`DeployLowCodeAgentHandler` in `deploy_low_code_agent_handler.cc`).
 */
const deployLowCodeWithAutoRepair = async (
  currentAgent: Agent,
  config: Config,
): Promise<void> => {
  const agentName = resolveFullAgentResourceName(currentAgent.name, config);
  const normalized = normalizeLowCodeAgentDefinitionForDeploy(currentAgent);

  const rawDef = (currentAgent.lowCodeAgentDefinition || {}) as Record<
    string,
    unknown
  >;
  const rawNodes = Array.isArray(rawDef.nodes)
    ? (rawDef.nodes as Array<Record<string, unknown>>)
    : [];
  const rawRootId = (
    (rawDef.rootAgentId as string) ||
    (rawDef.root_agent_id as string) ||
    ""
  ).trim();
  const hasMissingCoreFields =
    rawNodes.length === 0 ||
    !rawRootId ||
    !rawNodes.some((n) => n?.id === rawRootId) ||
    rawNodes.some((n) => {
      const hasOtherType = Boolean(
        n?.loopAgentNode ||
          n?.loop_agent_node ||
          n?.parallelAgentNode ||
          n?.parallel_agent_node ||
          n?.sequentialAgentNode ||
          n?.sequential_agent_node,
      );
      if (hasOtherType) return false;
      const llm = (n?.llmAgentNode || n?.llm_agent_node) as
        | Record<string, unknown>
        | undefined;
      return (
        !llm || typeof llm.instruction !== "string" || !llm.instruction.trim()
      );
    });

  let latestAgent: Agent = currentAgent;
  let patchedBeforeDeploy = false;

  if (normalized.existingValidationErrors.length > 0 || hasMissingCoreFields) {
    latestAgent = await updateAgent(
      currentAgent,
      { lowCodeAgentDefinition: normalized.lowCodeAgentDefinition },
      config,
    );
    patchedBeforeDeploy = true;
  }

  try {
    await deployLowCodeAgent(agentName, config, "DEPLOY");
  } catch (err: unknown) {
    if (!patchedBeforeDeploy && isLowCodeValidationError(err)) {
      latestAgent = await updateAgent(
        currentAgent,
        { lowCodeAgentDefinition: normalized.lowCodeAgentDefinition },
        config,
      );
      try {
        await deployLowCodeAgent(agentName, config, "DEPLOY");
        return;
      } catch (retryErr: unknown) {
        if (isLowCodeValidationError(retryErr)) {
          const details =
            formatLowCodeValidationErrors(latestAgent) ||
            formatLowCodeValidationErrors(currentAgent);
          if (details) {
            throw new Error(
              `Agent has validation errors (${details}). Update the agent's System Instructions or node configuration and try again.`,
            );
          }
        }
        throw retryErr;
      }
    }
    if (isLowCodeValidationError(err)) {
      const details =
        formatLowCodeValidationErrors(latestAgent) ||
        formatLowCodeValidationErrors(currentAgent);
      if (details) {
        throw new Error(
          `Agent has validation errors (${details}). Update the agent's System Instructions or node configuration and try again.`,
        );
      }
    }
    throw err;
  }
};

/**
 * Publishes or deploys a No-Code (`lowCodeAgentDefinition`, `workflowAgentDefinition`,
 * `agentDesignerAgentDefinition`, or `skillAgentDefinition`) agent out of draft in-place
 * (`:deployLowCode` or `:publish`) WITHOUT sharing it or changing its `state` / `sharingConfig`.
 *
 * If the agent is in `PRIVATE` state, it remains `PRIVATE` (unshared and not IAM-sharable)
 * while its `deployedNodes`/`deployedRootAgentId` or `activeRevision` becomes live for the owner.
 */
export const publishNoCodeAgentOnly = async (
  name: string,
  config: Config,
): Promise<Agent> => {
  const agentName = resolveFullAgentResourceName(name, config);
  const current = await getAgent(agentName, config);

  const isPermissionError = (err: unknown): boolean => {
    const msg = ((err as Error)?.message || String(err)).toLowerCase();
    return (
      msg.includes("403") ||
      msg.includes("permission_denied") ||
      msg.includes("permission denied") ||
      msg.includes("does not have permission to access the agent") ||
      msg.includes("does not have permission to deploy the low code agent")
    );
  };

  try {
    if (current.lowCodeAgentDefinition) {
      await deployLowCodeWithAutoRepair(current, config);
    } else if (
      current.workflowAgentDefinition ||
      current.agentDesignerAgentDefinition ||
      current.skillAgentDefinition
    ) {
      await publishAgent(agentName, config, { publishMode: "PUBLISH" });
    } else {
      throw new Error(
        "Agent does not contain a publishable Low-Code, Workflow, Agent Designer, or Skill definition.",
      );
    }
  } catch (err: unknown) {
    if (isAgentExecutionConsentError(err)) {
      throw formatAgentExecutionConsentError(err, {
        appLocation: config.appLocation,
        appId: config.appId,
      });
    }
    if (isPermissionError(err)) {
      throw new Error(
        "Only the agent owner can directly publish/deploy a PRIVATE agent in-place (Discovery Engine checks owner == caller). Use 'Admin Publish / Share' and select 'Keep Private (Publish Only)' or transfer ownership.",
      );
    }
    throw err;
  }

  return getAgent(agentName, config);
};

/**
 * Shares an employee-made agent in-place using the Discovery Engine v1main/v1alpha
 * lifecycle RPCs (`:deployLowCode`/`:publish` -> `:initIamPolicy` -> `:requestAgentReview` -> `:enableAgent`).
 *
 * Note: In Discovery Engine, `:initIamPolicy` and `:requestAgentReview` on a `PRIVATE` agent
 * strictly require `owner == caller_cpi`. If an Admin is sharing a `PRIVATE` agent owned by
 * another user, use `adminPublishAndShareForUser` instead.
 */
export const shareAgent = async (name: string, config: Config): Promise<Agent> => {
  const agentName = resolveFullAgentResourceName(name, config);
  const current = await getAgent(agentName, config);

  const isPermissionError = (err: unknown): boolean => {
    const msg = ((err as Error)?.message || String(err)).toLowerCase();
    return (
      msg.includes("403") ||
      msg.includes("permission_denied") ||
      msg.includes("permission denied") ||
      msg.includes("does not have permission to access the agent") ||
      msg.includes("does not have permission to deploy the low code agent")
    );
  };

  try {
    if (
      current.lowCodeAgentDefinition &&
      !current.lowCodeAgentDefinition.deployedRootAgentId
    ) {
      await deployLowCodeWithAutoRepair(current, config);
    } else if (
      (current.workflowAgentDefinition ||
        current.agentDesignerAgentDefinition ||
        current.skillAgentDefinition) &&
      !current.activeRevision
    ) {
      await publishAgent(agentName, config, { publishMode: "PUBLISH" });
    }

    if (current.state === "PRIVATE" || !current.state) {
      await initIamPolicy(agentName, config);
      await requestAgentReview(agentName, config);
    }
  } catch (err: unknown) {
    if (isAgentExecutionConsentError(err)) {
      throw formatAgentExecutionConsentError(err, {
        appLocation: config.appLocation,
        appId: config.appId,
      });
    }
    if (isPermissionError(err)) {
      throw new Error(
        "Only the agent owner can directly share a PRIVATE agent in-place (Discovery Engine RequestAgentReview checks owner == caller). Use 'Admin Publish & Share for User' to clone, publish, share, and transfer ownership to the user.",
      );
    }
    throw err;
  }

  const afterReview = await getAgent(agentName, config);
  if (afterReview.state === "DISABLED" || afterReview.state === "SUSPENDED") {
    return enableAgent(agentName, config);
  }
  return afterReview;
};

/**
 * Transitions a shared No-Code (`lowCodeAgentDefinition`, `workflowAgentDefinition`,
 * `agentDesignerAgentDefinition`, or `skillAgentDefinition`) agent back to `PRIVATE`
 * (unshared) state in-place via `POST /v1alpha/{name}:withdrawAgent`.
 *
 * Why this solves the `agent.authorizations` deprecation error when making an agent private:
 * - In Discovery Engine (`withdraw_agent_handler.cc`), `WithdrawAgentHandler` sets
 *   `state = PRIVATE`, sets `sharing_config.scope = RESTRICTED`, resets the IAM policy
 *   to the owner alone (`ResetIamPolicyWithCurrentUserAsOwner`), and writes directly
 *   to Spanner **without calling `ValidateAgent`**.
 * - Because `WithdrawAgentHandler` requires `owner == caller_cpi`, if the caller is an Admin
 *   and receives a 403 permission error (`autoClaimOwnership !== false`), this function
 *   automatically claims ownership via `:transferAgentOwner` (`{ currentUser: {} }`, which
 *   also skips `ValidateAgent`) and retries `:withdrawAgent`.
 */
export const withdrawAgent = async (
  name: string,
  config: Config,
  options?: { autoClaimOwnership?: boolean },
): Promise<Agent> => {
  const baseUrl = getDiscoveryEngineUrl(config.appLocation);
  const agentName = resolveFullAgentResourceName(name, config);
  const withdrawUrl = `${baseUrl}/${DISCOVERY_API_VERSION}/${agentName}:withdrawAgent`;

  const isPermissionError = (err: unknown): boolean => {
    const msg = ((err as Error)?.message || String(err)).toLowerCase();
    return (
      msg.includes("403") ||
      msg.includes("permission_denied") ||
      msg.includes("permission denied") ||
      msg.includes("does not have permission") ||
      msg.includes("not the owner")
    );
  };

  try {
    await gapiRequest<Agent>(
      withdrawUrl,
      "POST",
      config.projectId,
      undefined,
      {},
    );
  } catch (err: unknown) {
    if (options?.autoClaimOwnership !== false && isPermissionError(err)) {
      await transferAgentOwner(
        agentName,
        { toSelf: true, previousOwnerDisposition: "KEEP_AS_AGENT_USER" },
        config,
      );
      await gapiRequest<Agent>(
        withdrawUrl,
        "POST",
        config.projectId,
        undefined,
        {},
      );
    } else {
      throw err;
    }
  }

  return getAgent(agentName, config);
};

const EMAIL_REGEX = /^[^\s@:]+@[^\s@:]+\.[^\s@:]+$/;
const WIF_SUBJECT_REGEX = /^(principal:)?\/\/iam\.googleapis\.com\/.+\/subject\/.+$/;

/**
 * Returns true if the agent is a custom no-code / low-code / workflow
 * employee-made agent that supports ownership transfer.
 */
export const isCustomNoCodeAgent = (agent: Partial<Agent> | null | undefined): boolean => {
  if (!agent) return false;
  if (
    agent.lowCodeAgentDefinition ||
    agent.workflowAgentDefinition ||
    agent.agentDesignerAgentDefinition ||
    agent.noCodeAgentDefinition
  ) {
    return true;
  }
  const normalizedType = (agent.agentType || "").toUpperCase();
  if (
    normalizedType === "LOW_CODE" ||
    normalizedType === "NO_CODE" ||
    normalizedType === "WORKFLOW" ||
    normalizedType === "LOW-CODE" ||
    normalizedType === "NO-CODE"
  ) {
    return true;
  }
  const normalizedOrigin = (agent.agentOrigin || "").toUpperCase();
  if (normalizedOrigin === "AGENT_DESIGNER" || normalizedOrigin === "EMPLOYEE_MADE") {
    return true;
  }
  return false;
};

/**
 * Extracts a human-readable owner hint (such as an email address, IAM principal, or display name)
 * from the agent's definition, IAM policy (`roles/discoveryengine.agentOwner`), or first-party status.
 */
export const extractAgentOwnerHint = (
  agent: Partial<Agent> | null | undefined,
): string | null => {
  if (!agent) return null;
  const agentRec = agent as Record<string, unknown>;
  const lowCodeRec = agent.lowCodeAgentDefinition as Record<string, unknown> | undefined;
  const workflowRec = agent.workflowAgentDefinition as Record<string, unknown> | undefined;
  const designerRec = agent.agentDesignerAgentDefinition as Record<string, unknown> | undefined;
  const skillRec = agent.skillAgentDefinition as Record<string, unknown> | undefined;
  const noCodeRec = agent.noCodeAgentDefinition as Record<string, unknown> | undefined;

  // Check per-agent IAM policy (:getIamPolicy) bindings for roles/discoveryengine.owner,
  // roles/discoveryengine.agentOwner, roles/owner, or any role containing 'owner'
  const bindings = agent.iamPolicy?.bindings || [];
  const ownerRoleBindings = bindings.filter((b) => {
    const r = (b.role || "").toLowerCase();
    return (
      r === "roles/discoveryengine.owner" ||
      r === "roles/discoveryengine.agentowner" ||
      r === "roles/owner" ||
      r.includes("owner")
    );
  });
  const effectiveOwnerBindings =
    ownerRoleBindings.length > 0
      ? ownerRoleBindings
      : bindings.filter((b) => {
          const r = (b.role || "").toLowerCase();
          return r.includes("admin") || r.includes("editor");
        });

  const iamOwners = Array.from(
    new Set(
      effectiveOwnerBindings
        .flatMap((b) => b.members || [])
        .map((m) =>
          typeof m === "string"
            ? m
                .trim()
                .replace(/^(user:|serviceAccount:|group:|domain:)/, "")
                .trim()
            : "",
        )
        .filter((m) => m.length > 0 && m !== "UNKNOWN" && m !== "N/A"),
    ),
  );
  if (iamOwners.length > 0) {
    return iamOwners.join(", ");
  }

  const candidates: unknown[] = [
    agent.lowCodeAgentDefinition?.ownerName,
    lowCodeRec?.owner_name,
    agent.lowCodeAgentDefinition?.owner,
    workflowRec?.ownerName,
    workflowRec?.owner_name,
    workflowRec?.owner,
    designerRec?.ownerName,
    designerRec?.owner_name,
    designerRec?.owner,
    skillRec?.ownerName,
    skillRec?.owner_name,
    agent.skillAgentDefinition?.owner,
    noCodeRec?.ownerName,
    noCodeRec?.owner_name,
    noCodeRec?.owner,
    agentRec.creatorEmail,
    agentRec.creator_email,
    agentRec.ownerEmail,
    agentRec.owner_email,
    agentRec.ownerName,
    agentRec.owner_name,
    agentRec.owner,
  ];

  // First pass: prefer explicit email addresses or Workforce Identity principals
  for (const raw of candidates) {
    if (typeof raw === "string" && raw.trim()) {
      const cleaned = raw.trim();
      const withoutPrefix = cleaned.startsWith("user:")
        ? cleaned.slice("user:".length).trim()
        : cleaned.startsWith("serviceAccount:")
          ? cleaned.slice("serviceAccount:".length).trim()
          : cleaned;
      if (EMAIL_REGEX.test(withoutPrefix) || WIF_SUBJECT_REGEX.test(cleaned)) {
        return cleaned.startsWith("user:") ? withoutPrefix : cleaned;
      }
    }
  }

  // Second pass: accept non-empty human-readable display names (e.g. lowCodeAgentDefinition.ownerName = "Alice Smith")
  for (const raw of candidates) {
    if (typeof raw === "string" && raw.trim()) {
      const cleaned = raw.trim();
      if (cleaned !== "UNKNOWN" && cleaned !== "N/A") {
        return cleaned;
      }
    }
  }

  if (isGoogleManagedAgent(agent)) {
    return "Google";
  }

  return null;
};

/**
 * Validates and normalizes an IAM principal for `roles/discoveryengine.agentUser` sharing bindings.
 * Supports:
 * - Bare email (`bob@example.com` -> `user:bob@example.com`)
 * - Explicit `user:`, `group:`, `domain:`, `serviceAccount:`
 * - Workforce Identity `principal://` or `principalSet://`
 * - `allUsers` / `allAuthenticatedUsers`
 */
export const formatSharedIamPrincipal = (rawPrincipal: string): string => {
  const trimmed = (rawPrincipal || "").trim();
  if (!trimmed) {
    throw new Error("IAM principal cannot be empty.");
  }
  if (trimmed === "allUsers" || trimmed === "allAuthenticatedUsers") {
    return trimmed;
  }
  if (
    trimmed.startsWith("user:") ||
    trimmed.startsWith("group:") ||
    trimmed.startsWith("domain:") ||
    trimmed.startsWith("serviceAccount:") ||
    trimmed.startsWith("principal://") ||
    trimmed.startsWith("principalSet://")
  ) {
    const valuePart = trimmed.split(":").slice(1).join(":").trim();
    if (!valuePart) {
      throw new Error(`Invalid IAM principal "${trimmed}".`);
    }
    return trimmed;
  }
  if (trimmed.startsWith("//iam.googleapis.com/")) {
    return trimmed.includes("/group/")
      ? `principalSet:${trimmed}`
      : `principal:${trimmed}`;
  }
  if (EMAIL_REGEX.test(trimmed)) {
    return `user:${trimmed}`;
  }
  throw new Error(
    `Invalid IAM principal "${trimmed}". Expected an email (alice@example.com), group:team@example.com, domain:example.com, or principal://iam.googleapis.com/...`,
  );
};

/**
 * Builds a clean `CreateAgent` payload from an existing agent so an Admin can clone a `PRIVATE`
 * agent or migrate a legacy agent that has deprecated `agent.authorizations` to `authorizationConfig`.
 *
 * Enforces all Discovery Engine `ValidateCreateAgentRequest` / `CreateAgentHandler` constraints:
 * - Ensures non-empty `displayName` and `description`.
 * - Migrates deprecated `authorizations` (and `adkAgentDefinition.authorizations`) to `authorizationConfig.toolAuthorizations`.
 * - For `lowCodeAgentDefinition`: promotes `deployedNodes` -> `nodes`, `deployedRootAgentId` -> `rootAgentId`,
 *   `deployedSchedules` -> `draftSchedules` (stripping output-only `disabled` on schedules), and strips
 *   `deployedNodes`, `deployedRootAgentId`, `deployedSchedules`, `deploymentInfo`, `validationErrors`,
 *   `owner`, `ownerName`, and `session` (which would otherwise fail `VerifySession` ownership check).
 * - For `workflowAgentDefinition` / `agentDesignerAgentDefinition` / `skillAgentDefinition`: strips `owner` / `ownerName`.
 * - For `adkAgentDefinition` / `a2aAgentDefinition` / `dialogflowAgentDefinition`: preserves the definition while stripping
 *   deprecated nested `authorizations` and output-only marketplace subfields.
 */
export const buildCloneAgentPayloadForCreate = (
  sourceAgent: Agent,
  options?: { displayName?: string; sharingScope?: 'PRIVATE' | 'RESTRICTED' | 'ALL_USERS' },
): Partial<Agent> => {
  const displayName = (options?.displayName || sourceAgent.displayName || "").trim();
  if (!displayName) {
    throw new Error("Agent displayName is required to clone and publish the agent.");
  }

  const description = (
    sourceAgent.description ||
    sourceAgent.lowCodeAgentDefinition?.draftDescription ||
    displayName
  )
    .toString()
    .trim();

  const payload: Partial<Agent> = {
    displayName,
    description,
  };

  if (options?.sharingScope) {
    payload.sharingConfig = { scope: options.sharingScope };
  }

  if (sourceAgent.icon?.uri) {
    payload.icon = { uri: sourceAgent.icon.uri };
  }
  if (Array.isArray(sourceAgent.starterPrompts) && sourceAgent.starterPrompts.length > 0) {
    payload.starterPrompts = JSON.parse(JSON.stringify(sourceAgent.starterPrompts));
  }
  if (sourceAgent.dataStoreSpecs) {
    payload.dataStoreSpecs = JSON.parse(JSON.stringify(sourceAgent.dataStoreSpecs));
  }
  if (Array.isArray(sourceAgent.dataConnectors) && sourceAgent.dataConnectors.length > 0) {
    payload.dataConnectors = JSON.parse(JSON.stringify(sourceAgent.dataConnectors));
  }
  if (sourceAgent.observabilityConfig) {
    payload.observabilityConfig = {
      observabilityEnabled: Boolean(sourceAgent.observabilityConfig.observabilityEnabled),
      sensitiveLoggingEnabled: Boolean(sourceAgent.observabilityConfig.sensitiveLoggingEnabled),
    };
  }

  const existingToolAuths = Array.isArray(sourceAgent.authorizationConfig?.toolAuthorizations)
    ? sourceAgent.authorizationConfig!.toolAuthorizations
    : [];
  const legacyTopAuths = Array.isArray(sourceAgent.authorizations)
    ? sourceAgent.authorizations
    : [];
  const legacyAdkAuths = Array.isArray(
    (sourceAgent.adkAgentDefinition as Record<string, unknown> | undefined)?.authorizations,
  )
    ? ((sourceAgent.adkAgentDefinition as Record<string, unknown>).authorizations as string[])
    : [];

  const mergedToolAuths = Array.from(
    new Set([...existingToolAuths, ...legacyTopAuths, ...legacyAdkAuths].filter(Boolean)),
  );
  if (mergedToolAuths.length > 0) {
    payload.authorizationConfig = {
      toolAuthorizations: mergedToolAuths,
    };
  }

  const sourceRec = sourceAgent as unknown as Record<string, unknown>;

  if (sourceAgent.lowCodeAgentDefinition) {
    const normalized = normalizeLowCodeAgentDefinitionForDeploy(sourceAgent, {
      displayName,
      description,
    });
    const lowCodeClone: Record<string, unknown> = {
      ...(normalized.lowCodeAgentDefinition as Record<string, unknown>),
    };
    lowCodeClone.draftDisplayName =
      (lowCodeClone.draftDisplayName as string) || displayName;
    lowCodeClone.draftDescription =
      (lowCodeClone.draftDescription as string) || description;

    payload.lowCodeAgentDefinition = lowCodeClone as LowCodeAgentDefinition;
  } else if (sourceAgent.workflowAgentDefinition) {
    const workflowClone: Record<string, unknown> = JSON.parse(
      JSON.stringify(sourceAgent.workflowAgentDefinition),
    );
    delete workflowClone.owner;
    delete workflowClone.ownerName;
    delete workflowClone.owner_name;
    payload.workflowAgentDefinition = workflowClone;
  } else if (sourceAgent.agentDesignerAgentDefinition) {
    const designerClone: Record<string, unknown> = JSON.parse(
      JSON.stringify(sourceAgent.agentDesignerAgentDefinition),
    );
    delete designerClone.owner;
    delete designerClone.ownerName;
    delete designerClone.owner_name;
    payload.agentDesignerAgentDefinition = designerClone;
  } else if (sourceAgent.skillAgentDefinition) {
    const skillClone: Record<string, unknown> = JSON.parse(
      JSON.stringify(sourceAgent.skillAgentDefinition),
    );
    delete skillClone.owner;
    delete skillClone.ownerName;
    delete skillClone.owner_name;
    payload.skillAgentDefinition = skillClone;
  } else if (sourceAgent.adkAgentDefinition) {
    const adkClone: Record<string, unknown> = JSON.parse(
      JSON.stringify(sourceAgent.adkAgentDefinition),
    );
    delete adkClone.authorizations;
    payload.adkAgentDefinition = adkClone as Agent["adkAgentDefinition"];
  } else if (sourceAgent.a2aAgentDefinition) {
    const a2aClone: Record<string, unknown> = JSON.parse(
      JSON.stringify(sourceAgent.a2aAgentDefinition),
    );
    if (
      a2aClone.cloudMarketplaceConfig &&
      typeof a2aClone.cloudMarketplaceConfig === "object"
    ) {
      const mkt = {
        ...(a2aClone.cloudMarketplaceConfig as Record<string, unknown>),
      };
      delete mkt.order;
      delete mkt.procurementAccount;
      delete mkt.procurement_account;
      delete mkt.serviceName;
      delete mkt.service_name;
      a2aClone.cloudMarketplaceConfig = mkt;
    }
    payload.a2aAgentDefinition = a2aClone as Agent["a2aAgentDefinition"];
  } else if (sourceRec.dialogflowAgentDefinition) {
    (payload as Record<string, unknown>).dialogflowAgentDefinition = JSON.parse(
      JSON.stringify(sourceRec.dialogflowAgentDefinition),
    );
  } else if (sourceAgent.noCodeAgentDefinition) {
    throw new Error(
      "Legacy no_code_agent_definition agents do not support the Discovery Engine sharing/review workflow. Recreate the agent as a Low-Code or Workflow agent.",
    );
  } else {
    throw new Error(
      "Agent does not contain a supported Low-Code, Workflow, Agent Designer, Skill, ADK, or A2A definition.",
    );
  }

  return payload;
};

/**
 * Automates the Admin "Publish & Share for User" workflow:
 * 1. Fetches the full source agent definition (Admins have read access to PRIVATE agents).
 * 2. If the agent is in `PRIVATE` state (where `:requestAgentReview` and `:transferAgentOwner` block non-owners)
 *    or contains deprecated `agent.authorizations` (which blocks `UpdateAgent`), clones the agent as the Admin
 *    (`CreateAgent`) so the Admin is the initial owner and `authorizations` is migrated to `authorizationConfig`.
 * 3. Deploys (`:deployLowCode`) or publishes (`:publish`) the agent.
 * 4. Initializes the agent IAM policy (`:initIamPolicy`) and transitions out of `PRIVATE` (`:requestAgentReview`).
 * 5. Enables the agent (`:enableAgent`) if it entered `DISABLED` pending admin approval.
 * 6. Configures `sharingConfig` (`ALL_USERS` or `RESTRICTED`) and optional `roles/discoveryengine.agentUser` IAM bindings.
 * 7. Transfers `roles/discoveryengine.agentOwner` to the target user via `:transferAgentOwner`.
 * 8. Optionally deletes the original unshared `PRIVATE` or legacy draft.
 */
export const adminPublishAndShareForUser = async (
  sourceAgentOrName: Agent | string,
  options: AdminPublishAndShareOptions,
  config: Config,
): Promise<AdminPublishAndShareResult> => {
  const stepsCompleted: string[] = [];
  const reportStep = (step: string) => {
    stepsCompleted.push(step);
    options.onProgress?.(step);
  };

  const keepPrivateUnshared = options.sharingScope === "PRIVATE";

  let normalizedTargetOwner: string | undefined;
  if (!keepPrivateUnshared && !options.keepAdminAsOwner) {
    normalizedTargetOwner = formatTransferTargetPrincipal(
      options.targetOwnerPrincipal || "",
    );
  }

  const normalizedSharedPrincipals = keepPrivateUnshared
    ? []
    : (options.sharedPrincipals || [])
        .map((p) => p.trim())
        .filter(Boolean)
        .map((p) => formatSharedIamPrincipal(p));

  const sourceName =
    typeof sourceAgentOrName === "string"
      ? resolveFullAgentResourceName(sourceAgentOrName, config)
      : resolveFullAgentResourceName(sourceAgentOrName.name, config);

  reportStep("Reading source agent definition");
  const sourceAgent = await getAgent(sourceName, config);

  const isSourcePrivate = sourceAgent.state === "PRIVATE" || !sourceAgent.state;
  const hasLegacyAuth = hasLegacyAgentAuthorizations(sourceAgent);
  let targetAgent: Agent = sourceAgent;
  let wasCloned = false;

  if (isSourcePrivate || hasLegacyAuth) {
    reportStep(
      hasLegacyAuth && !isSourcePrivate
        ? "Cloning agent definition to migrate deprecated agent.authorizations to authorizationConfig"
        : "Cloning private agent definition as Admin",
    );
    const clonePayload = buildCloneAgentPayloadForCreate(sourceAgent, {
      displayName: options.displayName,
    });
    targetAgent = await createAgent(clonePayload, config);
    wasCloned = true;
  } else if (
    options.displayName &&
    options.displayName.trim() &&
    options.displayName.trim() !== sourceAgent.displayName
  ) {
    reportStep("Updating agent display name");
    targetAgent = await updateAgent(
      sourceAgent,
      { displayName: options.displayName.trim() },
      config,
    );
  }

  const targetAgentName = resolveFullAgentResourceName(targetAgent.name, config);

  let publishSkippedDueToConsent = false;
  let publishWarning: string | undefined;

  if (targetAgent.lowCodeAgentDefinition || sourceAgent.lowCodeAgentDefinition) {
    reportStep("Deploying Low-Code agent (:deployLowCode)");
    if (wasCloned) {
      await deployLowCodeAgent(targetAgentName, config, "DEPLOY");
    } else {
      await deployLowCodeWithAutoRepair(targetAgent, config);
    }
  } else if (
    targetAgent.workflowAgentDefinition ||
    sourceAgent.workflowAgentDefinition ||
    targetAgent.agentDesignerAgentDefinition ||
    sourceAgent.agentDesignerAgentDefinition ||
    targetAgent.skillAgentDefinition ||
    sourceAgent.skillAgentDefinition
  ) {
    reportStep("Publishing agent revision (:publish)");
    try {
      await publishAgent(targetAgentName, config, { publishMode: "PUBLISH" });
    } catch (pubErr: unknown) {
      if (isAgentExecutionConsentError(pubErr)) {
        if (!keepPrivateUnshared && normalizedTargetOwner) {
          // Discovery Engine requires per-engine Web App OAuth consent (_agent_execution_grant_)
          // for workflow schedules/event triggers, AND :transferAgentOwner disables those triggers
          // regardless. Complete sharing & ownership transfer so the target owner can publish in Web App.
          publishSkippedDueToConsent = true;
          publishWarning =
            `Agent sharing & ownership transfer to ${normalizedTargetOwner} completed, but :publish was skipped because Admin lacks per-engine Web App execution consent (_agent_execution_grant_) on app "${config.appId || "this engine"}" (${config.appLocation || "global"}). ` +
            `The new owner (${normalizedTargetOwner}) must open the workflow agent in the Gemini Enterprise Web App and click Publish (and re-enable any schedule/connector event triggers, which :transferAgentOwner automatically disables).`;
          reportStep(
            "Skipped :publish (missing Admin _agent_execution_grant_ consent; continuing share & ownership transfer)",
          );
        } else {
          if (wasCloned) {
            try {
              await deleteResource(targetAgentName, config);
            } catch (cleanupErr: unknown) {
              console.warn(
                `Failed to clean up orphaned clone "${targetAgentName}" after consent error:`,
                cleanupErr,
              );
            }
          }
          throw formatAgentExecutionConsentError(pubErr, {
            appLocation: config.appLocation,
            appId: config.appId,
            isTransferring: Boolean(normalizedTargetOwner),
            targetOwnerPrincipal: normalizedTargetOwner,
          });
        }
      } else {
        throw pubErr;
      }
    }
  }

  if (keepPrivateUnshared) {
    if (!wasCloned && !isSourcePrivate) {
      reportStep("Withdrawing shared agent to PRIVATE (:withdrawAgent)");
      await withdrawAgent(targetAgentName, config);
    }
  } else {
    if (wasCloned || targetAgent.state === "PRIVATE" || !targetAgent.state) {
      reportStep("Initializing IAM policy (:initIamPolicy)");
      await initIamPolicy(targetAgentName, config);

      reportStep("Transitioning agent out of PRIVATE (:requestAgentReview)");
      await requestAgentReview(targetAgentName, config);
    }

    const afterReview = await getAgent(targetAgentName, config);
    if (afterReview.state === "DISABLED" || afterReview.state === "SUSPENDED") {
      reportStep("Approving & enabling shared agent (:enableAgent)");
      await enableAgent(targetAgentName, config);
    }

    if (options.sharingScope === "ALL_USERS") {
      reportStep("Setting sharing scope to ALL_USERS");
      await updateAgent(
        { name: targetAgentName },
        { sharingConfig: { scope: "ALL_USERS" } },
        config,
      );
    }

    if (normalizedSharedPrincipals.length > 0) {
      reportStep("Granting roles/discoveryengine.agentUser in IAM policy (:setIamPolicy)");
      const currentPolicy: IamPolicy = await getAgentIamPolicy(
        targetAgentName,
        config,
      ).catch(() => ({ bindings: [] }));
      const bindings = [...(currentPolicy.bindings || [])];
      const agentUserRole = "roles/discoveryengine.agentUser";
      const existingBindingIndex = bindings.findIndex(
        (b) => b.role === agentUserRole,
      );
      if (existingBindingIndex >= 0) {
        const mergedMembers = Array.from(
          new Set([
            ...(bindings[existingBindingIndex].members || []),
            ...normalizedSharedPrincipals,
          ]),
        );
        bindings[existingBindingIndex] = {
          ...bindings[existingBindingIndex],
          members: mergedMembers,
        };
      } else {
        bindings.push({
          role: agentUserRole,
          members: Array.from(new Set(normalizedSharedPrincipals)),
        });
      }
      await setAgentIamPolicy(
        targetAgentName,
        { ...currentPolicy, bindings },
        config,
      );
    }

    if (normalizedTargetOwner) {
      reportStep(`Transferring ownership to ${normalizedTargetOwner} (:transferAgentOwner)`);
      await transferAgentOwner(
        targetAgentName,
        {
          toSelf: false,
          targetPrincipal: normalizedTargetOwner,
          previousOwnerDisposition:
            options.previousOwnerDisposition || "KEEP_AS_AGENT_USER",
        },
        config,
      );
    }
  }

  let deletedOriginal = false;
  if (wasCloned && options.deleteOriginalPrivateAgent) {
    reportStep("Deleting original agent draft");
    await deleteResource(sourceName, config);
    deletedOriginal = true;
  }

  const finalAgent = await getAgent(targetAgentName, config);
  return {
    agent: finalAgent,
    clonedFrom: wasCloned ? sourceName : undefined,
    wasCloned,
    deletedOriginal,
    transferredTo: normalizedTargetOwner,
    ...(publishSkippedDueToConsent ? { publishSkippedDueToConsent: true } : {}),
    ...(publishWarning ? { warning: publishWarning } : {}),
    stepsCompleted,
  };
};

export interface MigrateLegacyAgentOptions {
  displayName?: string;
  sharingScope?: 'PRIVATE' | 'RESTRICTED' | 'ALL_USERS';
  patchPayload?: Partial<Agent>;
  deleteLegacyAgent?: boolean;
}

export interface MigrateLegacyAgentResult {
  agent: Agent;
  migratedFrom: string;
  deletedLegacyAgent: boolean;
  inPlace: boolean;
}

/**
 * Migrates an agent that is blocked from `PATCH` (`UpdateAgent`) due to the deprecated
 * `agent.authorizations` field (`ValidateDeprecatedAuthorizationFieldsAreNotSet`) over to
 * `authorizationConfig.toolAuthorizations`, applying any requested `sharingScope` or `patchPayload`.
 *
 * How it works:
 * 1. If the deprecation is on `adk_agent_definition.authorizations` (and top-level `agent.authorizations`
 *    is not set), `adk_agent_definition` is in `kPublicAgentMutablePaths` and is migrated in-place via `PATCH`.
 * 2. If top-level `agent.authorizations` is set in Spanner (`"authorizations"` is in `kPublicAgentImmutablePaths`
 *    and cannot be cleared via `PATCH`), it safely creates the migrated agent with `authorizationConfig`
 *    (preserving `lowCodeAgentDefinition` / `workflowAgentDefinition` / `adkAgentDefinition` / `a2aAgentDefinition`,
 *    IAM `agentUser` bindings, and `sharingScope`) and deletes the legacy resource only after creation succeeds.
 */
export const migrateLegacyAgentAuthorizations = async (
  agentOrName: Agent | string,
  config: Config,
  options?: MigrateLegacyAgentOptions,
): Promise<MigrateLegacyAgentResult> => {
  const sourceName =
    typeof agentOrName === "string"
      ? resolveFullAgentResourceName(agentOrName, config)
      : resolveFullAgentResourceName(agentOrName.name, config);

  const sourceAgent = await getAgent(sourceName, config);
  const hasTopLevelLegacyAuth =
    Array.isArray(sourceAgent.authorizations) &&
    sourceAgent.authorizations.length > 0;
  const hasNestedAdkLegacyAuth = Array.isArray(
    (sourceAgent.adkAgentDefinition as Record<string, unknown> | undefined)
      ?.authorizations,
  );

  const desiredScope: 'PRIVATE' | 'RESTRICTED' | 'ALL_USERS' =
    options?.sharingScope ||
    (options?.patchPayload?.sharingConfig?.scope as
      | 'PRIVATE'
      | 'RESTRICTED'
      | 'ALL_USERS'
      | undefined) ||
    (sourceAgent.state === "PRIVATE"
      ? "PRIVATE"
      : sourceAgent.sharingConfig?.scope === "ALL_USERS"
        ? "ALL_USERS"
        : "RESTRICTED");

  // Case 1: If top-level `agent.authorizations` is NOT set (e.g. only `adk_agent_definition.authorizations`
  // was set), attempt an in-place PATCH first (`updateAgent` automatically strips `adk_agent_definition.authorizations`
  // and migrates it to `authorizationConfig`).
  if (!hasTopLevelLegacyAuth && hasNestedAdkLegacyAuth) {
    try {
      const inPlacePayload: Partial<Agent> = {
        ...(options?.patchPayload || {}),
      };
      if (options?.displayName) {
        inPlacePayload.displayName = options.displayName;
      }
      if (options?.sharingScope) {
        inPlacePayload.sharingConfig = { scope: options.sharingScope };
      }
      const updated = await updateAgent(sourceAgent, inPlacePayload, config);
      return {
        agent: updated,
        migratedFrom: sourceName,
        deletedLegacyAgent: false,
        inPlace: true,
      };
    } catch (err: unknown) {
      if (!isLegacyAuthorizationsDeprecationError(err)) {
        throw err;
      }
      // Fall through to full re-creation if Spanner also had top-level `authorizations`
    }
  }

  // Merge any requested patchPayload onto sourceAgent before building the clean CreateAgent payload
  const mergedSource: Agent = {
    ...sourceAgent,
    ...(options?.patchPayload || {}),
  };

  const isShareableNoCode = Boolean(
    mergedSource.lowCodeAgentDefinition ||
      mergedSource.workflowAgentDefinition ||
      mergedSource.agentDesignerAgentDefinition ||
      mergedSource.skillAgentDefinition,
  );

  // Preserve existing IAM `roles/discoveryengine.agentUser` principals when migrating a shared agent
  let existingAgentUsers: string[] = [];
  let existingPolicy: IamPolicy | null = null;
  if (sourceAgent.state !== "PRIVATE" && desiredScope !== "PRIVATE") {
    existingPolicy = await getAgentIamPolicy(sourceName, config).catch(
      () => null,
    );
    const userBinding = existingPolicy?.bindings?.find(
      (b) => b.role === "roles/discoveryengine.agentUser",
    );
    if (userBinding?.members?.length) {
      existingAgentUsers = userBinding.members;
    }
  }

  if (isShareableNoCode) {
    const res = await adminPublishAndShareForUser(
      mergedSource,
      {
        displayName:
          options?.displayName ||
          options?.patchPayload?.displayName ||
          mergedSource.displayName,
        sharingScope: desiredScope,
        sharedPrincipals: existingAgentUsers,
        keepAdminAsOwner: true,
        deleteOriginalPrivateAgent: options?.deleteLegacyAgent !== false,
      },
      config,
    );
    return {
      agent: res.agent,
      migratedFrom: sourceName,
      deletedLegacyAgent: res.deletedOriginal,
      inPlace: false,
    };
  }

  // Case 2: ADK / A2A / Dialogflow agent with top-level `agent.authorizations`
  const cleanPayload = buildCloneAgentPayloadForCreate(mergedSource, {
    displayName:
      options?.displayName ||
      options?.patchPayload?.displayName ||
      mergedSource.displayName,
    sharingScope: desiredScope,
  });

  // Create the replacement agent first so the customer never loses the agent if CreateAgent fails
  const created = await createAgent(cleanPayload, config);
  const createdName = resolveFullAgentResourceName(created.name, config);

  if (existingAgentUsers.length > 0 && desiredScope !== "PRIVATE") {
    try {
      const newPolicy: IamPolicy = await getAgentIamPolicy(
        createdName,
        config,
      ).catch(() => ({ bindings: [] }));
      const bindings = [...(newPolicy.bindings || [])];
      const agentUserRole = "roles/discoveryengine.agentUser";
      const idx = bindings.findIndex((b) => b.role === agentUserRole);
      if (idx >= 0) {
        bindings[idx] = {
          ...bindings[idx],
          members: Array.from(
            new Set([...(bindings[idx].members || []), ...existingAgentUsers]),
          ),
        };
      } else {
        bindings.push({
          role: agentUserRole,
          members: Array.from(new Set(existingAgentUsers)),
        });
      }
      await setAgentIamPolicy(
        createdName,
        { ...newPolicy, bindings },
        config,
      );
    } catch (iamErr) {
      console.warn(
        "[migrateLegacyAgentAuthorizations] Could not copy IAM bindings to migrated agent:",
        iamErr,
      );
    }
  }

  if (sourceAgent.state === "DISABLED") {
    try {
      await disableAgent(createdName, config);
    } catch (disErr) {
      console.warn(
        "[migrateLegacyAgentAuthorizations] Could not set DISABLED state on migrated agent:",
        disErr,
      );
    }
  }

  let deletedLegacyAgent = false;
  if (options?.deleteLegacyAgent !== false) {
    await deleteResource(sourceName, config);
    deletedLegacyAgent = true;
  }

  const finalAgent = await getAgent(createdName, config);
  return {
    agent: finalAgent,
    migratedFrom: sourceName,
    deletedLegacyAgent,
    inPlace: false,
  };
};

/**
 * Validates and normalizes the target principal for TransferAgentOwner.
 * Accepts:
 * - Google/Cloud Identity email: `alice@example.com` or `user:alice@example.com` -> `user:alice@example.com`
 * - Workforce Identity Federation subject principal:
 *   `principal://iam.googleapis.com/locations/global/workforcePools/POOL_ID/subject/SUBJECT_ID`
 *   or `//iam.googleapis.com/locations/global/workforcePools/POOL_ID/subject/SUBJECT_ID`
 */
export const formatTransferTargetPrincipal = (rawPrincipal: string): string => {
  const trimmed = (rawPrincipal || "").trim();
  if (!trimmed) {
    throw new Error("A new owner email or Workforce Identity principal is required.");
  }

  const lower = trimmed.toLowerCase();
  if (
    lower === "allusers" ||
    lower === "allauthenticatedusers" ||
    lower.startsWith("group:") ||
    lower.startsWith("domain:") ||
    lower.startsWith("principalset://") ||
    lower.startsWith("//iam.googleapis.com/locations/global/workforcepools/") && lower.includes("/group/") ||
    lower.startsWith("serviceaccount:")
  ) {
    throw new Error(
      "Agent ownership can only be transferred to a single user identity (user:<email> or principal://iam.googleapis.com/.../subject/<subject_id>). Groups, domains, service accounts, and public principals are not supported.",
    );
  }

  if (trimmed.startsWith("principal://") || trimmed.startsWith("//iam.googleapis.com/")) {
    if (!WIF_SUBJECT_REGEX.test(trimmed)) {
      throw new Error(
        "Workforce Identity principal must match '//iam.googleapis.com/locations/global/workforcePools/<POOL_ID>/subject/<SUBJECT_ID>'.",
      );
    }
    return trimmed.startsWith("principal:") ? trimmed : `principal:${trimmed}`;
  }

  const emailCandidate = trimmed.startsWith("user:")
    ? trimmed.slice("user:".length).trim()
    : trimmed;

  if (!EMAIL_REGEX.test(emailCandidate)) {
    throw new Error(
      "Must be a valid email address (e.g. user@example.com) or a Workforce Identity principal ('principal://iam.googleapis.com/.../subject/<value>').",
    );
  }

  return `user:${emailCandidate}`;
};

export const buildTransferAgentOwnerPayload = (
  options: TransferAgentOwnerOptions,
): TransferAgentOwnerRequest => {
  const previousOwnerDisposition =
    options.previousOwnerDisposition || "KEEP_AS_AGENT_USER";

  if (options.toSelf) {
    return {
      currentUser: {},
      previousOwnerDisposition,
    };
  }

  const principal = formatTransferTargetPrincipal(options.targetPrincipal || "");
  return {
    targetPrincipal: {
      principal,
    },
    previousOwnerDisposition,
  };
};

/**
 * Transfers ownership of a shared custom no-code / low-code / workflow agent
 * via `POST /v1alpha/{name}:transferAgentOwner`.
 *
 * Requires `roles/discoveryengine.agentspaceAdmin` or `roles/discoveryengine.admin`.
 */
export const transferAgentOwner = async (
  name: string,
  options: TransferAgentOwnerOptions,
  config: Config,
): Promise<Record<string, unknown>> => {
  const baseUrl = getDiscoveryEngineUrl(config.appLocation);
  const agentName =
    name && name.startsWith("projects/")
      ? name
      : `projects/${config.projectId}/locations/${config.appLocation}/collections/${config.collectionId || "default_collection"}/engines/${config.appId}/assistants/${config.assistantId || "default_assistant"}/agents/${name.split("/").pop() || name}`;

  const payload = buildTransferAgentOwnerPayload(options);

  return gapiRequest<Record<string, unknown>>(
    `${baseUrl}/${DISCOVERY_API_VERSION}/${agentName}:transferAgentOwner`,
    "POST",
    config.projectId,
    undefined,
    payload,
  );
};

/**
 * Canonical deterministic agent IDs provisioned by Discovery Engine (`Create1PAgent` in `agent_util.cc`)
 * for first-party Google-managed agents (such as Deep Research, Idea Generation, Data Insights, etc.).
 */
export const DEEP_RESEARCH_AGENT_ID = "deep_research";

export const KNOWN_GOOGLE_MANAGED_AGENT_IDS: ReadonlySet<string> = new Set([
  "deep_research",
  "deep_research_gem3",
  "default_deep_research",
  "idea_generation",
  "idea_forge",
  "data_insights_agent",
  "finance_research",
  "financial_research",
  "coscientist",
  "campus",
  "notebook_lm",
  "core_assistant",
]);

/**
 * Returns true if a Discovery Engine resource name targets a known Google-managed 1P agent
 * under `/assistants/{assistant}/agents/{agentId}` (or a bare 1P agent ID).
 */
export const isProtectedGoogleAgentResourceName = (
  name: string | null | undefined,
): boolean => {
  if (!name) return false;
  const trimmed = name.trim();
  if (!trimmed) return false;

  // Check if it is an agent resource path (`.../assistants/.../agents/<agentId>`)
  const agentMatch = trimmed.match(/\/assistants\/[^/]+\/agents\/([^/?#]+)$/i);
  if (agentMatch) {
    return KNOWN_GOOGLE_MANAGED_AGENT_IDS.has(agentMatch[1].toLowerCase());
  }

  // Also check if a bare agentId was passed
  if (!trimmed.includes("/")) {
    return KNOWN_GOOGLE_MANAGED_AGENT_IDS.has(trimmed.toLowerCase());
  }

  return false;
};

/**
 * Returns true if the given `Agent` is a Google-managed / system built-in agent
 * (e.g., Deep Research `deep_research`, Idea Generation `idea_generation`, Data Insights, etc.).
 *
 * Checks:
 * 1. `agent.managedAgentDefinition` is present (and non-empty object).
 * 2. `agent.agentOrigin` is `'GOOGLE'` or `'SYSTEM'`.
 * 3. `agent.agentType` is `'MANAGED'`, `'MANAGED_AGENT'`, or `'RESEARCH_ASSISTANT_AGENT'`.
 * 4. The trailing agent ID in `agent.name` (or `agent.id`) matches `KNOWN_GOOGLE_MANAGED_AGENT_IDS`.
 */
export const isGoogleManagedAgent = (
  agent: Partial<Agent> | null | undefined,
): boolean => {
  if (!agent) return false;

  if (
    agent.managedAgentDefinition &&
    typeof agent.managedAgentDefinition === "object" &&
    Object.keys(agent.managedAgentDefinition).length > 0
  ) {
    return true;
  }

  const normalizedOrigin = (agent.agentOrigin || "").toUpperCase();
  if (normalizedOrigin === "GOOGLE" || normalizedOrigin === "SYSTEM") {
    return true;
  }

  const normalizedType = (agent.agentType || "").toUpperCase();
  if (
    normalizedType === "MANAGED" ||
    normalizedType === "MANAGED_AGENT" ||
    normalizedType === "RESEARCH_ASSISTANT_AGENT"
  ) {
    return true;
  }

  if (agent.name && isProtectedGoogleAgentResourceName(agent.name)) {
    return true;
  }

  if (
    agent.id &&
    KNOWN_GOOGLE_MANAGED_AGENT_IDS.has(agent.id.trim().toLowerCase())
  ) {
    return true;
  }

  return false;
};

/**
 * Deploys a managed or custom agent via `POST /v1alpha/{name}:deploy`.
 */
export const deployAgent = async (
  name: string,
  config: Config,
): Promise<Record<string, unknown>> => {
  const baseUrl = getDiscoveryEngineUrl(config.appLocation);
  const agentName = resolveFullAgentResourceName(name, config);
  return gapiRequest<Record<string, unknown>>(
    `${baseUrl}/${DISCOVERY_API_VERSION}/${agentName}:deploy`,
    "POST",
    config.projectId,
    undefined,
    {},
  );
};

/**
 * Re-provisions the built-in Google Deep Research (`deep_research`) agent on an existing
 * Gemini Enterprise engine/assistant if it was accidentally deleted or failed initial provisioning.
 *
 * Uses the canonical `GetOrcasV1MainRaAgent` / `ConfigureManagedAgentDefinition` payload from
 * Discovery Engine (`cloud/ml/discoveryengine/common/utils/agent_util.cc`):
 * - `POST /v1alpha/{parent}/agents?agentId=deep_research`
 * - `managedAgentDefinition.researchAssistantAgentConfig.supportLroQueries = true`
 * - `sharingConfig.scope = "ALL_USERS"`
 * - `longRunningOperationsEnabled = true`
 * Followed by `:deploy` and `:enableAgent` if the returned state is not `ENABLED`.
 */
export const restoreDeepResearchAgent = async (
  config: Config,
): Promise<Agent> => {
  const description =
    "This agent is a specialized agent that gathers, analyzes, and understands information from internal and external sources. It generates a plan, an in-depth report, and a summary.";

  const payload: Partial<Agent> & Record<string, unknown> = {
    displayName: "Deep Research",
    description,
    managedAgentDefinition: {
      toolSettings: {
        toolDescription: description,
      },
      researchAssistantAgentConfig: {
        supportLroQueries: true,
      },
    },
    sharingConfig: {
      scope: "ALL_USERS",
    },
    longRunningOperationsEnabled: true,
  };

  const created = await createAgent(
    payload,
    {
      ...config,
      collectionId: config.collectionId || "default_collection",
      assistantId: config.assistantId || "default_assistant",
    },
    DEEP_RESEARCH_AGENT_ID,
  );

  const agentName = resolveFullAgentResourceName(
    created.name || DEEP_RESEARCH_AGENT_ID,
    config,
  );

  // Trigger `:deploy` if the newly created managed agent is in CONFIGURED / undeployed state
  if (created.state !== "ENABLED") {
    try {
      await deployAgent(agentName, config);
    } catch (deployErr) {
      console.warn(
        "[restoreDeepResearchAgent] :deploy returned non-fatal warning (may already be deployed inline):",
        deployErr,
      );
    }
  }

  // Ensure the agent is transitioned to ENABLED state
  try {
    const latest = await getAgent(agentName, config);
    if (latest.state && latest.state !== "ENABLED") {
      return await enableAgent(agentName, config);
    }
    return latest;
  } catch (getErr) {
    console.warn(
      "[restoreDeepResearchAgent] Could not re-fetch agent after creation, returning created resource:",
      getErr,
    );
    return created;
  }
};

export const deleteResource = async (
  name: string,
  config: Config,
  options?: { allowProtectedGoogleAgent?: boolean },
) => {
  if (
    !options?.allowProtectedGoogleAgent &&
    isProtectedGoogleAgentResourceName(name)
  ) {
    const agentId = name.split("/").pop() || name;
    throw new Error(
      `Deletion blocked: "${agentId}" is a Google-managed built-in agent and cannot be deleted. To hide it from users without permanently destroying its Spanner resource, toggle its status to Disabled instead.`,
    );
  }
  const baseUrl = getDiscoveryEngineUrl(config.appLocation);
  return gapiRequest(
    `${baseUrl}/${DISCOVERY_API_VERSION}/${name}`,
    "DELETE",
    config.projectId,
  );
};

export const listPromptChips = async (engineName: string) => {
  const parts = engineName.split("/");
  const location = parts[3];
  const projectId = parts[1];
  const baseUrl = getDiscoveryEngineUrl(location);
  const url = `${baseUrl}/v1alpha/${engineName}/assistants/default_assistant/cannedQueries`;

  try {
    const response = await gapiRequest<{ cannedQueries?: CannedQuery[] }>(
      url,
      "GET",
      projectId,
      { pageSize: 1000 },
    );

    return (response.cannedQueries || []).map((item: CannedQuery) => ({
      name: item.name.split("/").pop() || "",
      status: item.enabled ? "Enabled" : "Disabled",
      displayName: item.displayName || "-",
      title: item.defaultTexts?.title || "-",
      type: item.googleDefined ? "Google-made" : "Custom",
      raw: item,
    }));
  } catch (e) {
    console.error(
      `[listPromptChips] Failed to fetch canned queries for ${engineName}:`,
      e,
    );
    return [];
  }
};

export const updatePromptChip = async (
  engineName: string,
  chipName: string,
  payload: Partial<CannedQuery> | Record<string, unknown>,
  params: Record<string, unknown> = {},
) => {
  const parts = engineName.split("/");
  const location = parts[3];
  const projectId = parts[1];
  const baseUrl = getDiscoveryEngineUrl(location);
  const url = `${baseUrl}/v1alpha/${engineName}/assistants/default_assistant/cannedQueries/${chipName}`;

  return gapiRequest<CannedQuery>(url, "PATCH", projectId, params, payload);
};

export const deletePromptChip = async (
  engineName: string,
  chipName: string,
) => {
  const parts = engineName.split("/");
  const location = parts[3];
  const projectId = parts[1];
  const baseUrl = getDiscoveryEngineUrl(location);
  const url = `${baseUrl}/v1alpha/${engineName}/assistants/default_assistant/cannedQueries/${chipName}`;

  return gapiRequest<Record<string, unknown>>(url, "DELETE", projectId);
};

export const createPromptChip = async (
  engineName: string,
  payload: Partial<CannedQuery> | Record<string, unknown>,
) => {
  const parts = engineName.split("/");
  const location = parts[3];
  const projectId = parts[1];
  const baseUrl = getDiscoveryEngineUrl(location);
  const chipName = (payload as { name?: string }).name || `custom_${Date.now()}`;
  const url = `${baseUrl}/v1alpha/${engineName}/assistants/default_assistant/cannedQueries`;

  return gapiRequest<CannedQuery>(
    url,
    "POST",
    projectId,
    { cannedQueryId: chipName },
    payload,
  );
};

const isBulkPermissionError = (err: unknown): boolean => {
  if (isAgentExecutionConsentError(err)) {
    return false;
  }
  const msg = ((err as Error)?.message || String(err)).toLowerCase();
  return (
    msg.includes("403") ||
    msg.includes("permission_denied") ||
    msg.includes("permission denied") ||
    msg.includes("does not have permission") ||
    msg.includes("not the owner")
  );
};

/**
 * Bulk-applies Edit, Share, and Publish operations across selected Gemini Enterprise agents.
 *
 * Capabilities:
 * 1. **Bulk Metadata & Settings Edit**:
 *    - Description update (`PREFIX`, `SUFFIX`, `REPLACE`)
 *    - Observability (`observabilityEnabled`, `sensitiveLoggingEnabled`)
 *    - Low-Code / Workflow LLM model selection (`lowCodeModel`)
 * 2. **Bulk Publish & Lifecycle State**:
 *    - Deploys Low-Code drafts (`:deployLowCode`) or publishes Workflow/Skill drafts (`:publish`)
 *    - Transitions lifecycle state (`ENABLE` via `:enableAgent`, `DISABLE` via `:disableAgent`)
 * 3. **Bulk Share & IAM Access**:
 *    - Configures `sharingConfig.scope` (`ALL_USERS`, `RESTRICTED`, or withdraws to `PRIVATE` via `:withdrawAgent`)
 *    - Automatically handles `PRIVATE` employee-made agents (via in-place `:initIamPolicy` -> `:requestAgentReview`,
 *      or Admin clone + publish + share + owner transfer back to the original creator if blocked by 403)
 *    - Grants or replaces `roles/discoveryengine.agentUser` IAM bindings (`:setIamPolicy`)
 */
const splitCsvLine = (line: string): string[] => {
  const result: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if ((ch === "," || ch === "\t") && !inQuotes) {
      result.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
};

const AGENT_KEY_HEADER_ALIASES = new Set([
  "agent",
  "agent_id",
  "agentid",
  "agent_name",
  "agentname",
  "resource_name",
  "resourcename",
  "name",
  "id",
  "display_name",
  "displayname",
  "source_owner",
  "current_owner",
]);

const OWNER_HEADER_ALIASES = new Set([
  "owner",
  "owner_id",
  "ownerid",
  "new_owner",
  "newowner",
  "target_owner",
  "targetowner",
  "owner_email",
  "owneremail",
  "email",
  "principal",
  "target_principal",
  "targetprincipal",
]);

/**
 * Generates a downloadable CSV template pre-populated with the current custom agents,
 * their short IDs, display names, current owners, and an editable `new_owner` column.
 */
export const generateAgentOwnerRemapTemplateCsv = (agents: Agent[]): string => {
  const escapeCsvCell = (val: string): string => {
    if (val.includes(",") || val.includes('"') || val.includes("\n")) {
      return `"${val.replace(/"/g, '""')}"`;
    }
    return val;
  };
  const header = "agent_id,display_name,current_owner,new_owner";
  const rows = agents
    .filter((a) => !isGoogleManagedAgent(a))
    .map((a) => {
      const shortId = a.name.split("/").pop() || a.name;
      const currentOwner = extractAgentOwnerHint(a) || "";
      return [
        escapeCsvCell(shortId),
        escapeCsvCell(a.displayName || shortId),
        escapeCsvCell(currentOwner),
        escapeCsvCell(currentOwner),
      ].join(",");
    });
  return [header, ...rows].join("\n");
};

/**
 * Parses a CSV string mapping agents (by `agent_id`, full `agent.name`, `display_name`, or `current_owner`)
 * to a target owner ID/email/principal, validates each target owner via `formatTransferTargetPrincipal`,
 * and returns the matched agent map plus any unmatched rows or validation errors.
 */
export const parseAgentOwnerRemapCsv = (
  csvText: string,
  availableAgents: Agent[],
): AgentOwnerRemapCsvParseResult => {
  const matchedMap: Record<string, string> = {};
  const matchedAgentNamesSet = new Set<string>();
  const unmatchedRows: string[] = [];
  const validationErrors: string[] = [];

  const rawLines = (csvText || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith("#"));

  if (rawLines.length === 0) {
    return {
      matchedMap,
      matchedAgentNames: [],
      unmatchedRows: [],
      validationErrors: ["CSV input is empty."],
    };
  }

  let startIdx = 0;
  let agentKeyCol = 0;
  let ownerCol = 1;

  const firstRowCols = splitCsvLine(rawLines[0]);
  const normalizedHeaders = firstRowCols.map((c) =>
    c.toLowerCase().replace(/[\s-]+/g, "_"),
  );

  const detectedAgentCol = normalizedHeaders.findIndex((h) =>
    AGENT_KEY_HEADER_ALIASES.has(h),
  );
  // Prefer explicit new_owner / target_owner / owner_id over current_owner
  const explicitNewOwnerCol = normalizedHeaders.findIndex((h) =>
    [
      "new_owner",
      "newowner",
      "target_owner",
      "targetowner",
      "owner_id",
      "ownerid",
      "owner",
      "owner_email",
      "target_principal",
      "principal",
    ].includes(h),
  );
  const fallbackOwnerCol =
    explicitNewOwnerCol >= 0
      ? explicitNewOwnerCol
      : normalizedHeaders.findIndex((h) => OWNER_HEADER_ALIASES.has(h));

  if (detectedAgentCol >= 0 || fallbackOwnerCol >= 0) {
    startIdx = 1;
    if (detectedAgentCol >= 0) agentKeyCol = detectedAgentCol;
    if (fallbackOwnerCol >= 0 && fallbackOwnerCol !== agentKeyCol) {
      ownerCol = fallbackOwnerCol;
    } else if (firstRowCols.length >= 2) {
      ownerCol = agentKeyCol === 0 ? 1 : 0;
    }
  }

  const customAgents = availableAgents.filter((a) => !isGoogleManagedAgent(a));

  for (let lineIdx = startIdx; lineIdx < rawLines.length; lineIdx++) {
    const lineNum = lineIdx + 1;
    const cols = splitCsvLine(rawLines[lineIdx]);
    if (cols.length < 2) {
      validationErrors.push(
        `Row ${lineNum}: Expected at least 2 columns (agent_id, new_owner), found "${rawLines[lineIdx]}".`,
      );
      continue;
    }

    const rawAgentKey = (cols[agentKeyCol] || "").trim();
    const rawTargetOwner = (cols[ownerCol] || "").trim();

    if (!rawAgentKey) {
      validationErrors.push(`Row ${lineNum}: Missing agent identifier.`);
      continue;
    }
    if (!rawTargetOwner) {
      // Allow empty new_owner in template rows where user didn't fill in a remap
      continue;
    }

    let formattedOwner: string;
    try {
      formattedOwner = formatTransferTargetPrincipal(rawTargetOwner);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      validationErrors.push(`Row ${lineNum} (${rawAgentKey}): ${msg}`);
      continue;
    }

    const keyLower = rawAgentKey.toLowerCase();
    const normalizedOwnerKey = keyLower.replace(/^user:/i, "");

    const exactIdMatches = customAgents.filter((a) => {
      const fullNameLower = (a.name || "").toLowerCase();
      const shortIdLower = (a.name?.split("/").pop() || "").toLowerCase();
      return fullNameLower === keyLower || shortIdLower === keyLower;
    });

    let matchedAgents: Agent[] = exactIdMatches;
    if (matchedAgents.length === 0) {
      const displayMatches = customAgents.filter((a) => {
        const displayLower = (a.displayName || "").trim().toLowerCase();
        return Boolean(displayLower && displayLower === keyLower);
      });
      if (displayMatches.length > 1) {
        validationErrors.push(
          `Row ${lineNum}: Ambiguous displayName "${rawAgentKey}" matches ${displayMatches.length} agents; use unique agent_id instead.`,
        );
        continue;
      }
      if (displayMatches.length === 1) {
        matchedAgents = displayMatches;
      } else {
        matchedAgents = customAgents.filter((a) => {
          const currentOwnerLower = (extractAgentOwnerHint(a) || "")
            .trim()
            .toLowerCase()
            .replace(/^user:/i, "");
          return Boolean(currentOwnerLower && currentOwnerLower === normalizedOwnerKey);
        });
      }
    }

    if (matchedAgents.length === 0) {
      unmatchedRows.push(`Row ${lineNum}: "${rawAgentKey}" -> ${formattedOwner}`);
      continue;
    }

    for (const agent of matchedAgents) {
      matchedMap[agent.name] = formattedOwner;
      matchedAgentNamesSet.add(agent.name);
    }
  }

  return {
    matchedMap,
    matchedAgentNames: Array.from(matchedAgentNamesSet),
    unmatchedRows,
    validationErrors,
  };
};

/**
 * Extracts the current LLM model configured on a Low-Code or Workflow agent, if any.
 */
export const extractAgentCurrentModelHint = (agent: Agent): string => {
  const lowCodeNodes =
    agent.lowCodeAgentDefinition?.nodes ||
    agent.lowCodeAgentDefinition?.deployedNodes ||
    [];
  for (const node of lowCodeNodes) {
    if (node.llmAgentNode?.model) {
      return node.llmAgentNode.model;
    }
  }
  const wfNodes = agent.workflowAgentDefinition?.agentFlow?.nodes || [];
  for (const node of wfNodes) {
    if (node.agentNode?.model) {
      return node.agentNode.model;
    }
  }
  return "";
};

/**
 * Generates a downloadable multi-field CSV template for the Bulk Edit Wizard
 * (`owner`, `description`, `display_name`, `model`, or `all` combined).
 */
export const generateAgentBulkFieldsTemplateCsv = (
  agents: Agent[],
  fieldType: "owner" | "description" | "display_name" | "model" | "all" = "all",
): string => {
  const escapeCsvCell = (val: string): string => {
    if (val.includes(",") || val.includes('"') || val.includes("\n")) {
      return `"${val.replace(/"/g, '""')}"`;
    }
    return val;
  };
  const customAgents = agents.filter((a) => !isGoogleManagedAgent(a));

  if (fieldType === "owner") {
    return generateAgentOwnerRemapTemplateCsv(customAgents);
  }
  if (fieldType === "description") {
    const header = "agent_id,display_name,current_description,new_description";
    const rows = customAgents.map((a) => {
      const shortId = a.name.split("/").pop() || a.name;
      const curDesc =
        a.description || a.lowCodeAgentDefinition?.draftDescription || "";
      return [
        escapeCsvCell(shortId),
        escapeCsvCell(a.displayName || shortId),
        escapeCsvCell(curDesc),
        escapeCsvCell(curDesc),
      ].join(",");
    });
    return [header, ...rows].join("\n");
  }
  if (fieldType === "display_name") {
    const header = "agent_id,current_display_name,new_display_name";
    const rows = customAgents.map((a) => {
      const shortId = a.name.split("/").pop() || a.name;
      return [
        escapeCsvCell(shortId),
        escapeCsvCell(a.displayName || shortId),
        escapeCsvCell(a.displayName || shortId),
      ].join(",");
    });
    return [header, ...rows].join("\n");
  }
  if (fieldType === "model") {
    const header = "agent_id,display_name,current_model,new_model";
    const rows = customAgents.map((a) => {
      const shortId = a.name.split("/").pop() || a.name;
      const curModel = extractAgentCurrentModelHint(a);
      return [
        escapeCsvCell(shortId),
        escapeCsvCell(a.displayName || shortId),
        escapeCsvCell(curModel),
        escapeCsvCell(curModel),
      ].join(",");
    });
    return [header, ...rows].join("\n");
  }

  const header =
    "agent_id,display_name,current_owner,new_owner,new_description,new_display_name,new_model";
  const rows = customAgents.map((a) => {
    const shortId = a.name.split("/").pop() || a.name;
    const currentOwner = extractAgentOwnerHint(a) || "";
    const curDesc =
      a.description || a.lowCodeAgentDefinition?.draftDescription || "";
    const curModel = extractAgentCurrentModelHint(a);
    return [
      escapeCsvCell(shortId),
      escapeCsvCell(a.displayName || shortId),
      escapeCsvCell(currentOwner),
      escapeCsvCell(currentOwner),
      escapeCsvCell(curDesc),
      escapeCsvCell(a.displayName || shortId),
      escapeCsvCell(curModel),
    ].join(",");
  });
  return [header, ...rows].join("\n");
};

/**
 * Parses a CSV mapping agents to one or more editable fields (`new_owner`, `new_description`,
 * `new_display_name`, `new_model`) or a 2-column headerless CSV for the specified `defaultField`.
 */
export const parseAgentBulkFieldsCsv = (
  csvText: string,
  availableAgents: Agent[],
  defaultField: "owner" | "description" | "display_name" | "model" = "owner",
): AgentBulkFieldCsvParseResult => {
  const ownerRemapByAgent: Record<string, string> = {};
  const displayNameRemapByAgent: Record<string, string> = {};
  const descriptionRemapByAgent: Record<string, string> = {};
  const lowCodeModelRemapByAgent: Record<string, string> = {};
  const matchedAgentNamesSet = new Set<string>();
  const unmatchedRows: string[] = [];
  const validationErrors: string[] = [];

  const rawLines = (csvText || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith("#"));

  if (rawLines.length === 0) {
    return {
      ownerRemapByAgent,
      displayNameRemapByAgent,
      descriptionRemapByAgent,
      lowCodeModelRemapByAgent,
      matchedAgentNames: [],
      unmatchedRows: [],
      validationErrors: ["CSV input is empty."],
    };
  }

  const firstRowCols = splitCsvLine(rawLines[0]);
  const normalizedHeaders = firstRowCols.map((c) =>
    c.toLowerCase().replace(/[\s-]+/g, "_"),
  );

  const detectedAgentCol = normalizedHeaders.findIndex((h) =>
    [
      "agent",
      "agent_id",
      "agentid",
      "agent_name",
      "agentname",
      "resource_name",
      "resourcename",
      "name",
      "id",
    ].includes(h),
  );
  const ownerCol = normalizedHeaders.findIndex((h) =>
    [
      "new_owner",
      "newowner",
      "target_owner",
      "targetowner",
      "owner_id",
      "ownerid",
      "owner",
      "owner_email",
      "target_principal",
    ].includes(h),
  );
  const descCol = normalizedHeaders.findIndex((h) =>
    [
      "new_description",
      "newdescription",
      "target_description",
      "description",
      "desc",
    ].includes(h),
  );
  const displayNameCol = normalizedHeaders.findIndex((h) =>
    [
      "new_display_name",
      "newdisplayname",
      "target_display_name",
      "new_name",
    ].includes(h),
  );
  const modelCol = normalizedHeaders.findIndex((h) =>
    ["new_model", "newmodel", "target_model", "model", "llm_model"].includes(h),
  );

  const hasRecognizedHeader =
    detectedAgentCol >= 0 ||
    ownerCol >= 0 ||
    descCol >= 0 ||
    displayNameCol >= 0 ||
    modelCol >= 0;

  // If pure owner CSV or defaultField === 'owner' with only owner columns, delegate to parseAgentOwnerRemapCsv when appropriate
  if (
    defaultField === "owner" &&
    descCol < 0 &&
    displayNameCol < 0 &&
    modelCol < 0
  ) {
    const ownerRes = parseAgentOwnerRemapCsv(csvText, availableAgents);
    return {
      ownerRemapByAgent: ownerRes.matchedMap,
      displayNameRemapByAgent,
      descriptionRemapByAgent,
      lowCodeModelRemapByAgent,
      matchedAgentNames: ownerRes.matchedAgentNames,
      unmatchedRows: ownerRes.unmatchedRows,
      validationErrors: ownerRes.validationErrors,
    };
  }

  const startIdx = hasRecognizedHeader ? 1 : 0;
  const agentKeyIdx = detectedAgentCol >= 0 ? detectedAgentCol : 0;
  const customAgents = availableAgents.filter((a) => !isGoogleManagedAgent(a));

  for (let lineIdx = startIdx; lineIdx < rawLines.length; lineIdx++) {
    const lineNum = lineIdx + 1;
    const cols = splitCsvLine(rawLines[lineIdx]);
    if (cols.length < 2) {
      validationErrors.push(
        `Row ${lineNum}: Expected at least 2 columns, found "${rawLines[lineIdx]}".`,
      );
      continue;
    }

    const rawAgentKey = (cols[agentKeyIdx] || "").trim();
    if (!rawAgentKey) {
      validationErrors.push(`Row ${lineNum}: Missing agent identifier.`);
      continue;
    }

    const keyLower = rawAgentKey.toLowerCase();
    const exactIdMatches = customAgents.filter((a) => {
      const fullNameLower = (a.name || "").toLowerCase();
      const shortIdLower = (a.name?.split("/").pop() || "").toLowerCase();
      return fullNameLower === keyLower || shortIdLower === keyLower;
    });

    let matchedAgents: Agent[] = exactIdMatches;
    if (matchedAgents.length === 0) {
      const displayMatches = customAgents.filter((a) => {
        const displayLower = (a.displayName || "").trim().toLowerCase();
        return Boolean(displayLower && displayLower === keyLower);
      });
      if (displayMatches.length > 1) {
        validationErrors.push(
          `Row ${lineNum}: Ambiguous displayName "${rawAgentKey}" matches ${displayMatches.length} agents; use unique agent_id instead.`,
        );
        continue;
      }
      matchedAgents = displayMatches;
    }

    if (matchedAgents.length === 0) {
      unmatchedRows.push(`Row ${lineNum}: "${rawAgentKey}"`);
      continue;
    }

    const rawOwner =
      ownerCol >= 0
        ? (cols[ownerCol] || "").trim()
        : !hasRecognizedHeader && defaultField === "owner"
          ? (cols[1] || "").trim()
          : "";
    const rawDesc =
      descCol >= 0
        ? (cols[descCol] || "").trim()
        : !hasRecognizedHeader && defaultField === "description"
          ? (cols[1] || "").trim()
          : "";
    const rawDisplay =
      displayNameCol >= 0
        ? (cols[displayNameCol] || "").trim()
        : !hasRecognizedHeader && defaultField === "display_name"
          ? (cols[1] || "").trim()
          : "";
    const rawModel =
      modelCol >= 0
        ? (cols[modelCol] || "").trim()
        : !hasRecognizedHeader && defaultField === "model"
          ? (cols[1] || "").trim()
          : "";

    let formattedOwner: string | undefined;
    if (rawOwner) {
      try {
        formattedOwner = formatTransferTargetPrincipal(rawOwner);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        validationErrors.push(`Row ${lineNum} (${rawAgentKey}): ${msg}`);
        continue;
      }
    }

    for (const agent of matchedAgents) {
      let rowApplied = false;
      if (formattedOwner) {
        ownerRemapByAgent[agent.name] = formattedOwner;
        rowApplied = true;
      }
      if (rawDesc) {
        descriptionRemapByAgent[agent.name] = rawDesc;
        rowApplied = true;
      }
      if (rawDisplay) {
        displayNameRemapByAgent[agent.name] = rawDisplay;
        rowApplied = true;
      }
      if (rawModel) {
        lowCodeModelRemapByAgent[agent.name] = rawModel;
        rowApplied = true;
      }
      if (rowApplied) {
        matchedAgentNamesSet.add(agent.name);
      }
    }
  }

  return {
    ownerRemapByAgent,
    displayNameRemapByAgent,
    descriptionRemapByAgent,
    lowCodeModelRemapByAgent,
    matchedAgentNames: Array.from(matchedAgentNamesSet),
    unmatchedRows,
    validationErrors,
  };
};

/**
 * Resolves a per-agent string override from a map keyed by full `agent.name`, short `agentId`, or `displayName`.
 */
const resolveAgentMapOverride = (
  agent: Agent,
  map?: Record<string, string>,
): string | undefined => {
  if (!map) return undefined;
  const shortId = agent.name?.split("/").pop() || "";
  const displayName = (agent.displayName || "").trim();
  const direct =
    map[agent.name] ??
    (shortId ? map[shortId] : undefined) ??
    (displayName ? map[displayName] : undefined);
  if (direct !== undefined && direct.trim() !== "") {
    return direct.trim();
  }
  const nameLower = (agent.name || "").toLowerCase();
  const shortLower = shortId.toLowerCase();
  const displayLower = displayName.toLowerCase();
  for (const [k, v] of Object.entries(map)) {
    const trimmedVal = (v || "").trim();
    if (!trimmedVal) continue;
    const kLower = k.trim().toLowerCase();
    if (
      kLower === nameLower ||
      (shortLower && kLower === shortLower) ||
      (displayLower && kLower === displayLower)
    ) {
      return trimmedVal;
    }
  }
  return undefined;
};

/**
 * Resolves the target owner override for a given agent from `options.ownerRemapByAgent` or `options.defaultTargetOwner`.
 */
const resolveMappedOwnerForAgent = (
  agent: Agent,
  options: BulkEditSharePublishOptions,
): string | undefined => {
  const fromMap = resolveAgentMapOverride(agent, options.ownerRemapByAgent);
  if (fromMap) return fromMap;
  if (options.defaultTargetOwner && options.defaultTargetOwner.trim()) {
    return options.defaultTargetOwner.trim();
  }
  return undefined;
};

export const bulkEditSharePublishAgents = async (
  agents: Agent[],
  options: BulkEditSharePublishOptions,
  config: Config,
): Promise<BulkEditSharePublishResult> => {
  if (!Array.isArray(agents) || agents.length === 0) {
    throw new Error("At least one agent must be selected for bulk update.");
  }

  const autoClaimOn403 = Boolean(
    options.autoClaimOwnershipOn403 ?? options.claimOwnershipOn403,
  );
  const previousOwnerDisposition =
    options.previousOwnerDisposition || "KEEP_AS_AGENT_USER";

  // Validate shared principals upfront so malformed principals fail fast before mutating resources
  const normalizedPrincipals: string[] = [];
  if (
    options.sharingScope !== "PRIVATE" &&
    Array.isArray(options.sharedPrincipals) &&
    options.sharedPrincipals.length > 0
  ) {
    for (const raw of options.sharedPrincipals) {
      const trimmed = (raw || "").trim();
      if (!trimmed) continue;
      normalizedPrincipals.push(formatSharedIamPrincipal(trimmed));
    }
  }

  // Validate any mapped target owners upfront so invalid owner principals (e.g. group:, domain:) fail fast
  const validatedOwnerByAgentName: Record<string, string> = {};
  for (const agent of agents) {
    if (isGoogleManagedAgent(agent)) continue;
    const rawTargetOwner = resolveMappedOwnerForAgent(agent, options);
    if (rawTargetOwner) {
      validatedOwnerByAgentName[agent.name] =
        formatTransferTargetPrincipal(rawTargetOwner);
    }
  }

  const hasPerAgentDescriptions =
    options.descriptionRemapByAgent &&
    Object.values(options.descriptionRemapByAgent).some((v) =>
      Boolean((v || "").trim()),
    );

  if (
    options.descriptionMode &&
    options.descriptionMode !== "UNCHANGED" &&
    !(options.descriptionText || "").trim() &&
    !hasPerAgentDescriptions
  ) {
    throw new Error(
      "Description text is required when a description update mode (Prefix, Suffix, or Replace) is selected.",
    );
  }

  const result: BulkEditSharePublishResult = {
    total: agents.length,
    updated: 0,
    skipped: 0,
    failed: 0,
    outcomes: [],
  };

  for (let i = 0; i < agents.length; i++) {
    const item = agents[i];
    const displayName =
      item.displayName || item.name?.split("/").pop() || "Agent";
    const completedSteps: string[] = [];
    let ownershipClaimed = false;
    let wasCloned = false;
    let resolvedOutcomeAgentName = item.name;

    try {
      if (isGoogleManagedAgent(item)) {
        // Google built-in agents only support enable/disable lifecycle state changes
        if (
          options.lifecycleAction === "ENABLE" ||
          options.lifecycleAction === "DISABLE"
        ) {
          const agentName = resolveFullAgentResourceName(item.name, config);
          if (
            options.lifecycleAction === "ENABLE" &&
            item.state !== "ENABLED"
          ) {
            await enableAgent(agentName, config);
            completedSteps.push("Enabled agent (:enableAgent)");
          } else if (
            options.lifecycleAction === "DISABLE" &&
            item.state !== "DISABLED"
          ) {
            await disableAgent(agentName, config);
            completedSteps.push("Disabled agent (:disableAgent)");
          }

          const outcome: BulkEditSharePublishAgentOutcome = {
            agentName: item.name,
            displayName,
            status: completedSteps.length > 0 ? "updated" : "skipped",
            actionsApplied: completedSteps,
          };
          if (completedSteps.length > 0) result.updated++;
          else result.skipped++;
          result.outcomes.push(outcome);
          options.onProgress?.(i + 1, agents.length, outcome);
          continue;
        }

        const outcome: BulkEditSharePublishAgentOutcome = {
          agentName: item.name,
          displayName,
          status: "skipped",
          actionsApplied: [],
          warning:
            "Skipped Google-managed built-in agent (protected from metadata/sharing mutations).",
        };
        result.skipped++;
        result.outcomes.push(outcome);
        options.onProgress?.(i + 1, agents.length, outcome);
        continue;
      }

      let currentAgent: Agent = await getAgent(item.name, config).catch(
        () => item,
      );
      resolvedOutcomeAgentName = currentAgent.name;
      let currentAgentName = resolveFullAgentResourceName(
        currentAgent.name,
        config,
      );
      const mappedTargetOwner = validatedOwnerByAgentName[item.name];
      let ownerTransferred = false;
      const actionsApplied = completedSteps;
      const warnings: string[] = [];

      const claimOwnershipIfAllowed = async (): Promise<boolean> => {
        if (
          ownershipClaimed ||
          !autoClaimOn403 ||
          currentAgent.state === "PRIVATE"
        ) {
          return false;
        }
        await transferAgentOwner(
          currentAgentName,
          { toSelf: true, previousOwnerDisposition: "KEEP_AS_AGENT_USER" },
          config,
        );
        ownershipClaimed = true;
        actionsApplied.push("Claimed ownership (:transferAgentOwner)");
        return true;
      };

      // Step 1: Build metadata / settings PATCH payload
      const patchPayload: Partial<Agent> = {};
      const pendingPatchActions: string[] = [];
      let hasPatchChanges = false;

      // 1a-0. Per-agent Display Name override
      const perAgentDisplayName = resolveAgentMapOverride(
        item,
        options.displayNameRemapByAgent,
      );
      if (
        perAgentDisplayName &&
        perAgentDisplayName !== (currentAgent.displayName || "").trim()
      ) {
        patchPayload.displayName = perAgentDisplayName;
        hasPatchChanges = true;
        pendingPatchActions.push(`Updated display name to "${perAgentDisplayName}"`);
      }

      // 1a. Description update (per-agent override takes priority over uniform mode)
      const perAgentDescription = resolveAgentMapOverride(
        item,
        options.descriptionRemapByAgent,
      );
      if (perAgentDescription !== undefined) {
        const existingDesc = (
          currentAgent.description ||
          currentAgent.lowCodeAgentDefinition?.draftDescription ||
          ""
        ).trim();
        if (perAgentDescription !== existingDesc) {
          patchPayload.description = perAgentDescription;
          if (currentAgent.lowCodeAgentDefinition) {
            patchPayload.lowCodeAgentDefinition = {
              ...(patchPayload.lowCodeAgentDefinition ||
                currentAgent.lowCodeAgentDefinition),
              draftDescription: perAgentDescription,
            };
          }
          hasPatchChanges = true;
          pendingPatchActions.push("Updated description (per-agent override)");
        }
      } else if (
        options.descriptionMode &&
        options.descriptionMode !== "UNCHANGED" &&
        options.descriptionText !== undefined
      ) {
        const text = options.descriptionText.trim();
        const existingDesc = (
          currentAgent.description ||
          currentAgent.lowCodeAgentDefinition?.draftDescription ||
          ""
        ).trim();

        let nextDesc = existingDesc;
        if (options.descriptionMode === "REPLACE") {
          nextDesc = text;
        } else if (options.descriptionMode === "PREFIX") {
          nextDesc = existingDesc.startsWith(text)
            ? existingDesc
            : existingDesc
              ? `${text} ${existingDesc}`
              : text;
        } else if (options.descriptionMode === "SUFFIX") {
          nextDesc = existingDesc.endsWith(text)
            ? existingDesc
            : existingDesc
              ? `${existingDesc} ${text}`
              : text;
        }

        if (nextDesc !== existingDesc) {
          patchPayload.description = nextDesc;
          if (currentAgent.lowCodeAgentDefinition) {
            patchPayload.lowCodeAgentDefinition = {
              ...(patchPayload.lowCodeAgentDefinition ||
                currentAgent.lowCodeAgentDefinition),
              draftDescription: nextDesc,
            };
          }
          hasPatchChanges = true;
          pendingPatchActions.push(
            `Updated description (${options.descriptionMode.toLowerCase()})`,
          );
        }
      }

      // 1b. Observability config update
      const obsEnabledOpt = options.observabilityEnabled || "UNCHANGED";
      const sensLoggingOpt = options.sensitiveLoggingEnabled || "UNCHANGED";
      if (obsEnabledOpt !== "UNCHANGED" || sensLoggingOpt !== "UNCHANGED") {
        const currentObs = currentAgent.observabilityConfig || {};
        const nextObsEnabled =
          obsEnabledOpt === "ENABLE"
            ? true
            : obsEnabledOpt === "DISABLE"
              ? false
              : Boolean(currentObs.observabilityEnabled);
        const nextSensEnabled =
          sensLoggingOpt === "ENABLE"
            ? true
            : sensLoggingOpt === "DISABLE"
              ? false
              : Boolean(currentObs.sensitiveLoggingEnabled);

        if (
          nextObsEnabled !== Boolean(currentObs.observabilityEnabled) ||
          nextSensEnabled !== Boolean(currentObs.sensitiveLoggingEnabled)
        ) {
          patchPayload.observabilityConfig = {
            observabilityEnabled: nextObsEnabled,
            sensitiveLoggingEnabled: nextSensEnabled,
          };
          hasPatchChanges = true;
          pendingPatchActions.push(
            `Updated observability (enabled=${nextObsEnabled}, sensitiveLogging=${nextSensEnabled})`,
          );
        }
      }

      // 1c. Low-Code / Workflow LLM Model update (per-agent override takes priority over uniform lowCodeModel)
      const perAgentModel = resolveAgentMapOverride(
        item,
        options.lowCodeModelRemapByAgent,
      );
      const effectiveModelOption =
        perAgentModel !== undefined
          ? perAgentModel === "__AUTO__"
            ? ""
            : perAgentModel
          : options.lowCodeModel !== undefined &&
              options.lowCodeModel !== "__UNCHANGED__" &&
              options.lowCodeModel !== "UNCHANGED"
            ? options.lowCodeModel
            : undefined;

      if (effectiveModelOption !== undefined) {
        const targetModel = effectiveModelOption;
        if (currentAgent.lowCodeAgentDefinition) {
          const baseDef: LowCodeAgentDefinition = JSON.parse(
            JSON.stringify(
              patchPayload.lowCodeAgentDefinition ||
                currentAgent.lowCodeAgentDefinition,
            ),
          );
          if (
            (!baseDef.nodes || baseDef.nodes.length === 0) &&
            Array.isArray(baseDef.deployedNodes) &&
            baseDef.deployedNodes.length > 0
          ) {
            baseDef.nodes = JSON.parse(JSON.stringify(baseDef.deployedNodes));
          }
          if (Array.isArray(baseDef.nodes) && baseDef.nodes.length > 0) {
            let modelChanged = false;
            for (const node of baseDef.nodes) {
              if (node.llmAgentNode) {
                if ((node.llmAgentNode.model || "") !== targetModel) {
                  node.llmAgentNode.model = targetModel;
                  modelChanged = true;
                }
              }
            }
            if (modelChanged) {
              patchPayload.lowCodeAgentDefinition = baseDef;
              hasPatchChanges = true;
              pendingPatchActions.push(
                targetModel
                  ? `Set Low-Code LLM model to ${targetModel}`
                  : "Reset Low-Code LLM model to Auto (Engine Default)",
              );
            }
          }
        } else if (currentAgent.workflowAgentDefinition?.agentFlow?.nodes) {
          const baseWf = JSON.parse(
            JSON.stringify(
              patchPayload.workflowAgentDefinition ||
                currentAgent.workflowAgentDefinition,
            ),
          );
          let modelChanged = false;
          for (const node of baseWf.agentFlow?.nodes || []) {
            if (node.agentNode) {
              if ((node.agentNode.model || "") !== targetModel) {
                node.agentNode.model = targetModel;
                modelChanged = true;
              }
            }
          }
          if (modelChanged) {
            patchPayload.workflowAgentDefinition = baseWf;
            hasPatchChanges = true;
            pendingPatchActions.push(
              targetModel
                ? `Set Workflow LLM model to ${targetModel}`
                : "Reset Workflow LLM model to Auto (Engine Default)",
            );
          }
        }
      }

      if (hasPatchChanges) {
        try {
          currentAgent = await updateAgent(currentAgent, patchPayload, config);
          resolvedOutcomeAgentName = currentAgent.name;
          actionsApplied.push(...pendingPatchActions);
        } catch (patchErr: unknown) {
          if (
            isBulkPermissionError(patchErr) &&
            (await claimOwnershipIfAllowed())
          ) {
            currentAgent = await updateAgent(
              currentAgent,
              patchPayload,
              config,
            );
            resolvedOutcomeAgentName = currentAgent.name;
            actionsApplied.push(...pendingPatchActions);
          } else if (isLegacyAuthorizationsDeprecationError(patchErr)) {
            const migRes = await migrateLegacyAgentAuthorizations(
              currentAgent,
              config,
              {
                patchPayload,
                deleteLegacyAgent: options.deleteOriginalPrivateClone !== false,
              },
            );
            currentAgent = migRes.agent;
            resolvedOutcomeAgentName = currentAgent.name;
            currentAgentName = resolveFullAgentResourceName(
              currentAgent.name,
              config,
            );
            wasCloned = !migRes.inPlace;
            actionsApplied.push(
              "Migrated deprecated agent.authorizations to authorizationConfig",
              ...pendingPatchActions,
            );
          } else {
            throw patchErr;
          }
        }
      }

      // Step 2: Publish / Deploy Drafts (when publishDrafts is enabled or model/instructions were patched on a no-code agent)
      const isNoCodeOrWorkflow = Boolean(
        currentAgent.lowCodeAgentDefinition ||
          currentAgent.workflowAgentDefinition ||
          currentAgent.agentDesignerAgentDefinition ||
          currentAgent.skillAgentDefinition,
      );
      const shouldPublish =
        Boolean(options.publishDrafts) ||
        Boolean(
          patchPayload.lowCodeAgentDefinition ||
            patchPayload.workflowAgentDefinition,
        );

      const desiredScope = options.sharingScope || "UNCHANGED";
      const isCurrentlyPrivate =
        currentAgent.state === "PRIVATE" || !currentAgent.state;

      // Special fast-path: If the agent is PRIVATE and we are sharing it (ALL_USERS or RESTRICTED),
      // attempt in-place share first; if blocked by 403 (Admin acting on another user's private agent),
      // run `adminPublishAndShareForUser` so it clones, deploys, shares, and transfers ownership back to the original creator or mapped owner!
      if (
        isCurrentlyPrivate &&
        (desiredScope === "ALL_USERS" || desiredScope === "RESTRICTED")
      ) {
        let sharedInPlace = false;
        try {
          currentAgent = await shareAgent(currentAgentName, config);
          sharedInPlace = true;
          actionsApplied.push(
            "Published & shared PRIVATE agent in-place (:requestAgentReview -> :enableAgent)",
          );
          if (desiredScope === "ALL_USERS") {
            currentAgent = await updateAgent(
              currentAgent,
              { sharingConfig: { scope: "ALL_USERS" } },
              config,
            );
            actionsApplied.push("Set sharing scope to ALL_USERS");
          }
        } catch (shareErr: unknown) {
          if (isBulkPermissionError(shareErr)) {
            let targetOwner: string | undefined = mappedTargetOwner || undefined;
            if (!targetOwner) {
              const detectedCreator = extractAgentOwnerHint(currentAgent);
              if (detectedCreator) {
                try {
                  targetOwner = formatTransferTargetPrincipal(detectedCreator);
                } catch {
                  // Invalid creator hint; proceed without transferring ownership
                  targetOwner = undefined;
                }
              }
            }
            const adminShareRes = await adminPublishAndShareForUser(
              currentAgent,
              {
                displayName: currentAgent.displayName,
                sharingScope: desiredScope,
                sharedPrincipals: normalizedPrincipals,
                keepAdminAsOwner: !targetOwner,
                targetOwnerPrincipal: targetOwner,
                previousOwnerDisposition,
                deleteOriginalPrivateAgent: Boolean(
                  options.deleteOriginalPrivateClone,
                ),
              },
              config,
            );
            currentAgent = adminShareRes.agent;
            currentAgentName = resolveFullAgentResourceName(
              currentAgent.name,
              config,
            );
            wasCloned = adminShareRes.wasCloned;
            if (adminShareRes.transferredTo) {
              ownerTransferred = true;
            }
            if (adminShareRes.warning) {
              warnings.push(adminShareRes.warning);
            }
            actionsApplied.push(
              `Admin cloned, ${adminShareRes.publishSkippedDueToConsent ? "shared (draft awaiting target owner publish)" : "published & shared"} (${desiredScope})${adminShareRes.transferredTo ? ` -> owner ${adminShareRes.transferredTo}` : ""}`,
            );
            sharedInPlace = false;
          } else {
            throw shareErr;
          }
        }

        if (!sharedInPlace) {
          // adminPublishAndShareForUser already applied sharingScope, normalizedPrincipals, and owner transfer
          if (
            options.lifecycleAction === "DISABLE" &&
            currentAgent.state !== "DISABLED"
          ) {
            currentAgent = await disableAgent(currentAgentName, config);
            actionsApplied.push("Disabled agent (:disableAgent)");
          }
          const outcome: BulkEditSharePublishAgentOutcome = {
            agentName: currentAgent.name,
            displayName,
            status: actionsApplied.length > 0 ? "updated" : "skipped",
            actionsApplied,
            wasCloned,
            ownershipClaimed,
            warning: warnings.length > 0 ? warnings.join("; ") : undefined,
          };
          if (actionsApplied.length > 0) result.updated++;
          else result.skipped++;
          result.outcomes.push(outcome);
          options.onProgress?.(i + 1, agents.length, outcome);
          continue;
        }
      } else {
        // Standard Publish / Deploy step
        if (shouldPublish && isNoCodeOrWorkflow) {
          try {
            if (currentAgent.lowCodeAgentDefinition) {
              await deployLowCodeWithAutoRepair(currentAgent, config);
              actionsApplied.push("Deployed Low-Code draft (:deployLowCode)");
            } else {
              await publishAgent(currentAgentName, config, {
                publishMode: "PUBLISH",
              });
              actionsApplied.push("Published agent revision (:publish)");
            }
          } catch (pubErr: unknown) {
            if (isAgentExecutionConsentError(pubErr)) {
              if (mappedTargetOwner && desiredScope !== "PRIVATE") {
                warnings.push(
                  `Skipped :publish (Agent execution consent not granted on app "${config.appId || "this engine"}" (${config.appLocation || "global"}); continuing ownership transfer to ${mappedTargetOwner} so the new owner can publish & re-enable triggers in the Web App).`,
                );
              } else {
                throw formatAgentExecutionConsentError(pubErr, {
                  appLocation: config.appLocation,
                  appId: config.appId,
                  isTransferring: Boolean(mappedTargetOwner),
                  targetOwnerPrincipal: mappedTargetOwner,
                });
              }
            } else if (
              isBulkPermissionError(pubErr) &&
              (await claimOwnershipIfAllowed())
            ) {
              if (currentAgent.lowCodeAgentDefinition) {
                await deployLowCodeWithAutoRepair(currentAgent, config);
                actionsApplied.push("Deployed Low-Code draft (:deployLowCode)");
              } else {
                await publishAgent(currentAgentName, config, {
                  publishMode: "PUBLISH",
                });
                actionsApplied.push("Published agent revision (:publish)");
              }
            } else if (isCurrentlyPrivate && isBulkPermissionError(pubErr)) {
              // Admin publishing a PRIVATE agent while keeping it PRIVATE (or transferring to mapped owner)
              const adminPrivRes = await adminPublishAndShareForUser(
                currentAgent,
                {
                  displayName: currentAgent.displayName,
                  sharingScope: mappedTargetOwner ? "RESTRICTED" : "PRIVATE",
                  keepAdminAsOwner: !mappedTargetOwner,
                  targetOwnerPrincipal: mappedTargetOwner,
                  previousOwnerDisposition,
                  deleteOriginalPrivateAgent: Boolean(
                    options.deleteOriginalPrivateClone,
                  ),
                },
                config,
              );
              currentAgent = adminPrivRes.agent;
              currentAgentName = resolveFullAgentResourceName(
                currentAgent.name,
                config,
              );
              wasCloned = adminPrivRes.wasCloned;
              if (adminPrivRes.transferredTo) {
                ownerTransferred = true;
              }
              if (adminPrivRes.warning) {
                warnings.push(adminPrivRes.warning);
              }
              actionsApplied.push(
                adminPrivRes.transferredTo
                  ? `Admin cloned, ${adminPrivRes.publishSkippedDueToConsent ? "shared (draft awaiting owner publish)" : "published"} & transferred owner to ${adminPrivRes.transferredTo}`
                  : "Admin cloned & published private draft (kept PRIVATE)",
              );
            } else {
              throw pubErr;
            }
          }
        }

        // Step 3: Sharing Scope transition on already-shared or non-private agents
        if (desiredScope === "PRIVATE") {
          if (currentAgent.state !== "PRIVATE") {
            if (isNoCodeOrWorkflow) {
              currentAgent = await withdrawAgent(currentAgentName, config, {
                autoClaimOwnership: autoClaimOn403,
              });
              actionsApplied.push(
                "Withdrew agent to PRIVATE (:withdrawAgent)",
              );
            } else {
              currentAgent = await updateAgent(
                currentAgent,
                { sharingConfig: { scope: "PRIVATE" } },
                config,
              );
              actionsApplied.push("Set sharing scope to PRIVATE");
            }
          }
        } else if (
          desiredScope === "ALL_USERS" ||
          desiredScope === "RESTRICTED"
        ) {
          const currentScope =
            currentAgent.sharingConfig?.scope === "ALL_USERS"
              ? "ALL_USERS"
              : "RESTRICTED";
          if (currentScope !== desiredScope) {
            try {
              currentAgent = await updateAgent(
                currentAgent,
                { sharingConfig: { scope: desiredScope } },
                config,
              );
              actionsApplied.push(`Set sharing scope to ${desiredScope}`);
            } catch (scopeErr: unknown) {
              if (
                isBulkPermissionError(scopeErr) &&
                (await claimOwnershipIfAllowed())
              ) {
                currentAgent = await updateAgent(
                  currentAgent,
                  { sharingConfig: { scope: desiredScope } },
                  config,
                );
                actionsApplied.push(`Set sharing scope to ${desiredScope}`);
              } else if (isLegacyAuthorizationsDeprecationError(scopeErr)) {
                const migRes = await migrateLegacyAgentAuthorizations(
                  currentAgent,
                  config,
                  {
                    sharingScope: desiredScope,
                    deleteLegacyAgent:
                      options.deleteOriginalPrivateClone !== false,
                  },
                );
                currentAgent = migRes.agent;
                currentAgentName = resolveFullAgentResourceName(
                  currentAgent.name,
                  config,
                );
                wasCloned = !migRes.inPlace;
                actionsApplied.push(
                  `Migrated legacy authorizations & set sharing scope to ${desiredScope}`,
                );
              } else {
                throw scopeErr;
              }
            }
          }
        }
      }

      // Step 4: Apply IAM `roles/discoveryengine.agentUser` bindings if principals were provided
      if (
        normalizedPrincipals.length > 0 &&
        desiredScope !== "PRIVATE" &&
        currentAgent.state !== "PRIVATE"
      ) {
        const currentPolicy: IamPolicy = await getAgentIamPolicy(
          currentAgentName,
          config,
        ).catch(() => ({ bindings: [] }));
        const bindings = [...(currentPolicy.bindings || [])];
        const agentUserRole = "roles/discoveryengine.agentUser";
        const idx = bindings.findIndex((b) => b.role === agentUserRole);
        const mode = options.sharedPrincipalMode || "APPEND";

        if (idx >= 0) {
          const nextMembers =
            mode === "REPLACE"
              ? Array.from(new Set(normalizedPrincipals))
              : Array.from(
                  new Set([
                    ...(bindings[idx].members || []),
                    ...normalizedPrincipals,
                  ]),
                );
          bindings[idx] = {
            ...bindings[idx],
            members: nextMembers,
          };
        } else {
          bindings.push({
            role: agentUserRole,
            members: Array.from(new Set(normalizedPrincipals)),
          });
        }

        await setAgentIamPolicy(
          currentAgentName,
          { ...currentPolicy, bindings },
          config,
        );
        actionsApplied.push(
          `${mode === "REPLACE" ? "Replaced" : "Granted"} roles/discoveryengine.agentUser (${normalizedPrincipals.length} principal${normalizedPrincipals.length === 1 ? "" : "s"})`,
        );
      }

      // Step 5: Lifecycle Action (ENABLE / DISABLE)
      if (options.lifecycleAction === "ENABLE") {
        const refreshed = await getAgent(currentAgentName, config).catch(
          () => currentAgent,
        );
        if (refreshed.state === "DISABLED" || refreshed.state === "SUSPENDED") {
          currentAgent = await enableAgent(currentAgentName, config);
          actionsApplied.push("Enabled agent (:enableAgent)");
        }
      } else if (options.lifecycleAction === "DISABLE") {
        const refreshed = await getAgent(currentAgentName, config).catch(
          () => currentAgent,
        );
        if (refreshed.state === "ENABLED") {
          currentAgent = await disableAgent(currentAgentName, config);
          actionsApplied.push("Disabled agent (:disableAgent)");
        }
      }

      // Step 6: Execute Owner Remapping (`:transferAgentOwner` or Admin Clone-Share-Transfer for PRIVATE agents)
      if (mappedTargetOwner && !ownerTransferred) {
        const currentlyPrivateNow =
          currentAgent.state === "PRIVATE" || !currentAgent.state;
        if (currentlyPrivateNow) {
          // Discovery Engine rejects :transferAgentOwner on PRIVATE agents.
          // Attempt in-place share first, or fall back to adminPublishAndShareForUser if 403.
          try {
            currentAgent = await shareAgent(currentAgentName, config);
            await transferAgentOwner(
              currentAgentName,
              {
                toSelf: false,
                targetPrincipal: mappedTargetOwner,
                previousOwnerDisposition,
              },
              config,
            );
            ownerTransferred = true;
            actionsApplied.push(
              `Shared PRIVATE agent & transferred ownership to ${mappedTargetOwner} (:transferAgentOwner)`,
            );
          } catch (privTransferErr: unknown) {
            if (isBulkPermissionError(privTransferErr)) {
              const adminRes = await adminPublishAndShareForUser(
                currentAgent,
                {
                  displayName: currentAgent.displayName,
                  sharingScope:
                    desiredScope === "ALL_USERS" ? "ALL_USERS" : "RESTRICTED",
                  sharedPrincipals: normalizedPrincipals,
                  keepAdminAsOwner: false,
                  targetOwnerPrincipal: mappedTargetOwner,
                  previousOwnerDisposition,
                  deleteOriginalPrivateAgent: Boolean(
                    options.deleteOriginalPrivateClone,
                  ),
                },
                config,
              );
              currentAgent = adminRes.agent;
              currentAgentName = resolveFullAgentResourceName(
                currentAgent.name,
                config,
              );
              wasCloned = adminRes.wasCloned;
              ownerTransferred = true;
              if (adminRes.warning) {
                warnings.push(adminRes.warning);
              }
              actionsApplied.push(
                `Admin cloned, ${adminRes.publishSkippedDueToConsent ? "shared (draft awaiting target owner publish)" : "published, shared"} & transferred ownership to ${mappedTargetOwner}`,
              );
            } else {
              throw privTransferErr;
            }
          }
        } else {
          await transferAgentOwner(
            currentAgentName,
            {
              toSelf: false,
              targetPrincipal: mappedTargetOwner,
              previousOwnerDisposition,
            },
            config,
          );
          ownerTransferred = true;
          actionsApplied.push(
            `Transferred ownership to ${mappedTargetOwner} (:transferAgentOwner)`,
          );
        }
      }

      const outcome: BulkEditSharePublishAgentOutcome = {
        agentName: currentAgent.name,
        displayName,
        status: actionsApplied.length > 0 ? "updated" : "skipped",
        actionsApplied,
        wasCloned,
        ownershipClaimed,
        warning: warnings.length > 0 ? warnings.join("; ") : undefined,
      };
      if (actionsApplied.length > 0) {
        result.updated++;
      } else {
        result.skipped++;
      }
      result.outcomes.push(outcome);
      options.onProgress?.(i + 1, agents.length, outcome);
    } catch (err: unknown) {
      const effectiveErr =
        isAgentExecutionConsentError(err) &&
        !(err instanceof Error && err.message.includes("_agent_execution_grant_"))
          ? formatAgentExecutionConsentError(err, {
              appLocation: config.appLocation,
              appId: config.appId,
              isTransferring: Boolean(validatedOwnerByAgentName[item.name]),
              targetOwnerPrincipal: validatedOwnerByAgentName[item.name],
            })
          : err;
      const rawMsg =
        effectiveErr instanceof Error
          ? effectiveErr.message
          : String(effectiveErr);
      const cleanMsg = rawMsg.includes("[ORIGINAL ERROR]")
        ? rawMsg
            .split("[ORIGINAL ERROR]")[0]
            .trim()
            .replace(/\(\s*$/, "")
            .trim()
        : rawMsg;

      const outcome: BulkEditSharePublishAgentOutcome = {
        agentName: resolvedOutcomeAgentName,
        displayName,
        status: "failed",
        actionsApplied: [...completedSteps],
        ...(wasCloned ? { wasCloned } : {}),
        ...(ownershipClaimed ? { ownershipClaimed } : {}),
        error: cleanMsg,
      };
      result.failed++;
      result.outcomes.push(outcome);
      options.onProgress?.(i + 1, agents.length, outcome);
    }
  }

  return result;
};

