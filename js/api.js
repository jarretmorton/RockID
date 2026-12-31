// api.js — RockID's two Gemini calls. Handles: MOCK_MODE fixtures,
// client-side image downscale, and turning the shared client's errors into
// the ApiError the screens branch on. The request itself, the key, the model
// and error wording come from gemini.js, which is shared with DinnerCart and
// Addonaut (the same file in each repo).
//
// SECURITY: the API key is sent ONLY via the `x-goog-api-key` request header,
// never as a URL parameter, and is never logged.

import {
  CANDIDATES_PROMPT,
  VERDICT_PROMPT,
  CANDIDATES_SCHEMA,
  VERDICT_SCHEMA,
  buildVerdictContext,
} from './prompts.js';
import { createGemini, GeminiError, loadKey, loadModel } from './gemini.js';

// MOCK_MODE: on when `?mock=1` is present, or flip this constant to true.
const MOCK_CONST = false;
export const MOCK_MODE =
  MOCK_CONST ||
  (typeof location !== 'undefined' &&
    new URLSearchParams(location.search).get('mock') === '1');

// Downscale target: longest edge, JPEG quality. Keeps requests small & cheap.
const MAX_EDGE = 1024;
const JPEG_QUALITY = 0.85;

// --- Error type --------------------------------------------------------------
// Carries a user-facing message plus a `kind` the UI can branch on.
export class ApiError extends Error {
  constructor(kind, userMessage, detail, settings = kind === 'key') {
    super(userMessage);
    this.name = 'ApiError';
    this.kind = kind; // 'key' | 'rate' | 'network' | 'parse' | 'server' | 'notrock'
    // detail: Google's own words, or the raw reply when it couldn't be read.
    this.userMessage = userMessage;
    this.detail = detail || null;
    this.settings = settings; // Settings can fix it
  }
}

// --- Image handling ----------------------------------------------------------
// Downscale a File/Blob to a base64 JPEG (no data: prefix). Returns { base64,
// mimeType, dataUrl } — dataUrl is for the in-memory preview only, never stored.
export async function downscaleImage(file) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
  const w = Math.round(bitmap.width * scale);
  const h = Math.round(bitmap.height * scale);

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close?.();

  const dataUrl = canvas.toDataURL('image/jpeg', JPEG_QUALITY);
  const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  return { base64, mimeType: 'image/jpeg', dataUrl };
}

// Rebuild the { base64, mimeType, dataUrl } shape from a stored data URL, so a
// saved specimen can be re-identified without still having the original file.
export function imageFromDataUrl(dataUrl) {
  if (!dataUrl) return null;
  const comma = dataUrl.indexOf(',');
  const semi = dataUrl.indexOf(';');
  const mimeType = semi > 5 ? dataUrl.slice(5, semi) : 'image/jpeg';
  return { base64: dataUrl.slice(comma + 1), mimeType, dataUrl };
}

// SHA-256 hex of the base64 image bytes (for session export — the hash, not the image).
export async function sha256OfBase64(base64) {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// --- The request --------------------------------------------------------------
// The model this browser uses: Flash-Lite unless another was picked in Settings.
export const activeModel = () => loadModel('rockid');

// The shared client's error kinds, as the screens know them: 'key' sends you
// to Settings, 'parse' shows the raw reply, the rest offer Retry.
const KIND = { key: 'key', region: 'key', model: 'key', 'no-free': 'key', daily: 'rate', limit: 'rate', network: 'network', timeout: 'network', length: 'parse', json: 'parse', empty: 'parse' };

// parts: generateContent parts. schema: responseSchema object.
async function generateContent(parts, schema) {
  const key = loadKey('rockid');
  if (!key) throw new ApiError('key', 'No API key saved. Add one in Settings.');
  try {
    return await createGemini({ apiKey: key, model: activeModel() }).json(parts, schema, { temperature: 0.2 });
  } catch (e) {
    if (!(e instanceof GeminiError)) throw new ApiError('server', 'Something went wrong talking to Gemini. Try again.', String(e?.message || e));
    throw new ApiError(KIND[e.kind] || 'server', e.message, e.detail || null, e.settings);
  }
}

// --- Public calls ------------------------------------------------------------

// API call #1: image + optional context → candidates + questions.
export async function getCandidates({ base64, mimeType, userContext }) {
  if (MOCK_MODE) return mockCandidates(userContext);

  const parts = [{ text: CANDIDATES_PROMPT }];
  if (userContext) parts.push({ text: `User context: ${userContext}` });
  parts.push({ inline_data: { mime_type: mimeType, data: base64 } });
  return generateContent(parts, CANDIDATES_SCHEMA);
}

// API call #2: same image + candidates + answers → final verdict.
export async function getVerdict({ base64, mimeType, candidates, answers, userContext }) {
  if (MOCK_MODE) return mockVerdict();

  const parts = [
    { text: VERDICT_PROMPT },
    { text: buildVerdictContext({ candidates, answers, userContext }) },
    { inline_data: { mime_type: mimeType, data: base64 } },
  ];
  return generateContent(parts, VERDICT_SCHEMA);
}

// --- Mock mode ---------------------------------------------------------------
async function loadFixture(name) {
  const resp = await fetch(new URL(`../fixtures/${name}`, import.meta.url));
  if (!resp.ok) throw new ApiError('server', `Mock fixture ${name} not found.`);
  return resp.json();
}

// Small artificial delay so mock mode exercises the loading UI.
function delay(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function mockCandidates(userContext) {
  await delay(700);
  // Let a tester force the non-rock path by typing "not a rock" in context.
  if (userContext && /not a rock|brick|dog/i.test(userContext)) return loadFixture('not-a-rock.json');
  return loadFixture('candidates.json');
}

async function mockVerdict() {
  await delay(700);
  return loadFixture('verdict.json');
}
