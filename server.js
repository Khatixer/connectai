'use strict';

require('dotenv').config();

const path     = require('path');
const fs       = require('fs');
const express  = require('express');
const session  = require('express-session');
const crypto   = require('crypto');
const JsZip    = require('jszip');
const chokidar = require('chokidar');
const db       = require('./lib/db');
const scanner  = require('./lib/scanner');
const health   = require('./lib/health');
const codegen  = require('./lib/codegen');

const app  = express();
const PORT = process.env.PORT || 3000;

// ── Session ────────────────────────────────────────────────────────────────────

app.use(session({
  secret: process.env.SESSION_SECRET || 'connectai-dev-secret-change-me',
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, maxAge: 8 * 60 * 60 * 1000 },
}));

app.use(express.json({ limit: '10mb' }));

// ── Auth ───────────────────────────────────────────────────────────────────────

function requireAuth(req, res, next) {
  if (req.session && req.session.authenticated) return next();
  if (req.accepts('html')) return res.redirect('/login');
  return res.status(401).json({ error: 'Unauthorised. Please sign in.' });
}

// ── SSE helpers ────────────────────────────────────────────────────────────────

function openSse(res) {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();
}

function sseChunk(res, text) {
  res.write(`data: ${text.replace(/\n/g, '\\n')}\n\n`);
}

function sseJson(res, obj) {
  res.write(`data: ${JSON.stringify(obj)}\n\n`);
}

function sseDone(res) {
  res.write('data: [DONE]\n\n');
  res.end();
}

// ── Public pages ───────────────────────────────────────────────────────────────

app.get('/',           (_req, res) => res.sendFile(path.join(__dirname, 'public', 'landing.html')));
app.get('/login',      (_req, res) => res.sendFile(path.join(__dirname, 'public', 'login.html')));
app.get('/share/:tok', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'share.html')));

// ── Auth endpoints ─────────────────────────────────────────────────────────────

function validCredentials(username, password) {
  return typeof username === 'string' && typeof password === 'string' &&
    username.length >= 3 && username.length <= 50 && password.length >= 8;
}

function setAuthenticated(req, username) {
  req.session.authenticated = true;
  req.session.username = username;
}

app.post('/api/auth/login', (req, res) => {
  const username = typeof req.body.username === 'string' ? req.body.username.trim() : '';
  const password = typeof req.body.password === 'string' ? req.body.password : '';
  if (username === (process.env.ADMIN_USERNAME || 'admin') &&
      password === (process.env.ADMIN_PASSWORD || 'connectai')) {
    setAuthenticated(req, username);
    return res.json({ ok: true });
  }
  const user = typeof db.getUserByUsername === 'function' ? db.getUserByUsername(username) : null;
  if (user) {
    const passwordHash = crypto.scryptSync(password, user.password_salt, 64).toString('hex');
    if (crypto.timingSafeEqual(Buffer.from(passwordHash, 'hex'), Buffer.from(user.password_hash, 'hex'))) {
      setAuthenticated(req, user.username);
      return res.json({ ok: true });
    }
  }
  return res.status(401).json({ error: 'Invalid username or password.' });
});

app.post('/api/auth/signup', (req, res) => {
  const username = typeof req.body.username === 'string' ? req.body.username.trim() : '';
  const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const password = typeof req.body.password === 'string' ? req.body.password : '';
  if (!validCredentials(username, password) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ error: 'Enter a valid username, email, and a password of at least 8 characters.' });
  }
  if (username.toLowerCase() === (process.env.ADMIN_USERNAME || 'admin').toLowerCase()) {
    return res.status(409).json({ error: 'That username is reserved.' });
  }
  const passwordSalt = crypto.randomBytes(16).toString('hex');
  const passwordHash = crypto.scryptSync(password, passwordSalt, 64).toString('hex');
  try {
    const user = db.createUser(username, email, passwordHash, passwordSalt);
    setAuthenticated(req, user.username);
    return res.status(201).json({ ok: true, username: user.username });
  } catch (e) {
    if (e.message && e.message.includes('UNIQUE constraint'))
      return res.status(409).json({ error: 'That username or email is already registered.' });
    throw e;
  }
});

app.post('/api/auth/logout', (req, res) => {
  req.session.destroy(() => res.json({ ok: true }));
});

app.get('/api/auth/me', requireAuth, (req, res) => {
  res.json({ username: req.session.username });
});

// ── Protected app page ─────────────────────────────────────────────────────────

app.get('/app', requireAuth, (_req, res) => res.sendFile(path.join(__dirname, 'public', 'app.html')));
app.use('/style.css', express.static(path.join(__dirname, 'public', 'style.css')));
app.use('/app.js',    express.static(path.join(__dirname, 'public', 'app.js')));

// ── Auth guard for all /api/* (except /api/auth/*) ────────────────────────────

app.use('/api', (req, res, next) => {
  if (req.path.startsWith('/auth/')) return next();
  return requireAuth(req, res, next);
});

// ════════════════════════════════════════════════════════════════════════════════
// GENERATE endpoints
// ════════════════════════════════════════════════════════════════════════════════

const generators = { client: codegen.streamClientCode, docs: codegen.streamDocs, tests: codegen.streamTests };

app.post('/api/generate/:type', async (req, res) => {
  const fn = generators[req.params.type];
  if (!fn) return res.status(400).json({ error: 'Unknown type. Use client, docs, or tests.' });
  const { spec } = req.body;
  if (!spec || !spec.trim()) return res.status(400).json({ error: '"spec" is required.' });
  openSse(res);
  try { for await (const c of fn(spec)) sseChunk(res, c); }
  catch (e) { res.write(`data: [ERROR] ${e.message}\n\n`); }
  sseDone(res);
});

// ════════════════════════════════════════════════════════════════════════════════
// CONNECTOR endpoints
// ════════════════════════════════════════════════════════════════════════════════

app.get('/api/connectors', (req, res) => res.json(db.listConnectors(req.session.username)));

app.post('/api/connectors', (req, res) => {
  const { name, spec } = req.body;
  if (!name || !spec) return res.status(400).json({ error: '"name" and "spec" are required.' });
  try { res.status(201).json(db.saveConnector(name, spec, req.session.username)); }
  catch (e) {
    if (e.message && e.message.includes('UNIQUE constraint'))
      return res.status(409).json({ error: `Connector "${name}" already exists.` });
    throw e;
  }
});

// Scan codebase (must be before /:id to avoid "scan" being treated as an id)
app.post('/api/connectors/scan', (req, res) => {
  const { directory } = req.body;
  if (!directory) return res.status(400).json({ error: '"directory" is required.' });
  if (!fs.existsSync(directory)) return res.status(400).json({ error: 'Directory does not exist.' });

  const found = scanner.scanDirectory(directory);
  let imported = 0, skipped = 0;
  const errors = [];

  for (const { name, spec } of found) {
    try { db.saveConnector(name, spec, req.session.username); imported++; }
    catch (e) {
      if (e.message && e.message.includes('UNIQUE constraint')) skipped++;
      else errors.push(`${name}: ${e.message}`);
    }
  }
  res.json({ imported, skipped, errors });
});

// Watcher DELETE (must be before /:id to avoid "watch" being treated as an id)
app.delete('/api/connectors/watch', (_req, res) => {
  if (activeWatcher) { activeWatcher.close(); activeWatcher = null; }
  watchClients.forEach(c => c.end());
  watchClients.clear();
  res.json({ ok: true });
});

// Watcher (SSE)
let activeWatcher = null;
const watchClients = new Set();

app.post('/api/connectors/watch', (req, res) => {
  const { directory } = req.body;
  if (!directory) return res.status(400).json({ error: '"directory" is required.' });

  if (activeWatcher) { activeWatcher.close(); activeWatcher = null; }
  const ownerUsername = req.session.username;

  activeWatcher = chokidar.watch(directory, { ignoreInitial: true, persistent: true });
  activeWatcher.on('add', filePath => {
    const ext = path.extname(filePath).toLowerCase();
    if (!['.json','.yaml','.yml'].includes(ext)) return;
    try {
      const content = fs.readFileSync(filePath, 'utf8');
      const name = path.basename(filePath, ext);
      try { db.saveConnector(name, content, ownerUsername); } catch {}
      const msg = JSON.stringify({ event: 'added', name, filePath });
      watchClients.forEach(c => c.write(`data: ${msg}\n\n`));
    } catch {}
  });

  res.json({ ok: true, directory });
});

app.get('/api/connectors/watch/events', (req, res) => {
  openSse(res);
  watchClients.add(res);
  req.on('close', () => watchClients.delete(res));
});

// /:id routes — MUST come after all /connectors/fixed-path routes
app.delete('/api/connectors/:id', (req, res) => {
  db.deleteConnector(Number(req.params.id), req.session.username);
  res.status(204).end();
});

// Version history
app.get('/api/connectors/:id/versions', (req, res) => {
  res.json(db.listConnectorVersions(Number(req.params.id), req.session.username));
});

app.post('/api/connectors/:id/versions/:vid/restore', (req, res) => {
  const spec = db.restoreConnectorVersion(Number(req.params.id), Number(req.params.vid), req.session.username);
  if (!spec) return res.status(404).json({ error: 'Version not found.' });
  res.json({ ok: true });
});

// ════════════════════════════════════════════════════════════════════════════════
// RECIPE endpoints (N connectors)
// ════════════════════════════════════════════════════════════════════════════════

app.get('/api/recipes', (req, res) => res.json(db.listRecipes(req.session.username)));

app.post('/api/recipes', async (req, res) => {
  const { connectorIds } = req.body;
  if (!Array.isArray(connectorIds) || connectorIds.length < 2)
    return res.status(400).json({ error: '"connectorIds" must be an array with ≥ 2 IDs.' });

  const connectors = connectorIds.map(id => db.getConnectorById(Number(id), req.session.username));
  const missing = connectorIds.filter((id, i) => !connectors[i]);
  if (missing.length) return res.status(404).json({ error: `Connectors not found: ${missing.join(', ')}` });

  openSse(res);
  let output = '';
  try {
    for await (const chunk of codegen.streamRecipe(connectors.map(c => c.spec))) {
      output += chunk;
      sseChunk(res, chunk);
    }
    db.saveRecipe(connectors.map(c => c.name), output, req.session.username);
  } catch (e) { res.write(`data: [ERROR] ${e.message}\n\n`); }
  sseDone(res);
});

// Share recipe
app.post('/api/recipes/:id/share', (req, res) => {
  const recipe = db.getRecipeById(Number(req.params.id), req.session.username);
  if (!recipe) return res.status(404).json({ error: 'Recipe not found.' });
  let token = recipe.share_token;
  if (!token) token = db.generateShareToken(Number(req.params.id), req.session.username);
  res.json({ token, url: `/share/${token}` });
});

// Dry run
app.post('/api/recipes/:id/run', async (req, res) => {
  const recipe = db.getRecipeById(Number(req.params.id), req.session.username);
  if (!recipe) return res.status(404).json({ error: 'Recipe not found.' });
  openSse(res);
  try { for await (const c of codegen.streamDryRun(recipe.output)) sseChunk(res, c); }
  catch (e) { res.write(`data: [ERROR] ${e.message}\n\n`); }
  sseDone(res);
});

// Public share read
app.get('/api/share/:token', (req, res) => {
  const recipe = db.getRecipeByToken(req.params.token);
  if (!recipe) return res.status(404).json({ error: 'Recipe not found or link expired.' });
  res.json(recipe);
});

// ════════════════════════════════════════════════════════════════════════════════
// DIFF endpoint
// ════════════════════════════════════════════════════════════════════════════════

app.post('/api/diff', async (req, res) => {
  const { specOld, specNew } = req.body;
  if (!specOld || !specNew) return res.status(400).json({ error: '"specOld" and "specNew" are required.' });
  openSse(res);
  try { for await (const c of codegen.streamDiff(specOld, specNew)) sseChunk(res, c); }
  catch (e) { res.write(`data: [ERROR] ${e.message}\n\n`); }
  sseDone(res);
});

// ════════════════════════════════════════════════════════════════════════════════
// CHAT endpoint
// ════════════════════════════════════════════════════════════════════════════════

app.post('/api/chat', async (req, res) => {
  const { spec, history, message } = req.body;
  if (!spec || !message) return res.status(400).json({ error: '"spec" and "message" are required.' });
  openSse(res);
  try { for await (const c of codegen.streamChat(spec, history || [], message)) sseChunk(res, c); }
  catch (e) { res.write(`data: [ERROR] ${e.message}\n\n`); }
  sseDone(res);
});

// ════════════════════════════════════════════════════════════════════════════════
// HEALTH endpoint
// ════════════════════════════════════════════════════════════════════════════════

app.get('/api/health', async (req, res) => {
  const connectors = db.listConnectors(req.session.username);
  openSse(res);
  try {
    for (const connector of connectors) {
      const result = await health.pingConnector(connector);
      sseJson(res, result);
    }
  } catch (e) { res.write(`data: [ERROR] ${e.message}\n\n`); }
  sseDone(res);
});

// ════════════════════════════════════════════════════════════════════════════════
// EXPORT endpoint
// ════════════════════════════════════════════════════════════════════════════════

app.post('/api/export', async (req, res) => {
  const { spec, clientCode, docs, tests, name } = req.body;
  if (!spec) return res.status(400).json({ error: '"spec" is required.' });

  const safeName = (name || 'connector').replace(/[^a-z0-9_-]/gi, '_');
  const zip = new JsZip();
  const folder = zip.folder(safeName);

  if (clientCode) folder.file('client.js', clientCode);
  if (docs)       folder.file('README.md', docs);
  if (tests)      folder.file('client.test.js', tests);
  folder.file('openapi.json', typeof spec === 'string' ? spec : JSON.stringify(spec, null, 2));

  const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="${safeName}.zip"`);
  res.send(buffer);
});

// ════════════════════════════════════════════════════════════════════════════════
// TEMPLATES endpoints
// ════════════════════════════════════════════════════════════════════════════════

const TEMPLATES_DIR = path.join(__dirname, 'lib', 'templates');
const templateMeta  = JSON.parse(fs.readFileSync(path.join(TEMPLATES_DIR, 'index.json'), 'utf8'));

app.get('/api/templates', (_req, res) => res.json(templateMeta));

app.post('/api/templates/:id/use', (req, res) => {
  const meta = templateMeta.find(t => t.id === req.params.id);
  if (!meta) return res.status(404).json({ error: 'Template not found.' });

  const specPath = path.join(TEMPLATES_DIR, `${meta.id}.json`);
  const spec = fs.readFileSync(specPath, 'utf8');
  try {
    const connector = db.saveConnector(meta.name, spec, req.session.username);
    res.status(201).json(connector);
  } catch (e) {
    if (e.message && e.message.includes('UNIQUE constraint'))
      return res.status(409).json({ error: `Connector "${meta.name}" already exists.` });
    throw e;
  }
});

// URL spec fetch
app.post('/api/fetch-spec', async (req, res) => {
  const { url } = req.body;
  if (!url) return res.status(400).json({ error: '"url" is required.' });
  try {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 10000);
    const r = await fetch(url, { signal: controller.signal });
    if (!r.ok) return res.status(400).json({ error: `Remote returned ${r.status}.` });
    const text = await r.text();
    // Basic OpenAPI detection
    if (!text.includes('openapi') && !text.includes('swagger'))
      return res.status(400).json({ error: 'URL does not appear to be an OpenAPI spec.' });
    // Try to extract info.title for auto-naming
    let name = '';
    try { name = JSON.parse(text)?.info?.title || ''; } catch {}
    res.json({ spec: text, name });
  } catch (e) {
    res.status(400).json({ error: e.name === 'AbortError' ? 'Request timed out (10s).' : e.message });
  }
});

// ── Bootstrap ──────────────────────────────────────────────────────────────────

// Export app for supertest integration tests (must come before listen)
module.exports = { app };

if (require.main === module) {
  db.init().then(() => {
    app.listen(PORT, () => {
      console.log(`ConnectAI running at http://localhost:${PORT}`);
      console.log(`  Landing  → http://localhost:${PORT}/`);
      console.log(`  Login    → http://localhost:${PORT}/login`);
      console.log(`  App      → http://localhost:${PORT}/app`);
    });
  }).catch(err => { console.error('DB init failed:', err); process.exit(1); });
}
