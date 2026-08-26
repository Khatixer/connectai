# ConnectAI v2 — Enhancement Plan

## Overview

This plan covers every enhancement requested plus 10 bonus ideas.
Work is broken into 9 self-contained sub-tasks, ordered by dependency.
No implementation begins until the user approves.

---

## Scope

| # | Feature | Origin |
|---|---|---|
| ST-1 | Landing page + Auth (login, session, guard) | User request |
| ST-2 | Full UI revamp (top nav, dark workspace, animated output) | User request |
| ST-3 | Multi-connector recipes (N connectors, dynamic list) | User request |
| ST-4 | Codebase connector import (file-system scan + watcher) | User request |
| ST-5 | Visual API Flow Canvas (drag-and-drop recipe builder) | Bonus idea #1 |
| ST-6 | OpenAPI Auto-Fetch from URL | Bonus idea #6 |
| ST-7 | Connector Marketplace / Built-in Templates | Bonus idea #8 |
| ST-8 | One-Click Export Pack (.zip download) | Bonus idea #4 |
| ST-9 | AI Chat on your Spec | Bonus idea #5 |

---

## Dependency Order

ST-1 → ST-2 → ST-3 → ST-4 → ST-5 → ST-6 → ST-7 → ST-8 → ST-9

ST-2 (UI revamp) must come before ST-3–ST-9 since all later tasks
add UI components that build on the revamped shell.

---

## Sub-Task 1 — Landing Page + Authentication

**Intent**
Add a public-facing landing page at `/` that markets the product,
and a login wall so only authenticated users can access the app at `/app`.
Uses `express-session` + a single admin credential stored in `.env`.
No external auth service — lightweight, works offline, demo-safe.

**Expected Outcomes**
- `GET /` serves `public/landing.html` — a polished hero page with feature highlights and a "Get Started" CTA that links to `/login`.
- `GET /login` serves `public/login.html` — a centred login form.
- `POST /api/auth/login` — validates `ADMIN_USERNAME` + `ADMIN_PASSWORD` from `.env`, sets a session cookie, redirects to `/app`.
- `POST /api/auth/logout` — destroys session, redirects to `/`.
- All `/app` routes and all `/api/*` routes (except `/api/auth/*`) are protected by an auth middleware that rejects unauthenticated requests.
- `GET /app` serves `public/app.html` (the renamed existing `index.html`).
- `.env.example` gains `ADMIN_USERNAME` and `ADMIN_PASSWORD` entries.
- `SESSION_SECRET` added to `.env.example`.

**New Files**
- `public/landing.html`
- `public/login.html`
- `public/app.html` (rename of `index.html`)

**Modified Files**
- `server.js` — add `express-session`, auth routes, auth middleware
- `.env.example` — add three new vars

**Todo List**
1. `npm install express-session`.
2. Add `SESSION_SECRET`, `ADMIN_USERNAME`, `ADMIN_PASSWORD` to `.env.example` (and `.env`).
3. Write auth middleware `requireAuth(req, res, next)` in `server.js`.
4. Add `POST /api/auth/login` and `POST /api/auth/logout` routes.
5. Rename `public/index.html` → `public/app.html`; add `GET /app` static route.
6. Add `GET /` route → serve `public/landing.html`.
7. Add `GET /login` route → serve `public/login.html`.
8. Apply `requireAuth` to all `/api/*` routes except `/api/auth/*` and to `GET /app`.
9. Write `public/landing.html` — hero, feature cards, CTA.
10. Write `public/login.html` — centred card, username/password fields, error state.

**Status** — `[ ] pending`

---

## Sub-Task 2 — Full UI Revamp

**Intent**
Replace the current flat sidebar+tab layout with a dramatically better UI:
- Dark glassmorphism top navbar (logo, nav links, user badge, logout)
- Full-width hero gradient on the landing/home page
- Card-based panels with depth, shadows, and hover effects
- Animated streaming output with a typewriter cursor
- Drag-aware recipe wiring area (foundation for ST-5 canvas)
- Consistent design tokens (colour palette, spacing scale, typography)

The Alpine.js data model in `app.js` does not change — only HTML structure and CSS.

**Expected Outcomes**
- Top navbar replacing the sidebar: logo left, nav links centre, user + logout right.
- Each page section is a full-width content area, not a panel inside a sidebar layout.
- Generate page: tabbed pill selector for artifact type (code / docs / tests), larger textarea, output block with syntax-hinted dark background and animated cursor during streaming.
- Connectors page: card grid with icons, connector type badge (REST / GraphQL inferred), hover expand to show spec preview.
- Recipes page: "pipeline" visual (connector A chip → arrow → connector B chip → output), expandable result card.
- Home/Dashboard: full-width hero, three animated stat counters, feature cards.
- `style.css` fully rewritten using CSS custom properties for theming.
- `index.html` (now `app.html`) fully rewritten to match new layout.

**New Files** — none (rewrites only)

**Modified Files**
- `public/app.html`
- `public/style.css`

**Todo List**
1. Define CSS custom properties: `--color-bg`, `--color-surface`, `--color-primary`, `--color-text`, `--radius`, `--shadow` etc.
2. Rewrite layout: remove `.layout` grid, add `.navbar` + `.page` full-width structure.
3. Build navbar component in HTML + CSS.
4. Rewrite home/dashboard section with hero + stat cards + feature cards.
5. Rewrite Generate section: pill tabs, large spec editor, animated output block.
6. Rewrite Connectors section: icon cards, spec preview on hover.
7. Rewrite Recipes section: pipeline chip display, result card.
8. Add streaming animation (CSS keyframe cursor blink on output).
9. Add micro-interactions: button press scale, card lift on hover, tab underline slide.
10. Verify Alpine bindings all still resolve correctly after rename.

**Status** — `[ ] pending`

---

## Sub-Task 3 — Multi-Connector Recipes (N Connectors)

**Intent**
Allow a recipe to be built from any number of connectors (2 to N), not just two.
The UI presents a dynamic list: "Add Connector" adds a new dropdown slot, "Remove" removes one. The AI prompt receives all N specs labelled SPEC 1…SPEC N and produces a multi-step pipeline recipe.

**Expected Outcomes**
- DB: `recipes` table gains a `connector_names TEXT` column (JSON array of names) replacing `connector_a` and `connector_b`. Migration runs on startup via `ALTER TABLE … ADD COLUMN IF NOT EXISTS` pattern.
- `lib/db.js`: `saveRecipe(connectorNames[], output)` accepts an array; `listRecipes()` returns `connector_names` parsed as JSON.
- `lib/codegen.js`: `streamRecipe(specs[])` accepts an array of spec strings; builds user content with SPEC 1…SPEC N labels; prompt updated to describe N-API orchestration.
- `server.js`: `POST /api/recipes` accepts `connectorIds[]` array instead of two IDs; looks up all N connectors; validates minimum 2.
- UI: recipe builder shows a dynamic list of connector dropdowns with "+ Add Connector" and "✕" remove buttons; minimum 2 enforced.
- Saved recipe display shows all connector names in the pipeline chip strip.

**Modified Files**
- `lib/db.js`
- `lib/codegen.js`
- `server.js`
- `public/app.html`
- `public/app.js`

**Todo List**
1. Update `lib/db.js`: migrate `recipes` table to add `connector_names` column; update `saveRecipe` and `listRecipes`.
2. Update `lib/codegen.js`: change `streamRecipe(specA, specB)` to `streamRecipe(specs[])`.
3. Update `server.js`: change recipe POST to accept `connectorIds[]` array.
4. Update `app.js`: replace two `recipeConnectorAId/BId` vars with `recipeConnectorIds[]` array; add `addRecipeConnector()` and `removeRecipeConnector(index)` methods.
5. Update `app.html`: replace two selects with `x-for` list of selects + add/remove buttons.
6. Update saved recipe display to show all names in the pipeline strip.

**Status** — `[ ] pending`

---

## Sub-Task 4 — Codebase Connector Import (File-System Scan)

**Intent**
Let users point ConnectAI at a directory on disk and have it automatically
discover and import all OpenAPI spec files (`.json`, `.yaml`, `.yml`) as connectors.
A one-time scan button + optional file-watcher that auto-imports new files.

**Expected Outcomes**
- New UI panel section "Import from Codebase" on the Connectors page.
- `POST /api/connectors/scan` accepts `{ directory: "/path/to/project" }`, walks the directory recursively, finds files matching OpenAPI heuristics (has `openapi:` or `swagger:` key at root), and bulk-imports them as connectors (skipping duplicates by name).
- Response returns `{ imported: number, skipped: number, errors: string[] }`.
- `npm install chokidar` — optional watcher: `POST /api/connectors/watch` starts watching a directory; new spec files are auto-imported and a SSE event notifies the browser.
- UI shows scan results (X imported, Y skipped) and a live "Watching…" indicator when a watcher is active.

**New Files**
- `lib/scanner.js` — directory walk + OpenAPI detection logic

**Modified Files**
- `server.js`
- `public/app.html`
- `public/app.js`

**Todo List**
1. `npm install chokidar`.
2. Write `lib/scanner.js`: recursive directory walk, OpenAPI heuristic detection, return array of `{ name, spec }`.
3. Add `POST /api/connectors/scan` to `server.js`.
4. Add `POST /api/connectors/watch` and `DELETE /api/connectors/watch` to `server.js`; maintain a single global watcher instance.
5. Add SSE endpoint `GET /api/connectors/watch/events` that pushes connector-added events to the browser.
6. Add "Import from Codebase" collapsible section to the Connectors UI.
7. Update `app.js` with `scanDirectory()` and `startWatcher()` methods.

**Status** — `[ ] pending`

---

## Sub-Task 5 — Visual API Flow Canvas

**Intent**
Replace the recipe dropdowns with a visual canvas where connector "chips" can be
dragged into a pipeline sequence. Users drag connector cards from a palette on the
left onto a canvas area, arrange them in order, then hit "Generate". This is the
most visually impressive feature for a hackathon demo.

**Expected Outcomes**
- Recipes page has a split layout: left palette (connector cards) + right canvas (drop zone).
- Connector cards are draggable (`draggable="true"` + drag events via Alpine).
- Canvas shows a horizontal pipeline: dropped connectors render as chips connected by animated arrows.
- Chips can be reordered (drag within canvas) and removed (✕ button).
- "Generate Recipe" button is disabled until ≥ 2 chips are placed.
- The canvas state (`canvasConnectors[]`) maps directly to the `connectorIds[]` array sent to the API.
- Pure vanilla JS drag-and-drop — no external library.

**Modified Files**
- `public/app.html`
- `public/app.js`
- `public/style.css`

**Todo List**
1. Add drag state variables to `app.js`: `dragging`, `dragSource`, `canvasConnectors[]`.
2. Implement `onDragStart`, `onDragOver`, `onDrop`, `onDragEnd` handlers.
3. Implement `reorderCanvas(fromIdx, toIdx)` for in-canvas drag reorder.
4. Write canvas HTML: palette column + drop zone column with `x-for` chip rendering.
5. Write CSS for canvas, chips, animated connector arrows, drop target highlight.
6. Wire "Generate Recipe" to use `canvasConnectors` instead of the old selects.

**Status** — `[ ] pending`

---

## Sub-Task 6 — OpenAPI Auto-Fetch from URL

**Intent**
Add a "Fetch from URL" input to both the Generate and Connectors pages.
The user pastes a public OpenAPI URL; the server fetches it, validates it's an
OpenAPI document, and returns the spec text. Removes copy-paste friction entirely.

**Expected Outcomes**
- New `POST /api/fetch-spec` endpoint: accepts `{ url }`, fetches with `node-fetch` (or built-in `fetch` in Node 22), validates OpenAPI, returns `{ spec: string }`.
- Generate page: "or fetch from URL" secondary input row below the textarea.
- Connectors page save form: same "fetch from URL" row, auto-populates the spec textarea and infers the connector name from `info.title`.
- Error states: invalid URL, non-200 response, not an OpenAPI doc.

**Modified Files**
- `server.js`
- `public/app.html`
- `public/app.js`

**Todo List**
1. Add `POST /api/fetch-spec` to `server.js` using Node 22 native `fetch`.
2. Add URL validation and OpenAPI root-key heuristic check.
3. Add `fetchSpecFromUrl(url)` to `app.js`.
4. Add URL input row to Generate panel in `app.html`.
5. Add URL input row to Connector save form in `app.html`; auto-fill name from `info.title`.

**Status** — `[ ] pending`

---

## Sub-Task 7 — Connector Marketplace / Built-in Templates

**Intent**
Ship 8 popular API specs as built-in read-only template connectors.
Users can one-click "Use Template" to clone a template into their own connectors.
Templates live as static JSON files in `public/templates/`.

**Built-in Templates**
Stripe, Slack, GitHub, Twilio, PetStore (demo), OpenAI, Notion, Shopify.

**Expected Outcomes**
- `GET /api/templates` returns a list of template metadata `{ id, name, description, category }`.
- `POST /api/templates/:id/use` reads the template spec file and saves it as a user connector.
- Connectors page has a "Browse Templates" section: card grid with logo emoji, name, description, and "Use Template" button.
- Template specs stored as JSON files in `lib/templates/`.

**New Files**
- `lib/templates/*.json` (8 spec files)
- `lib/templates/index.js` (metadata registry)

**Modified Files**
- `server.js`
- `public/app.html`
- `public/app.js`

**Todo List**
1. Create `lib/templates/index.js` with metadata array.
2. Add 8 minimal but valid OpenAPI spec JSON files to `lib/templates/`.
3. Add `GET /api/templates` and `POST /api/templates/:id/use` to `server.js`.
4. Add `loadTemplates()` and `useTemplate(id)` to `app.js`.
5. Add "Browse Templates" section to Connectors page with card grid.

**Status** — `[ ] pending`

---

## Sub-Task 8 — One-Click Export Pack (.zip Download)

**Intent**
After generating artifacts for a connector, let the user download a `.zip`
containing `client.js`, `README.md`, `tests.spec.js`, and the original spec.
Produces a tangible, shippable output — the most demo-friendly feature.

**Expected Outcomes**
- `POST /api/export` accepts `{ spec, clientCode, docs, tests, name }` and returns a `.zip` binary.
- The zip contains: `[name]/client.js`, `[name]/README.md`, `[name]/client.test.js`, `[name]/openapi.yaml`.
- Generate page shows "⬇ Export Pack" button (enabled only when all 3 artifacts have been generated for the current spec).
- `npm install jszip` (pure JS, no native deps).

**New Files** — none

**Modified Files**
- `server.js`
- `public/app.html`
- `public/app.js`

**Todo List**
1. `npm install jszip`.
2. Add `POST /api/export` to `server.js`: build zip with JSZip, stream as `application/zip`.
3. Add `generatedArtifacts` map to `app.js` to accumulate all 3 generated outputs.
4. Add `exportPack()` method to `app.js`.
5. Add "Export Pack" button to Generate panel; enabled when all 3 artifacts are present.

**Status** — `[ ] pending`

---

## Sub-Task 9 — AI Chat on your Spec

**Intent**
After loading or generating for a spec, open a persistent chat sidebar where the
user can ask natural-language questions about the API (e.g. "What auth does this use?",
"Write a retry wrapper for getUser"). Each message streams back via SSE.
This turns ConnectAI from a one-shot generator into a continuous AI co-pilot.

**Expected Outcomes**
- New `POST /api/chat` SSE endpoint: accepts `{ spec, history[], message }`, streams Gemini response.
- Chat history kept in Alpine state per session (not persisted to DB).
- Generate page: "💬 Ask AI" toggle button that reveals a chat drawer on the right side.
- Chat drawer shows message history with user/AI bubbles, input box, send button, streaming indicator.
- `lib/codegen.js` gains `streamChat(spec, history, message)` export.

**New Files** — none

**Modified Files**
- `lib/codegen.js`
- `server.js`
- `public/app.html`
- `public/app.js`
- `public/style.css`

**Todo List**
1. Add `streamChat(spec, history, message)` to `lib/codegen.js` with a "spec assistant" system prompt.
2. Add `POST /api/chat` SSE endpoint to `server.js`.
3. Add chat state to `app.js`: `chatOpen`, `chatHistory[]`, `chatInput`, `chatStreaming`.
4. Add `sendChatMessage()` using SSE stream reader.
5. Write chat drawer HTML in `app.html` with message bubbles and input row.
6. Write chat drawer CSS in `style.css`.

**Status** — `[ ] pending`

---

## Sub-Task 10 — API Diff & Breaking Change Detector

**Intent**
Let users paste two versions of an OpenAPI spec (v1 and v2) and get an AI-generated
diff report that highlights breaking changes (removed endpoints, changed parameters,
altered response shapes) and non-breaking additions. Uses Gemini — no spec parser needed.

**Expected Outcomes**
- New "Diff" tab in the app navbar.
- Two side-by-side textareas: "Spec v1 (old)" and "Spec v2 (new)".
- "Analyse Changes" button streams a structured Markdown report:
  - 🔴 Breaking changes (removed / renamed / type-changed)
  - 🟡 Deprecations
  - 🟢 New additions
  - Summary verdict: "Safe to upgrade" or "Breaking — action required"
- `lib/codegen.js` gains `streamDiff(specOld, specNew)` export.
- `POST /api/diff` SSE endpoint in `server.js`.
- No new npm dependencies.

**Modified Files**
- `lib/codegen.js`
- `server.js`
- `public/app.html`
- `public/app.js`
- `public/style.css`

**Todo List**
1. Add `PROMPT_DIFF` system prompt constant to `lib/codegen.js`.
2. Add `streamDiff(specOld, specNew)` async generator to `lib/codegen.js`.
3. Add `POST /api/diff` SSE endpoint to `server.js`.
4. Add diff state to `app.js`: `diffSpecOld`, `diffSpecNew`, `diffOutput`, `diffError`.
5. Add `runDiff()` method to `app.js` using `_readSseStream`.
6. Add "Diff" tab + panel to `app.html` with two textareas and output block.
7. Style the diff output: colour-coded badge classes for 🔴/🟡/🟢 sections.

**Status** — `[ ] pending`

---

## Sub-Task 11 — Version History for Connectors

**Intent**
Every time a connector's spec is updated (or a new version is manually saved),
store a snapshot in a `connector_versions` table. Users can view the full version
timeline on a connector card and restore any past version.

**Expected Outcomes**
- New DB table: `connector_versions(id, connector_id, spec, created_at)`.
- `lib/db.js` gains: `saveConnectorVersion(connectorId, spec)`, `listConnectorVersions(connectorId)`, `restoreConnectorVersion(connectorId, versionId)`.
- `saveConnector()` automatically snapshots the spec on every save.
- Connector card gains a "History (N)" button that expands a version timeline.
- Each version row shows `created_at` and a "Restore" button.
- Restoring replaces the connector's live spec and saves a new version snapshot.
- No new npm dependencies.

**Modified Files**
- `lib/db.js`
- `server.js`
- `public/app.html`
- `public/app.js`
- `public/style.css`

**Todo List**
1. Add `connector_versions` table to `lib/db.js` `init()`.
2. Implement `saveConnectorVersion`, `listConnectorVersions`, `restoreConnectorVersion` in `lib/db.js`.
3. Call `saveConnectorVersion` inside `saveConnector`.
4. Add `GET /api/connectors/:id/versions` and `POST /api/connectors/:id/versions/:versionId/restore` to `server.js`.
5. Add `loadConnectorVersions(id)` and `restoreVersion(connectorId, versionId)` to `app.js`.
6. Add expandable "History" section to each connector card in `app.html`.
7. Style the version timeline in `style.css`.

**Status** — `[ ] pending`

---

## Sub-Task 12 — Shareable Recipe Links

**Intent**
Generate a unique, human-safe token for any saved recipe and serve it at
`/share/:token` as a read-only, public-facing (no login required) page.
Useful for sharing integration recipes with teammates during a hackathon demo.

**Expected Outcomes**
- `recipes` table gains a `share_token TEXT UNIQUE` column (populated on demand, not at creation).
- `POST /api/recipes/:id/share` generates a `crypto.randomUUID()` token, saves it, returns `{ url: "/share/<token>" }`.
- `GET /share/:token` serves a standalone `public/share.html` page that fetches the recipe and renders it beautifully — no auth required.
- `GET /api/share/:token` returns the recipe JSON for the share page to consume.
- Connector cards show a "🔗 Share" button that copies the share URL to clipboard.
- Uses Node 22 built-in `crypto.randomUUID()` — no new deps.

**New Files**
- `public/share.html`

**Modified Files**
- `lib/db.js`
- `server.js`
- `public/app.html`
- `public/app.js`

**Todo List**
1. Add `share_token` column migration to `lib/db.js`.
2. Add `generateShareToken(recipeId)` and `getRecipeByToken(token)` to `lib/db.js`.
3. Add `POST /api/recipes/:id/share` and `GET /api/share/:token` to `server.js`.
4. Add `GET /share/:token` route serving `public/share.html`.
5. Write `public/share.html` — standalone read-only recipe view with copy button.
6. Add `shareRecipe(id)` to `app.js` (calls API, copies URL to clipboard).
7. Add "🔗 Share" button to each saved recipe card in `app.html`.

**Status** — `[ ] pending`

---

## Sub-Task 13 — Live API Health Dashboard

**Intent**
For each saved connector that has a `servers[0].url` in its OpenAPI spec,
ping that URL from the server side (not the browser) and display a live
health tile: status code, response time in ms, and up/down indicator.
Refreshes every 30 seconds via SSE. Handles unreachable URLs gracefully.

**Expected Outcomes**
- New "Health" section on the Home/Dashboard page showing a tile per connector.
- Each tile shows: connector name, base URL, status dot (🟢 up / 🔴 down / ⚪ unknown), last HTTP status code, response time (ms), last checked timestamp.
- `GET /api/health` SSE endpoint: pings all connector base URLs server-side with a 3-second timeout, streams one JSON event per connector result, then closes.
- Browser re-fires the request every 30 seconds via `setInterval`.
- Spec parsing (extract `servers[0].url`) done in a helper in `lib/db.js` or a new `lib/health.js`.
- No new npm dependencies (Node 22 native `fetch` with `AbortController` for timeout).

**New Files**
- `lib/health.js`

**Modified Files**
- `server.js`
- `public/app.html`
- `public/app.js`
- `public/style.css`

**Todo List**
1. Write `lib/health.js`: `extractBaseUrl(spec)` parses JSON/YAML OpenAPI spec; `pingConnector(connector)` fetches with 3s timeout + `AbortController`, returns result object.
2. Add `GET /api/health` SSE endpoint to `server.js`: calls `pingConnector` for each connector, streams results.
3. Add health state to `app.js`: `healthResults{}`, `loadHealth()`, auto-refresh with `setInterval`.
4. Add Health tiles section to Dashboard in `app.html`.
5. Style health tiles with status dot animations in `style.css`.

**Status** — `[ ] pending`

---

## Sub-Task 14 — AI Mock Recipe Runner

**Intent**
Instead of executing generated glue code (which is a security risk), send the
code back to Gemini with a "simulate this with realistic mock data" prompt.
Gemini returns a step-by-step dry-run trace showing what each API call would
return, what data gets transformed, and what the final result would look like.
Zero security risk. Extremely impressive in a live demo.

**Expected Outcomes**
- Each saved recipe card gains a "▶ Dry Run" button.
- Clicking it streams a Gemini-generated execution trace:
  - Step 1: Call Connector A `/endpoint` → mock response JSON
  - Step 2: Transform data → intermediate object
  - Step 3: Call Connector B `/endpoint` with transformed data → mock response
  - Final result + success/failure assessment
- `lib/codegen.js` gains `streamDryRun(recipeOutput)` export.
- `POST /api/recipes/:id/run` SSE endpoint in `server.js`.
- No new npm dependencies.

**Modified Files**
- `lib/codegen.js`
- `server.js`
- `public/app.html`
- `public/app.js`
- `public/style.css`

**Todo List**
1. Add `PROMPT_DRY_RUN` system prompt to `lib/codegen.js`.
2. Add `streamDryRun(recipeCode)` async generator to `lib/codegen.js`.
3. Add `POST /api/recipes/:id/run` SSE endpoint to `server.js`.
4. Add `dryRunRecipe(id)` and `dryRunOutputs{}` to `app.js`.
5. Add "▶ Dry Run" button and streaming output block to each recipe card in `app.html`.
6. Style the dry-run output as a terminal-like trace block in `style.css`.

**Status** — `[ ] pending`

---

## Full Sub-Task Roster (ST-1 → ST-14)

| ST | Feature | Deps added |
|---|---|---|
| ST-1 | Landing + Auth | `express-session` |
| ST-2 | Full UI Revamp | none |
| ST-3 | N-Connector Recipes | none |
| ST-4 | Codebase Scanner + Watcher | `chokidar` |
| ST-5 | Visual Drag-and-Drop Canvas | none |
| ST-6 | OpenAPI URL Fetch | none |
| ST-7 | Built-in API Templates | none |
| ST-8 | Export Pack (.zip) | `jszip` |
| ST-9 | AI Chat on Spec | none |
| ST-10 | API Diff Detector | none |
| ST-11 | Version History | none |
| ST-12 | Shareable Recipe Links | none |
| ST-13 | Live Health Dashboard | none |
| ST-14 | AI Mock Recipe Runner | none |

Total new deps across all 14 sub-tasks: `express-session`, `chokidar`, `jszip`
