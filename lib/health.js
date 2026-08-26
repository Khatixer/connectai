'use strict';

/**
 * Attempt to extract the first servers[].url from a raw OpenAPI spec string.
 * Handles both JSON and YAML (regex-based, no full YAML parse needed).
 */
function extractBaseUrl(spec) {
  // JSON: look for "url": "https://..."
  try {
    const obj = JSON.parse(spec);
    const url = obj?.servers?.[0]?.url;
    if (url && typeof url === 'string') return url;
  } catch {}

  // YAML: crude regex for `url: https://...` (also handles `  - url: ...` list form)
  const m = spec.match(/^[\s\-]*url\s*:\s*(.+)$/m);
  if (m) return m[1].trim().replace(/^['"]|['"]$/g, '');

  return null;
}

/**
 * Ping a connector's base URL with a 3-second timeout.
 * Returns { id, name, url, status, responseTime, ok, error }
 */
async function pingConnector(connector) {
  const url = extractBaseUrl(connector.spec);
  const start = Date.now();

  if (!url) {
    return { id: connector.id, name: connector.name, url: null, status: null, responseTime: null, ok: false, error: 'No server URL in spec' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);

  try {
    const res = await fetch(url, { method: 'HEAD', signal: controller.signal });
    clearTimeout(timer);
    return {
      id: connector.id, name: connector.name, url,
      status: res.status, responseTime: Date.now() - start,
      ok: res.ok, error: null,
    };
  } catch (err) {
    clearTimeout(timer);
    const isTimeout = err.name === 'AbortError';
    return {
      id: connector.id, name: connector.name, url,
      status: null, responseTime: Date.now() - start,
      ok: false, error: isTimeout ? 'Timeout (3s)' : err.message,
    };
  }
}

module.exports = { extractBaseUrl, pingConnector };
