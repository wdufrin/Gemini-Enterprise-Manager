/// <reference types="vitest/config" />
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

import { defineConfig, type Plugin, type ViteDevServer, type PreviewServer } from 'vite'
import react from '@vitejs/plugin-react'
import dns from 'dns'
import fs from 'fs'
import net from 'net'
import path from 'path'
import type { IncomingMessage, ServerResponse } from 'http'

export const MCP_PROXY_PROTOCOL_VERSION = '2025-11-25';
export const MCP_PROXY_MAX_BODY_BYTES = 1024 * 1024; // 1 MiB

// Ensure docs screenshots are available under public/docs/assets for in-app User Guide
const docsAssetsSrc = path.resolve(import.meta.dirname, 'docs/assets');
const docsAssetsDest = path.resolve(import.meta.dirname, 'public/docs/assets');
if (fs.existsSync(docsAssetsSrc)) {
  fs.mkdirSync(docsAssetsDest, { recursive: true });
  fs.cpSync(docsAssetsSrc, docsAssetsDest, { recursive: true });
}

function isUnsafeIpv4Octets(a: number, b: number, c: number, d: number): boolean {
  if (
    !Number.isInteger(a) ||
    !Number.isInteger(b) ||
    !Number.isInteger(c) ||
    !Number.isInteger(d) ||
    a < 0 ||
    a > 255 ||
    b < 0 ||
    b > 255 ||
    c < 0 ||
    c > 255 ||
    d < 0 ||
    d > 255
  ) {
    return true;
  }
  // 0.0.0.0/8 (unspecified / "this" network)
  if (a === 0) return true;
  // 10.0.0.0/8 (RFC1918 private)
  if (a === 10) return true;
  // 100.64.0.0/10 (RFC6598 carrier-grade NAT)
  if (a === 100 && b >= 64 && b <= 127) return true;
  // 127.0.0.0/8 (loopback)
  if (a === 127) return true;
  // 169.254.0.0/16 (link-local & cloud metadata 169.254.169.254)
  if (a === 169 && b === 254) return true;
  // 172.16.0.0/12 (RFC1918 private)
  if (a === 172 && b >= 16 && b <= 31) return true;
  // 192.168.0.0/16 (RFC1918 private)
  if (a === 192 && b === 168) return true;
  // 224.0.0.0/4 (multicast) & 240.0.0.0/4 (reserved / broadcast)
  if (a >= 224) return true;
  return false;
}

function expandIpv6ToWords(rawIp: string): number[] | null {
  let ip = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!ip || ip.includes('%')) return null;

  // Convert optional dotted IPv4 tail (e.g. ::ffff:127.0.0.1) into two 16-bit hex groups.
  const lastColon = ip.lastIndexOf(':');
  if (lastColon !== -1 && ip.slice(lastColon + 1).includes('.')) {
    const v4Part = ip.slice(lastColon + 1);
    const v4Match = v4Part.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (!v4Match) return null;
    const octets = v4Match.slice(1).map(Number);
    if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
    const hi = ((octets[0] << 8) | octets[1]).toString(16);
    const lo = ((octets[2] << 8) | octets[3]).toString(16);
    ip = `${ip.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const doubleColonParts = ip.split('::');
  if (doubleColonParts.length > 2) return null;

  const parseSide = (side: string): number[] | null => {
    if (!side) return [];
    const parts = side.split(':');
    const words: number[] = [];
    for (const part of parts) {
      if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
      words.push(parseInt(part, 16));
    }
    return words;
  };

  if (doubleColonParts.length === 2) {
    const left = parseSide(doubleColonParts[0]);
    const right = parseSide(doubleColonParts[1]);
    if (!left || !right) return null;
    const missing = 8 - (left.length + right.length);
    if (missing < 1) return null;
    return [...left, ...new Array<number>(missing).fill(0), ...right];
  }

  const all = parseSide(ip);
  if (!all || all.length !== 8) return null;
  return all;
}

/**
 * Verifies that an IPv4 or IPv6 literal address is globally routable (public).
 * Fail-closed on malformed inputs, loopback, unspecified, RFC1918 private,
 * CGNAT, link-local / cloud metadata, ULA, multicast, and IPv4-mapped /
 * IPv4-compatible / NAT64 IPv6 encodings of unsafe IPv4 targets.
 */
export function isSafeIpAddress(rawIp: string): boolean {
  if (typeof rawIp !== 'string') return false;
  const ip = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!ip || ip.includes('%')) return false;

  const ipv4Match = ip.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const [, sA, sB, sC, sD] = ipv4Match;
    return !isUnsafeIpv4Octets(Number(sA), Number(sB), Number(sC), Number(sD));
  }

  if (ip.includes(':')) {
    const words = expandIpv6ToWords(ip);
    if (!words) return false;

    const allZero = words.every((w) => w === 0);
    // Unspecified (::)
    if (allZero) return false;

    // Loopback (::1)
    const firstSevenZero = words.slice(0, 7).every((w) => w === 0);
    if (firstSevenZero && words[7] === 1) return false;

    // Unique local (fc00::/7)
    if ((words[0] & 0xfe00) === 0xfc00) return false;
    // Link-local (fe80::/10)
    if ((words[0] & 0xffc0) === 0xfe80) return false;
    // Site-local deprecated (fec0::/10)
    if ((words[0] & 0xffc0) === 0xfec0) return false;
    // Multicast (ff00::/8)
    if ((words[0] & 0xff00) === 0xff00) return false;

    const checkEmbeddedIpv4 = (hi: number, lo: number): boolean => {
      const a = (hi >> 8) & 0xff;
      const b = hi & 0xff;
      const c = (lo >> 8) & 0xff;
      const d = lo & 0xff;
      return !isUnsafeIpv4Octets(a, b, c, d);
    };

    const firstFiveZero = words.slice(0, 5).every((w) => w === 0);
    // IPv4-mapped (::ffff:0:0/96)
    if (firstFiveZero && words[5] === 0xffff) {
      return checkEmbeddedIpv4(words[6], words[7]);
    }
    // IPv4-compatible (::/96, excluding :: and ::1 already handled above)
    if (firstFiveZero && words[5] === 0) {
      return checkEmbeddedIpv4(words[6], words[7]);
    }
    // IPv4-translated (::ffff:0:0:0/96)
    if (
      words[0] === 0 &&
      words[1] === 0 &&
      words[2] === 0 &&
      words[3] === 0 &&
      words[4] === 0xffff &&
      words[5] === 0
    ) {
      return checkEmbeddedIpv4(words[6], words[7]);
    }
    // NAT64 well-known prefix (64:ff9b::/96)
    if (
      words[0] === 0x0064 &&
      words[1] === 0xff9b &&
      words[2] === 0 &&
      words[3] === 0 &&
      words[4] === 0 &&
      words[5] === 0
    ) {
      return checkEmbeddedIpv4(words[6], words[7]);
    }

    return true;
  }

  return false;
}

/**
 * Validates that a target MCP URL is a public HTTPS endpoint (blocking SSRF
 * targets such as loopback, link-local, metadata, RFC1918 private IPs, and
 * IPv4-mapped / IPv4-compatible IPv6 representations in both dotted and
 * WHATWG-normalized hex forms).
 */
export function isSafeExternalHttpsUrl(rawUrl: string): boolean {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;

  // Also inspect the raw bracketed IPv6 literal before URL canonicalization in case
  // callers pass dotted IPv4-mapped forms or IPv6 zone identifiers (%25eth0).
  const trimmed = rawUrl.trim();
  if (/^https:\/\/\[[^\]]*%/.test(trimmed)) {
    return false;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  if (parsed.username || parsed.password) return false;

  const host = parsed.hostname.toLowerCase().replace(/\.$/, '').replace(/^\[|\]$/g, '');
  if (!host) return false;

  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal' ||
    host === 'metadata'
  ) {
    return false;
  }

  // Standard dotted-quad IPv4 or IPv6 literal
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':')) {
    return isSafeIpAddress(host);
  }

  return true;
}

export type DnsLookupAllFn = (
  hostname: string,
  options: { all: true },
) => Promise<Array<{ address: string; family: number }>>;

/**
 * Performs syntactic URL validation AND resolves DNS records for `rawUrl` via
 * `dns.promises.lookup(hostname, { all: true })`, verifying that EVERY resolved
 * IPv4/IPv6 address is publicly routable (blocking DNS rebinding / split-horizon
 * SSRF targeting 127.0.0.0/8, RFC1918, 169.254.169.254, ::1, fe80::/10, fc00::/7).
 */
export async function assertSafeExternalHttpsUrl(
  rawUrl: string,
  lookupFn: DnsLookupAllFn = (hostname, opts) => dns.promises.lookup(hostname, opts),
): Promise<URL> {
  if (!isSafeExternalHttpsUrl(rawUrl)) {
    throw new Error(`Refusing to proxy to unsafe or non-HTTPS MCP URL: "${rawUrl}"`);
  }

  const parsed = new URL(rawUrl.trim());
  const host = parsed.hostname.toLowerCase().replace(/\.$/, '').replace(/^\[|\]$/g, '');

  if (net.isIP(host) !== 0) {
    if (!isSafeIpAddress(host)) {
      throw new Error(`Refusing to proxy to non-public IP address: "${host}"`);
    }
    return parsed;
  }

  let addresses: Array<{ address: string; family: number }>;
  try {
    addresses = await lookupFn(host, { all: true });
  } catch (err: unknown) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(`DNS resolution failed for MCP host "${host}": ${detail}`);
  }

  if (!Array.isArray(addresses) || addresses.length === 0) {
    throw new Error(`DNS resolution returned no addresses for MCP host "${host}"`);
  }

  for (const entry of addresses) {
    if (!entry?.address || !isSafeIpAddress(entry.address)) {
      throw new Error(
        `Refusing to proxy to MCP host "${host}": resolved to non-public IP "${entry?.address ?? 'unknown'}"`,
      );
    }
  }

  return parsed;
}

export interface McpProxyMiddlewareDeps {
  lookupFn?: DnsLookupAllFn;
  fetchFn?: typeof fetch;
  maxBodyBytes?: number;
}

const isRedirectStatus = (status: number): boolean => status >= 300 && status < 400;

/**
 * Express/Connect-compatible middleware for `/api/mcp-proxy` with:
 * - 1 MiB request body size limit (HTTP 413 Payload Too Large)
 * - Syntactic + DNS-resolved SSRF protection (every resolved IP must be public)
 * - `redirect: 'manual'` with strict 3xx rejection (prevents redirect-based SSRF / Authorization exfiltration)
 * - MCP Streamable HTTP 2025-11-25 protocol header & automatic session re-init on 404/400/406
 */
export function createMcpProxyMiddleware(deps: McpProxyMiddlewareDeps = {}) {
  const lookupFn = deps.lookupFn ?? ((hostname, opts) => dns.promises.lookup(hostname, opts));
  const fetchFn = deps.fetchFn ?? fetch;
  const maxBodyBytes = deps.maxBodyBytes ?? MCP_PROXY_MAX_BODY_BYTES;

  const fetchNoRedirect = async (
    url: string,
    init: RequestInit,
  ): Promise<Response> => {
    const response = await fetchFn(url, {
      ...init,
      redirect: 'manual',
    });
    if (isRedirectStatus(response.status)) {
      throw new Error(
        `Upstream MCP server attempted HTTP ${response.status} redirect, which is blocked for SSRF and credential protection.`,
      );
    }
    return response;
  };

  return (req: IncomingMessage, res: ServerResponse) => {
    if (req.method !== 'POST') {
      res.statusCode = 405;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ error: 'Method Not Allowed' }));
      return;
    }

    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let payloadTooLarge = false;

    req.on('data', (chunk: Buffer | string) => {
      if (payloadTooLarge) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buf.length;
      if (totalBytes > maxBodyBytes) {
        payloadTooLarge = true;
        chunks.length = 0;
        res.statusCode = 413;
        res.setHeader('Content-Type', 'application/json');
        res.end(
          JSON.stringify({
            error: `Payload Too Large: MCP proxy request body exceeds ${maxBodyBytes} bytes (1 MiB) limit.`,
          }),
        );
        return;
      }
      chunks.push(buf);
    });

    req.on('end', async () => {
      if (payloadTooLarge) return;
      try {
        const rawBody = Buffer.concat(chunks).toString('utf-8');
        let parsed: {
          targetUrl?: string;
          payload?: Record<string, unknown>;
          headers?: Record<string, string>;
        };
        try {
          parsed = JSON.parse(rawBody) as {
            targetUrl?: string;
            payload?: Record<string, unknown>;
            headers?: Record<string, string>;
          };
        } catch (parseErr: unknown) {
          res.statusCode = 400;
          res.setHeader('Content-Type', 'application/json');
          res.end(
            JSON.stringify({
              error: `Invalid JSON request body: ${parseErr instanceof Error ? parseErr.message : String(parseErr)}`,
            }),
          );
          return;
        }

        const targetUrl = typeof parsed.targetUrl === 'string' ? parsed.targetUrl.trim() : '';
        try {
          await assertSafeExternalHttpsUrl(targetUrl, lookupFn);
        } catch (ssrfErr: unknown) {
          res.statusCode = 400;
          res.setHeader('Content-Type', 'application/json');
          res.end(
            JSON.stringify({
              error: ssrfErr instanceof Error ? ssrfErr.message : String(ssrfErr),
            }),
          );
          return;
        }

        const forwardHeaders: Record<string, string> = {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          'MCP-Protocol-Version': MCP_PROXY_PROTOCOL_VERSION,
        };

        if (parsed.headers && typeof parsed.headers === 'object') {
          if (typeof parsed.headers['Authorization'] === 'string') {
            forwardHeaders['Authorization'] = parsed.headers['Authorization'];
          }
          if (typeof parsed.headers['X-Goog-User-Project'] === 'string') {
            forwardHeaders['X-Goog-User-Project'] = parsed.headers['X-Goog-User-Project'];
          }
          if (typeof parsed.headers['Mcp-Session-Id'] === 'string') {
            forwardHeaders['Mcp-Session-Id'] = parsed.headers['Mcp-Session-Id'];
          }
        }

        let upstreamRes = await fetchNoRedirect(targetUrl, {
          method: 'POST',
          headers: forwardHeaders,
          body: JSON.stringify(parsed.payload ?? {}),
        });

        let upstreamText = await upstreamRes.text();

        // Some MCP Streamable HTTP servers (e.g. FastMCP / Python MCP SDK)
        // require an `initialize` handshake and `Mcp-Session-Id` header before
        // `tools/list` or `tools/call`, and return HTTP 404 when a session has
        // expired. If the direct POST returns HTTP 404 or 400/406 mentioning
        // session/initialization, perform the handshake automatically.
        const needsSessionInit =
          !upstreamRes.ok &&
          (upstreamRes.status === 404 ||
            ((upstreamRes.status === 400 || upstreamRes.status === 406) &&
              /session|initialize/i.test(upstreamText)));

        if (needsSessionInit) {
          const initHeaders = { ...forwardHeaders };
          delete initHeaders['Mcp-Session-Id'];

          const initRes = await fetchNoRedirect(targetUrl, {
            method: 'POST',
            headers: initHeaders,
            body: JSON.stringify({
              jsonrpc: '2.0',
              id: 0,
              method: 'initialize',
              params: {
                protocolVersion: MCP_PROXY_PROTOCOL_VERSION,
                capabilities: {},
                clientInfo: { name: 'gemini-enterprise-manager', version: '1.0.0' },
              },
            }),
          });

          const sessionId =
            initRes.headers.get('mcp-session-id') || initRes.headers.get('Mcp-Session-Id');
          if (sessionId) {
            const sessionHeaders = {
              ...initHeaders,
              'Mcp-Session-Id': sessionId,
            };
            try {
              await fetchNoRedirect(targetUrl, {
                method: 'POST',
                headers: sessionHeaders,
                body: JSON.stringify({
                  jsonrpc: '2.0',
                  method: 'notifications/initialized',
                }),
              });
            } catch (notifErr: unknown) {
              console.warn(
                `[mcp-proxy] notifications/initialized failed for ${targetUrl} (continuing with session retry):`,
                notifErr,
              );
            }

            upstreamRes = await fetchNoRedirect(targetUrl, {
              method: 'POST',
              headers: sessionHeaders,
              body: JSON.stringify(parsed.payload ?? {}),
            });
            upstreamText = await upstreamRes.text();
          }
        }

        res.statusCode = upstreamRes.status;
        res.setHeader(
          'Content-Type',
          upstreamRes.headers.get('content-type') || 'application/json; charset=UTF-8',
        );
        res.end(upstreamText);
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        res.statusCode = 502;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ error: `MCP proxy upstream error: ${message}` }));
      }
    });
  };
}

/**
 * Same-origin server proxy middleware (`/api/mcp-proxy`) so browser-initiated
 * BYOMCP tool discovery (`tools/list`) and live citation probing (`tools/call`)
 * never fail with browser CORS preflight errors when talking to Cloud Run or
 * third-party MCP servers that do not emit `Access-Control-Allow-Origin`.
 * Also handles MCP Streamable HTTP session initialization when the upstream
 * server requires an `Mcp-Session-Id`.
 */
function mcpCorsProxyPlugin(): Plugin {
  const middleware = createMcpProxyMiddleware();
  const attachMiddleware = (server: ViteDevServer | PreviewServer) => {
    server.middlewares.use('/api/mcp-proxy', middleware);
  };

  return {
    name: 'mcp-cors-proxy',
    configureServer(server) {
      attachMiddleware(server);
    },
    configurePreviewServer(server) {
      attachMiddleware(server);
    },
  };
}

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react(), mcpCorsProxyPlugin()],
  server: {
    watch: {
      ignored: [
        '**/.venv/**',
        '**/venv/**',
        '**/.git/**',
        '**/dist/**',
        '**/scratch/**',
        '**/examples/**'
      ]
    }
  },
  preview: {
    host: '0.0.0.0',
    port: 8080,
    allowedHosts: true,
  },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: './src/setupTests.ts',
    // `scratch/` and `examples/` are gitignored. Without this, a throwaway
    // *.test.ts dropped in there joins the suite locally but does not exist in
    // CI -- so the two disagree about what "all tests pass" means.
    exclude: [
      '**/node_modules/**',
      '**/dist/**',
      '**/.venv/**',
      '**/scratch/**',
      '**/examples/**'
    ],
  },
  build: {
    outDir: 'dist',
    target: 'esnext'
  }
})