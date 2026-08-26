'use strict';

const fs   = require('fs');
const path = require('path');

const OPENAPI_KEYS = new Set(['openapi', 'swagger']);

/**
 * Heuristically detect whether a parsed object looks like an OpenAPI spec.
 */
function isOpenApiObject(obj) {
  if (!obj || typeof obj !== 'object') return false;
  return OPENAPI_KEYS.has(Object.keys(obj).find(k => OPENAPI_KEYS.has(k)));
}

/**
 * Try to parse a file as JSON or minimal YAML (key: value pairs only).
 * Returns the parsed object or null.
 */
function parseSpec(content) {
  // Try JSON first
  try { return JSON.parse(content); } catch {}
  // Minimal YAML root-key detection (no full YAML parser needed)
  for (const line of content.split('\n').slice(0, 10)) {
    const m = line.match(/^(openapi|swagger)\s*:/i);
    if (m) return { openapi: true, _raw: content };
  }
  return null;
}

/**
 * Recursively walk a directory and return all files whose content
 * matches an OpenAPI heuristic.
 * @returns Array<{ name: string, spec: string, filePath: string }>
 */
function scanDirectory(dir) {
  const results = [];
  const exts = new Set(['.json', '.yaml', '.yml']);

  function walk(current) {
    let entries;
    try { entries = fs.readdirSync(current, { withFileTypes: true }); }
    catch { return; }

    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        // Skip common non-source dirs
        if (['node_modules', '.git', 'dist', 'build', '.next'].includes(entry.name)) continue;
        walk(full);
      } else if (entry.isFile() && exts.has(path.extname(entry.name).toLowerCase())) {
        try {
          const content = fs.readFileSync(full, 'utf8');
          const parsed = parseSpec(content);
          if (parsed && isOpenApiObject(parsed)) {
            // Use filename (without extension) as connector name
            const name = path.basename(entry.name, path.extname(entry.name));
            results.push({ name, spec: content, filePath: full });
          }
        } catch {}
      }
    }
  }

  walk(dir);
  return results;
}

module.exports = { scanDirectory };
