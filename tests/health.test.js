'use strict';

/**
 * ════════════════════════════════════════════════════════════════════
 * HEALTH MODULE TESTS  —  tests/health.test.js
 * ════════════════════════════════════════════════════════════════════
 *
 * Tests lib/health.js: URL extraction and ping result shape.
 * Network calls are mocked — no real HTTP.
 */

const { extractBaseUrl, pingConnector } = require('../lib/health');

// ════════════════════════════════════════════════════════════════════
// extractBaseUrl
// ════════════════════════════════════════════════════════════════════

describe('extractBaseUrl', () => {

  test('extracts url from valid JSON OpenAPI spec', () => {
    const spec = JSON.stringify({
      openapi: '3.0.0',
      servers: [{ url: 'https://api.stripe.com/v1' }],
    });
    expect(extractBaseUrl(spec)).toBe('https://api.stripe.com/v1');
  });

  test('extracts url from YAML-style spec (regex path)', () => {
    const spec = `openapi: "3.0.0"\nservers:\n  - url: https://api.example.com\n`;
    // JSON parse will fail; falls through to regex
    const result = extractBaseUrl(spec);
    expect(result).toBe('https://api.example.com');
  });

  test('returns null when no servers array present', () => {
    const spec = JSON.stringify({ openapi: '3.0.0', paths: {} });
    expect(extractBaseUrl(spec)).toBeNull();
  });

  test('returns null for empty string', () => {
    expect(extractBaseUrl('')).toBeNull();
  });

  test('returns null for plain text non-spec', () => {
    expect(extractBaseUrl('hello world')).toBeNull();
  });

  test('returns null when servers array is empty', () => {
    const spec = JSON.stringify({ openapi: '3.0.0', servers: [] });
    expect(extractBaseUrl(spec)).toBeNull();
  });

  test('uses first server URL when multiple servers present', () => {
    const spec = JSON.stringify({
      openapi: '3.0.0',
      servers: [
        { url: 'https://prod.example.com' },
        { url: 'https://staging.example.com' },
      ],
    });
    expect(extractBaseUrl(spec)).toBe('https://prod.example.com');
  });
});

// ════════════════════════════════════════════════════════════════════
// pingConnector
// ════════════════════════════════════════════════════════════════════

describe('pingConnector', () => {

  const BASE_CONNECTOR = { id: 1, name: 'TestAPI' };

  // Mock global fetch
  let originalFetch;
  beforeEach(() => {
    originalFetch = global.fetch;
  });
  afterEach(() => {
    global.fetch = originalFetch;
  });

  test('returns no-url result when spec has no servers', async () => {
    const connector = {
      ...BASE_CONNECTOR,
      spec: JSON.stringify({ openapi: '3.0.0', paths: {} }),
    };
    const result = await pingConnector(connector);
    expect(result.ok).toBe(false);
    expect(result.url).toBeNull();
    expect(result.error).toMatch(/no server url/i);
  });

  test('returns ok=true and status for 200 response', async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: true, status: 200 });
    const connector = {
      ...BASE_CONNECTOR,
      spec: JSON.stringify({ openapi: '3.0.0', servers: [{ url: 'https://api.ok.com' }] }),
    };
    const result = await pingConnector(connector);
    expect(result.ok).toBe(true);
    expect(result.status).toBe(200);
    expect(result.url).toBe('https://api.ok.com');
    expect(typeof result.responseTime).toBe('number');
    expect(result.error).toBeNull();
  });

  test('returns ok=false for non-2xx response', async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: false, status: 503 });
    const connector = {
      ...BASE_CONNECTOR,
      spec: JSON.stringify({ openapi: '3.0.0', servers: [{ url: 'https://api.down.com' }] }),
    };
    const result = await pingConnector(connector);
    expect(result.ok).toBe(false);
    expect(result.status).toBe(503);
    expect(result.error).toBeNull();
  });

  test('returns timeout error when fetch aborts', async () => {
    const abortErr = new Error('The operation was aborted');
    abortErr.name = 'AbortError';
    global.fetch = jest.fn().mockRejectedValue(abortErr);
    const connector = {
      ...BASE_CONNECTOR,
      spec: JSON.stringify({ openapi: '3.0.0', servers: [{ url: 'https://slow.api.com' }] }),
    };
    const result = await pingConnector(connector);
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/timeout/i);
  });

  test('returns network error message for generic failures', async () => {
    global.fetch = jest.fn().mockRejectedValue(new Error('ECONNREFUSED'));
    const connector = {
      ...BASE_CONNECTOR,
      spec: JSON.stringify({ openapi: '3.0.0', servers: [{ url: 'https://gone.api.com' }] }),
    };
    const result = await pingConnector(connector);
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/ECONNREFUSED/);
  });

  test('result always contains id and name from connector', async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: true, status: 200 });
    const connector = {
      id: 42, name: 'MyService',
      spec: JSON.stringify({ openapi: '3.0.0', servers: [{ url: 'https://mine.api.com' }] }),
    };
    const result = await pingConnector(connector);
    expect(result.id).toBe(42);
    expect(result.name).toBe('MyService');
  });
});
