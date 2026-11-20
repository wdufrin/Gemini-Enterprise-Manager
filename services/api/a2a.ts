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

import { Agent, Config } from "../../types";
import {
  mayReceiveGoogleCredentials,
  buildValidatedUrl,
  getSecureHostname,
} from "../urlSecurity";
import { createAgent } from "./discoveryEngine";

export interface A2aSupportedInterface {
  url?: string;
  protocolBinding?: string;
  protocolVersion?: string;
}

export interface A2aAgentCard extends Record<string, unknown> {
  name?: string;
  description?: string;
  url?: string;
  supportedInterfaces?: A2aSupportedInterface[];
  protocolVersion?: string;
}

/**
 * Extracts the primary A2A endpoint URL from an Agent Card following the A2A v1.0.1 spec:
 * prefers `supportedInterfaces[0].url` and falls back to the legacy top-level `url` field.
 */
export const extractA2aEndpointUrl = (
  card: A2aAgentCard | Record<string, unknown> | null | undefined,
): string | null => {
  if (!card || typeof card !== "object") return null;

  const interfaces = (card as A2aAgentCard).supportedInterfaces;
  if (Array.isArray(interfaces)) {
    for (const iface of interfaces) {
      if (iface && typeof iface.url === "string" && iface.url.trim()) {
        return iface.url.trim();
      }
    }
  }

  const legacyUrl = (card as A2aAgentCard).url;
  if (typeof legacyUrl === "string" && legacyUrl.trim()) {
    return legacyUrl.trim();
  }

  return null;
};

export const registerA2aAgent = async (
  config: Config,
  agentId: string,
  payload: Partial<Agent> | Record<string, unknown>,
) => {
  return createAgent(payload as Agent, config, agentId);
};

/**
 * Fetches an A2A Agent Card from `/.well-known/agent-card.json` (A2A v1.0.1),
 * falling back to `/.well-known/agent.json` on 404. Only sends Google OAuth
 * credentials to validated `*.googleapis.com` endpoints.
 */
export const fetchA2aAgentCard = async (
  serviceUrl: string,
  accessToken: string,
): Promise<A2aAgentCard> => {
  const canonicalUrl = buildValidatedUrl(
    serviceUrl,
    "/.well-known/agent-card.json",
  );
  const legacyUrl = buildValidatedUrl(serviceUrl, "/.well-known/agent.json");
  if (!canonicalUrl || !legacyUrl) {
    throw new Error(
      `A2A Discovery Error: invalid or non-HTTPS URL: ${serviceUrl}`,
    );
  }
  // SECURITY: only attach the Google bearer token to Google-hosted origins.
  // Other hosts are still reachable -- self-hosted A2A agents are a legitimate
  // case -- they simply do not receive the user's cloud-platform credentials.
  const sendCredentials = mayReceiveGoogleCredentials(canonicalUrl);
  const headers: Record<string, string> = {};
  if (sendCredentials) {
    headers["Authorization"] = `Bearer ${accessToken}`;
  }

  // Probe canonical A2A v1.0.1 path first, falling back to legacy agent.json on 404.
  let response = await fetch(canonicalUrl, { method: "GET", headers });
  if (response.status === 404) {
    response = await fetch(legacyUrl, { method: "GET", headers });
  }

  if (!response.ok) {
    if (!sendCredentials && (response.status === 401 || response.status === 403)) {
      throw new Error(
        `A2A Discovery Error: ${response.status}. Google OAuth credentials are only sent automatically to ` +
          `first-party *.googleapis.com endpoints (CWE-522 protection), so this endpoint must accept ` +
          `unauthenticated discovery or be proxied through a trusted Google API endpoint.`,
      );
    }
    throw new Error(
      `A2A Discovery Error: ${response.status} - ${await response.text()}`,
    );
  }

  const card = (await response.json()) as A2aAgentCard;
  const primaryEndpoint = extractA2aEndpointUrl(card);
  if (primaryEndpoint && !card.url) {
    return { ...card, url: primaryEndpoint };
  }
  return card;
};

/**
 * Invokes an A2A agent via JSON-RPC 2.0 `message/send`, resolving the target URL
 * from the Agent Card's `supportedInterfaces` before falling back to `serviceUrl`.
 */
export const invokeA2aAgent = async (
  serviceUrl: string,
  prompt: string,
  accessToken: string,
  agentCard?: A2aAgentCard | Record<string, unknown>,
) => {
  let targetUrl: string | null = null;
  const cardEndpoint = extractA2aEndpointUrl(agentCard);
  if (cardEndpoint) {
    targetUrl = getSecureHostname(cardEndpoint) !== null ? cardEndpoint : null;
  } else if (getSecureHostname(serviceUrl) !== null) {
    const parsed = new URL(serviceUrl);
    targetUrl =
      parsed.pathname && parsed.pathname !== "/"
        ? serviceUrl
        : buildValidatedUrl(serviceUrl, "/invoke");
  }

  if (!targetUrl) {
    throw new Error(
      `A2A Invocation Error: invalid or non-HTTPS URL: ${cardEndpoint || serviceUrl}`,
    );
  }
  // SECURITY: see fetchA2aAgentCard. Same trust boundary, same reasoning.
  const sendCredentials = mayReceiveGoogleCredentials(targetUrl);

  // SECURITY: the access token is deliberately NOT included in `params`.
  // Standard A2A v1.0.1 JSON-RPC 2.0 `message/send` payload.
  const body = {
    jsonrpc: "2.0",
    method: "message/send",
    params: {
      message: {
        role: "user",
        parts: [{ kind: "text", text: prompt }],
      },
    },
    id: "1",
  };

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (sendCredentials) {
    headers["Authorization"] = `Bearer ${accessToken}`;
  }

  const response = await fetch(targetUrl, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    if (!sendCredentials && (response.status === 401 || response.status === 403)) {
      throw new Error(
        `A2A Invocation Error: ${response.status}. Google OAuth credentials are only sent automatically to ` +
          `first-party *.googleapis.com endpoints (CWE-522 protection).`,
      );
    }
    throw new Error(
      `A2A Invocation Error: ${response.status} - ${await response.text()}`,
    );
  }
  return response.json();
};
