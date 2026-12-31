// gemini.js — the Gemini client shared by DinnerCart, Rock ID and Addonaut.
//
// One file, copied unchanged into each repo (DinnerCart web/js/gemini.js,
// Rock ID js/gemini.js, Addonaut gemini.js). Change it in one, then copy it
// to the other two and bump SHARED_VERSION, or they drift apart.
//
// What it settles for all three apps:
// - One key. The apps share one origin (jarretmorton.github.io), so they share
//   localStorage. The key is kept once, under `gemini.apiKey`: pasted into any
//   of them, it works in all of them in that browser. A Home Screen app on an
//   iPhone or iPad may keep its own storage, and then needs its own paste.
// - Forget config forgets the key in one app only (`<app>.geminiOff`); the
//   others keep it. Once no app uses it, the key itself is deleted.
// - Flash-Lite by default, through Google's `gemini-flash-lite-latest` alias,
//   which Google keeps pointed at its current stable Flash-Lite. It has the
//   free tier's highest limits. Another model can be picked by hand (Settings,
//   Advanced); nothing switches models by itself.
// - Errors say what to do, and keep Google's own words in `detail`.
//
// - One Settings block. mountSettings() builds the Gemini section of each
//   app's Settings, so the three have the same buttons, in the same order,
//   with the same words. Each app passes only its own class names.
//
// The storage, clipboard and Settings helpers touch the browser only when
// called, so the rest runs in Node too (DinnerCart's tests and eval).

export const SHARED_VERSION = 8;

export const API = 'https://generativelanguage.googleapis.com/v1beta/models';
export const DEFAULT_MODEL = 'gemini-flash-lite-latest';
export const DEFAULT_MODEL_LABEL = 'Flash-Lite (free, recommended)';
export const KEY_URL = 'https://aistudio.google.com/apikey';
// The whole answer. Thinking models on the free tier have taken 20-30 s for a
// one-line reply, so anything much shorter cuts off requests that would work.
export const TIMEOUT_MS = 60_000;
// The model list behind Save key and Test key is a quick lookup.
export const LIST_TIMEOUT_MS = 30_000;
// A rate limit that lifts sooner than this is waited out and retried; a
// longer one (the daily limit) is reported instead.
const SHORT_WAIT_MS = 60_000;

// What the Settings pages say, so the three apps say the same thing.
export const TEXT = {
  intro: (app) => `${app} uses Google Gemini, which has a free tier, with a key of your own.`,
  steps: ['Tap Get key and sign in with Google.', 'Choose Create API key, then copy the key. It starts with AIza or AQ.', 'Paste it below and tap Save key.'],
  keyShared: 'Stored only in this browser, and shared with your other local web apps, so you paste it once. It is sent only to Google.',
  savedKey: (masked) => `Saved key: ${masked}`,
  noKey: 'No key saved yet.',
  forgetConfirm: (app) => `Forget the Gemini key and model in ${app}? Your other local web apps keep the key.`,
  forgotten: (app, gone) => (gone
    ? `Forgotten in ${app}. No other local web app was using the key, so it is gone from this browser.`
    : `Forgotten in ${app}. Your other local web apps keep the key.`),
  testHint: 'Test key checks the key (free), then sends one short request to the model and times it.',
  copyHint: (app) => `Copy link copies a link that sets up ${app} on another device, with this key. Anyone with it can use your key, so send it only to yourself.`,
  forgetHint: (app) => `Forget config forgets the key and model in ${app} only.`,
  linkHint: 'Use link sets up this device from a link copied on another one.',
  linkEmpty: 'Paste a setup link first.',
  linkBad: (app) => `That isn't a setup link for ${app}. Copy one from Settings on a device that's set up.`,
  linkKeyDiffers: (key) => `This link has a different Gemini key, ending in ${key.slice(-4)}. Replace the one saved here? Your other local web apps in this browser will use the new key too.`,
  linkDone: (parts) => `Set up from your link: ${parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0]} saved.`,
  modelHint: (app) => `Flash-Lite has the free tier's highest limits. Another model may answer better but runs out sooner, and some have no free allowance at all. Takes effect immediately, in ${app} only.`,
  modelNote: (id) => `Using ${id}. Pick Default to go back to Flash-Lite.`,
};

// ------------------------------------------------------------------ the key

const KEY_NAME = 'gemini.apiKey';
const storage = () => globalThis.localStorage;
const get = (k) => { try { return storage()?.getItem(k) || ''; } catch { return ''; } };
const set = (k, v) => { try { storage()?.setItem(k, v); } catch { /* private mode: not kept */ } };
const remove = (k) => { try { storage()?.removeItem(k); } catch { /* nothing to do */ } };

// Where each app kept its own key before it was shared. A key found there is
// copied, not moved, so an app that hasn't been updated yet keeps working;
// forgetting clears the copy, so a forgotten key never comes back from one.
const DC_SETTINGS = 'dinnercart.settings';
const dcSettings = () => { try { return JSON.parse(get(DC_SETTINGS) || '{}') || {}; } catch { return {}; } };
const OLD_KEYS = {
  rockid: { read: () => get('rockid.apiKey'), clear: () => remove('rockid.apiKey') },
  addonaut: { read: () => get('af_key'), clear: () => remove('af_key') },
  dinnercart: {
    read: () => dcSettings().geminiKey || '',
    clear: () => {
      const s = dcSettings();
      if (!('geminiKey' in s)) return;
      delete s.geminiKey;
      set(DC_SETTINGS, JSON.stringify(s));
    },
  },
};
const APPS = Object.keys(OLD_KEYS);
// Set while an app has forgotten the key the others still use.
const offKey = (app) => `${app}.geminiOff`;
// Whether an old copy holds a Gemini key worth carrying over. Google's keys
// start "AIza" (standard keys) or, since mid-2026, "AQ." (auth keys), and may
// change again, so any key-shaped value counts except another provider's:
// Addonaut once offered Anthropic keys ("sk-ant-…").
const looksLikeKey = (k) => /^[\w.-]{20,}$/.test(k) && !k.startsWith('sk-');

// The key as `app` sees it: '' once that app has forgotten it.
export function loadKey(app) {
  if (app && get(offKey(app))) return '';
  const key = get(KEY_NAME);
  if (key) return key;
  const old = APPS.filter((a) => !get(offKey(a))).map((a) => OLD_KEYS[a].read().trim()).find(looksLikeKey);
  if (old) set(KEY_NAME, old);
  return old || '';
}
// Saving a key in an app (or opening a setup link there) puts it back in use there.
export function saveKey(key, app) {
  const k = String(key || '').trim();
  if (!k) { if (app) forgetHere(app); else forgetKey(); return; }
  set(KEY_NAME, k);
  if (app) remove(offKey(app));
}
// Forget config: `app` forgets the key and its model; the other apps keep the
// key. Returns true if that was the last app using it, so the key is gone.
export function forgetHere(app) {
  set(offKey(app), '1');
  saveModel(app, DEFAULT_MODEL);
  OLD_KEYS[app]?.clear();
  if (!APPS.every((a) => get(offKey(a)))) return false;
  forgetKey();
  return true;
}
// Forgets the key in every app: once the last app has forgotten it.
export function forgetKey() {
  remove(KEY_NAME);
  APPS.forEach((a) => { OLD_KEYS[a].clear(); remove(offKey(a)); });
}
// "AIza…1234" or "AQ.A…1234": enough to tell keys apart, never the whole key.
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
  // settings: Settings can fix it, so the app shows an Open Settings button with
  // the message, and stays on the page.
  constructor(message, { status = 0, kind = 'error', detail = '', resetAt = null, waitMs = 0, settings = ['key', 'region', 'model', 'no-free'].includes(kind) } = {}) {
    super(message);
    this.name = 'GeminiError';
    this.status = status;
    this.kind = kind;
    this.detail = detail;
    this.resetAt = resetAt;
    this.waitMs = waitMs;
    this.settings = settings;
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
      return new GeminiError(`Gemini's free daily limit for ${model} is used up. It resets in ${waitText(resetMs)}.${other}`, opts('daily', { resetAt: now + resetMs, settings: Boolean(other) }));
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
      const data = await res.json().catch((err) => { if (ctrl.signal.aborted) throw err; return {}; });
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
export async function listModels({ apiKey, fetchImpl, timeoutMs = LIST_TIMEOUT_MS } = {}) {
  const doFetch = fetchImpl || ((...a) => globalThis.fetch(...a));
  const found = [];
  let pageToken = '';
  do {
    let res;
    let data;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      res = await doFetch(`${API}?pageSize=1000${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`, { headers: { 'x-goog-api-key': apiKey }, signal: ctrl.signal });
      data = await res.json().catch((err) => { if (ctrl.signal.aborted) throw err; return {}; });
    } catch (err) {
      if (ctrl.signal.aborted) {
        throw new GeminiError(`Gemini didn't answer within ${Math.round(timeoutMs / 1000)} seconds. Try again in a moment.`, { status: 'timeout', kind: 'timeout' });
      }
      throw new GeminiError("Couldn't reach Gemini. Check the connection and try again.", { status: 'network', kind: 'network', detail: String(err?.message || err) });
    } finally {
      clearTimeout(timer);
    }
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

// ---------------------------------------------------------- Settings block

// Builds the Gemini section of an app's Settings in `host`, the same in all
// three apps. Each app passes its own class names (`cls`), so it keeps its look:
//   section heading intro steps label input status hint row get go save drop
//   quiet confirm message results details note
// Both button rows also get the class `gemini-row`, for laying them out.
// setupLink: { make() => link, or throws an Error saying why not; note: the
//   hint for Copy link; needsKey: false if the link is useful without a key
//   (DinnerCart's also carries the household's relay);
//   read(hash) => the link's fields ({ g: key, m: model, ... }), or null if it
//   isn't this app's; conflict(fields) => a question to add when the link would
//   replace something else saved here, or ''; apply(fields) => saves the rest
//   and returns what it saved, in words ([] for nothing) }.
// mock: a line Test key shows instead of sending anything (Rock ID's ?mock=1).
// settle(button, done): after a tap; DinnerCart keeps a button solid if done.
// onChange(): after the key or the model changed.
// Returns { refresh() } to redraw after something outside changed the key, and
// { useLink(link) } to set up from a link opened in the address bar, just as if
// it had been pasted: 'done', 'asking' (a question is showing) or 'bad'.
export function mountSettings(host, { app, appName, cls = {}, headingTag = 'h3', setupLink = null, mock = '', settle = () => {}, onChange = () => {}, fetchImpl } = {}) {
  const el = (tag, className, props = {}, kids = []) => {
    const n = document.createElement(tag);
    if (className) n.className = className;
    Object.assign(n, props);
    n.append(...kids);
    return n;
  };
  const button = (text, kind) => el('button', cls[kind], { type: 'button', textContent: text });
  const row = (kids) => el('div', [cls.row, 'gemini-row'].filter(Boolean).join(' '), {}, kids);
  const id = `${app}-gemini`;
  let models = []; // what Google's list says this key can reach

  const input = el('input', cls.input, { id: `${id}-key`, type: 'password', autocomplete: 'off', spellcheck: false, placeholder: 'Paste your key' });
  const status = el('p', cls.status);
  const steps = el('ol', cls.steps, {}, TEXT.steps.map((t) => el('li', '', { textContent: t })));
  const get = el('button', cls.get ?? cls.quiet, { type: 'button', textContent: 'Get key' });
  const save = button('Save key', 'save');
  const test = button('Test key', 'go');
  const copy = setupLink && button('Copy link', 'go');
  const forget = button('Forget config', 'drop');
  const yes = button('Forget it', 'drop');
  const no = button('Cancel', 'quiet');
  const confirmBox = el('div', cls.confirm, { hidden: true }, [el('p', '', { textContent: TEXT.forgetConfirm(appName) }), row([yes, no])]);
  // Setup link: pasted here, as an installed app has no address bar to open one
  // in. Dots, because the link holds the key.
  const link = el('input', cls.input, { id: `${id}-link`, type: 'password', autocomplete: 'off', spellcheck: false, placeholder: 'Paste a link from another device' });
  const use = button('Use link', 'go');
  const linkQuestion = el('p');
  const linkYes = button('Replace key', 'drop');
  const linkNo = button('Cancel', 'quiet');
  const linkBox = el('div', cls.confirm, { hidden: true }, [linkQuestion, row([linkYes, linkNo])]);
  const linkParts = setupLink ? [
    el('label', cls.label, { htmlFor: link.id, textContent: 'Setup link' }),
    el('div', [cls.row, 'gemini-link'].filter(Boolean).join(' '), {}, [link, use]),
    linkBox,
  ] : [];
  const message = el('p', cls.message, { role: 'status' });
  const results = el('ul', cls.results, { ariaLive: 'polite' });
  const select = el('select', cls.input, { id: `${id}-model` });
  const modelNote = el('p', cls.note ?? cls.hint, { ariaLive: 'polite' });
  const advanced = el('details', cls.details, {}, [
    el('summary', '', { textContent: 'Advanced' }),
    el('label', cls.label, { htmlFor: select.id, textContent: 'Model' }),
    select,
    modelNote,
    el('p', cls.hint, { textContent: TEXT.modelHint(appName) }),
  ]);

  host.replaceChildren(el('section', cls.section, { ariaLabel: 'Gemini' }, [
    el(headingTag, cls.heading, { textContent: 'Gemini' }),
    el('p', cls.intro, { textContent: TEXT.intro(appName) }),
    steps,
    el('label', cls.label, { htmlFor: input.id, textContent: 'Gemini API key' }),
    input,
    status,
    el('p', cls.hint, { textContent: TEXT.keyShared }),
    row([get, save, test]),
    row(copy ? [copy, forget] : [forget]),
    confirmBox,
    ...linkParts,
    message,
    el('p', cls.hint, { textContent: [TEXT.testHint, setupLink?.note, setupLink && TEXT.linkHint, TEXT.forgetHint(appName)].filter(Boolean).join(' ') }),
    results,
    advanced,
  ]));

  const say = (text) => { message.textContent = text; };
  const line = ({ ok, text, detail }) => {
    const li = el('li', '', { textContent: `${ok ? '✓' : '✗'} ${text}` });
    if (detail) li.append(el('details', '', {}, [el('summary', '', { textContent: 'Details' }), el('code', '', { textContent: detail })]));
    return li;
  };

  // The field stays empty: a saved key shows only as its first and last letters.
  function refresh() {
    const key = loadKey(app);
    const current = loadModel(app);
    input.value = '';
    status.textContent = key ? TEXT.savedKey(maskKey(key)) : TEXT.noKey;
    steps.hidden = Boolean(key);
    test.disabled = !key && !mock;
    if (copy) copy.disabled = !key && setupLink.needsKey !== false;
    forget.disabled = !key && current === DEFAULT_MODEL;
    confirmBox.hidden = true;
    const others = models.filter((m) => m.id !== DEFAULT_MODEL);
    if (current !== DEFAULT_MODEL && !others.some((m) => m.id === current)) others.unshift({ id: current, label: '' });
    select.replaceChildren(
      el('option', '', { value: DEFAULT_MODEL, textContent: `Default: ${DEFAULT_MODEL_LABEL}` }),
      ...others.map((m) => el('option', '', { value: m.id, textContent: m.label ? `${m.label} (${m.id})` : m.id })),
    );
    select.value = current;
    modelNote.textContent = current === DEFAULT_MODEL ? '' : TEXT.modelNote(current);
  }

  get.addEventListener('click', () => { window.open(KEY_URL, '_blank', 'noopener'); settle(get, false); });

  // Save checks the key against Google's model list first, which costs nothing.
  async function onSave() {
    const key = input.value.trim();
    if (!key) { say('Paste a key first.'); settle(save, false); return; }
    say('Checking the key…');
    save.disabled = true;
    try {
      if (!mock) models = await listModels({ apiKey: key, fetchImpl });
      saveKey(key, app);
      refresh();
      say('Key checked and saved.');
      settle(save, true);
      onChange();
    } catch (err) {
      say(err.message || 'Could not check the key.');
      settle(save, false);
    } finally {
      save.disabled = false;
    }
  }
  save.addEventListener('click', onSave);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); onSave(); } });
  input.addEventListener('input', () => settle(save, false));

  test.addEventListener('click', async () => {
    if (mock) { results.replaceChildren(line({ ok: true, text: mock })); settle(test, true); return; }
    results.replaceChildren(el('li', '', { textContent: 'Testing…' }));
    test.disabled = true;
    try {
      const lines = await testGemini({ apiKey: loadKey(app), model: loadModel(app), fetchImpl });
      results.replaceChildren(...lines.map(line));
      settle(test, lines.every((l) => l.ok));
    } finally {
      test.disabled = false;
    }
  });

  copy?.addEventListener('click', async () => {
    try {
      const how = await copyLink(setupLink.make(), `${appName} setup`);
      if (how === 'copied') say('Setup link copied. Open it on the other device.');
    } catch (err) {
      say(err.message);
    }
    settle(copy, false);
  });

  // Forget config asks first. It reaches only this app; the others keep the key.
  forget.addEventListener('click', () => { confirmBox.hidden = false; yes.focus(); });
  no.addEventListener('click', () => { confirmBox.hidden = true; settle(forget, false); settle(no, false); forget.focus(); });
  yes.addEventListener('click', () => {
    const gone = forgetHere(app);
    models = []; // the list belonged to that key
    refresh();
    results.replaceChildren();
    say(TEXT.forgotten(appName, gone));
    settle(forget, false); settle(yes, false);
    onChange();
  });

  // A setup link, pasted or opened. It never replaces a different key (or
  // whatever else the app asks about) without a yes.
  let waiting = null; // the link's fields, while its question is showing
  const closeLink = () => { waiting = null; linkBox.hidden = true; };
  function applyLink(fields) {
    closeLink();
    const saved = [...(setupLink.apply?.(fields) || [])];
    if (fields.g) { saveKey(fields.g, app); saved.push('key'); }
    if (fields.m) { saveModel(app, fields.m); saved.push('model'); }
    models = []; // the list belonged to the old key
    link.value = '';
    refresh();
    results.replaceChildren();
    say([TEXT.linkDone(saved), loadKey(app) ? '' : 'Now add your Gemini key above.'].filter(Boolean).join(' '));
    onChange();
  }
  function useLink(text) {
    const at = String(text || '').indexOf(SETUP);
    const hash = at < 0 ? '' : String(text).slice(at).trim();
    const fields = setupLink.read ? setupLink.read(hash) : readSetupLink(hash);
    closeLink();
    confirmBox.hidden = true;
    if (!fields || !(fields.g || setupLink.read)) { say(TEXT.linkBad(appName)); message.scrollIntoView({ block: 'nearest' }); return 'bad'; }
    const saved = loadKey(); // the shared key, even if this app has forgotten it
    const keyDiffers = Boolean(saved && fields.g && fields.g !== saved);
    const other = setupLink.conflict?.(fields) || '';
    if (!keyDiffers && !other) { applyLink(fields); message.scrollIntoView({ block: 'nearest' }); return 'done'; }
    waiting = fields;
    linkQuestion.textContent = [other, keyDiffers && TEXT.linkKeyDiffers(fields.g)].filter(Boolean).join(' ');
    linkYes.textContent = other ? 'Replace' : 'Replace key';
    linkBox.hidden = false;
    say('');
    linkNo.focus();
    return 'asking';
  }
  const onUse = () => { if (link.value.trim()) useLink(link.value); else say(TEXT.linkEmpty); settle(use, false); };
  use.addEventListener('click', onUse);
  link.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); onUse(); } });
  linkNo.addEventListener('click', () => { closeLink(); link.value = ''; say('Nothing was changed.'); settle(linkNo, false); link.focus(); });
  linkYes.addEventListener('click', () => { if (waiting) applyLink(waiting); settle(linkYes, false); });

  select.addEventListener('change', () => { saveModel(app, select.value); refresh(); onChange(); });
  // Google's list of models arrives when Advanced opens (free).
  advanced.addEventListener('toggle', async () => {
    if (!advanced.open || !loadKey(app) || mock) return;
    try { models = await listModels({ apiKey: loadKey(app), fetchImpl }); } catch { /* the picker still works */ }
    refresh();
  });

  refresh();
  return { refresh, useLink };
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
