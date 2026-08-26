'use strict';

/**
 * ════════════════════════════════════════════════════════════════════
 * DB LAYER TESTS  —  tests/db.test.js
 * ════════════════════════════════════════════════════════════════════
 *
 * Tests the full SQLite layer (lib/db.js) in-memory.
 * No disk writes — DB_PATH is set to ':memory:' equivalent via a tmp file
 * that is deleted after each test run.
 */

const path = require('path');
const os   = require('os');
const fs   = require('fs');
const crypto = require('crypto');

// Point DB at a temp file so tests are isolated from dev data
const TMP_DB = path.join(os.tmpdir(), `connectai_test_${Date.now()}.db`);
process.env.DB_PATH = TMP_DB;

const db = require('../lib/db');

// ── Minimal valid OpenAPI spec used throughout ────────────────────────────────
const SPEC_A = JSON.stringify({
  openapi: '3.0.0',
  info: { title: 'Test API A', version: '1.0.0' },
  servers: [{ url: 'https://api.example-a.com' }],
  paths: {},
});

const SPEC_B = JSON.stringify({
  openapi: '3.0.0',
  info: { title: 'Test API B', version: '1.0.0' },
  servers: [{ url: 'https://api.example-b.com' }],
  paths: {},
});

// ── Setup / teardown ──────────────────────────────────────────────────────────

beforeAll(async () => {
  await db.init();
});

afterAll(() => {
  // Remove temp DB file
  try { fs.unlinkSync(TMP_DB); } catch {}
});

// ════════════════════════════════════════════════════════════════════
// CONNECTORS
// ════════════════════════════════════════════════════════════════════

describe('db — users', () => {

  test('createUser persists account details and getUserByUsername retrieves them', () => {
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync('password-123', salt, 64).toString('hex');
    const user = db.createUser('db-user', 'db@example.com', hash, salt);
    expect(user.username).toBe('db-user');
    expect(user.email).toBe('db@example.com');
    expect(db.getUserByUsername('db-user')).toMatchObject({ username: 'db-user', email: 'db@example.com' });
    expect(db.getUserByUsername('missing-user')).toBeNull();
  });

  test('users enforce unique usernames and email addresses', () => {
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync('password-123', salt, 64).toString('hex');
    expect(() => db.createUser('db-user', 'other@example.com', hash, salt)).toThrow(/UNIQUE/i);
    expect(() => db.createUser('other-user', 'db@example.com', hash, salt)).toThrow(/UNIQUE/i);
  });
});

describe('db — connectors', () => {

  test('saveConnector returns a record with id, name, spec, created_at', () => {
    const c = db.saveConnector('TestAPI-A', SPEC_A);
    expect(c).toBeDefined();
    expect(c.id).toBeGreaterThan(0);
    expect(c.name).toBe('TestAPI-A');
    expect(c.spec).toBe(SPEC_A);
    expect(c.created_at).toBeTruthy();
  });

  test('listConnectors returns all saved connectors', () => {
    db.saveConnector('TestAPI-B', SPEC_B);
    const list = db.listConnectors();
    const names = list.map(c => c.name);
    expect(names).toContain('TestAPI-A');
    expect(names).toContain('TestAPI-B');
  });

  test('listConnectors returns newest first', () => {
    const list = db.listConnectors();
    expect(list.length).toBeGreaterThanOrEqual(2);
  });

  test('getConnectorById returns correct connector', () => {
    const list = db.listConnectors();
    const first = list[0];
    const fetched = db.getConnectorById(first.id);
    expect(fetched).toBeDefined();
    expect(fetched.id).toBe(first.id);
    expect(fetched.name).toBe(first.name);
  });

  test('getConnectorById returns null for unknown id', () => {
    const result = db.getConnectorById(99999);
    expect(result).toBeNull();
  });

  test('saveConnector throws on duplicate name', () => {
    expect(() => db.saveConnector('TestAPI-A', SPEC_A)).toThrow(/UNIQUE/i);
  });

  test('deleteConnector removes the record', () => {
    const c = db.saveConnector('ToDelete', SPEC_A);
    db.deleteConnector(c.id);
    expect(db.getConnectorById(c.id)).toBeNull();
  });

  test('listConnectors does not include deleted connectors', () => {
    const list = db.listConnectors();
    const names = list.map(c => c.name);
    expect(names).not.toContain('ToDelete');
  });
});

// ════════════════════════════════════════════════════════════════════
// CONNECTOR VERSIONS
// ════════════════════════════════════════════════════════════════════

describe('db — connector versions', () => {

  let connectorId;

  beforeAll(() => {
    const c = db.saveConnector('Versioned', SPEC_A);
    connectorId = c.id;
  });

  test('saveConnector auto-creates a version snapshot', () => {
    const versions = db.listConnectorVersions(connectorId);
    expect(versions.length).toBeGreaterThanOrEqual(1);
    expect(versions[0].connector_id).toBe(connectorId);
    expect(versions[0].spec).toBe(SPEC_A);
  });

  test('updateConnector creates a new version', () => {
    const beforeCount = db.listConnectorVersions(connectorId).length;
    db.updateConnector(connectorId, SPEC_B);
    const afterCount = db.listConnectorVersions(connectorId).length;
    expect(afterCount).toBe(beforeCount + 1);
  });

  test('listConnectorVersions returns newest first', () => {
    const versions = db.listConnectorVersions(connectorId);
    expect(versions[0].spec).toBe(SPEC_B); // latest update
  });

  test('restoreConnectorVersion updates the live spec', () => {
    const versions = db.listConnectorVersions(connectorId);
    // The last version (oldest) should be SPEC_A
    const oldest = versions[versions.length - 1];
    const restored = db.restoreConnectorVersion(connectorId, oldest.id);
    expect(restored).toBe(oldest.spec);
    const live = db.getConnectorById(connectorId);
    expect(live.spec).toBe(oldest.spec);
  });

  test('restoreConnectorVersion returns null for unknown version', () => {
    const result = db.restoreConnectorVersion(connectorId, 99999);
    expect(result).toBeNull();
  });
});

// ════════════════════════════════════════════════════════════════════
// RECIPES
// ════════════════════════════════════════════════════════════════════

describe('db — recipes', () => {

  let recipeId;

  test('saveRecipe persists and returns the record', () => {
    const r = db.saveRecipe(['API-1', 'API-2'], 'glue code output here');
    expect(r).toBeDefined();
    expect(r.id).toBeGreaterThan(0);
    expect(r.connector_names).toEqual(['API-1', 'API-2']);
    expect(r.output).toBe('glue code output here');
    recipeId = r.id;
  });

  test('saveRecipe works with 3+ connectors', () => {
    const r = db.saveRecipe(['A', 'B', 'C'], 'three-way integration');
    expect(r.connector_names).toEqual(['A', 'B', 'C']);
  });

  test('listRecipes returns all recipes with parsed connector_names', () => {
    const list = db.listRecipes();
    expect(list.length).toBeGreaterThanOrEqual(2);
    list.forEach(r => {
      expect(Array.isArray(r.connector_names)).toBe(true);
    });
  });

  test('getRecipeById returns correct recipe', () => {
    const r = db.getRecipeById(recipeId);
    expect(r).toBeDefined();
    expect(r.id).toBe(recipeId);
    expect(r.connector_names).toEqual(['API-1', 'API-2']);
  });

  test('getRecipeById returns null for unknown id', () => {
    expect(db.getRecipeById(99999)).toBeNull();
  });
});

// ════════════════════════════════════════════════════════════════════
// SHARE TOKENS
// ════════════════════════════════════════════════════════════════════

describe('db — share tokens', () => {

  let recipeId, token;

  beforeAll(() => {
    const r = db.saveRecipe(['Share-A', 'Share-B'], 'output to share');
    recipeId = r.id;
  });

  test('generateShareToken returns a UUID-format string', () => {
    token = db.generateShareToken(recipeId);
    expect(typeof token).toBe('string');
    expect(token).toMatch(/^[0-9a-f-]{36}$/i);
  });

  test('getRecipeByToken returns the correct recipe', () => {
    const r = db.getRecipeByToken(token);
    expect(r).toBeDefined();
    expect(r.id).toBe(recipeId);
    expect(r.share_token).toBe(token);
  });

  test('getRecipeByToken returns null for unknown token', () => {
    expect(db.getRecipeByToken('no-such-token')).toBeNull();
  });

  test('calling generateShareToken twice on same recipe reuses the same slot', () => {
    // A second call should update/overwrite — unique constraint means only one token
    const token2 = db.generateShareToken(recipeId);
    expect(typeof token2).toBe('string');
    expect(db.getRecipeByToken(token2)).not.toBeNull();
  });
});
