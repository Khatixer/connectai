'use strict';

const { GoogleGenAI } = require('@google/genai');

const client = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
const MODEL = 'gemini-3.6-flash';

// ── System prompts ────────────────────────────────────────────────────────────

const PROMPT_CLIENT_CODE = `You are an expert API integration engineer.
Given an OpenAPI specification (JSON or YAML), generate a complete, well-commented
JavaScript API client using the native fetch API (no external HTTP libraries).
Export each operation as a named async function. Include JSDoc comments for every
function describing its parameters and return value. Do not include any explanation
outside the code — output only valid JavaScript.`;

const PROMPT_DOCS = `You are a technical writer specialising in API documentation.
Given an OpenAPI specification (JSON or YAML), generate clear, well-structured
Markdown documentation covering: overview, authentication, all endpoints (method,
path, parameters, request body, responses, example), and error codes. Use proper
Markdown headings and code fences.`;

const PROMPT_TESTS = `You are a senior JavaScript test engineer.
Given an OpenAPI specification (JSON or YAML), generate a comprehensive Jest test
suite that covers every API endpoint. Use jest.fn() to mock fetch. Each test should
verify the correct URL, method, headers, and that the function handles both success
and error responses. Import the client functions from './client'. Output only valid
JavaScript — no explanations.`;

const PROMPT_RECIPE = `You are an integration architect.
You will receive N OpenAPI specifications each labelled SPEC 1, SPEC 2, … SPEC N.
Produce an integration recipe that:
1. Briefly describes what each API does (2–3 sentences each).
2. Proposes a concrete integration scenario — a real-world use case that chains these
   APIs together in a pipeline (output of one feeds into the next).
3. Provides complete, runnable Node.js glue code (native fetch) that implements the
   full pipeline end-to-end with clear comments. Export a single async function called
   \`runIntegration\`.
Use Markdown for narrative sections and a fenced code block for the code.`;

const PROMPT_DIFF = `You are an expert API compatibility analyst.
You will receive two OpenAPI specifications: OLD (v1) and NEW (v2).
Analyse every change and produce a structured Markdown diff report:

## API Diff Report

### 🔴 Breaking Changes
List every change that would break existing clients (removed endpoints, removed/renamed
required parameters, changed response shapes, changed auth schemes).

### 🟡 Deprecations & Warnings
Changes that are backwards-compatible now but may break in future.

### 🟢 New Additions
New endpoints, optional parameters, new response fields.

### Summary
One-sentence verdict: either "✅ Safe to upgrade" or "⚠️ Breaking changes detected — action required".

Be specific: include the HTTP method, path, and field name for every change.`;

const PROMPT_CHAT = `You are a precise, helpful API assistant.
You have been given an OpenAPI specification. Answer questions about it accurately and concisely.
When writing code examples use JavaScript with the native fetch API.
If asked something not related to the spec, politely redirect.`;

const PROMPT_DRY_RUN = `You are a senior software engineer performing a dry run of an API integration.
You will receive Node.js integration glue code. Your task:
1. Read the code carefully and identify every API call it makes.
2. For each step, produce a realistic mock execution trace:
   - Show the exact HTTP request (method, URL, headers, body)
   - Show a plausible mock response (status code + JSON body)
   - Show any data transformation applied between steps
3. At the end show the final return value of \`runIntegration()\`.
4. Conclude with "✅ Integration would succeed" or "⚠️ Potential issue: <reason>".
Format as a numbered step-by-step Markdown report with fenced JSON blocks for request/response data.`;

// ── Core streaming helper ──────────────────────────────────────────────────────

async function* streamCompletion(systemPrompt, userContent) {
  const response = await client.models.generateContentStream({
    model: MODEL,
    config: { systemInstruction: systemPrompt },
    contents: [{ role: 'user', parts: [{ text: userContent }] }],
  });
  for await (const chunk of response) {
    if (chunk.text) yield chunk.text;
  }
}

// ── Exported generators ────────────────────────────────────────────────────────

async function* streamClientCode(spec) {
  yield* streamCompletion(PROMPT_CLIENT_CODE, spec);
}

async function* streamDocs(spec) {
  yield* streamCompletion(PROMPT_DOCS, spec);
}

async function* streamTests(spec) {
  yield* streamCompletion(PROMPT_TESTS, spec);
}

/** specs: string[] — array of N OpenAPI spec strings */
async function* streamRecipe(specs) {
  const parts = specs.map((s, i) => `SPEC ${i + 1}:\n\`\`\`\n${s}\n\`\`\``).join('\n\n');
  yield* streamCompletion(PROMPT_RECIPE, parts);
}

async function* streamDiff(specOld, specNew) {
  const content = `OLD (v1):\n\`\`\`\n${specOld}\n\`\`\`\n\nNEW (v2):\n\`\`\`\n${specNew}\n\`\`\``;
  yield* streamCompletion(PROMPT_DIFF, content);
}

/**
 * history: Array<{role:'user'|'assistant', content:string}>
 */
async function* streamChat(spec, history, message) {
  const specContext = `Here is the OpenAPI specification you should answer questions about:\n\`\`\`\n${spec}\n\`\`\`\n\n`;
  // Build conversation history as a single user turn with context + transcript
  const transcript = history.map(m => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content}`).join('\n');
  const userContent = specContext + (transcript ? `Previous conversation:\n${transcript}\n\n` : '') + `User: ${message}`;
  yield* streamCompletion(PROMPT_CHAT, userContent);
}

async function* streamDryRun(recipeCode) {
  const content = `Here is the integration glue code to dry-run:\n\`\`\`javascript\n${recipeCode}\n\`\`\``;
  yield* streamCompletion(PROMPT_DRY_RUN, content);
}

module.exports = {
  streamClientCode, streamDocs, streamTests,
  streamRecipe, streamDiff, streamChat, streamDryRun,
};
