'use strict';

/**
 * ════════════════════════════════════════════════════════════════════
 * SCANNER MODULE TESTS  —  tests/scanner.test.js
 * ════════════════════════════════════════════════════════════════════
 *
 * Tests lib/scanner.js: OpenAPI file discovery and heuristic detection.
 * Uses a real temp directory with fixture files — no mocking needed.
 */

const fs   = require('fs');
const path = require('path');
const os   = require('os');
const { scanDirectory } = require('../lib/scanner');

// ── Fixture helpers ───────────────────────────────────────────────────────────

let TMP_DIR;

function write(relPath, content) {
  const full = path.join(TMP_DIR, relPath);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, 'utf8');
}

beforeEach(() => {
  TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cai_scan_'));
});

afterEach(() => {
  fs.rmSync(TMP_DIR, { recursive: true, force: true });
});

// ── Fixture specs ─────────────────────────────────────────────────────────────

const VALID_JSON_SPEC = JSON.stringify({
  openapi: '3.0.0',
  info: { title: 'Widget API', version: '1.0.0' },
  paths: {},
});

const VALID_YAML_SPEC = `openapi: "3.0.0"\ninfo:\n  title: Gadget API\n  version: "1.0.0"\npaths: {}\n`;

const SWAGGER_2_SPEC = JSON.stringify({
  swagger: '2.0',
  info: { title: 'Old API', version: '1.0.0' },
  paths: {},
});

const NOT_A_SPEC = JSON.stringify({ name: 'connectai', version: '1.0.0', scripts: {} });

// ════════════════════════════════════════════════════════════════════
// Basic detection
// ════════════════════════════════════════════════════════════════════

describe('scanDirectory — detection', () => {

  test('finds a valid OpenAPI 3 JSON spec', () => {
    write('api.json', VALID_JSON_SPEC);
    const results = scanDirectory(TMP_DIR);
    expect(results).toHaveLength(1);
    expect(results[0].name).toBe('api');
    expect(results[0].spec).toBe(VALID_JSON_SPEC);
    expect(results[0].filePath).toContain('api.json');
  });

  test('finds a valid YAML spec (.yaml extension)', () => {
    write('gadget.yaml', VALID_YAML_SPEC);
    const results = scanDirectory(TMP_DIR);
    expect(results).toHaveLength(1);
    expect(results[0].name).toBe('gadget');
  });

  test('finds a .yml extension spec', () => {
    write('gadget.yml', VALID_YAML_SPEC);
    const results = scanDirectory(TMP_DIR);
    expect(results.map(r => r.name)).toContain('gadget');
  });

  test('detects Swagger 2.0 spec (swagger key)', () => {
    write('old-api.json', SWAGGER_2_SPEC);
    const results = scanDirectory(TMP_DIR);
    expect(results).toHaveLength(1);
    expect(results[0].name).toBe('old-api');
  });

  test('ignores a plain JSON file that is not an OpenAPI spec', () => {
    write('package.json', NOT_A_SPEC);
    const results = scanDirectory(TMP_DIR);
    expect(results).toHaveLength(0);
  });

  test('ignores files with non-spec extensions (.txt, .js, .md)', () => {
    write('notes.txt', 'openapi: 3.0.0\n');
    write('server.js', '// not a spec');
    const results = scanDirectory(TMP_DIR);
    expect(results).toHaveLength(0);
  });

  test('returns empty array for an empty directory', () => {
    const results = scanDirectory(TMP_DIR);
    expect(results).toEqual([]);
  });
});

// ════════════════════════════════════════════════════════════════════
// Recursive walking
// ════════════════════════════════════════════════════════════════════

describe('scanDirectory — recursive walking', () => {

  test('finds specs in nested subdirectories', () => {
    write('src/api/v1/spec.json', VALID_JSON_SPEC);
    const results = scanDirectory(TMP_DIR);
    expect(results).toHaveLength(1);
    expect(results[0].name).toBe('spec');
  });

  test('finds multiple specs at different depths', () => {
    write('root.json', VALID_JSON_SPEC);          // name → 'root'
    write('nested/sub.json', SWAGGER_2_SPEC);     // name → 'sub'
    write('deep/a/b/c/micro.yaml', VALID_YAML_SPEC); // name → 'micro'
    const results = scanDirectory(TMP_DIR);
    expect(results).toHaveLength(3);
    const names = results.map(r => r.name).sort();
    expect(names).toEqual(['micro', 'root', 'sub']);
  });

  test('skips node_modules directory', () => {
    write('node_modules/some-pkg/api.json', VALID_JSON_SPEC);
    const results = scanDirectory(TMP_DIR);
    expect(results).toHaveLength(0);
  });

  test('skips .git directory', () => {
    write('.git/hooks/spec.json', VALID_JSON_SPEC);
    const results = scanDirectory(TMP_DIR);
    expect(results).toHaveLength(0);
  });

  test('skips dist and build directories', () => {
    write('dist/compiled.json', VALID_JSON_SPEC);
    write('build/output.json', VALID_JSON_SPEC);
    const results = scanDirectory(TMP_DIR);
    expect(results).toHaveLength(0);
  });

  test('returns correct name (filename without extension)', () => {
    write('src/stripe-openapi.json', VALID_JSON_SPEC);
    const results = scanDirectory(TMP_DIR);
    expect(results[0].name).toBe('stripe-openapi');
  });
});

// ════════════════════════════════════════════════════════════════════
// Edge cases
// ════════════════════════════════════════════════════════════════════

describe('scanDirectory — edge cases', () => {

  test('handles unreadable file gracefully (no throw)', () => {
    write('readable.json', VALID_JSON_SPEC);
    // Write a bad JSON file
    write('broken.json', '{ not valid json at all ][[[');
    expect(() => scanDirectory(TMP_DIR)).not.toThrow();
  });

  test('does not return broken JSON file as result', () => {
    write('broken.json', '{ not valid json ');
    const results = scanDirectory(TMP_DIR);
    expect(results).toHaveLength(0);
  });

  test('handles non-existent directory gracefully', () => {
    expect(() => scanDirectory('/nonexistent/path/xyz')).not.toThrow();
    const results = scanDirectory('/nonexistent/path/xyz');
    expect(results).toEqual([]);
  });
});
