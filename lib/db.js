'use strict';

const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');
const crypto = require('crypto');

const dbPath = process.env.DB_PATH
  ? path.resolve(process.env.DB_PATH)
  : path.join(__dirname, '..', 'connectai.db');

let db;

async function init() {
  const SQL = await initSqlJs();
  if (fs.existsSync(dbPath)) {
    db = new SQL.Database(fs.readFileSync(dbPath));
  } else {
    db = new SQL.Database();
  }

  db.run(`
    CREATE TABLE IF NOT EXISTS connectors (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      name       TEXT    NOT NULL UNIQUE,
      spec       TEXT    NOT NULL,
      created_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%S','now'))
    );
    CREATE TABLE IF NOT EXISTS connector_versions (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      connector_id INTEGER NOT NULL,
      spec         TEXT    NOT NULL,
      created_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%S','now')),
      FOREIGN KEY (connector_id) REFERENCES connectors(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS recipes (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      connector_names TEXT    NOT NULL,
      output          TEXT    NOT NULL,
      share_token     TEXT    UNIQUE,
      created_at      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%S','now'))
    );
  `);
}

function flush() {
  fs.writeFileSync(dbPath, Buffer.from(db.export()));
}

function rowsFrom(stmt) {
  const rows = [];
  while (stmt.step()) rows.push(stmt.getAsObject());
  stmt.free();
  return rows;
}

// ── Connectors ────────────────────────────────────────────────────────────────

function saveConnector(name, spec) {
  db.run('INSERT INTO connectors (name, spec) VALUES (?, ?)', [name, spec]);
  flush();
  const stmt = db.prepare('SELECT id, name, spec, created_at FROM connectors WHERE name = ?');
  stmt.bind([name]);
  const rows = rowsFrom(stmt);
  const connector = rows[0];
  // Auto-snapshot on save
  if (connector) saveConnectorVersion(connector.id, spec);
  return connector;
}

function updateConnector(id, spec) {
  db.run('UPDATE connectors SET spec = ? WHERE id = ?', [spec, id]);
  flush();
  saveConnectorVersion(id, spec);
}

function listConnectors() {
  const stmt = db.prepare('SELECT id, name, spec, created_at FROM connectors ORDER BY created_at DESC');
  return rowsFrom(stmt);
}

function deleteConnector(id) {
  db.run('DELETE FROM connectors WHERE id = ?', [id]);
  flush();
}

function getConnectorById(id) {
  const stmt = db.prepare('SELECT id, name, spec FROM connectors WHERE id = ?');
  stmt.bind([id]);
  const rows = rowsFrom(stmt);
  return rows[0] || null;
}

// ── Connector versions ────────────────────────────────────────────────────────

function saveConnectorVersion(connectorId, spec) {
  db.run('INSERT INTO connector_versions (connector_id, spec) VALUES (?, ?)', [connectorId, spec]);
  flush();
}

function listConnectorVersions(connectorId) {
  const stmt = db.prepare(
    'SELECT id, connector_id, spec, created_at FROM connector_versions WHERE connector_id = ? ORDER BY id DESC'
  );
  stmt.bind([connectorId]);
  return rowsFrom(stmt);
}

function restoreConnectorVersion(connectorId, versionId) {
  const vstmt = db.prepare('SELECT spec FROM connector_versions WHERE id = ? AND connector_id = ?');
  vstmt.bind([versionId, connectorId]);
  const rows = rowsFrom(vstmt);
  if (!rows[0]) return null;
  const { spec } = rows[0];
  updateConnector(connectorId, spec);
  return spec;
}

// ── Recipes ───────────────────────────────────────────────────────────────────

function saveRecipe(connectorNames, output) {
  const namesJson = JSON.stringify(connectorNames);
  db.run('INSERT INTO recipes (connector_names, output) VALUES (?, ?)', [namesJson, output]);
  flush();
  const stmt = db.prepare(
    'SELECT id, connector_names, output, share_token, created_at FROM recipes ORDER BY id DESC LIMIT 1'
  );
  const rows = rowsFrom(stmt);
  const r = rows[0];
  if (r) r.connector_names = JSON.parse(r.connector_names);
  return r;
}

function listRecipes() {
  const stmt = db.prepare(
    'SELECT id, connector_names, output, share_token, created_at FROM recipes ORDER BY created_at DESC'
  );
  return rowsFrom(stmt).map(r => ({ ...r, connector_names: JSON.parse(r.connector_names) }));
}

function getRecipeById(id) {
  const stmt = db.prepare('SELECT id, connector_names, output, share_token, created_at FROM recipes WHERE id = ?');
  stmt.bind([id]);
  const rows = rowsFrom(stmt);
  if (!rows[0]) return null;
  const r = rows[0];
  r.connector_names = JSON.parse(r.connector_names);
  return r;
}

function generateShareToken(recipeId) {
  const token = crypto.randomUUID();
  db.run('UPDATE recipes SET share_token = ? WHERE id = ?', [token, recipeId]);
  flush();
  return token;
}

function getRecipeByToken(token) {
  const stmt = db.prepare('SELECT id, connector_names, output, share_token, created_at FROM recipes WHERE share_token = ?');
  stmt.bind([token]);
  const rows = rowsFrom(stmt);
  if (!rows[0]) return null;
  const r = rows[0];
  r.connector_names = JSON.parse(r.connector_names);
  return r;
}

module.exports = {
  init,
  saveConnector, updateConnector, listConnectors, deleteConnector, getConnectorById,
  saveConnectorVersion, listConnectorVersions, restoreConnectorVersion,
  saveRecipe, listRecipes, getRecipeById, generateShareToken, getRecipeByToken,
};
