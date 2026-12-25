// gemini.js — the Gemini client shared by DinnerCart, Rock ID and Addonaut.
//
// One file, copied unchanged into each repo (DinnerCart web/js/gemini.js,
// Rock ID js/gemini.js, Addonaut gemini.js). Change it in one, then copy it
// to the other two and bump SHARED_VERSION, or they drift apart.
//
// What it settles for all three apps:
// - One key. The apps share one origin (jarretmorton.github.io), so they share
//   localStorage. The key is kept once, under `gemini.apiKey`: pasted into any
//   of them, it works in all three in that browser. A Home Screen app on an
//   iPhone or iPad may keep its own storage, and then needs its own paste.
// - Flash-Lite by default, through Google's `gemini-flash-lite-latest` alias,
//   which Google keeps pointed at its current stable Flash-Lite. It has the
//   free tier's highest limits. Another model can be picked by hand (Settings,
//   Advanced); nothing switches models by itself.
// - Errors say what to do, and keep Google's own words in `detail`.
//
// No DOM. The storage and clipboard helpers touch the browser only when
// called, so the rest runs in Node too (DinnerCart's tests and eval).

export const SHARED_VERSION = 1;

export const API = 'https://generativelanguage.googleapis.com/v1beta/models';
export const DEFAULT_MODEL = 'gemini-flash-lite-latest';
export const DEFAULT_MODEL_LABEL = 'Flash-Lite (free, recommended)';
export const KEY_URL = 'https://aistudio.google.com/apikey';
// The whole answer. Thinking models on the free tier have taken 20-30 s for a
// one-line reply, so anything much shorter cuts off requests that would work.
export const TIMEOUT_MS = 60_000;
// A rate limit that lifts sooner than this is waited out and retried; a
// longer one (the daily limit) is reported instead.
const SHORT_WAIT_MS = 60_000;

// What the Settings pages say, so the three apps say the same thing.
export const TEXT = {
  forgetConfirm: 'Forget the Gemini key in this browser? DinnerCart, Rock ID and Addonaut share it, so all three will need it pasted in again.',
  alsoForget: 'Also forget the Gemini key (DinnerCart, Rock ID and Addonaut share it)',
  keyShared: 'Stored only in this browser, and shared by DinnerCart, Rock ID and Addonaut, so you paste it once. It is sent only to Google.',
  modelHint: 'Flash-Lite has the free tier\'s highest limits. Another model may answer better but runs out sooner, and some have no free allowance at all.',
  testHint: 'Checks the key (free), then sends one short request to the model and times it.',
  copyHint: 'A link that sets up this app on another device, key included. Anyone with it can use your key, so send it only to yourself.',
};

// ------------------------------------------------------------------ the key

const KEY_NAME = 'gemini.apiKey';
const storage = () => globalThis.localStorage;
const get = (k) => { try { return storage()?.getItem(k) || ''; } catch { return ''; } };
const set = (k, v) => { try { storage()?.setItem(k, v); } catch { /* private mode: not kept */ } };
const remove = (k) => { try { storage()?.removeItem(k); } catch { /* nothing to do */ } };

// Where each app kept its own key before it was shared. A key found there is
// copied, not moved, so an app that hasn't been updated yet keeps working;
// forgetKey() clears them all, so a forgotten key never comes back from one.
const DC_SETTINGS = 'dinnercart.settings';
const dcSettings = () => { try { return JSON.parse(get(DC_SETTINGS) || '{}') || {}; } catch { return {}; } };
const OLD_KEYS = [
  { read: () => get('rockid.apiKey'), clear: () => remove('rockid.apiKey') },
  { read: () => get('af_key'), clear: () => remove('af_key') },
  {
    read: () => dcSettings().geminiKey || '',
    clear: () => {
      const s = dcSettings();
      if (!('geminiKey' in s)) return;
      delete s.geminiKey;
      set(DC_SETTINGS, JSON.stringify(s));
    },
  },
];
// A Gemini key starts "AIza"; anything else there is left from something else
// (Addonaut once offered Anthropic keys).
const looksLikeKey = (k) => /^AIza[\w-]{20,}$/.test(k);

export function loadKey() {
  const key = get(KEY_NAME);
  if (key) return key;
  const old = OLD_KEYS.map((o) => o.read().trim()).find(looksLikeKey);
  if (old) set(KEY_NAME, old);
  return old || '';
}
export function saveKey(key) {
  const k = String(key || '').trim();
  if (k) set(KEY_NAME, k);
  else forgetKey();
}
export function forgetKey() {
  remove(KEY_NAME);
  OLD_KEYS.forEach((o) => o.clear());
}
// "AIza…1234": enough to tell keys apart, never the whole key.
export const maskKey = (key) => (key ? `${key.slice(0, 4)}…${key.slice(-4)}` : '');

// ---------------------------------------------------------------- the model

// Each app keeps its own choice: a model that suits Rock ID's photos may not
// suit DinnerCart's lists. Nothing stored means the default.
const OLD_MODEL_KEYS = {
  dinnercart: ['dinnercart.strongPausedUntil', 'dinnercart.retiredModels'],
  rockid: ['rockid.modelOverride'],
  addonaut: ['af_model'],
};
const modelKey = (app) => `${app}.geminiModel`;
export function loadModel(app) {
  (OLD_MODEL_KEYS[app] || []).forEach(remove); // the old strong/light settings meant something else
  return get(modelKey(app)) || DEFAULT_MODEL;
}
export function saveModel(app, id) {
  if (!id || id === DEFAULT_MODEL) remove(modelKey(app));
  else set(modelKey(app), id);
}

// ------------------------------------------------------------------- errors

export class GeminiError extends Error {
  // kind: key | region | model | no-free | daily | limit | busy | network |
  // timeout | length | blocked | empty | json | error. status: the HTTP status,
  // or 'network' / 'timeout'. detail: what Google said, for a Details line.
  constructor(message, { status = 0, kind = 'error', detail = '', resetAt = null, waitMs = 0 } = {}) {
    super(message);
    this.name = 'GeminiError';
    this.status = status;
    this.kind = kind;
    this.detail = detail;
    this.resetAt = resetAt;
    this.waitMs = waitMs;
  }
}

// "about 4 hours", "about 20 minutes".
export function waitText(ms) {
  const min = Math.max(1, Math.round(ms / 60_000));
  if (min < 60) return `about ${min} minute${min === 1 ? '' : 's'}`;
  const hrs = Math.round(min / 60);
  return `about ${hrs} hour${hrs === 1 ? '' : 's'}`;
}

// How long Gemini says to wait: its RetryInfo detail ("14389.4s"), else a
// Retry-After header (browsers usually can't read it).
export function retryDelayMs(data, headers) {
  const info = (data?.error?.details || []).find((d) => /RetryInfo$/.test(d?.['@type'] || ''));
  const secs = parseFloat(info?.retryDelay) || Number(headers?.get?.('retry-after')) || 0;
  return Math.max(0, secs * 1000);
}

// Free daily limits reset at midnight Pacific.
export function msUntilMidnightPacific(now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Los_Angeles', hourCycle: 'h23', hour: 'numeric', minute: 'numeric', second: 'numeric',
  }).formatToParts(now).map((p) => [p.type, Number(p.value)]));
  return (86_400 - (parts.hour * 3600 + parts.minute * 60 + parts.second)) * 1000;
}

// One HTTP error, as something a person can act on.
export function explainError(status, data, model, { headers, now = Date.now() } = {}) {
  const message = data?.error?.message || '';
  const detail = message ? `${status}${data.error.status ? ` ${data.error.status}` : ''}: ${message}` : `HTTP ${status}`;
  const opts = (kind, extra) => ({ status, kind, detail, ...extra });
  if (status === 429) {
    const text = JSON.stringify(data?.error || '');
    if (/limit: 0\b|"quotaValue":"0"/.test(text)) {
      return new GeminiError(`${model} has no free allowance on this key. Pick the default model in Settings (Advanced), or add billing to the key.`, opts('no-free'));
    }
    const waitMs = retryDelayMs(data, headers);
    if (waitMs > SHORT_WAIT_MS || /PerDay|per day|daily/i.test(text)) {
      const resetMs = waitMs > SHORT_WAIT_MS ? waitMs : msUntilMidnightPacific(new Date(now));
      const other = model === DEFAULT_MODEL ? '' : ' The default model has its own, larger allowance (Settings, Advanced).';
      return new GeminiError(`Gemini's free daily limit for ${model} is used up. It resets in ${waitText(resetMs)}.${other}`, opts('daily', { resetAt: now + resetMs }));
    }
    return new GeminiError('Gemini is getting too many requests from this key. Wait a minute and try again.', opts('limit', { waitMs }));
  }
  if (/location is not supported/i.test(message)) {
    return new GeminiError("Gemini's free tier isn't available in this country or region.", opts('region'));
  }
  if (status === 401 || status === 403 || /api key|API_KEY/i.test(message)) {
    return new GeminiError("Gemini didn't accept this API key. Check it in Settings.", opts('key'));
  }
  if (status === 404) {
    return new GeminiError(`Gemini doesn't offer ${model} to this key. Pick another model in Settings (Advanced).`, opts('model'));
  }
  if (status >= 500) {
    return new GeminiError(`Gemini is having trouble right now (error ${status}). Try again in a minute.`, opts('busy'));
  }
  return new GeminiError(`Gemini couldn't answer that request (error ${status}).`, opts('error'));
}

// ------------------------------------------------------------------ replies

// The JSON in a reply, allowing for a ```json fence or stray prose around it.
export function parseJson(text) {
  let s = String(text || '').trim();
  const fence = s.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fence) s = fence[1].trim();
  if (s[0] !== '{' && s[0] !== '[') {
    const a = s.indexOf('{');
    const b = s.lastIndexOf('}');
    if (a !== -1 && b > a) s = s.slice(a, b + 1);
  }
  return JSON.parse(s);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const backoff = (attempt) => 2000 * 2 ** attempt;

// apiKey: from loadKey(). model: from loadModel(), or any model id.
// onTiming({model, totalMs, outcome, at}) is called after every request.
export function createGemini({ apiKey, model = DEFAULT_MODEL, fetchImpl, maxRetries = 3, timeoutMs = TIMEOUT_MS, onTiming = () => {} } = {}) {
  if (!apiKey) throw new GeminiError('Add your Gemini API key in Settings.', { kind: 'key' });
  const modelId = model || DEFAULT_MODEL;
  const doFetch = fetchImpl || ((...a) => globalThis.fetch(...a));

  // One request, given up on after timeoutMs.
  async function send(body) {
    const ctrl = new AbortController();
    const started = Date.now();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    const timing = (outcome) => onTiming({ model: modelId, totalMs: Date.now() - started, outcome, at: Date.now() });
    try {
      const res = await doFetch(`${API}/${encodeURIComponent(modelId)}:generateContent`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey }, // never ?key= in the URL
        body: JSON.stringify(body),
        signal: ctrl.signal,
      });
      const data = await res.json().catch(() => ({}));
      const status = data?.error?.code || res.status;
      timing(status === 429 ? 'limit' : status >= 400 ? 'error' : 'ok');
      return { res, data, status };
    } catch (err) {
      if (ctrl.signal.aborted) {
        timing('timeout');
        throw new GeminiError(`Gemini didn't answer within ${Math.round(timeoutMs / 1000)} seconds. Try again in a moment.`, { status: 'timeout', kind: 'timeout' });
      }
      timing('network');
      throw new GeminiError("Couldn't reach Gemini. Check the connection and try again.", { status: 'network', kind: 'network', detail: String(err?.message || err) });
    } finally {
      clearTimeout(timer);
    }
  }

  // Ask for JSON. input: a prompt string, or generateContent parts (text and
  // inline_data, for a photo). schema: an OpenAPI-style responseSchema, or
  // null for any JSON. maxOutputTokens covers thinking as well as the answer
  // on Gemini 3, so it is set high; it costs nothing when unused.
  async function json(input, schema = null, { system, temperature = 0.2, maxOutputTokens = 8192 } = {}) {
    const parts = typeof input === 'string' ? [{ text: input }] : input;
    const generationConfig = { temperature, maxOutputTokens, responseMimeType: 'application/json' };
    if (schema) generationConfig.responseSchema = schema;
    const body = { contents: [{ role: 'user', parts }], generationConfig };
    if (system) body.systemInstruction = { parts: [{ text: system }] };

    for (let attempt = 0; ; attempt++) {
      const { res, data, status } = await send(body);
      if (status >= 400 || data?.error) {
        const err = explainError(status, data, modelId, { headers: res.headers });
        if (attempt < maxRetries && err.kind === 'busy') { await sleep(backoff(attempt)); continue; }
        if (attempt < maxRetries && err.kind === 'limit') { await sleep(Math.max(err.waitMs, backoff(attempt))); continue; }
        throw err;
      }
      const candidate = data.candidates?.[0];
      const text = (candidate?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || '').join('');
      // Named before the JSON check, or an answer cut short reads as nonsense.
      if (candidate?.finishReason === 'MAX_TOKENS') {
        throw new GeminiError('Gemini ran out of room before it finished answering. Try again.', { status, kind: 'length' });
      }
      const blocked = data.promptFeedback?.blockReason || (/SAFETY|PROHIBITED|BLOCKLIST|RECITATION/.test(candidate?.finishReason || '') && candidate.finishReason);
      if (blocked) throw new GeminiError(`Gemini wouldn't answer that (${blocked}).`, { status, kind: 'blocked', detail: JSON.stringify(data) });
      if (!text) {
        if (attempt < maxRetries) continue;
        throw new GeminiError('Gemini sent back an empty answer. Try again.', { status, kind: 'empty', detail: JSON.stringify(data) });
      }
      try {
        return parseJson(text);
      } catch {
        if (attempt < maxRetries) continue;
        throw new GeminiError("Gemini's answer wasn't readable. Try again.", { status, kind: 'json', detail: text });
      }
    }
  }

  return { json, model: modelId };
}

// ---------------------------------------------------- models and the Test

const isAlias = (id) => /-latest$/.test(id);
const isPreview = (id) => /preview|exp/.test(id);
const versionOf = (id) => parseFloat(/^gemini-(\d+(?:\.\d+)?)/.exec(id)?.[1] || '0');

// Every text model this key can ask, for the Advanced picker: Google's
// "-latest" aliases first, then stable models newest first, then previews.
// [{id, label}]. Listing models doesn't count against any limit.
export async function listModels({ apiKey, fetchImpl } = {}) {
  const doFetch = fetchImpl || ((...a) => globalThis.fetch(...a));
  const found = [];
  let pageToken = '';
  do {
    let res;
    try {
      res = await doFetch(`${API}?pageSize=1000${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`, { headers: { 'x-goog-api-key': apiKey } });
    } catch (err) {
      throw new GeminiError("Couldn't reach Gemini. Check the connection and try again.", { status: 'network', kind: 'network', detail: String(err?.message || err) });
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw explainError(res.status, data, 'the model list');
    found.push(...(data.models || []));
    pageToken = data.nextPageToken || '';
  } while (pageToken);
  return found
    .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
    .map((m) => ({ id: String(m.name || '').replace(/^models\//, ''), label: m.displayName || '' }))
    .filter((m) => /^gemini-/.test(m.id) && !/embedding|aqa|image|tts|audio|live/.test(m.id))
    .sort((a, b) => isAlias(b.id) - isAlias(a.id)
      || isPreview(a.id) - isPreview(b.id)
      || versionOf(b.id) - versionOf(a.id)
      || a.id.localeCompare(b.id));
}

// Settings' "Test": is the key accepted (free), and does the model answer
// (one request)? Returns [{ok, text, detail?}], one line per step.
export async function testGemini({ apiKey, model = DEFAULT_MODEL, fetchImpl } = {}) {
  if (!apiKey) return [{ ok: false, text: 'No Gemini key saved yet.' }];
  const lines = [];
  try {
    const models = await listModels({ apiKey, fetchImpl });
    lines.push({ ok: true, text: `Key accepted: ${models.length} models available to it.` });
    if (models.length && !models.some((m) => m.id === model) && !isAlias(model)) {
      lines.push({ ok: false, text: `${model} isn't in this key's list of models.` });
    }
  } catch (err) {
    lines.push({ ok: false, text: err.message, detail: err.detail });
    return lines;
  }
  const started = Date.now();
  try {
    const r = await createGemini({ apiKey, model, fetchImpl, maxRetries: 0 })
      .json('Reply with {"ok": true}.', { type: 'OBJECT', properties: { ok: { type: 'BOOLEAN' } }, required: ['ok'] });
    lines.push({ ok: r?.ok === true, text: `${model} answered in ${((Date.now() - started) / 1000).toFixed(1)} s.` });
  } catch (err) {
    lines.push({ ok: false, text: err.message, detail: err.detail });
  }
  return lines;
}

// ---------------------------------------------------------- setup links

// "Copy setup link": the settings ride in the part of the link after "#",
// which browsers never send to a server. Every app uses `#setup=` and a
// base64url JSON object; `g` is the Gemini key and `m` the model, and
// DinnerCart adds its relay fields.
const SETUP = '#setup=';
const toBase64Url = (text) => btoa(String.fromCharCode(...new TextEncoder().encode(text)))
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromBase64Url = (code) => new TextDecoder().decode(
  Uint8Array.from(atob(code.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)),
);

// appUrl: the page's address without the "#" part. Empty fields are left out.
export function makeSetupLink(appUrl, fields) {
  const data = Object.fromEntries(Object.entries(fields).filter(([, v]) => typeof v === 'string' && v));
  return `${appUrl}${SETUP}${toBase64Url(JSON.stringify(data))}`;
}
// The link's fields (strings only), or null if `hash` isn't a setup link.
export function readSetupLink(hash) {
  if (!String(hash || '').startsWith(SETUP)) return null;
  try {
    const data = JSON.parse(fromBase64Url(hash.slice(SETUP.length)));
    if (!data || typeof data !== 'object') return null;
    return Object.fromEntries(Object.entries(data).filter(([, v]) => typeof v === 'string' && v));
  } catch {
    return null;
  }
}

// Puts a link on the clipboard; where that's refused, offers the share sheet,
// and failing both, shows it to copy by hand. Resolves 'copied', 'shared',
// 'shown' or 'cancelled'.
export async function copyLink(link, title = 'Setup link') {
  try {
    await navigator.clipboard.writeText(link);
    return 'copied';
  } catch { /* not allowed here: try the next way */ }
  if (navigator.share) {
    try {
      await navigator.share({ title, url: link });
      return 'shared';
    } catch (err) {
      if (err?.name === 'AbortError') return 'cancelled';
    }
  }
  globalThis.prompt?.('Copy this link:', link);
  return 'shown';
}

// ----------------------------------------------------------- schema helpers

// Keeps response schemas readable.
export const S = {
  obj: (properties, required = Object.keys(properties)) => ({ type: 'OBJECT', properties, required }),
  arr: (items) => ({ type: 'ARRAY', items }),
  str: (description) => ({ type: 'STRING', ...(description && { description }) }),
  num: (description) => ({ type: 'NUMBER', ...(description && { description }) }),
  int: (description) => ({ type: 'INTEGER', ...(description && { description }) }),
  bool: (description) => ({ type: 'BOOLEAN', ...(description && { description }) }),
  nullable: (schema) => ({ ...schema, nullable: true }),
  enum: (values, description) => ({ type: 'STRING', enum: values, ...(description && { description }) }),
};
