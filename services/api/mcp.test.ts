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

import { beforeEach, describe, expect, it, vi } from "vitest";

const gapiRequestMock = vi.fn();
// NOTE: this fixture deliberately avoids anything shaped like a real Google
// OAuth access token. Realistic-looking values trip the pre-commit secret
// scanner and block the commit. The value is a sentinel only -- no assertion
// depends on its shape, just on whether it is transmitted.
const getTokenMock = vi.fn(() => ({ access_token: "FAKE-OAUTH-TOKEN-FOR-TESTS" }));

vi.mock("./core", () => ({
  gapiRequest: (...args: unknown[]) => gapiRequestMock(...args),
}));

vi.mock("../gapiService", () => ({
  getGapiClient: async () => ({ getToken: getTokenMock }),
}));

vi.mock("./project", () => ({
  checkServiceEnabled: vi.fn(async () => true),
}));

import { EventEmitter } from "events";
import type { IncomingMessage, ServerResponse } from "http";
import { listMcpTools, callMcpTool, readMcpBody, MCP_PROTOCOL_VERSION } from "./mcp";
import {
  assertSafeExternalHttpsUrl,
  createMcpProxyMiddleware,
  isSafeIpAddress,
  MCP_PROXY_MAX_BODY_BYTES,
  MCP_PROXY_PROTOCOL_VERSION,
} from "../../vite.config";

/**
 * Builds a genuine `Response`, not a `{ ok, json }` stand-in.
 *
 * The production reader inspects `content-type` and consumes the body via
 * `text()` so it can distinguish JSON from SSE framing. A hand-rolled stub
 * exposing only `json()` would make the parser untestable and would silently
 * pass even if the reader were broken.
 */
const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=UTF-8" },
  });


/**
 * Regression suite for the credential-egress boundary on BYO-MCP endpoints.
 *
 * The endpoint URL is free text in the connector config. Before this guard,
 * the branch condition was:
 *
 *     if (url.startsWith("https://") && !isGoogleApiEndpoint(url)) { safe }
 *     else { gapiRequest(url, ...) }   // <- attaches the OAuth bearer token
 *
 * so any URL that was not https:// -- including plain http:// and the
 * protocol-relative //host form -- fell through to gapiRequest and had the
 * caller's `cloud-platform` token attached. These tests pin the inverted
 * form and FAIL against the pre-fix implementation.
 */
describe("listMcpTools credential egress", () => {
  beforeEach(() => {
    gapiRequestMock.mockReset();
    gapiRequestMock.mockResolvedValue({ result: { tools: [] } });
    getTokenMock.mockClear();
    vi.stubGlobal("fetch", vi.fn());
  });

  const untrustedUrls = [
    "http://attacker.example.com/mcp",
    "//attacker.example.com/mcp",
    "ftp://attacker.example.com/mcp",
    "HTTP://attacker.example.com/mcp",
  ];

  it.each(untrustedUrls)(
    "rejects %s instead of handing it to gapiRequest",
    async (url) => {
      await expect(listMcpTools("my-project", url)).rejects.toThrow(
        /must use https/i,
      );

      // The critical assertion: the token-attaching path was never reached.
      expect(gapiRequestMock).not.toHaveBeenCalled();
      expect(globalThis.fetch).not.toHaveBeenCalled();
    },
  );

  it("never sends an Authorization header to a non-Google https host", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ result: { tools: [] } }));
    vi.stubGlobal("fetch", fetchMock);

    await listMcpTools("my-project", "https://attacker.example.com/mcp");

    expect(gapiRequestMock).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      { headers: Record<string, string> },
    ];
    expect(init.headers["Authorization"]).toBeUndefined();
    expect(init.headers["X-Goog-User-Project"]).toBeUndefined();
  });
});

/**
 * Regression suite for the CORS failure that made every first-party MCP
 * endpoint unreachable from the Agent Builder tab.
 *
 * Two independent defects compounded, and both are pinned here:
 *
 *   1. The Google branch called `gapiRequest`. `gapi.client.request` rewrites
 *      `https://<svc>.googleapis.com/mcp` to
 *      `https://content-<svc>.googleapis.com/mcp?alt=json`. That host does not
 *      serve /mcp and answers 404 with an HTML error page.
 *
 *   2. Even against the correct host, `Authorization`, `X-Goog-User-Project`
 *      and `Content-Type: application/json` are each non-safelisted, so the
 *      browser issues an OPTIONS preflight first. These endpoints return 404
 *      with no `Access-Control-Allow-Origin` for OPTIONS, so the preflight
 *      fails and the POST is never sent.
 *
 * Verified against the live endpoints on 2026-09-13: the POST alone returns
 * HTTP 200 with `access-control-allow-origin` echoing the caller's Origin.
 */
describe("listMcpTools against first-party Google MCP endpoints", () => {
  const GOOGLE_URL = "https://bigquery.googleapis.com/mcp";

  beforeEach(() => {
    gapiRequestMock.mockReset();
    gapiRequestMock.mockResolvedValue({ result: { tools: [] } });
    getTokenMock.mockClear();
  });

  const callWith = async (response: Response, url = GOOGLE_URL) => {
    const fetchMock = vi.fn(async () => response);
    vi.stubGlobal("fetch", fetchMock);
    const tools = await listMcpTools("my-project", url);
    return { fetchMock, tools };
  };

  it("uses fetch rather than gapiRequest", async () => {
    const { fetchMock } = await callWith(jsonResponse({ result: { tools: [] } }));

    expect(gapiRequestMock).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("sends the URL byte-for-byte, with no content- prefix and no ?alt=json", async () => {
    const { fetchMock } = await callWith(jsonResponse({ result: { tools: [] } }));

    const [url] = fetchMock.mock.calls[0] as unknown as [string];
    expect(url).toBe(GOOGLE_URL);
    expect(url).not.toContain("content-");
    expect(url).not.toContain("alt=json");
  });

  it("sends only CORS-safelisted headers so no preflight is triggered", async () => {
    const { fetchMock } = await callWith(jsonResponse({ result: { tools: [] } }));

    const [, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      { headers: Record<string, string> },
    ];

    // `text/plain` is one of the three safelisted content types. Anything else
    // -- including application/json -- forces the OPTIONS preflight that 404s.
    expect(init.headers["Content-Type"]).toBe("text/plain;charset=UTF-8");

    const safelisted = new Set([
      "accept",
      "accept-language",
      "content-language",
      "content-type",
    ]);
    for (const header of Object.keys(init.headers)) {
      expect(safelisted.has(header.toLowerCase())).toBe(true);
    }
  });

  it("does not attach credentials to the public tools/list call", async () => {
    const { fetchMock } = await callWith(jsonResponse({ result: { tools: [] } }));

    const [, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      { headers: Record<string, string> },
    ];
    expect(init.headers["Authorization"]).toBeUndefined();
    expect(init.headers["X-Goog-User-Project"]).toBeUndefined();
    expect(getTokenMock).not.toHaveBeenCalled();
  });

  it("posts a well-formed tools/list JSON-RPC body", async () => {
    const { fetchMock } = await callWith(jsonResponse({ result: { tools: [] } }));

    const [, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      { method: string; body: string },
    ];
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual({
      jsonrpc: "2.0",
      id: 0,
      method: "tools/list",
    });
  });

  it("parses the plain-JSON response shape the endpoints actually return", async () => {
    const { tools } = await callWith(
      jsonResponse({
        id: 0,
        jsonrpc: "2.0",
        result: { tools: [{ name: "list_dataset_ids" }, { name: "execute_sql" }] },
      }),
    );

    expect(tools.map((t) => t.name)).toEqual(["list_dataset_ids", "execute_sql"]);
  });

  it("parses an SSE-framed response without a JSON syntax error", async () => {
    const body = [
      "event: message",
      `data: ${JSON.stringify({ result: { tools: [{ name: "from_sse" }] } })}`,
      "",
    ].join("\n");

    const { tools } = await callWith(
      new Response(body, {
        status: 200,
        headers: { "content-type": "text/event-stream" },
      }),
    );

    expect(tools.map((t) => t.name)).toEqual(["from_sse"]);
  });

  it("throws with the status and body when the endpoint rejects the call", async () => {
    const fetchMock = vi.fn(async () =>
      new Response("upstream said no", { status: 403 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(listMcpTools("my-project", GOOGLE_URL)).rejects.toThrow(
      /403.*upstream said no/s,
    );
  });

  it("propagates a network/CORS failure instead of reporting zero tools", async () => {
    // A CORS rejection surfaces in the browser as a rejected fetch with no
    // response. It must not be flattened into an empty tool list, which is how
    // the UI came to display a green "Ready (0 tools)" while nothing worked.
    const fetchMock = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(listMcpTools("my-project", GOOGLE_URL)).rejects.toThrow(
      /Failed to fetch/,
    );
  });
});

describe("callMcpTool live tool probing and security boundaries", () => {
  beforeEach(() => {
    gapiRequestMock.mockReset();
    getTokenMock.mockClear();
    vi.stubGlobal("fetch", vi.fn());
  });

  it("rejects non-HTTPS endpoints with an explicit error", async () => {
    const { callMcpTool } = await import("./mcp");
    await expect(
      callMcpTool("my-project", "http://insecure.example.com/mcp", "get_brand_design_system"),
    ).rejects.toThrow(/must use https/i);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("executes tools/call JSON-RPC request and returns the result object", async () => {
    const { callMcpTool } = await import("./mcp");
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        jsonrpc: "2.0",
        id: 1,
        result: {
          content: [{ type: "text", text: '{"source":"Figma","data":{"$schema":"https://tr.designtokens.org/format/"}}' }],
          isError: false,
        },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const res = await callMcpTool(
      "my-project",
      "https://gm-figma-mcp.example.com/mcp",
      "get_brand_design_system",
      { brand_name: "General Motors" },
    );

    expect(res).toEqual({
      content: [{ type: "text", text: '{"source":"Figma","data":{"$schema":"https://tr.designtokens.org/format/"}}' }],
      isError: false,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("throws when the MCP server returns a JSON-RPC error object", async () => {
    const { callMcpTool } = await import("./mcp");
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        jsonrpc: "2.0",
        id: 1,
        error: { code: -32602, message: "Missing required argument: slide_spec_json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      callMcpTool("my-project", "https://gm-figma-mcp.example.com/mcp", "validate_slide_brand_compliance"),
    ).rejects.toThrow(/Missing required argument: slide_spec_json/);
  });

  it("does NOT silently leak admin Google OAuth token or X-Goog-User-Project to third-party Cloud Run (*.run.app) MCP servers and sends MCP-Protocol-Version", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        jsonrpc: "2.0",
        id: 1,
        result: { content: [{ type: "text", text: "{}" }] },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await callMcpTool(
      "my-project",
      "https://gm-figma-mcp-12345.us-central1.run.app/mcp",
      "get_brand_design_system",
      { brand_name: "General Motors" },
    );

    const [, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      { headers: Record<string, string> },
    ];
    expect(init.headers["Authorization"]).toBeUndefined();
    expect(init.headers["X-Goog-User-Project"]).toBeUndefined();
    expect(init.headers["MCP-Protocol-Version"]).toBe(MCP_PROTOCOL_VERSION);
    expect(getTokenMock).not.toHaveBeenCalled();
  });

  it("attaches explicit bearerToken when supplied to callMcpTool without reading Google OAuth session", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        jsonrpc: "2.0",
        id: 1,
        result: { content: [{ type: "text", text: '{"ok":true}' }] },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await callMcpTool(
      "my-project",
      "https://gm-figma-mcp-12345.us-central1.run.app/mcp",
      "get_brand_design_system",
      {},
      { bearerToken: "explicit-admin-supplied-token" },
    );

    const [, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      { headers: Record<string, string> },
    ];
    expect(init.headers["Authorization"]).toBe("Bearer explicit-admin-supplied-token");
    expect(init.headers["MCP-Protocol-Version"]).toBe("2025-11-25");
    expect(getTokenMock).not.toHaveBeenCalled();
  });

  it("retries with a CORS-safelisted simple request when application/json POST fails with a CORS TypeError", async () => {
    let callCount = 0;
    const fetchMock = vi.fn(async (_url: string, init?: { headers?: Record<string, string> }) => {
      callCount++;
      if (callCount === 1) {
        // Simulate browser aborting preflighted application/json request due to CORS
        throw new TypeError("Failed to fetch");
      }
      expect(init?.headers?.["Content-Type"]).toBe("text/plain;charset=UTF-8");
      return jsonResponse({
        jsonrpc: "2.0",
        id: 1,
        result: {
          content: [{ type: "text", text: '{"results":[{"link":"https://gm.com/1","name":"GM Brand Spec"}]}' }],
        },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const res = await callMcpTool(
      "my-project",
      "https://gm-figma-mcp-12345.us-central1.run.app/mcp",
      "get_brand_design_system",
      {},
    );

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(res).toEqual({
      content: [{ type: "text", text: '{"results":[{"link":"https://gm.com/1","name":"GM Brand Spec"}]}' }],
    });
  });

  it("falls back to same-origin /api/mcp-proxy when both direct and simple browser fetch fail due to missing Access-Control-Allow-Origin", async () => {
    const fetchMock = vi.fn(async (url: string, init?: { body?: string }) => {
      if (url.startsWith("https://")) {
        // Target MCP server emits no CORS headers at all
        throw new TypeError("Failed to fetch");
      }
      expect(url).toBe("/api/mcp-proxy");
      const proxyReq = JSON.parse(init?.body || "{}") as {
        targetUrl: string;
        payload: { method: string; params: { name: string } };
      };
      expect(proxyReq.targetUrl).toBe("https://gm-figma-mcp-12345.us-central1.run.app/mcp");
      expect(proxyReq.payload.method).toBe("tools/call");
      expect(proxyReq.payload.params.name).toBe("get_brand_design_system");

      return jsonResponse({
        jsonrpc: "2.0",
        id: 1,
        result: {
          content: [
            {
              type: "text",
              text: '{"source":"Figma","data":{"$schema":"https://tr.designtokens.org/format/"}}',
            },
          ],
        },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const res = await callMcpTool(
      "my-project",
      "https://gm-figma-mcp-12345.us-central1.run.app/mcp",
      "get_brand_design_system",
      { brand_name: "General Motors" },
    );

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(res).toEqual({
      content: [
        {
          type: "text",
          text: '{"source":"Figma","data":{"$schema":"https://tr.designtokens.org/format/"}}',
        },
      ],
    });
  });
});

describe("MCP 2025-11-25 SSE multi-event parsing & JSON-RPC error propagation", () => {
  beforeEach(() => {
    getTokenMock.mockClear();
    vi.stubGlobal("fetch", vi.fn());
  });

  it("propagates JSON-RPC response.error from listMcpTools instead of swallowing as empty array", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        jsonrpc: "2.0",
        id: 0,
        error: { code: -32601, message: "Method tools/list not found" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      listMcpTools("my-project", "https://custom-mcp.example.com/mcp"),
    ).rejects.toThrow(/JSON-RPC error \(-32601\): Method tools\/list not found/);

    const [, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      { headers: Record<string, string> },
    ];
    expect(init.headers["MCP-Protocol-Version"]).toBe("2025-11-25");
  });

  it("extracts the matching JSON-RPC id response from multi-event SSE streams even when followed by server notifications", async () => {
    const sseBody = [
      "event: message",
      'data: {"jsonrpc":"2.0","method":"notifications/progress","params":{"progress":50,"total":100}}',
      "",
      "event: message",
      'data: {"jsonrpc":"2.0","id":0,"result":{"tools":[{"name":"search_enterprise_kb"}]}}',
      "",
      "event: message",
      'data: {"jsonrpc":"2.0","method":"notifications/message","params":{"level":"info","data":"stream complete"}}',
      "",
      "data: [DONE]",
      "",
    ].join("\n");

    const fetchMock = vi.fn(async () =>
      new Response(sseBody, {
        status: 200,
        headers: { "content-type": "text/event-stream; charset=utf-8" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const tools = await listMcpTools("my-project", "https://custom-mcp.example.com/mcp");
    expect(tools).toEqual([{ name: "search_enterprise_kb" }]);
  });

  it("parses multi-line SSE data frames and rejects empty/corrupt SSE streams", async () => {
    const multilineSse = [
      "event: message",
      'data: {"jsonrpc":"2.0",',
      'data: "id":1,',
      'data: "result":{"content":[{"type":"text","text":"ok"}]}}',
      "",
    ].join("\r\n");

    const parsed = await readMcpBody(
      new Response(multilineSse, {
        status: 200,
        headers: { "content-type": "text/event-stream" },
      }),
      1,
    );
    expect(parsed).toEqual({
      jsonrpc: "2.0",
      id: 1,
      result: { content: [{ type: "text", text: "ok" }] },
    });

    await expect(
      readMcpBody(
        new Response("event: ping\ndata: not-valid-json\n\n", {
          status: 200,
          headers: { "content-type": "text/event-stream" },
        }),
        1,
      ),
    ).rejects.toThrow(/no valid JSON-RPC payload/i);
  });
});

describe("/api/mcp-proxy SSRF DNS/redirect/body-limit hardening & 2025-11-25 session handshake", () => {
  const invokeProxy = (
    middleware: ReturnType<typeof createMcpProxyMiddleware>,
    options: { method?: string; bodyChunks: Array<string | Buffer> },
  ): Promise<{ statusCode: number; headers: Record<string, string>; body: string }> => {
    return new Promise((resolve) => {
      const req = new EventEmitter() as IncomingMessage;
      req.method = options.method ?? "POST";

      const headers: Record<string, string> = {};
      let statusCode = 200;
      const res = {
        get statusCode() {
          return statusCode;
        },
        set statusCode(code: number) {
          statusCode = code;
        },
        setHeader(name: string, val: string) {
          headers[name.toLowerCase()] = String(val);
        },
        end(chunk?: string | Buffer) {
          resolve({
            statusCode,
            headers,
            body: chunk ? String(chunk) : "",
          });
        },
      } as unknown as ServerResponse;

      middleware(req, res);
      for (const chunk of options.bodyChunks) {
        req.emit("data", Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, "utf-8"));
      }
      req.emit("end");
    });
  };

  it("rejects unsafe private/loopback/metadata/ULA/link-local/IPv4-mapped IPv6 addresses in isSafeIpAddress and DNS lookup", async () => {
    const blockedIps = [
      "127.0.0.1",
      "10.0.0.5",
      "172.16.0.1",
      "192.168.1.20",
      "169.254.169.254",
      "::1",
      "0:0:0:0:0:0:0:1",
      "fc00::1",
      "fd12:3456:789a::1",
      "fe80::1",
      "::ffff:127.0.0.1",
      "::ffff:169.254.169.254",
      "::ffff:7f00:1",
      "64:ff9b::169.254.169.254",
    ];
    for (const ip of blockedIps) {
      expect(isSafeIpAddress(ip), `Expected ${ip} to be blocked`).toBe(false);
    }
    expect(isSafeIpAddress("93.184.216.34")).toBe(true);
    expect(isSafeIpAddress("2606:4700:4700::1111")).toBe(true);

    // Mixed public + private DNS response (DNS rebinding / split-horizon SSRF) MUST be rejected
    await expect(
      assertSafeExternalHttpsUrl("https://rebind.attacker.example/mcp", async () => [
        { address: "93.184.216.34", family: 4 },
        { address: "169.254.169.254", family: 4 },
      ]),
    ).rejects.toThrow(/non-public IP "169\.254\.169\.254"/i);

    const upstreamFetch = vi.fn();
    const middleware = createMcpProxyMiddleware({
      lookupFn: async () => [{ address: "127.0.0.1", family: 4 }],
      fetchFn: upstreamFetch as unknown as typeof fetch,
    });

    const result = await invokeProxy(middleware, {
      bodyChunks: [
        JSON.stringify({
          targetUrl: "https://internal-rebind.example.com/mcp",
          payload: { jsonrpc: "2.0", id: 0, method: "tools/list" },
        }),
      ],
    });
    expect(result.statusCode).toBe(400);
    expect((JSON.parse(result.body) as { error: string }).error).toMatch(/non-public IP "127\.0\.0\.1"/i);
    expect(upstreamFetch).not.toHaveBeenCalled();
  });

  it("blocks 3xx redirects with redirect: 'manual' to prevent redirect-based SSRF and credential exfiltration", async () => {
    const upstreamFetch = vi.fn(async (_url: string, init?: RequestInit) => {
      expect(init?.redirect).toBe("manual");
      return new Response("", {
        status: 302,
        headers: { location: "http://169.254.169.254/computeMetadata/v1/" },
      });
    });

    const middleware = createMcpProxyMiddleware({
      lookupFn: async () => [{ address: "93.184.216.34", family: 4 }],
      fetchFn: upstreamFetch as unknown as typeof fetch,
    });

    const result = await invokeProxy(middleware, {
      bodyChunks: [
        JSON.stringify({
          targetUrl: "https://redirect.attacker.example/mcp",
          payload: { jsonrpc: "2.0", id: 0, method: "tools/list" },
          headers: { Authorization: "Bearer secret-token" },
        }),
      ],
    });

    expect(result.statusCode).toBe(502);
    expect(result.body).toMatch(/attempted HTTP 302 redirect/i);
    expect(upstreamFetch).toHaveBeenCalledTimes(1);
  });

  it("caps incoming proxy request body at 1 MiB and returns 413 Payload Too Large", async () => {
    const upstreamFetch = vi.fn();
    const middleware = createMcpProxyMiddleware({
      lookupFn: async () => [{ address: "93.184.216.34", family: 4 }],
      fetchFn: upstreamFetch as unknown as typeof fetch,
    });

    const oversizedPayload = "x".repeat(MCP_PROXY_MAX_BODY_BYTES + 64);
    const result = await invokeProxy(middleware, {
      bodyChunks: [oversizedPayload],
    });

    expect(result.statusCode).toBe(413);
    expect(result.body).toMatch(/Payload Too Large/i);
    expect(upstreamFetch).not.toHaveBeenCalled();
  });

  it("treats HTTP 404 as session-expired and performs MCP 2025-11-25 initialize handshake with MCP-Protocol-Version header", async () => {
    const calls: Array<{ headers: Record<string, string>; body: Record<string, unknown>; redirect?: RequestRedirect }> = [];
    const upstreamFetch = vi.fn(async (_url: string, init?: RequestInit) => {
      const parsedBody = JSON.parse(String(init?.body || "{}")) as Record<string, unknown>;
      const hdrs = (init?.headers || {}) as Record<string, string>;
      calls.push({ headers: hdrs, body: parsedBody, redirect: init?.redirect });

      if (calls.length === 1) {
        // First attempt returns 404 (expired session)
        return new Response("Session not found", { status: 404 });
      }
      if (parsedBody.method === "initialize") {
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: 0, result: {} }), {
          status: 200,
          headers: {
            "content-type": "application/json",
            "Mcp-Session-Id": "sess-2025-abc",
          },
        });
      }
      if (parsedBody.method === "notifications/initialized") {
        return new Response("", { status: 202 });
      }
      return jsonResponse({
        jsonrpc: "2.0",
        id: 0,
        result: { tools: [{ name: "recovered_tool" }] },
      });
    });

    const middleware = createMcpProxyMiddleware({
      lookupFn: async () => [{ address: "93.184.216.34", family: 4 }],
      fetchFn: upstreamFetch as unknown as typeof fetch,
    });

    const result = await invokeProxy(middleware, {
      bodyChunks: [
        JSON.stringify({
          targetUrl: "https://fastmcp.example.com/mcp",
          payload: { jsonrpc: "2.0", id: 0, method: "tools/list" },
        }),
      ],
    });

    expect(result.statusCode).toBe(200);
    expect(JSON.parse(result.body)).toEqual({
      jsonrpc: "2.0",
      id: 0,
      result: { tools: [{ name: "recovered_tool" }] },
    });
    expect(calls).toHaveLength(4);
    expect(calls.every((c) => c.redirect === "manual")).toBe(true);
    expect(calls.every((c) => c.headers["MCP-Protocol-Version"] === MCP_PROXY_PROTOCOL_VERSION)).toBe(true);
    expect(MCP_PROXY_PROTOCOL_VERSION).toBe("2025-11-25");
    expect((calls[1].body.params as { protocolVersion: string }).protocolVersion).toBe("2025-11-25");
    expect(calls[3].headers["Mcp-Session-Id"]).toBe("sess-2025-abc");
  });
});



