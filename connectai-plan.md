# ConnectAI — Implementation Plan

## Top-Level Overview

Build a Node.js + Express web application called **ConnectAI** from scratch.
The app lets a user paste an OpenAPI spec and:

1. **Generate** — stream three separate AI artifacts (API client code, Markdown docs, Jest tests) via the OpenAI API.
2. **Connectors** — save named OpenAPI specs to a local SQLite database and list/delete them.
3. **Recipes** — pick two saved connectors, send both their specs to the LLM, stream back a natural-language + glue-code integration recipe, and persist the result to SQLite.

The frontend is a vanilla Alpine.js SPA (CDN, no build step) with three tabs.
Backend is Express. Persistence is `better-sqlite3`. AI is the `openai` npm package (GPT-4o).

---

## Sub-Tasks

---

### Sub-Task 1 — Project Scaffold and package.json

**Intent**
Create the project skeleton: `package.json`, directory structure, `.gitignore`, and `.env.example`.
This establishes the dependency contract and folder layout before any code is written.

**Expected Outcomes**
- `package.json` present with all required dependencies (`express`, `openai`, `better-sqlite3`, `dotenv`) and dev dependencies (`jest`).
- `lib/` and `public/` directories exist (can be empty or have placeholder files).
- `.gitignore` excludes `node_modules/`, `.env`, `*.db`.
- `.env.example` documents the `OPENAI_API_KEY` variable.

**Todo List**
1. Write `package.json` with name `connectai`, `"type": "commonjs"`, scripts (`start`, `test`), and all dependencies listed above.
2. Create `.gitignore`.
3. Create `.env.example` with `OPENAI_API_KEY=your-key-here`.
4. Create empty placeholder files `lib/codegen.js`, `public/index.html`, `public/style.css`, `public/app.js` so the folder structure is visible.

**Relevant Context**
- No existing files — this is a greenfield project.
- `better-sqlite3` is a native addon; it needs to be in `dependencies`, not `devDependencies`.

**Status** — `[x] done`

---

### Sub-Task 2 — SQLite Database Layer (lib/db.js)

**Intent**
Centralise all database access in a single module so `server.js` never writes raw SQL.
Two tables are needed: `connectors` and `recipes`.

**Expected Outcomes**
- `lib/db.js` exports an initialised `better-sqlite3` database singleton.
- `connectors` table: `id INTEGER PRIMARY KEY`, `name TEXT UNIQUE`, `spec TEXT`, `created_at TEXT`.
- `recipes` table: `id INTEGER PRIMARY KEY`, `connector_a TEXT`, `connector_b TEXT`, `output TEXT`, `created_at TEXT`.
- Helper functions exported: `saveConnector`, `listConnectors`, `deleteConnector`, `saveRecipe`, `listRecipes`.
- Database file defaults to `connectai.db` in the project root (configurable via `DB_PATH` env var).

**Todo List**
1. Write `lib/db.js` — open/create `connectai.db` with `better-sqlite3`.
2. Use `db.exec()` at module load to create both tables with `CREATE TABLE IF NOT EXISTS`.
3. Implement and export the five helper functions using prepared statements.
4. Export the raw `db` instance as a named export in case `server.js` needs direct access.

**Relevant Context**
- File: `lib/db.js` (new).
- `better-sqlite3` is synchronous — no `async/await` needed in this module.

**Status** — `[x] done`

---

### Sub-Task 3 — AI Code Generation Module (lib/codegen.js)

**Intent**
Encapsulate all OpenAI streaming logic so `server.js` only calls simple async generator functions.
Three generation types are needed (client code, docs, tests) plus a recipe generator.

**Expected Outcomes**
- `lib/codegen.js` exports four async generator functions:
  - `streamClientCode(spec)` — streams JS API client code.
  - `streamDocs(spec)` — streams Markdown documentation.
  - `streamTests(spec)` — streams Jest test stubs.
  - `streamRecipe(specA, specB)` — streams a natural-language + glue-code integration recipe.
- Each function uses `openai.chat.completions.create({ stream: true })` with model `gpt-4o`.
- Each yields text chunks as they arrive from the SSE stream.
- System prompts for each type are clearly defined as constants at the top of the file.

**Todo List**
1. Write `lib/codegen.js` — instantiate `new OpenAI()` (reads `OPENAI_API_KEY` from env).
2. Define four system-prompt constants (one per generation type).
3. Implement the four async generator functions, each iterating the OpenAI stream and `yield`ing each delta chunk.
4. Export all four functions.

**Relevant Context**
- File: `lib/codegen.js` (new).
- Uses `openai` npm package v4+ streaming API: iterate `for await (const chunk of stream)` and read `chunk.choices[0]?.delta?.content`.

**Status** — `[x] done`

---

### Sub-Task 4 — Express Server (server.js)

**Intent**
Wire the HTTP API together: serve static files, expose REST endpoints for connectors/recipes CRUD, and expose SSE endpoints that pipe the codegen streams to the browser.

**Expected Outcomes**
- `server.js` starts an Express server on `PORT` env var (default `3000`).
- Serves `public/` as static files.
- REST endpoints:
  - `POST /api/generate/:type` — `type` is `client | docs | tests`. Reads `spec` from request body. Opens an SSE connection and streams chunks from the matching `codegen` function.
  - `GET /api/connectors` — returns JSON array of all connectors.
  - `POST /api/connectors` — saves a new connector (`name`, `spec` in body). Returns the saved record.
  - `DELETE /api/connectors/:id` — deletes a connector by id.
  - `GET /api/recipes` — returns JSON array of all recipes.
  - `POST /api/recipes` — accepts `connectorAId` and `connectorBId`, looks up both specs, streams the recipe via SSE, and persists the completed output to the `recipes` table once streaming ends.
- All SSE responses use `Content-Type: text/event-stream` and write `data: <chunk>\n\n` lines.
- `dotenv.config()` called at the top.

**Todo List**
1. Write `server.js` — import `express`, `dotenv`, `lib/db.js`, `lib/codegen.js`.
2. Mount `express.static('public')` and `express.json()` middleware.
3. Implement `POST /api/generate/:type` SSE handler.
4. Implement connector CRUD endpoints using `lib/db.js` helpers.
5. Implement `POST /api/recipes` SSE + persist handler.
6. Implement `GET /api/recipes` endpoint.
7. Start server with `app.listen(PORT)`.

**Relevant Context**
- File: `server.js` (new).
- SSE pattern: set headers `Cache-Control: no-cache`, `Connection: keep-alive`, `Content-Type: text/event-stream`, then write `res.write('data: ...\n\n')` in a loop, then `res.end()`.
- For `POST /api/recipes`, accumulate chunks into a string, then call `saveRecipe` after the stream ends.

**Status** — `[x] done`

---

### Sub-Task 5 — Frontend HTML & CSS (public/index.html + public/style.css)

**Intent**
Create the single-page shell and styling. No logic yet — just the Alpine.js-powered tab layout, containers for each panel, and a clean minimal style.

**Expected Outcomes**
- `public/index.html` loads Alpine.js from CDN, links `style.css` and `app.js`.
- Three tabs: **Generate**, **Connectors**, **Recipes**.
- Each tab panel contains the correct structural elements (textareas, buttons, output `<pre>` blocks, select dropdowns) with Alpine `x-show` wiring.
- `public/style.css` provides a clean, readable layout (dark sidebar tabs, white content area, monospace output blocks).

**Todo List**
1. Write `public/index.html` with full Alpine.js `x-data` root component skeleton.
2. Add tab navigation with `x-show` for each panel.
3. Add **Generate** panel: spec `<textarea>`, three buttons (Client Code / Docs / Tests), output `<pre>` block.
4. Add **Connectors** panel: name `<input>`, spec `<textarea>`, Save button, connector list with Delete buttons.
5. Add **Recipes** panel: two `<select>` dropdowns for connector A and B, Generate Recipe button, output `<pre>` block and saved recipes list.
6. Write `public/style.css` — layout, tab styles, output block styles.

**Relevant Context**
- Files: `public/index.html`, `public/style.css` (new).
- Alpine.js CDN: `https://cdn.jsdelivr.net/npm/alpinejs@3.x.x/dist/cdn.min.js` with `defer`.

**Status** — `[x] done`

---

### Sub-Task 6 — Frontend Logic (public/app.js)

**Intent**
Implement all client-side behaviour using Alpine.js data functions: calling the SSE endpoints and streaming output into the UI, CRUD for connectors, and recipe generation + display.

**Expected Outcomes**
- `public/app.js` exports (via global assignment) the `appData()` function used by Alpine's `x-data`.
- **Generate tab**: calls `POST /api/generate/:type` with the spec, reads the SSE stream via `fetch` + `ReadableStream`, appends chunks to a reactive output string in real time.
- **Connectors tab**: on mount fetches connector list; Save calls `POST /api/connectors`; Delete calls `DELETE /api/connectors/:id`; list updates reactively.
- **Recipes tab**: on mount fetches connectors for the dropdowns; Generate calls `POST /api/recipes`, streams output, then refreshes the saved recipes list; on mount also fetches and displays existing recipes.
- All fetch calls include correct headers; errors shown in the UI (not just `console.error`).

**Todo List**
1. Write `public/app.js` — define and globally assign `appData()`.
2. Implement `generateArtifact(type)` using `fetch` + streaming `ReadableStream` reader.
3. Implement `loadConnectors()`, `saveConnector()`, `deleteConnector(id)`.
4. Implement `loadRecipes()`, `generateRecipe()` (stream + persist).
5. Wire `init()` to call `loadConnectors()` and `loadRecipes()` on Alpine component mount.

**Relevant Context**
- File: `public/app.js` (new).
- SSE over `fetch`: `const reader = response.body.getReader(); const decoder = new TextDecoder();` then loop `reader.read()`, parse `data: ` prefixed lines from the chunk.
- Alpine `x-data="appData()"` requires `appData` to be a globally accessible function.

**Status** — `[x] done`

---

## Dependency Order

Sub-tasks must be completed in this order:

1 → 2 → 3 → 4 → 5 → 6

Sub-tasks 5 and 6 can be reviewed together but 6 depends on the API shape locked in by 4.
