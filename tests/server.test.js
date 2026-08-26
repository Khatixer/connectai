'use strict';

/**
 * ════════════════════════════════════════════════════════════════════
 * SERVER INTEGRATION TESTS  —  tests/server.test.js
 * ════════════════════════════════════════════════════════════════════
 *
 * HTTP-level integration tests for every Express endpoint using
 * supertest.  All external dependencies (db, codegen, health, scanner,
 * fetch, chokidar) are Jest-mocked so tests run offline, instantly,
 * and without side-effects.
 *
 * Sections:
 *   1. Auth endpoints            (login, logout, session guard)
 *   2. Public pages              (/, /login, /share/:tok)
 *   3. Generate endpoints        (POST /api/generate/:type)
 *   4. Connector CRUD            (GET/POST/DELETE /api/connectors)
 *   5. Connector versions        (GET/POST versions + restore)
 *   6. Connector scan            (POST /api/connectors/scan)
 *   7. Connector watcher         (POST/DELETE /api/connectors/watch)
 *   8. Recipe endpoints          (GET/POST /api/recipes)
 *   9. Recipe share              (POST /api/recipes/:id/share)
 *  10. Recipe dry-run            (POST /api/recipes/:id/run)
 *  11. Public share read         (GET /api/share/:token)
 *  12. Diff endpoint             (POST /api/diff)
 *  13. Chat endpoint             (POST /api/chat)
 *  14. Health endpoint           (GET /api/health)
 *  15. Export endpoint           (POST /api/export)
 *  16. Templates endpoints       (GET /api/templates, POST /api/templates/:id/use)
 *  17. Fetch-spec endpoint       (POST /api/fetch-spec)
 * ════════════════════════════════════════════════════════════════════
 */

const request = require('supertest');
const os      = require('os');
const fs      = require('fs');
const path    = require('path');

// ── 1. Mock heavy / external modules BEFORE requiring server ──────────────────

// db — synchronous mock (no sql.js WASM needed)
jest.mock('../lib/db', () => ({
  init:                    jest.fn().mockResolvedValue(undefined),
  saveConnector:           jest.fn(),
  updateConnector:         jest.fn(),
  listConnectors:          jest.fn().mockReturnValue([]),
  deleteConnector:         jest.fn(),
  getConnectorById:        jest.fn().mockReturnValue(null),
  saveConnectorVersion:    jest.fn(),
  listConnectorVersions:   jest.fn().mockReturnValue([]),
  restoreConnectorVersion: jest.fn().mockReturnValue(null),
  saveRecipe:              jest.fn(),
  listRecipes:             jest.fn().mockReturnValue([]),
  getRecipeById:           jest.fn().mockReturnValue(null),
  generateShareToken:      jest.fn().mockReturnValue('mock-token-uuid'),
  getRecipeByToken:        jest.fn().mockReturnValue(null),
  createUser:              jest.fn(),
  getUserByUsername:       jest.fn().mockReturnValue(null),
}));

// codegen — async generators that yield one chunk then stop
jest.mock('../lib/codegen', () => {
  async function* mockGen() { yield 'mock chunk'; }
  return {
    streamClientCode: jest.fn(mockGen),
    streamDocs:       jest.fn(mockGen),
    streamTests:      jest.fn(mockGen),
    streamRecipe:     jest.fn(mockGen),
    streamDiff:       jest.fn(mockGen),
    streamChat:       jest.fn(mockGen),
    streamDryRun:     jest.fn(mockGen),
  };
});

// health — always returns ok result
jest.mock('../lib/health', () => ({
  extractBaseUrl: jest.fn().mockReturnValue('https://api.example.com'),
  pingConnector:  jest.fn().mockResolvedValue({
    id: 1, name: 'Test', ok: true, status: 200,
    url: 'https://api.example.com', responseTime: 42, error: null,
  }),
}));

// scanner — returns empty array by default
jest.mock('../lib/scanner', () => ({
  scanDirectory: jest.fn().mockReturnValue([]),
}));

// chokidar — stub watcher so no real FS watching
jest.mock('chokidar', () => ({
  watch: jest.fn(() => ({
    on:    jest.fn().mockReturnThis(),
    close: jest.fn(),
  })),
}));

// global fetch — mock for /api/fetch-spec
global.fetch = jest.fn();

// ── 2. Require app AFTER mocks are in place ───────────────────────────────────

const db      = require('../lib/db');
const codegen = require('../lib/codegen');
const health  = require('../lib/health');
const scanner = require('../lib/scanner');
const { app } = require('../server');

// ── Helper: log in and return a supertest agent with session cookie ────────────
async function loginAgent() {
  const agent = request.agent(app);
  await agent
    .post('/api/auth/login')
    .send({ username: 'admin', password: 'connectai' })
    .expect(200);
  return agent;
}

// ── Helper: parse SSE body into text chunks (strips "data: " prefix) ──────────
function parseSseBody(text) {
  return text
    .split('\n')
    .filter(l => l.startsWith('data: '))
    .map(l => l.slice(6));
}

// ════════════════════════════════════════════════════════════════════
// 1. AUTH ENDPOINTS
// ════════════════════════════════════════════════════════════════════

describe('POST /api/auth/login', () => {

  test('returns 200 + ok:true with correct credentials', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ username: 'admin', password: 'connectai' });
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
  });

  test('returns 401 with wrong password', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ username: 'admin', password: 'wrong' });
    expect(res.status).toBe(401);
    expect(res.body.error).toMatch(/invalid/i);
  });

  test('returns 401 with wrong username', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ username: 'hacker', password: 'connectai' });
    expect(res.status).toBe(401);
  });

  test('returns 401 with empty body', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({});
    expect(res.status).toBe(401);
  });
});

describe('POST /api/auth/signup', () => {

  beforeEach(() => {
    db.createUser.mockClear();
  });

  test('creates a user, starts a session, and never returns the password', async () => {
    db.createUser.mockImplementationOnce((username, email, passwordHash, passwordSalt) => ({
      id: 1, username, email, password_hash: passwordHash, password_salt: passwordSalt,
    }));
    const agent = request.agent(app);
    const res = await agent.post('/api/auth/signup').send({
      username: 'new-user', email: 'new@example.com', password: 'strong-password',
    });
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ ok: true, username: 'new-user' });
    expect(db.createUser).toHaveBeenCalledWith(
      'new-user', 'new@example.com', expect.any(String), expect.any(String)
    );
    expect((await agent.get('/app')).status).toBe(200);
  });

  test('rejects invalid signup details', async () => {
    const res = await request(app).post('/api/auth/signup').send({
      username: 'ab', email: 'not-an-email', password: 'short',
    });
    expect(res.status).toBe(400);
    expect(db.createUser).not.toHaveBeenCalled();
  });
});

describe('POST /api/auth/logout', () => {

  test('returns ok:true', async () => {
    const agent = await loginAgent();
    const res   = await agent.post('/api/auth/logout');
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
  });

  test('after logout, protected routes return 401 (JSON client)', async () => {
    const agent = await loginAgent();
    await agent.post('/api/auth/logout');
    // Set Accept: application/json so requireAuth returns 401 instead of redirecting
    const res = await agent
      .get('/api/connectors')
      .set('Accept', 'application/json');
    expect(res.status).toBe(401);
  });
});

describe('GET /api/auth/me', () => {
  test('returns the current session username', async () => {
    const agent = await loginAgent();
    const res = await agent.get('/api/auth/me');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ username: 'admin' });
  });

  test('requires authentication', async () => {
    const res = await request(app).get('/api/auth/me').set('Accept', 'application/json');
    expect(res.status).toBe(401);
  });
});

describe('Auth guard — unauthenticated /api/* requests', () => {

  test('GET /api/connectors without session → 401 JSON', async () => {
    // Explicitly request JSON so requireAuth doesn't redirect the browser
    const res = await request(app)
      .get('/api/connectors')
      .set('Accept', 'application/json');
    expect(res.status).toBe(401);
    expect(res.body.error).toMatch(/unauthorised/i);
  });

  test('POST /api/connectors without session → 401', async () => {
    const res = await request(app)
      .post('/api/connectors')
      .set('Accept', 'application/json')
      .send({ name: 'x', spec: 'y' });
    expect(res.status).toBe(401);
  });

  test('/api/auth/* is exempt from the guard — bad creds return error, not session-guard', async () => {
    // The login endpoint does NOT check for an existing session; it only validates credentials.
    // Wrong credentials produce a 401 with "invalid" message (not "Unauthorised. Please sign in.").
    const res = await request(app)
      .post('/api/auth/login')
      .send({ username: 'admin', password: 'wrong' });
    expect(res.status).toBe(401);
    // The error is about credentials, NOT about missing session
    expect(res.body.error).toMatch(/invalid/i);
    expect(res.body.error).not.toMatch(/unauthorised/i);
  });
});

// ════════════════════════════════════════════════════════════════════
// 2. PUBLIC PAGES
// ════════════════════════════════════════════════════════════════════

describe('Public HTML pages', () => {

  test('GET / returns 200 HTML (landing page)', async () => {
    const res = await request(app).get('/');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/html/);
  });

  test('GET /login returns 200 HTML', async () => {
    const res = await request(app).get('/login');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/html/);
  });

  test('GET /share/:tok returns 200 HTML (no auth)', async () => {
    const res = await request(app).get('/share/any-token-here');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/html/);
  });

  test('GET /app without auth redirects to /login', async () => {
    const res = await request(app).get('/app');
    // requireAuth redirects HTML requests
    expect([302, 301]).toContain(res.status);
    expect(res.headers.location).toMatch(/login/);
  });

  test('GET /app with auth returns 200 HTML', async () => {
    const agent = await loginAgent();
    const res   = await agent.get('/app');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/html/);
  });
});

// ════════════════════════════════════════════════════════════════════
// 3. GENERATE ENDPOINTS
// ════════════════════════════════════════════════════════════════════

describe('POST /api/generate/:type', () => {

  let agent;
  beforeAll(async () => { agent = await loginAgent(); });

  test('type=client opens SSE and streams chunks', async () => {
    codegen.streamClientCode.mockImplementationOnce(async function* () {
      yield 'line1\nline2';
    });
    const res = await agent
      .post('/api/generate/client')
      .send({ spec: 'openapi: "3.0"' });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/event-stream/);
    const chunks = parseSseBody(res.text);
    expect(chunks).toContain('line1\\nline2');   // newlines escaped
    expect(chunks).toContain('[DONE]');
  });

  test('type=docs opens SSE and streams chunks', async () => {
    const res = await agent
      .post('/api/generate/docs')
      .send({ spec: 'openapi: "3.0"' });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/event-stream/);
    expect(parseSseBody(res.text)).toContain('[DONE]');
  });

  test('type=tests opens SSE and streams chunks', async () => {
    const res = await agent
      .post('/api/generate/tests')
      .send({ spec: 'openapi: "3.0"' });
    expect(res.status).toBe(200);
    expect(parseSseBody(res.text)).toContain('[DONE]');
  });

  test('unknown type returns 400', async () => {
    const res = await agent
      .post('/api/generate/unknown')
      .send({ spec: 'openapi: "3.0"' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/unknown type/i);
  });

  test('missing spec returns 400', async () => {
    const res = await agent
      .post('/api/generate/client')
      .send({});
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/"spec"/);
  });

  test('whitespace-only spec returns 400', async () => {
    const res = await agent
      .post('/api/generate/client')
      .send({ spec: '   ' });
    expect(res.status).toBe(400);
  });

  test('codegen error is forwarded as [ERROR] SSE event', async () => {
    codegen.streamClientCode.mockImplementationOnce(async function* () {
      throw new Error('Gemini quota exceeded');
    });
    const res = await agent
      .post('/api/generate/client')
      .send({ spec: 'openapi: "3.0"' });
    expect(res.status).toBe(200); // SSE stream already opened
    expect(res.text).toContain('[ERROR] Gemini quota exceeded');
    expect(res.text).toContain('[DONE]');
  });
});

// ════════════════════════════════════════════════════════════════════
// 4. CONNECTOR CRUD
// ════════════════════════════════════════════════════════════════════

describe('GET /api/connectors', () => {

  let agent;
  beforeAll(async () => { agent = await loginAgent(); });

  test('returns array of connectors', async () => {
    db.listConnectors.mockReturnValueOnce([
      { id: 1, name: 'Stripe', spec: '{}', created_at: '2024-01-01' },
    ]);
    const res = await agent.get('/api/connectors');
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body[0].name).toBe('Stripe');
  });

  test('returns empty array when no connectors saved', async () => {
    db.listConnectors.mockReturnValueOnce([]);
    const res = await agent.get('/api/connectors');
    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });
});

describe('POST /api/connectors', () => {

  let agent;
  beforeAll(async () => { agent = await loginAgent(); });

  beforeEach(() => {
    db.saveConnector.mockReturnValue({ id: 10, name: 'NewAPI', spec: '{}', created_at: '2024-01-01' });
  });

  test('201 with valid name+spec', async () => {
    const res = await agent
      .post('/api/connectors')
      .send({ name: 'NewAPI', spec: '{"openapi":"3.0"}' });
    expect(res.status).toBe(201);
    expect(res.body.id).toBe(10);
    expect(res.body.name).toBe('NewAPI');
  });

  test('400 when name is missing', async () => {
    const res = await agent
      .post('/api/connectors')
      .send({ spec: '{}' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/"name"/);
  });

  test('400 when spec is missing', async () => {
    const res = await agent
      .post('/api/connectors')
      .send({ name: 'X' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/"spec"/);
  });

  test('409 on duplicate name (UNIQUE constraint error)', async () => {
    db.saveConnector.mockImplementationOnce(() => {
      const e = new Error('UNIQUE constraint failed: connectors.name');
      throw e;
    });
    const res = await agent
      .post('/api/connectors')
      .send({ name: 'NewAPI', spec: '{}' });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/already exists/i);
  });
});

describe('DELETE /api/connectors/:id', () => {

  let agent;
  beforeAll(async () => { agent = await loginAgent(); });

  test('204 on successful deletion', async () => {
    db.deleteConnector.mockReturnValueOnce(undefined);
    const res = await agent.delete('/api/connectors/5');
    expect(res.status).toBe(204);
  });
});

// ════════════════════════════════════════════════════════════════════
// 5. CONNECTOR VERSIONS
// ════════════════════════════════════════════════════════════════════

describe('GET /api/connectors/:id/versions', () => {

  let agent;
  beforeAll(async () => { agent = await loginAgent(); });

  test('returns list of versions', async () => {
    db.listConnectorVersions.mockReturnValueOnce([
      { id: 3, connector_id: 1, spec: '{}', created_at: '2024-01-02' },
      { id: 1, connector_id: 1, spec: '{}', created_at: '2024-01-01' },
    ]);
    const res = await agent.get('/api/connectors/1/versions');
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body.length).toBe(2);
  });
});

describe('POST /api/connectors/:id/versions/:vid/restore', () => {

  let agent;
  beforeAll(async () => { agent = await loginAgent(); });

  test('200 ok:true when version exists', async () => {
    db.restoreConnectorVersion.mockReturnValueOnce('{"openapi":"3.0"}');
    const res = await agent.post('/api/connectors/1/versions/3/restore');
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
  });

  test('404 when version not found', async () => {
    db.restoreConnectorVersion.mockReturnValueOnce(null);
    const res = await agent.post('/api/connectors/1/versions/999/restore');
    expect(res.status).toBe(404);
    expect(res.body.error).toMatch(/version not found/i);
  });
});

// ════════════════════════════════════════════════════════════════════
// 6. CONNECTOR SCAN
// ════════════════════════════════════════════════════════════════════

describe('POST /api/connectors/scan', () => {

  let agent, tmpDir;
  beforeAll(async () => {
    agent  = await loginAgent();
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'connectai_scan_'));
  });
  afterAll(() => {
    try { fs.rmdirSync(tmpDir); } catch {}
  });

  test('400 when directory field is missing', async () => {
    const res = await agent.post('/api/connectors/scan').send({});
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/"directory"/);
  });

  test('400 when directory does not exist', async () => {
    const res = await agent
      .post('/api/connectors/scan')
      .send({ directory: '/totally/fake/path/xyz' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/does not exist/i);
  });

  test('returns imported/skipped/errors summary for real dir', async () => {
    scanner.scanDirectory.mockReturnValueOnce([
      { name: 'ScanAPI', spec: '{"openapi":"3.0"}' },
    ]);
    db.saveConnector.mockReturnValueOnce({ id: 99, name: 'ScanAPI', spec: '{}', created_at: '' });

    const res = await agent
      .post('/api/connectors/scan')
      .send({ directory: tmpDir });
    expect(res.status).toBe(200);
    expect(res.body.imported).toBe(1);
    expect(res.body.skipped).toBe(0);
    expect(res.body.errors).toEqual([]);
  });

  test('counts duplicates as skipped', async () => {
    scanner.scanDirectory.mockReturnValueOnce([
      { name: 'Dupe', spec: '{}' },
    ]);
    db.saveConnector.mockImplementationOnce(() => {
      throw new Error('UNIQUE constraint failed: connectors.name');
    });

    const res = await agent
      .post('/api/connectors/scan')
      .send({ directory: tmpDir });
    expect(res.status).toBe(200);
    expect(res.body.skipped).toBe(1);
    expect(res.body.imported).toBe(0);
  });
});

// ════════════════════════════════════════════════════════════════════
// 7. CONNECTOR WATCHER
// ════════════════════════════════════════════════════════════════════

describe('POST /api/connectors/watch', () => {

  let agent;
  beforeAll(async () => { agent = await loginAgent(); });

  test('400 when directory missing', async () => {
    const res = await agent.post('/api/connectors/watch').send({});
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/"directory"/);
  });

  test('200 ok:true with a directory', async () => {
    const res = await agent
      .post('/api/connectors/watch')
      .send({ directory: os.tmpdir() });
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.directory).toBe(os.tmpdir());
  });
});

describe('DELETE /api/connectors/watch', () => {

  let agent;
  beforeAll(async () => { agent = await loginAgent(); });

  test('200 ok:true — stops watcher and confirms', async () => {
    const res = await agent.delete('/api/connectors/watch');
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
  });
});

// ════════════════════════════════════════════════════════════════════
// 8. RECIPE ENDPOINTS
// ════════════════════════════════════════════════════════════════════

describe('GET /api/recipes', () => {

  let agent;
  beforeAll(async () => { agent = await loginAgent(); });

  test('returns array of recipes', async () => {
    db.listRecipes.mockReturnValueOnce([
      { id: 1, connector_names: ['A', 'B'], output: 'recipe text', share_token: null, created_at: '' },
    ]);
    const res = await agent.get('/api/recipes');
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body[0].connector_names).toEqual(['A', 'B']);
  });
});

describe('POST /api/recipes', () => {

  let agent;
  beforeAll(async () => { agent = await loginAgent(); });

  test('400 when connectorIds is not an array', async () => {
    const res = await agent.post('/api/recipes').send({ connectorIds: 'abc' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/array/i);
  });

  test('400 when connectorIds has fewer than 2 entries', async () => {
    const res = await agent.post('/api/recipes').send({ connectorIds: [1] });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/≥ 2/);
  });

  test('404 when a connector id is not found', async () => {
    db.getConnectorById.mockReturnValue(null);
    const res = await agent.post('/api/recipes').send({ connectorIds: [1, 2] });
    expect(res.status).toBe(404);
    expect(res.body.error).toMatch(/not found/i);
  });

  test('streams SSE recipe and saves to DB', async () => {
    db.getConnectorById
      .mockReturnValueOnce({ id: 1, name: 'StripeAPI', spec: '{"openapi":"3.0"}' })
      .mockReturnValueOnce({ id: 2, name: 'SlackAPI',  spec: '{"openapi":"3.0"}' });
    db.saveRecipe.mockReturnValueOnce({
      id: 7, connector_names: ['StripeAPI', 'SlackAPI'], output: 'mock chunk', share_token: null, created_at: '',
    });

    const res = await agent.post('/api/recipes').send({ connectorIds: [1, 2] });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/event-stream/);
    const chunks = parseSseBody(res.text);
    expect(chunks).toContain('mock chunk');
    expect(chunks).toContain('[DONE]');
    expect(db.saveRecipe).toHaveBeenCalled();
  });
});

// ════════════════════════════════════════════════════════════════════
// 9. RECIPE SHARE
// ════════════════════════════════════════════════════════════════════

describe('POST /api/recipes/:id/share', () => {

  let agent;
  beforeAll(async () => { agent = await loginAgent(); });

  test('404 when recipe not found', async () => {
    db.getRecipeById.mockReturnValueOnce(null);
    const res = await agent.post('/api/recipes/99/share');
    expect(res.status).toBe(404);
    expect(res.body.error).toMatch(/not found/i);
  });

  test('returns existing token if already present', async () => {
    db.getRecipeById.mockReturnValueOnce({
      id: 5, connector_names: ['A', 'B'], output: '', share_token: 'existing-token', created_at: '',
    });
    const res = await agent.post('/api/recipes/5/share');
    expect(res.status).toBe(200);
    expect(res.body.token).toBe('existing-token');
    expect(res.body.url).toBe('/share/existing-token');
  });

  test('generates new token when share_token is null', async () => {
    db.getRecipeById.mockReturnValueOnce({
      id: 6, connector_names: ['A', 'B'], output: '', share_token: null, created_at: '',
    });
    db.generateShareToken.mockReturnValueOnce('brand-new-token');
    const res = await agent.post('/api/recipes/6/share');
    expect(res.status).toBe(200);
    expect(res.body.token).toBe('brand-new-token');
    expect(res.body.url).toBe('/share/brand-new-token');
  });
});

// ════════════════════════════════════════════════════════════════════
// 10. RECIPE DRY-RUN
// ════════════════════════════════════════════════════════════════════

describe('POST /api/recipes/:id/run', () => {

  let agent;
  beforeAll(async () => { agent = await loginAgent(); });

  test('404 when recipe not found', async () => {
    db.getRecipeById.mockReturnValueOnce(null);
    const res = await agent.post('/api/recipes/99/run');
    expect(res.status).toBe(404);
    expect(res.body.error).toMatch(/not found/i);
  });

  test('streams SSE dry-run output', async () => {
    db.getRecipeById.mockReturnValueOnce({
      id: 3, connector_names: ['A', 'B'], output: 'recipe output', share_token: null, created_at: '',
    });
    const res = await agent.post('/api/recipes/3/run');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/event-stream/);
    expect(parseSseBody(res.text)).toContain('[DONE]');
  });

  test('forwards codegen error as [ERROR] SSE event', async () => {
    db.getRecipeById.mockReturnValueOnce({
      id: 4, connector_names: ['A', 'B'], output: 'x', share_token: null, created_at: '',
    });
    codegen.streamDryRun.mockImplementationOnce(async function* () {
      throw new Error('dry run failed');
    });
    const res = await agent.post('/api/recipes/4/run');
    expect(res.text).toContain('[ERROR] dry run failed');
    expect(res.text).toContain('[DONE]');
  });
});

// ════════════════════════════════════════════════════════════════════
// 11. PUBLIC SHARE READ
// ════════════════════════════════════════════════════════════════════

describe('GET /api/share/:token', () => {

  // Note: /api/share/:token IS covered by the session auth guard.
  // Tests use an authed agent. The public-facing share UI is at /share/:tok (no /api prefix).
  let agent;
  beforeAll(async () => { agent = await loginAgent(); });

  test('404 for unknown token', async () => {
    db.getRecipeByToken.mockReturnValueOnce(null);
    const res = await agent.get('/api/share/bad-token');
    expect(res.status).toBe(404);
    expect(res.body.error).toMatch(/not found/i);
  });

  test('returns recipe JSON for valid token', async () => {
    db.getRecipeByToken.mockReturnValueOnce({
      id: 8, connector_names: ['A', 'B'], output: 'shared output',
      share_token: 'good-token', created_at: '',
    });
    const res = await agent.get('/api/share/good-token');
    expect(res.status).toBe(200);
    expect(res.body.id).toBe(8);
    expect(res.body.share_token).toBe('good-token');
  });
});

// ════════════════════════════════════════════════════════════════════
// 12. DIFF ENDPOINT
// ════════════════════════════════════════════════════════════════════

describe('POST /api/diff', () => {

  let agent;
  beforeAll(async () => { agent = await loginAgent(); });

  test('400 when specOld is missing', async () => {
    const res = await agent.post('/api/diff').send({ specNew: 'x' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/"specOld"/);
  });

  test('400 when specNew is missing', async () => {
    const res = await agent.post('/api/diff').send({ specOld: 'x' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/"specNew"/);
  });

  test('streams SSE diff result', async () => {
    const res = await agent
      .post('/api/diff')
      .send({ specOld: 'spec v1', specNew: 'spec v2' });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/event-stream/);
    const chunks = parseSseBody(res.text);
    expect(chunks).toContain('mock chunk');
    expect(chunks).toContain('[DONE]');
  });

  test('forwards codegen error as [ERROR] SSE event', async () => {
    codegen.streamDiff.mockImplementationOnce(async function* () {
      throw new Error('diff error');
    });
    const res = await agent
      .post('/api/diff')
      .send({ specOld: 'old', specNew: 'new' });
    expect(res.text).toContain('[ERROR] diff error');
    expect(res.text).toContain('[DONE]');
  });
});

// ════════════════════════════════════════════════════════════════════
// 13. CHAT ENDPOINT
// ════════════════════════════════════════════════════════════════════

describe('POST /api/chat', () => {

  let agent;
  beforeAll(async () => { agent = await loginAgent(); });

  test('400 when spec is missing', async () => {
    const res = await agent.post('/api/chat').send({ message: 'hi' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/"spec"/);
  });

  test('400 when message is missing', async () => {
    const res = await agent.post('/api/chat').send({ spec: '{}' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/"message"/);
  });

  test('streams SSE chat response', async () => {
    const res = await agent.post('/api/chat').send({
      spec: '{"openapi":"3.0"}',
      message: 'What endpoints exist?',
      history: [],
    });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/event-stream/);
    expect(parseSseBody(res.text)).toContain('[DONE]');
  });

  test('works without history field (defaults to [])', async () => {
    const res = await agent.post('/api/chat').send({
      spec: '{"openapi":"3.0"}',
      message: 'help',
    });
    expect(res.status).toBe(200);
    expect(codegen.streamChat).toHaveBeenCalledWith(
      '{"openapi":"3.0"}',
      [],
      'help',
    );
  });

  test('forwards codegen error as [ERROR] SSE event', async () => {
    codegen.streamChat.mockImplementationOnce(async function* () {
      throw new Error('chat failed');
    });
    const res = await agent.post('/api/chat').send({ spec: '{}', message: 'x' });
    expect(res.text).toContain('[ERROR] chat failed');
    expect(res.text).toContain('[DONE]');
  });
});

// ════════════════════════════════════════════════════════════════════
// 14. HEALTH ENDPOINT
// ════════════════════════════════════════════════════════════════════

describe('GET /api/health', () => {

  let agent;
  beforeAll(async () => { agent = await loginAgent(); });

  test('streams one JSON event per connector + [DONE]', async () => {
    db.listConnectors.mockReturnValueOnce([
      { id: 1, name: 'StripeAPI', spec: '{"openapi":"3.0","servers":[{"url":"https://api.stripe.com"}]}' },
      { id: 2, name: 'SlackAPI',  spec: '{"openapi":"3.0","servers":[{"url":"https://slack.com/api"}]}' },
    ]);
    health.pingConnector
      .mockResolvedValueOnce({ id: 1, name: 'StripeAPI', ok: true,  status: 200, url: 'https://api.stripe.com', responseTime: 55, error: null })
      .mockResolvedValueOnce({ id: 2, name: 'SlackAPI',  ok: false, status: 503, url: 'https://slack.com/api',  responseTime: 100, error: null });

    const res = await agent.get('/api/health');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/event-stream/);

    const events = parseSseBody(res.text).filter(c => c !== '[DONE]');
    expect(events.length).toBe(2);
    const first = JSON.parse(events[0]);
    expect(first.name).toBe('StripeAPI');
    expect(first.ok).toBe(true);
  });

  test('returns just [DONE] when no connectors exist', async () => {
    db.listConnectors.mockReturnValueOnce([]);
    const res = await agent.get('/api/health');
    expect(res.status).toBe(200);
    expect(parseSseBody(res.text)).toEqual(['[DONE]']);
  });

  test('forwards health error as [ERROR] SSE event', async () => {
    db.listConnectors.mockReturnValueOnce([{ id: 1, name: 'Bad', spec: '{}' }]);
    health.pingConnector.mockRejectedValueOnce(new Error('health check exploded'));
    const res = await agent.get('/api/health');
    expect(res.text).toContain('[ERROR] health check exploded');
    expect(res.text).toContain('[DONE]');
  });
});

// ════════════════════════════════════════════════════════════════════
// 15. EXPORT ENDPOINT
// ════════════════════════════════════════════════════════════════════

describe('POST /api/export', () => {

  let agent;
  beforeAll(async () => { agent = await loginAgent(); });

  test('400 when spec is missing', async () => {
    const res = await agent.post('/api/export').send({ name: 'MyAPI' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/"spec"/);
  });

  test('returns a zip binary with correct headers', async () => {
    const res = await agent
      .post('/api/export')
      .buffer(true)
      .parse((res, callback) => {
        const chunks = [];
        res.on('data', c => chunks.push(c));
        res.on('end', () => callback(null, Buffer.concat(chunks)));
      })
      .send({
        name:       'TestExport',
        spec:       '{"openapi":"3.0"}',
        clientCode: 'const x = 1;',
        docs:       '# Docs',
        tests:      'test("x", () => {});',
      });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/application\/zip/);
    expect(res.headers['content-disposition']).toContain('TestExport.zip');
    // ZIP magic bytes: PK (0x50 0x4B)
    const buf = res.body;
    expect(buf[0]).toBe(0x50);
    expect(buf[1]).toBe(0x4B);
  });

  test('works without optional clientCode/docs/tests', async () => {
    const res = await agent.post('/api/export').send({
      spec: '{"openapi":"3.0"}',
    });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/application\/zip/);
  });

  test('sanitises special characters in name', async () => {
    const res = await agent.post('/api/export').send({
      spec: '{}',
      name: 'My API / 2024!',
    });
    expect(res.headers['content-disposition']).toMatch(/My_API___2024_\.zip/);
  });
});

// ════════════════════════════════════════════════════════════════════
// 16. TEMPLATES ENDPOINTS
// ════════════════════════════════════════════════════════════════════

describe('GET /api/templates', () => {

  let agent;
  beforeAll(async () => { agent = await loginAgent(); });

  test('returns array with 8 templates', async () => {
    const res = await agent.get('/api/templates');
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body.length).toBe(8);
  });

  test('each template has id, name, description, category', async () => {
    const res = await agent.get('/api/templates');
    res.body.forEach(t => {
      expect(t.id).toBeTruthy();
      expect(t.name).toBeTruthy();
      expect(t.description).toBeTruthy();
      expect(t.category).toBeTruthy();
    });
  });

  test('includes known templates (stripe, slack, github)', async () => {
    const res = await agent.get('/api/templates');
    const ids  = res.body.map(t => t.id);
    expect(ids).toContain('stripe');
    expect(ids).toContain('slack');
    expect(ids).toContain('github');
  });
});

describe('POST /api/templates/:id/use', () => {

  let agent;
  beforeAll(async () => { agent = await loginAgent(); });

  test('404 for unknown template id', async () => {
    const res = await agent.post('/api/templates/unknown-id/use');
    expect(res.status).toBe(404);
    expect(res.body.error).toMatch(/not found/i);
  });

  test('201 and connector record for valid template', async () => {
    db.saveConnector.mockReturnValueOnce({
      id: 20, name: 'PetStore', spec: '{}', created_at: '2024-01-01',
    });
    const res = await agent.post('/api/templates/petstore/use');
    expect(res.status).toBe(201);
    expect(res.body.name).toBe('PetStore');
  });

  test('409 when template connector already exists', async () => {
    db.saveConnector.mockImplementationOnce(() => {
      throw new Error('UNIQUE constraint failed: connectors.name');
    });
    const res = await agent.post('/api/templates/petstore/use');
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/already exists/i);
  });
});

// ════════════════════════════════════════════════════════════════════
// 17. FETCH-SPEC ENDPOINT
// ════════════════════════════════════════════════════════════════════

describe('POST /api/fetch-spec', () => {

  let agent;
  beforeAll(async () => { agent = await loginAgent(); });

  afterEach(() => { global.fetch.mockReset(); });

  test('400 when url is missing', async () => {
    const res = await agent.post('/api/fetch-spec').send({});
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/"url"/);
  });

  test('returns spec and name for valid OpenAPI URL', async () => {
    const specBody = JSON.stringify({
      openapi: '3.0.0',
      info: { title: 'My Remote API', version: '1.0.0' },
      paths: {},
    });
    global.fetch.mockResolvedValueOnce({
      ok:   true,
      status: 200,
      text: async () => specBody,
    });

    const res = await agent.post('/api/fetch-spec').send({ url: 'https://example.com/openapi.json' });
    expect(res.status).toBe(200);
    expect(res.body.spec).toBe(specBody);
    expect(res.body.name).toBe('My Remote API');
  });

  test('400 when remote returns non-2xx', async () => {
    global.fetch.mockResolvedValueOnce({ ok: false, status: 404, text: async () => 'Not Found' });
    const res = await agent.post('/api/fetch-spec').send({ url: 'https://example.com/missing.json' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/404/);
  });

  test('400 when content does not look like OpenAPI', async () => {
    global.fetch.mockResolvedValueOnce({
      ok:   true,
      status: 200,
      text: async () => '<html>Hello World</html>',
    });
    const res = await agent.post('/api/fetch-spec').send({ url: 'https://example.com/page.html' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/openapi/i);
  });

  test('400 with timeout message on AbortError', async () => {
    const err  = new Error('The operation was aborted');
    err.name   = 'AbortError';
    global.fetch.mockRejectedValueOnce(err);
    const res = await agent.post('/api/fetch-spec').send({ url: 'https://slow.example.com/spec' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/timed out/i);
  });

  test('400 with network error message on generic failure', async () => {
    global.fetch.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    const res = await agent.post('/api/fetch-spec').send({ url: 'https://gone.example.com/spec' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/ECONNREFUSED/);
  });
});
