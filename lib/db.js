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
    CREATE TABLE IF NOT EXISTS users (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      username      TEXT    NOT NULL UNIQUE,
      email         TEXT    NOT NULL UNIQUE,
      password_hash TEXT    NOT NULL,
      password_salt TEXT    NOT NULL,
      created_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%S','now'))
    );
  `);
  const connectorColumns = rowsFrom(db.prepare('PRAGMA table_info(connectors)'));
  if (!connectorColumns.some(column => column.name === 'owner_username')) {
    db.run("ALTER TABLE connectors ADD COLUMN owner_username TEXT NOT NULL DEFAULT 'admin'");
  }
  const recipeColumns = rowsFrom(db.prepare('PRAGMA table_info(recipes)'));
  if (!recipeColumns.some(column => column.name === 'owner_username')) {
    db.run("ALTER TABLE recipes ADD COLUMN owner_username TEXT NOT NULL DEFAULT 'admin'");
  }
  flush();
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

function saveConnector(name, spec, ownerUsername = 'admin') {
  db.run('INSERT INTO connectors (name, spec, owner_username) VALUES (?, ?, ?)', [name, spec, ownerUsername]);
  flush();
  const stmt = db.prepare('SELECT id, name, spec, created_at FROM connectors WHERE name = ? AND owner_username = ?');
  stmt.bind([name, ownerUsername]);
  const rows = rowsFrom(stmt);
  const connector = rows[0];
  // Auto-snapshot on save
  if (connector) saveConnectorVersion(connector.id, spec);
  return connector;
}

function updateConnector(id, spec, ownerUsername = 'admin') {
  db.run('UPDATE connectors SET spec = ? WHERE id = ? AND owner_username = ?', [spec, id, ownerUsername]);
  flush();
  saveConnectorVersion(id, spec);
}

function listConnectors(ownerUsername = 'admin') {
  const stmt = db.prepare('SELECT id, name, spec, created_at FROM connectors WHERE owner_username = ? ORDER BY created_at DESC');
  stmt.bind([ownerUsername]);
  return rowsFrom(stmt);
}

function deleteConnector(id, ownerUsername = 'admin') {
  db.run('DELETE FROM connectors WHERE id = ? AND owner_username = ?', [id, ownerUsername]);
  flush();
}

function getConnectorById(id, ownerUsername = 'admin') {
  const stmt = db.prepare('SELECT id, name, spec FROM connectors WHERE id = ? AND owner_username = ?');
  stmt.bind([id, ownerUsername]);
  const rows = rowsFrom(stmt);
  return rows[0] || null;
}

// ── Connector versions ────────────────────────────────────────────────────────

function saveConnectorVersion(connectorId, spec) {
  db.run('INSERT INTO connector_versions (connector_id, spec) VALUES (?, ?)', [connectorId, spec]);
  flush();
}

function listConnectorVersions(connectorId, ownerUsername = 'admin') {
  const stmt = db.prepare(
    'SELECT v.id, v.connector_id, v.spec, v.created_at FROM connector_versions v JOIN connectors c ON c.id = v.connector_id WHERE v.connector_id = ? AND c.owner_username = ? ORDER BY v.id DESC'
  );
  stmt.bind([connectorId, ownerUsername]);
  return rowsFrom(stmt);
}

function restoreConnectorVersion(connectorId, versionId, ownerUsername = 'admin') {
  const vstmt = db.prepare('SELECT v.spec FROM connector_versions v JOIN connectors c ON c.id = v.connector_id WHERE v.id = ? AND v.connector_id = ? AND c.owner_username = ?');
  vstmt.bind([versionId, connectorId, ownerUsername]);
  const rows = rowsFrom(vstmt);
  if (!rows[0]) return null;
  const { spec } = rows[0];
  updateConnector(connectorId, spec, ownerUsername);
  return spec;
}

// ── Recipes ───────────────────────────────────────────────────────────────────

function saveRecipe(connectorNames, output, ownerUsername = 'admin') {
  const namesJson = JSON.stringify(connectorNames);
  db.run('INSERT INTO recipes (connector_names, output, owner_username) VALUES (?, ?, ?)', [namesJson, output, ownerUsername]);
  flush();
  const stmt = db.prepare(
    'SELECT id, connector_names, output, share_token, created_at FROM recipes WHERE owner_username = ? ORDER BY id DESC LIMIT 1'
  );
  stmt.bind([ownerUsername]);
  const rows = rowsFrom(stmt);
  const r = rows[0];
  if (r) r.connector_names = JSON.parse(r.connector_names);
  return r;
}

function listRecipes(ownerUsername = 'admin') {
  const stmt = db.prepare(
    'SELECT id, connector_names, output, share_token, created_at FROM recipes WHERE owner_username = ? ORDER BY created_at DESC'
  );
  stmt.bind([ownerUsername]);
  return rowsFrom(stmt).map(r => ({ ...r, connector_names: JSON.parse(r.connector_names) }));
}

function getRecipeById(id, ownerUsername = 'admin') {
  const stmt = db.prepare('SELECT id, connector_names, output, share_token, created_at FROM recipes WHERE id = ? AND owner_username = ?');
  stmt.bind([id, ownerUsername]);
  const rows = rowsFrom(stmt);
  if (!rows[0]) return null;
  const r = rows[0];
  r.connector_names = JSON.parse(r.connector_names);
  return r;
}

function generateShareToken(recipeId, ownerUsername = 'admin') {
  const token = crypto.randomUUID();
  db.run('UPDATE recipes SET share_token = ? WHERE id = ? AND owner_username = ?', [token, recipeId, ownerUsername]);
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

// ── Users ─────────────────────────────────────────────────────────────────────

function createUser(username, email, passwordHash, passwordSalt) {
  db.run(
    'INSERT INTO users (username, email, password_hash, password_salt) VALUES (?, ?, ?, ?)',
    [username, email, passwordHash, passwordSalt]
  );
  flush();
  const stmt = db.prepare('SELECT id, username, email, password_hash, password_salt, created_at FROM users WHERE username = ?');
  stmt.bind([username]);
  const rows = rowsFrom(stmt);
  return rows[0];
}

function getUserByUsername(username) {
  const stmt = db.prepare('SELECT id, username, email, password_hash, password_salt, created_at FROM users WHERE username = ?');
  stmt.bind([username]);
  const rows = rowsFrom(stmt);
  return rows[0] || null;
}

module.exports = {
  init,
  saveConnector, updateConnector, listConnectors, deleteConnector, getConnectorById,
  saveConnectorVersion, listConnectorVersions, restoreConnectorVersion,
  saveRecipe, listRecipes, getRecipeById, generateShareToken, getRecipeByToken,
  createUser, getUserByUsername,
};
