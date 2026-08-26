'use strict';

window.appData = function () {
  return {

    // ── Auth ──────────────────────────────────────────────────────────────────
    async logout() {
      await fetch('/api/auth/logout', { method: 'POST' });
      window.location.href = '/';
    },

    // ── Shared ────────────────────────────────────────────────────────────────
    currentUser: '',
    tab: 'home',
    streaming: false,
    copiedKey: '',

    // ── Generate ─────────────────────────────────────────────────────────────
    generateSpec: '',
    generateOutput: '',
    generateError: '',
    lastGenType: '',
    generatedArtifacts: {},   // { client, docs, tests } — for export pack
    // Fetch-from-URL (generate)
    generateFetchUrl: '',
    generateFetchError: '',
    // Chat
    chatOpen: false,
    chatHistory: [],
    chatInput: '',
    chatStreaming: false,

    // ── Connectors ───────────────────────────────────────────────────────────
    connectors: [],
    connectorName: '',
    connectorSpec: '',
    connectorError: '',
    showConnectorForm: false,
    // Versions
    expandedVersionsId: null,
    connectorVersions: {},
    // Fetch-from-URL (connector)
    connectorFetchUrl: '',
    connectorFetchError: '',
    // Scan
    scanDirectory: '',
    scanResult: null,
    // Templates
    templates: [],

    // ── Recipes ──────────────────────────────────────────────────────────────
    recipes: [],
    recipeConnectorIds: ['', ''],   // dynamic array — start with 2 slots
    recipeOutput: '',
    recipeError: '',
    // Dry run
    dryRunOutputs: {},
    dryRunStreaming: {},
    // Share
    shareUrls: {},

    // ── Diff ─────────────────────────────────────────────────────────────────
    diffSpecOld: '',
    diffSpecNew: '',
    diffOutput: '',
    diffError: '',

    // ── Health ───────────────────────────────────────────────────────────────
    healthResults: {},
    healthLoading: false,

    // ═══════════════════════════════════════════════════════════════════════
    // LIFECYCLE
    // ═══════════════════════════════════════════════════════════════════════

    async init() {
      await Promise.all([
        this.loadCurrentUser(),
        this.loadConnectors(),
        this.loadRecipes(),
        this.loadTemplates(),
      ]);
      // Auto-refresh health every 30s when on home tab
      setInterval(() => { if (this.tab === 'home') this.loadHealth(); }, 30000);
    },

    async loadCurrentUser() {
      try {
        const r = await fetch('/api/auth/me');
        if (r.ok) this.currentUser = (await r.json()).username;
      } catch {}
    },

    // ═══════════════════════════════════════════════════════════════════════
    // GENERATE
    // ═══════════════════════════════════════════════════════════════════════

    async generateArtifact(type) {
      this.generateError = '';
      this.generateOutput = '';
      this.lastGenType = type;
      if (!this.generateSpec.trim()) {
        this.generateError = 'Please paste an OpenAPI spec before generating.';
        return;
      }
      this.streaming = true;
      try {
        const response = await fetch(`/api/generate/${type}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ spec: this.generateSpec }),
        });
        if (!response.ok) {
          const e = await response.json().catch(() => ({ error: response.statusText }));
          this.generateError = e.error || 'Generation failed.'; return;
        }
        await this._readSseStream(response, chunk => { this.generateOutput += chunk; });
        // Store for export pack
        this.generatedArtifacts[type] = this.generateOutput;
      } catch (e) {
        this.generateError = `Network error: ${e.message}`;
      } finally { this.streaming = false; }
    },

    async fetchSpecFromUrl(target) {
      // target: 'generate' | 'connector'
      const url = target === 'generate' ? this.generateFetchUrl : this.connectorFetchUrl;
      if (!url) return;
      try {
        const r = await fetch('/api/fetch-spec', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url }),
        });
        const data = await r.json();
        if (!r.ok) {
          if (target === 'generate') this.generateFetchError = data.error;
          else this.connectorFetchError = data.error;
          return;
        }
        if (target === 'generate') {
          this.generateSpec = data.spec;
          this.generateFetchUrl = '';
          this.generateFetchError = '';
        } else {
          this.connectorSpec = data.spec;
          if (data.name) this.connectorName = data.name;
          this.connectorFetchUrl = '';
          this.connectorFetchError = '';
        }
      } catch (e) {
        if (target === 'generate') this.generateFetchError = e.message;
        else this.connectorFetchError = e.message;
      }
    },

    // ── Chat ──────────────────────────────────────────────────────────────────

    async sendChatMessage() {
      const msg = this.chatInput.trim();
      if (!msg || !this.generateSpec.trim()) return;
      this.chatInput = '';
      this.chatHistory.push({ role: 'user', content: msg });
      this.chatStreaming = true;
      let reply = '';
      try {
        const r = await fetch('/api/chat', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ spec: this.generateSpec, history: this.chatHistory, message: msg }),
        });
        if (!r.ok) { this.chatHistory.push({ role: 'assistant', content: '⚠ Error contacting AI.' }); return; }
        this.chatHistory.push({ role: 'assistant', content: '' });
        const idx = this.chatHistory.length - 1;
        await this._readSseStream(r, chunk => {
          reply += chunk;
          this.chatHistory[idx] = { role: 'assistant', content: reply };
          this.chatHistory = [...this.chatHistory]; // force reactivity
        });
      } catch (e) {
        this.chatHistory.push({ role: 'assistant', content: `⚠ ${e.message}` });
      } finally { this.chatStreaming = false; }
    },

    // ═══════════════════════════════════════════════════════════════════════
    // CONNECTORS
    // ═══════════════════════════════════════════════════════════════════════

    async loadConnectors() {
      try {
        const r = await fetch('/api/connectors');
        if (!r.ok) throw new Error(r.statusText);
        this.connectors = await r.json();
      } catch (e) { this.connectorError = `Failed to load: ${e.message}`; }
    },

    async saveConnector() {
      this.connectorError = '';
      if (!this.connectorName.trim()) { this.connectorError = 'Name is required.'; return; }
      if (!this.connectorSpec.trim()) { this.connectorError = 'Spec is required.'; return; }
      try {
        const r = await fetch('/api/connectors', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: this.connectorName, spec: this.connectorSpec }),
        });
        if (!r.ok) {
          const e = await r.json().catch(() => ({ error: r.statusText }));
          this.connectorError = e.error || 'Save failed.'; return;
        }
        this.connectorName = ''; this.connectorSpec = '';
        this.showConnectorForm = false;
        await this.loadConnectors();
      } catch (e) { this.connectorError = `Network error: ${e.message}`; }
    },

    async deleteConnector(id) {
      this.connectorError = '';
      try {
        await fetch(`/api/connectors/${id}`, { method: 'DELETE' });
        await this.loadConnectors();
      } catch (e) { this.connectorError = e.message; }
    },

    // Version history
    async toggleVersions(id) {
      if (this.expandedVersionsId === id) { this.expandedVersionsId = null; return; }
      this.expandedVersionsId = id;
      try {
        const r = await fetch(`/api/connectors/${id}/versions`);
        this.connectorVersions[id] = await r.json();
      } catch {}
    },

    async restoreVersion(connectorId, versionId) {
      await fetch(`/api/connectors/${connectorId}/versions/${versionId}/restore`, { method: 'POST' });
      await this.loadConnectors();
      await this.toggleVersions(connectorId); // refresh
    },

    // Scan codebase
    async scanCodebase() {
      this.scanResult = null;
      try {
        const r = await fetch('/api/connectors/scan', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ directory: this.scanDirectory }),
        });
        this.scanResult = await r.json();
        if (r.ok) await this.loadConnectors();
      } catch (e) { this.scanResult = { error: e.message }; }
    },

    // Templates
    async loadTemplates() {
      try {
        const r = await fetch('/api/templates');
        this.templates = await r.json();
      } catch {}
    },

    async useTemplate(id) {
      try {
        const r = await fetch(`/api/templates/${id}/use`, { method: 'POST' });
        if (r.status === 409) { /* already exists, just reload */ }
        await this.loadConnectors();
      } catch {}
    },

    // ═══════════════════════════════════════════════════════════════════════
    // RECIPES
    // ═══════════════════════════════════════════════════════════════════════

    addRecipeConnector() { this.recipeConnectorIds.push(''); },
    removeRecipeConnector(i) {
      if (this.recipeConnectorIds.length <= 2) return;
      this.recipeConnectorIds.splice(i, 1);
      this.recipeConnectorIds = [...this.recipeConnectorIds];
    },

    async loadRecipes() {
      try {
        const r = await fetch('/api/recipes');
        if (!r.ok) throw new Error(r.statusText);
        this.recipes = await r.json();
      } catch (e) { this.recipeError = `Failed to load: ${e.message}`; }
    },

    async generateRecipe() {
      this.recipeError = ''; this.recipeOutput = '';
      const ids = this.recipeConnectorIds.filter(Boolean);
      if (ids.length < 2) { this.recipeError = 'Select at least 2 connectors.'; return; }
      this.streaming = true;
      try {
        const r = await fetch('/api/recipes', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ connectorIds: ids.map(Number) }),
        });
        if (!r.ok) {
          const e = await r.json().catch(() => ({ error: r.statusText }));
          this.recipeError = e.error || 'Recipe generation failed.'; return;
        }
        await this._readSseStream(r, chunk => { this.recipeOutput += chunk; });
        await this.loadRecipes();
      } catch (e) { this.recipeError = `Network error: ${e.message}`; }
      finally { this.streaming = false; }
    },

    // Dry run
    async dryRunRecipe(id) {
      if (this.dryRunStreaming[id]) return;
      this.dryRunStreaming[id] = true;
      this.dryRunOutputs[id] = '';
      this.dryRunStreaming = { ...this.dryRunStreaming };
      try {
        const r = await fetch(`/api/recipes/${id}/run`, { method: 'POST' });
        if (!r.ok) {
          const error = await r.json().catch(() => ({}));
          this.dryRunOutputs[id] = `Error: ${error.error || r.statusText}`;
          this.dryRunOutputs = { ...this.dryRunOutputs };
          return;
        }
        await this._readSseStream(r, chunk => {
          this.dryRunOutputs[id] = (this.dryRunOutputs[id] || '') + chunk;
          this.dryRunOutputs = { ...this.dryRunOutputs };
        });
      } catch (e) { this.dryRunOutputs[id] = `⚠ ${e.message}`; }
      finally {
        this.dryRunStreaming[id] = false;
        this.dryRunStreaming = { ...this.dryRunStreaming };
      }
    },

    // Share
    async shareRecipe(id) {
      try {
        const r = await fetch(`/api/recipes/${id}/share`, { method: 'POST' });
        const data = await r.json();
        const fullUrl = `${window.location.origin}${data.url}`;
        this.shareUrls[id] = fullUrl;
        this.shareUrls = { ...this.shareUrls };
        await navigator.clipboard.writeText(fullUrl).catch(() => {});
      } catch {}
    },

    // ═══════════════════════════════════════════════════════════════════════
    // DIFF
    // ═══════════════════════════════════════════════════════════════════════

    async runDiff() {
      this.diffError = ''; this.diffOutput = '';
      if (!this.diffSpecOld.trim() || !this.diffSpecNew.trim()) {
        this.diffError = 'Both spec versions are required.'; return;
      }
      this.streaming = true;
      try {
        const r = await fetch('/api/diff', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ specOld: this.diffSpecOld, specNew: this.diffSpecNew }),
        });
        if (!r.ok) { const e = await r.json(); this.diffError = e.error; return; }
        await this._readSseStream(r, chunk => { this.diffOutput += chunk; });
      } catch (e) { this.diffError = `Network error: ${e.message}`; }
      finally { this.streaming = false; }
    },

    // ═══════════════════════════════════════════════════════════════════════
    // HEALTH
    // ═══════════════════════════════════════════════════════════════════════

    async loadHealth() {
      this.healthLoading = true;
      try {
        const r = await fetch('/api/health');
        await this._readSseStream(r, raw => {
          try {
            const obj = JSON.parse(raw);
            this.healthResults[obj.id] = obj;
            this.healthResults = { ...this.healthResults };
          } catch {}
        });
      } catch {}
      finally { this.healthLoading = false; }
    },

    // ═══════════════════════════════════════════════════════════════════════
    // EXPORT
    // ═══════════════════════════════════════════════════════════════════════

    canExport() {
      return !!this.generateSpec;
    },

    async exportPack() {
      if (!this.generateSpec) return;
      const r = await fetch('/api/export', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          spec: this.generateSpec,
          clientCode: this.generatedArtifacts.client || '',
          docs:       this.generatedArtifacts.docs    || '',
          tests:      this.generatedArtifacts.tests   || '',
          name: 'connector',
        }),
      });
      if (!r.ok) return;
      const blob = await r.blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'connector.zip';
      a.click();
    },

    // ═══════════════════════════════════════════════════════════════════════
    // UI HELPERS
    // ═══════════════════════════════════════════════════════════════════════

    goTo(t) { this.tab = t; if (t === 'home') this.loadHealth(); },

    async copyText(text, key) {
      try {
        await navigator.clipboard.writeText(text);
        this.copiedKey = key;
        setTimeout(() => { if (this.copiedKey === key) this.copiedKey = ''; }, 1500);
      } catch {}
    },

    // ═══════════════════════════════════════════════════════════════════════
    // SSE READER
    // ═══════════════════════════════════════════════════════════════════════

    async _readSseStream(response, onChunk) {
      const reader  = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split('\n\n');
        buffer = parts.pop();
        for (const part of parts) {
          for (const line of part.split('\n')) {
            if (!line.startsWith('data: ')) continue;
            const payload = line.slice(6);
            if (payload === '[DONE]') return;
            if (payload.startsWith('[ERROR]')) throw new Error(payload.slice(8));
            onChunk(payload.replace(/\\n/g, '\n'));
          }
        }
      }
    },
  };
};
