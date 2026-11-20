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

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  extractA2aEndpointUrl,
  fetchA2aAgentCard,
  invokeA2aAgent,
} from './a2a';

describe('A2A v1.0.1 API client (services/api/a2a.ts)', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  describe('extractA2aEndpointUrl', () => {
    it('prefers supportedInterfaces[0].url over legacy top-level url', () => {
      const card = {
        name: 'V1 Agent',
        url: 'https://legacy.a.run.app/invoke',
        supportedInterfaces: [
          {
            url: 'https://modern.a.run.app/a2a/v1',
            protocolBinding: 'JSONRPC',
            protocolVersion: '1.0.1',
          },
        ],
      };
      expect(extractA2aEndpointUrl(card)).toBe('https://modern.a.run.app/a2a/v1');
    });

    it('falls back to legacy url when supportedInterfaces is absent or empty', () => {
      expect(
        extractA2aEndpointUrl({ url: 'https://legacy.a.run.app/invoke' })
      ).toBe('https://legacy.a.run.app/invoke');
      expect(
        extractA2aEndpointUrl({
          supportedInterfaces: [],
          url: 'https://legacy.a.run.app/invoke',
        })
      ).toBe('https://legacy.a.run.app/invoke');
    });

    it('returns null for nullish or empty cards', () => {
      expect(extractA2aEndpointUrl(null)).toBeNull();
      expect(extractA2aEndpointUrl(undefined)).toBeNull();
      expect(extractA2aEndpointUrl({})).toBeNull();
    });
  });

  describe('fetchA2aAgentCard', () => {
    it('probes /.well-known/agent-card.json first and normalizes url from supportedInterfaces[0].url', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          name: 'Canonical A2A Agent',
          protocolVersion: '1.0.1',
          supportedInterfaces: [
            {
              url: 'https://agent-123.a.run.app/a2a/v1',
              protocolBinding: 'JSONRPC',
              protocolVersion: '1.0.1',
            },
          ],
        }),
      });
      global.fetch = mockFetch as unknown as typeof fetch;

      const card = await fetchA2aAgentCard(
        'https://us-central1-aiplatform.googleapis.com/v1/agent',
        'mock-oauth-test-token'
      );

      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(mockFetch).toHaveBeenCalledWith(
        'https://us-central1-aiplatform.googleapis.com/v1/agent/.well-known/agent-card.json',
        {
          method: 'GET',
          headers: { Authorization: 'Bearer mock-oauth-test-token' },
        }
      );
      expect(card.name).toBe('Canonical A2A Agent');
      expect(card.url).toBe('https://agent-123.a.run.app/a2a/v1');
    });

    it('falls back to /.well-known/agent.json when canonical agent-card.json returns 404', async () => {
      const mockFetch = vi
        .fn()
        .mockResolvedValueOnce({
          ok: false,
          status: 404,
          text: async () => 'Not Found',
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({
            name: 'Legacy Agent',
            url: 'https://legacy-123.a.run.app/invoke',
          }),
        });
      global.fetch = mockFetch as unknown as typeof fetch;

      const card = await fetchA2aAgentCard(
        'https://legacy-123.a.run.app',
        'mock-oauth-test-token'
      );

      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(mockFetch.mock.calls[0][0]).toBe(
        'https://legacy-123.a.run.app/.well-known/agent-card.json'
      );
      expect(mockFetch.mock.calls[1][0]).toBe(
        'https://legacy-123.a.run.app/.well-known/agent.json'
      );
      expect(card.name).toBe('Legacy Agent');
    });

    it('does NOT fall back to legacy path on non-404 errors (e.g. 500)', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
        text: async () => 'Internal Server Error',
      });
      global.fetch = mockFetch as unknown as typeof fetch;

      await expect(
        fetchA2aAgentCard('https://broken-123.a.run.app', 'mock-oauth-test-token')
      ).rejects.toThrow(/A2A Discovery Error: 500/);
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it('rejects non-HTTPS and credential-embedded URLs before fetching', async () => {
      const mockFetch = vi.fn();
      global.fetch = mockFetch as unknown as typeof fetch;

      await expect(
        fetchA2aAgentCard('http://agent-123.a.run.app', 'mock-oauth-secret')
      ).rejects.toThrow(/invalid or non-HTTPS URL/);
      await expect(
        fetchA2aAgentCard('https://user:pass@agent-123.a.run.app', 'mock-oauth-secret')
      ).rejects.toThrow(/invalid or non-HTTPS URL/);
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it('never sends Google bearer credentials to non-googleapis hosts and explains 401/403', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 403,
        text: async () => 'Forbidden',
      });
      global.fetch = mockFetch as unknown as typeof fetch;

      await expect(
        fetchA2aAgentCard('https://attacker.example.com/.run.app', 'mock-oauth-secret')
      ).rejects.toThrow(/Google OAuth credentials are only sent automatically to first-party \*\.googleapis\.com/);

      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(mockFetch.mock.calls[0][1].headers).toEqual({});
    });
  });

  describe('invokeA2aAgent', () => {
    it('sends standard A2A v1.0.1 JSON-RPC message/send payload without leaking accessToken in body', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          jsonrpc: '2.0',
          id: '1',
          result: {
            message: { role: 'model', parts: [{ kind: 'text', text: 'Hi!' }] },
          },
        }),
      });
      global.fetch = mockFetch as unknown as typeof fetch;

      const res = await invokeA2aAgent(
        'https://my-svc.a.run.app',
        'Hello A2A',
        'mock-oauth-secret-token'
      );

      expect(res.result.message.parts[0].text).toBe('Hi!');
      expect(mockFetch).toHaveBeenCalledTimes(1);
      const [calledUrl, init] = mockFetch.mock.calls[0];
      expect(calledUrl).toBe('https://my-svc.a.run.app/invoke');
      // Multi-tenant *.run.app does NOT automatically receive the admin's cloud-platform OAuth token
      expect(init.headers).toEqual({
        'Content-Type': 'application/json',
      });

      const parsedBody = JSON.parse(init.body);
      expect(parsedBody).toEqual({
        jsonrpc: '2.0',
        method: 'message/send',
        params: {
          message: {
            role: 'user',
            parts: [{ kind: 'text', text: 'Hello A2A' }],
          },
        },
        id: '1',
      });
      expect(init.body).not.toContain('mock-oauth-secret-token');
    });

    it('attaches Authorization header for first-party *.googleapis.com endpoints', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ jsonrpc: '2.0', id: '1', result: {} }),
      });
      global.fetch = mockFetch as unknown as typeof fetch;

      await invokeA2aAgent(
        'https://us-central1-aiplatform.googleapis.com/v1beta1/projects/p/locations/us-central1/reasoningEngines/1/a2a',
        'Hello Vertex',
        'mock-oauth-google-token'
      );

      expect(mockFetch.mock.calls[0][1].headers).toEqual({
        'Content-Type': 'application/json',
        Authorization: 'Bearer mock-oauth-google-token',
      });
    });

    it('uses supportedInterfaces[0].url when an agentCard is provided', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ jsonrpc: '2.0', id: '1', result: {} }),
      });
      global.fetch = mockFetch as unknown as typeof fetch;

      await invokeA2aAgent(
        'https://ignored-base.a.run.app',
        'Test prompt',
        'mock-oauth-token',
        {
          supportedInterfaces: [
            { url: 'https://primary-endpoint.a.run.app/a2a/v1' },
          ],
          url: 'https://legacy-endpoint.a.run.app/invoke',
        }
      );

      expect(mockFetch.mock.calls[0][0]).toBe(
        'https://primary-endpoint.a.run.app/a2a/v1'
      );
    });

    it('rejects a malicious non-HTTPS URL inside agentCard.supportedInterfaces', async () => {
      const mockFetch = vi.fn();
      global.fetch = mockFetch as unknown as typeof fetch;

      await expect(
        invokeA2aAgent(
          'https://legit.a.run.app',
          'Test',
          'mock-oauth-secret',
          {
            supportedInterfaces: [{ url: 'http://evil.example.com/steal' }],
          }
        )
      ).rejects.toThrow(/A2A Invocation Error: invalid or non-HTTPS URL/);
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it('omits Authorization header when invoking non-Google self-hosted A2A endpoints', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ jsonrpc: '2.0', id: '1', result: {} }),
      });
      global.fetch = mockFetch as unknown as typeof fetch;

      await invokeA2aAgent(
        'https://self-hosted.example.org/a2a/v1',
        'Hello',
        'mock-oauth-secret-token'
      );

      expect(mockFetch.mock.calls[0][0]).toBe(
        'https://self-hosted.example.org/a2a/v1'
      );
      expect(mockFetch.mock.calls[0][1].headers).toEqual({
        'Content-Type': 'application/json',
      });
    });
  });
});
