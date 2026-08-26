'use strict';

/**
 * ConnectAI — Complete Test Suite
 *
 * Covers:
 *   1. lib/db.js         — SQLite layer (connectors, versions, recipes, share tokens)
 *   2. lib/health.js     — URL extraction + ping result shape
 *   3. lib/scanner.js    — OpenAPI file discovery
 *   4. server.js         — All HTTP endpoints (auth, generate, connectors, recipes,
 *                          diff, chat, health, export, templates, fetch-spec, share)
 *
 * Run:
 *   npm test
 *   -- or individually --
 *   npx jest tests/db.test.js
 *   npx jest tests/health.test.js
 *   npx jest tests/scanner.test.js
 *   npx jest tests/server.test.js
 */
