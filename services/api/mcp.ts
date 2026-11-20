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

import { getGapiClient } from "../gapiService";
import {
  isGoogleApiEndpoint,
  mayReceiveGoogleCredentials,
} from "../urlSecurity";
import { checkServiceEnabled } from "./project";

export const MCP_PROTOCOL_VERSION = "2025-11-25";

const tryParseJsonObjects = (
  raw: string,
  parseErrors: string[],
): Record<string, unknown>[] => {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.filter(
        (item): item is Record<string, unknown> =>
          typeof item === "object" && item !== null && !Array.isArray(item),
      );
    }
    if (typeof parsed === "object" && parsed !== null) {
      return [parsed as Record<string, unknown>];
    }
    return [];
  } catch (err: unknown) {
    parseErrors.push(err instanceof Error ? err.message : String(err));
    return [];
  }
};

/**
 * Reads a JSON-RPC response body from an MCP endpoint, tolerating both of the
 * framings the MCP "streamable HTTP" transport permits for a POST response:
 * plain `application/json` and multi-event `text/event-stream` (SSE).
 *
 * For SSE streams, events are split on blank-line frame boundaries, multi-line
 * `data:` fields within an event are joined with `\n`, and the JSON-RPC
 * response matching `expectedId` (or carrying `result` / `error`) is selected
 * so interleaved or trailing server notifications (`notifications/progress`,
 * `notifications/message`) never mask the actual JSON-RPC response.
 */
export const readMcpBody = async (
  res: Response,
  expectedId?: string | number,
): Promise<Record<string, unknown>> => {
  const text = await res.text();
  const contentType = res.headers?.get?.("content-type") ?? "";
  const isEventStream =
    contentType.includes("text/event-stream") ||
    /^\s*(?:event|data):/m.test(text);

  if (!isEventStream) {
    return JSON.parse(text) as Record<string, unknown>;
  }

  const normalized = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const eventBlocks = normalized.split(/\n\n+/);
  const parsedObjects: Record<string, unknown>[] = [];
  const parseErrors: string[] = [];

  for (const block of eventBlocks) {
    const dataLines = block
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice("data:".length).replace(/^ /, ""));

    if (dataLines.length === 0) continue;

    const joined = dataLines.join("\n").trim();
    if (!joined || joined === "[DONE]") continue;

    const blockErrors: string[] = [];
    const joinedParsed = tryParseJsonObjects(joined, blockErrors);
    if (joinedParsed.length > 0) {
      parsedObjects.push(...joinedParsed);
      continue;
    }

    // Fallback: some non-compliant servers emit multiple separate JSON objects
    // on consecutive `data:` lines without an empty separator line between them.
    let parsedAnyLine = false;
    for (const line of dataLines) {
      const trimmedLine = line.trim();
      if (!trimmedLine || trimmedLine === "[DONE]") continue;
      const lineParsed = tryParseJsonObjects(trimmedLine, parseErrors);
      if (lineParsed.length > 0) {
        parsedObjects.push(...lineParsed);
        parsedAnyLine = true;
      }
    }
    if (!parsedAnyLine && blockErrors.length > 0) {
      parseErrors.push(...blockErrors);
    }
  }

  if (parsedObjects.length === 0) {
    const detail =
      parseErrors.length > 0 ? ` Parse error(s): ${parseErrors[0]}` : "";
    throw new Error(
      `MCP endpoint returned an event stream with no valid JSON-RPC payload.${detail}`,
    );
  }

  const hasResultOrError = (obj: Record<string, unknown>): boolean =>
    Object.prototype.hasOwnProperty.call(obj, "result") ||
    Object.prototype.hasOwnProperty.call(obj, "error");

  if (expectedId !== undefined) {
    const exactResponse = parsedObjects.find(
      (obj) => obj.id === expectedId && hasResultOrError(obj),
    );
    if (exactResponse) return exactResponse;

    const idMatch = parsedObjects.find((obj) => obj.id === expectedId);
    if (idMatch) return idMatch;
  }

  for (let i = parsedObjects.length - 1; i >= 0; i--) {
    if (hasResultOrError(parsedObjects[i])) {
      return parsedObjects[i];
    }
  }

  return parsedObjects[parsedObjects.length - 1];
};

/**
 * Executes a JSON-RPC POST against a custom/BYOMCP `https://` endpoint with a
 * three-tier CORS resilience strategy:
 *
 *   1. Direct browser `fetch()` with standard `application/json` +
 *      `Accept: application/json, text/event-stream` (and `Authorization` on
 *      trusted Google hosts). Note: `X-Goog-User-Project` is intentionally NOT
 *      sent to `*.run.app` or `*.cloudfunctions.net` because custom Cloud Run
 *      MCP servers do not use Google API quota projects and never whitelist
 *      `X-Goog-User-Project` in `Access-Control-Allow-Headers`, which otherwise
 *      guarantees a CORS preflight failure.
 *   2. If the browser rejects (1) with a CORS/network `TypeError` (e.g., the
 *      server answers `POST` with `Access-Control-Allow-Origin: *` but fails
 *      the `OPTIONS` preflight triggered by `Content-Type: application/json`
 *      or `Authorization`), retry with a CORS-safelisted "simple" request
 *      (`Content-Type: text/plain;charset=UTF-8`, no custom headers).
 *   3. If the browser still rejects (2) with a CORS `TypeError` (because the
 *      target MCP server emits no `Access-Control-Allow-Origin` header at all,
 *      which is the default for FastMCP / Python MCP SDK servers), route the
 *      request through the same-origin `/api/mcp-proxy` server middleware.
 */
const fetchCustomMcpWithCorsFallback = async (
  mcpEndpointUrl: string,
  payload: Record<string, unknown>,
  headers: Record<string, string>,
): Promise<Response> => {
  const bodyStr = JSON.stringify(payload);
  let initialCorsError: unknown;

  try {
    return await fetch(mcpEndpointUrl, {
      method: "POST",
      headers,
      body: bodyStr,
    });
  } catch (err: unknown) {
    if (!(err instanceof TypeError)) {
      throw err;
    }
    initialCorsError = err;
  }

  // Tier 2: Retry with a CORS-safelisted simple request (no OPTIONS preflight)
  // if the initial request included non-safelisted headers (application/json or Authorization).
  try {
    return await fetch(mcpEndpointUrl, {
      method: "POST",
      headers: {
        "Content-Type": "text/plain;charset=UTF-8",
        Accept: "application/json, text/event-stream",
      },
      body: bodyStr,
    });
  } catch (simpleErr: unknown) {
    if (!(simpleErr instanceof TypeError)) {
      throw simpleErr;
    }
  }

  // Tier 3: Fall back to same-origin server proxy (`/api/mcp-proxy`), which
  // executes the request from Node.js outside browser CORS restrictions and
  // handles MCP Streamable HTTP `Mcp-Session-Id` negotiation if required.
  // Note: Static Nginx `try_files` returns HTTP 405 (or 404) HTML when the Node
  // `/api/mcp-proxy` middleware is absent — treat both 404 and 405 as proxy-absent
  // and throw an actionable CORS error instead of returning an Nginx 405 HTML page.
  try {
    const proxyRes = await fetch("/api/mcp-proxy", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        targetUrl: mcpEndpointUrl,
        payload,
        headers,
      }),
    });
    if (
      proxyRes &&
      typeof proxyRes.ok === "boolean" &&
      proxyRes.status !== 404 &&
      proxyRes.status !== 405
    ) {
      return proxyRes;
    }
  } catch (proxyErr: unknown) {
    console.warn(
      `[MCP] Same-origin /api/mcp-proxy fallback unavailable for ${mcpEndpointUrl}:`,
      proxyErr,
    );
  }

  const rawReason =
    initialCorsError instanceof Error
      ? initialCorsError.message
      : String(initialCorsError ?? "Failed to fetch");
  throw new TypeError(
    `CORS preflight/response blocked for MCP endpoint "${mcpEndpointUrl}" (${rawReason}). ` +
      `Configure Access-Control-Allow-Origin on your MCP server or run Gemini Enterprise Manager with the Node /api/mcp-proxy server enabled.`,
  );
};

export interface McpRequestOptions {
  /**
   * Optional explicit Bearer token supplied by the administrator when live-probing
   * a custom HTTPS MCP server (never populated from the user's Google OAuth session).
   */
  bearerToken?: string;
}

export type ListMcpToolsOptions = McpRequestOptions;
export type CallMcpToolOptions = McpRequestOptions;

export const listMcpTools = async (
  projectId: string,
  mcpEndpointUrl: string,
  options?: ListMcpToolsOptions,
): Promise<Record<string, unknown>[]> => {
  try {
    const payload = {
      jsonrpc: "2.0",
      id: 0,
      method: "tools/list",
    };

    let response: Record<string, unknown>;
    if (isGoogleApiEndpoint(mcpEndpointUrl)) {
      // First-party Google MCP endpoint (e.g. https://bigquery.googleapis.com/mcp).
      //
      // This deliberately does NOT use gapiRequest, and deliberately sends a
      // "simple" CORS request. Both choices are load-bearing:
      //
      //   1. gapi.client rewrites the URL to
      //      `content-<service>.googleapis.com/mcp?alt=json`. That host does
      //      not serve /mcp and returns a 404 HTML error page.
      //
      //   2. These endpoints DO return `access-control-allow-origin` on the
      //      actual POST, but they return 404 with NO CORS headers for the
      //      OPTIONS preflight. So the request must not trigger a preflight.
      //      `Authorization`, `X-Goog-User-Project`, and
      //      `Content-Type: application/json` each force one.
      //      `text/plain;charset=UTF-8` is CORS-safelisted, so none is sent.
      //
      // Sending no credentials is correct here as well as necessary:
      // `tools/list` is a public schema/discovery call that returns the same
      // tool definitions for every caller. Tool *invocation* is not performed
      // by this function. If Google ever requires auth for tools/list, this
      // will surface as a 401 rather than failing silently.
      const res = await fetch(mcpEndpointUrl, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=UTF-8" },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        throw new Error(
          `MCP endpoint ${mcpEndpointUrl} returned HTTP ${res.status}: ` +
            `${await res.text()}`,
        );
      }
      response = await readMcpBody(res, payload.id);
    } else {
      // SECURITY (CWE-522/CWE-319): everything that is not a recognised Google
      // API endpoint is treated as untrusted and must never reach gapiRequest,
      // which would attach the GCP OAuth bearer token unconditionally.
      //
      // This check is deliberately a *reject* rather than a fall-through. The
      // previous form gated on `startsWith("https://")`, so `http://evil/mcp`
      // and the protocol-relative `//evil/mcp` both bypassed it and had the
      // token attached in cleartext.
      if (!mcpEndpointUrl.startsWith("https://")) {
        throw new Error(
          `MCP endpoint must use https:// -- refusing to send credentials ` +
            `to "${mcpEndpointUrl}".`,
        );
      }

      // Custom endpoint, use fetch to avoid gapi CORS/handling issues.
      //
      // SECURITY: do not leak the GCP OAuth bearer token to external or
      // multi-tenant endpoints (including customer *.run.app / *.cloudfunctions.net).
      const isTrustedGoogleHost = mayReceiveGoogleCredentials(mcpEndpointUrl);

      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        "MCP-Protocol-Version": MCP_PROTOCOL_VERSION,
      };

      const explicitBearer = options?.bearerToken?.trim();
      if (explicitBearer) {
        headers["Authorization"] = `Bearer ${explicitBearer}`;
      } else if (isTrustedGoogleHost) {
        const client = await getGapiClient();
        const token = client.getToken()?.access_token;
        if (token) {
          headers["Authorization"] = `Bearer ${token}`;
        }
      }

      const res = await fetchCustomMcpWithCorsFallback(
        mcpEndpointUrl,
        payload,
        headers,
      );

      if (!res.ok) {
        throw new Error(`HTTP Error ${res.status}: ${await res.text()}`);
      }
      response = await readMcpBody(res, payload.id);
    }

    if (response?.error && typeof response.error === "object") {
      const errObj = response.error as { message?: string; code?: number };
      throw new Error(
        `MCP endpoint ${mcpEndpointUrl} returned JSON-RPC error${
          errObj.code !== undefined ? ` (${errObj.code})` : ""
        }: ${errObj.message || JSON.stringify(response.error)}`,
      );
    }
    if (typeof response?.error === "string" && response.error.trim()) {
      throw new Error(
        `MCP endpoint ${mcpEndpointUrl} returned JSON-RPC error: ${response.error}`,
      );
    }

    const tools = (response?.result as Record<string, unknown> | undefined)?.tools || response?.tools;
    if (Array.isArray(tools)) {
      return tools as Record<string, unknown>[];
    }

    console.warn(
      `[listMcpTools] ${mcpEndpointUrl} returned no tools array in response.`,
    );
    return [];
  } catch (e: unknown) {
    console.error(
      `[listMcpTools] FAILED to fetch tools from ${mcpEndpointUrl}. Project: ${projectId}. Error Details:`,
      e,
    );
    throw e;
  }
};

export const callMcpTool = async (
  projectId: string,
  mcpEndpointUrl: string,
  toolName: string,
  toolArgs: Record<string, unknown> = {},
  options?: CallMcpToolOptions,
): Promise<Record<string, unknown>> => {
  if (!mcpEndpointUrl.startsWith("https://")) {
    throw new Error(
      `MCP endpoint must use https:// -- refusing to call "${mcpEndpointUrl}".`,
    );
  }

  const payload = {
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: {
      name: toolName,
      arguments: toolArgs,
    },
  };

  let res: Response;
  if (isGoogleApiEndpoint(mcpEndpointUrl)) {
    res = await fetch(mcpEndpointUrl, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=UTF-8" },
      body: JSON.stringify(payload),
    });
  } else {
    const isTrustedGoogleHost = mayReceiveGoogleCredentials(mcpEndpointUrl);
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": MCP_PROTOCOL_VERSION,
    };

    const explicitBearer = options?.bearerToken?.trim();
    if (explicitBearer) {
      headers["Authorization"] = `Bearer ${explicitBearer}`;
    } else if (isTrustedGoogleHost) {
      const client = await getGapiClient();
      const token = client.getToken()?.access_token;
      if (token) {
        headers["Authorization"] = `Bearer ${token}`;
      }
    }

    res = await fetchCustomMcpWithCorsFallback(
      mcpEndpointUrl,
      payload,
      headers,
    );
  }

  if (!res.ok) {
    throw new Error(
      `MCP endpoint ${mcpEndpointUrl} returned HTTP ${res.status}: ${await res.text()}`,
    );
  }

  const rpcResponse = await readMcpBody(res, payload.id);
  if (rpcResponse.error && typeof rpcResponse.error === "object") {
    const errObj = rpcResponse.error as { message?: string; code?: number };
    throw new Error(
      `MCP tool "${toolName}" returned JSON-RPC error${errObj.code !== undefined ? ` (${errObj.code})` : ""}: ${errObj.message || JSON.stringify(rpcResponse.error)}`,
    );
  }

  const result = rpcResponse.result;
  if (result && typeof result === "object" && !Array.isArray(result)) {
    return result as Record<string, unknown>;
  }
  return rpcResponse;
};

export const checkMcpCompliance = async (
  projectId: string,
  serviceName: string,
): Promise<boolean> => {
  try {
    return await checkServiceEnabled(projectId, serviceName);
  } catch (e) {
    console.warn(`Failed to check MCP compliance for ${serviceName}:`, e);
    return false;
  }
};
