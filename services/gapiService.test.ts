import { describe, it, expect, vi, beforeEach } from 'vitest';

describe('gapiService script load failure handling', () => {
  beforeEach(() => {
    vi.resetModules();
    document.body.innerHTML = '';
    delete (window as { gapi?: unknown }).gapi;
  });

  it('rejects immediately on script onerror, cleans up broken script tag, and allows retry', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { initGapiClient, getGapiClient } = await import('./gapiService');

    const firstAttempt = initGapiClient('token-1');

    const injectedScript = document.querySelector(
      'script[src="https://apis.google.com/js/api.js"]',
    ) as HTMLScriptElement | null;
    expect(injectedScript).not.toBeNull();

    // Simulate firewall / CSP blocking apis.google.com
    injectedScript!.onerror?.(new Event('error'));

    await expect(firstAttempt).rejects.toThrow(
      /Failed to load Google API client script/i,
    );

    // Failed script tag must be cleaned up so a retry does not accumulate broken nodes
    expect(
      document.querySelector('script[src="https://apis.google.com/js/api.js"]'),
    ).toBeNull();

    // Subsequent retry should be able to append a fresh script and succeed
    const mockClient = {
      request: vi.fn(),
      getToken: vi.fn(),
      setToken: vi.fn(),
      init: vi.fn().mockResolvedValue(undefined),
    };
    window.gapi = {
      client: mockClient,
      config: { update: vi.fn() },
      load: vi.fn((_api, cfg) => {
        if (typeof cfg === 'function') cfg();
        else cfg.callback();
      }),
    };

    const secondAttempt = initGapiClient('token-2');
    const retryScript = document.querySelector(
      'script[src="https://apis.google.com/js/api.js"]',
    ) as HTMLScriptElement | null;
    expect(retryScript).not.toBeNull();
    retryScript!.onload?.(new Event('load'));

    await expect(secondAttempt).resolves.toBeUndefined();
    expect(mockClient.setToken).toHaveBeenCalledWith({ access_token: 'token-2' });
    await expect(getGapiClient()).resolves.toBe(mockClient);

    consoleErrorSpy.mockRestore();
  });
});
