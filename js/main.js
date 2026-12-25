// main.js — application state machine and flow control.
// setup → capture → (loading) → candidates → diagnostics → verdict → export.

import {
  MOCK_MODE,
  ApiError,
  downscaleImage,
  sha256OfBase64,
  getCandidates,
  getVerdict,
  activeModel,
  imageFromDataUrl,
} from './api.js';
import {
  DEFAULT_MODEL,
  DEFAULT_MODEL_LABEL,
  listModels,
  loadKey,
  saveKey,
  forgetKey,
  maskKey,
  saveModel,
  testGemini,
  makeSetupLink,
  readSetupLink,
  copyLink,
} from './gemini.js';
import { requestPersistence } from './storage.js';
import { PROMPT_VERSION } from './prompts.js';
import {
  specimenFromSession,
  saveSpecimen,
  listSpecimens,
  getSpecimen,
  deleteSpecimen,
  updateSpecimenNote,
} from './library.js';
import * as ui from './ui.js';

const $ = (id) => document.getElementById(id);

// App version — single source of truth, shown in the header. Bump on release.
export const APP_VERSION = '0.8.0';

// The key is shared with DinnerCart and Addonaut (gemini.js).
const hasApiKey = () => Boolean(loadKey());

// The models this key can ask, for Settings → Advanced. Empty until Google's
// list arrives; the picker always offers the default and the model in use.
let discovered = [];

// --- Session state (in memory only; never persisted) -------------------------
let session = null;
function freshSession() {
  return {
    // Set once this session earns a library row, so every later save updates
    // that row instead of adding another.
    id: null,
    timestamp: new Date().toISOString(),
    model_id: activeModel(), // records the model actually called, discovered or not
    prompt_version: PROMPT_VERSION,
    image: null, // { base64, mimeType, dataUrl } — NOT exported
    image_sha256: null,
    context: '',
    call1_response: null,
    answers: [], // [{ id, question, answer }]
    call2_response: null,
    // diagnostics cursor
    _qIndex: 0,
  };
}

// --- Screen router -----------------------------------------------------------
const SCREENS = [
  'screen-setup',
  'screen-capture',
  'screen-loading',
  'screen-candidates',
  'screen-notrock',
  'screen-diagnostics',
  'screen-verdict',
  'screen-library',
  'screen-library-detail',
];

// Which header button each screen belongs to; everything else is Identify.
const PAGE_OF = { 'screen-setup': 'settings', 'screen-library': 'library', 'screen-library-detail': 'library' };

function show(screenId) {
  for (const id of SCREENS) $(id).hidden = id !== screenId;
  const page = PAGE_OF[screenId] || 'identify';
  document.querySelectorAll('.nav-btn').forEach((b) => {
    if (b.dataset.page === page) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  window.scrollTo(0, 0);
}

function showLoading(msg) {
  $('loading-msg').textContent = msg;
  show('screen-loading');
}

// --- Boot --------------------------------------------------------------------
function boot() {
  // Fire-and-forget: asks the browser not to evict the saved library.
  requestPersistence();

  wireHeader();
  wireSetup();
  wireCapture();
  wireCandidates();
  wireDiagnostics();
  wireVerdict();
  wireLibrary();

  session = freshSession();

  // Opened from "Copy setup link" on another device: keep its key and model.
  const fromLink = readSetupLink(location.hash);
  if (fromLink) {
    if (fromLink.g) saveKey(fromLink.g);
    if (fromLink.m) saveModel('rockid', fromLink.m);
    history.replaceState(null, '', `${location.pathname}${location.search}`);
  }

  if (MOCK_MODE || hasApiKey()) {
    show('screen-capture');
  } else {
    renderSetup();
    show('screen-setup');
  }
}

// --- Header ------------------------------------------------------------------
function wireHeader() {
  $('app-version').textContent = `v${APP_VERSION}`;
  $('brand-btn').setAttribute('aria-label', `RockID v${APP_VERSION}. Reload`);
  $('brand-btn').addEventListener('click', () => location.reload());
  $('home-btn').addEventListener('click', () => {
    show(MOCK_MODE || hasApiKey() ? 'screen-capture' : 'screen-setup');
  });
  $('settings-btn').addEventListener('click', () => {
    renderSetup();
    show('screen-setup');
  });
  $('library-btn').addEventListener('click', openLibrary);
}

// --- 1. Setup / Settings -----------------------------------------------------
function renderSetup() {
  const key = loadKey();
  const saved = Boolean(key);
  // The key field is always present; a saved key shows as a mask beside it
  // rather than being rendered back into the input.
  $('key-input').value = '';
  $('key-input').placeholder = saved ? 'Paste a new key to replace it' : 'AIza…';
  $('key-mask').hidden = !saved;
  $('key-mask').textContent = saved ? `Saved key: ${maskKey(key)}` : '';
  $('key-remove-btn').disabled = !saved;
  $('key-test-btn').disabled = !saved && !MOCK_MODE;
  $('key-copy-btn').disabled = !saved;
  hideKeyConfirm();
  // "Start identifying" shows once a key exists (or in mock mode).
  $('setup-continue-btn').hidden = !(saved || MOCK_MODE);
  $('key-status').replaceChildren();
  $('key-tests').replaceChildren();

  if (MOCK_MODE) {
    $('key-status').replaceChildren(
      ui.statusLine('Mock mode is on (?mock=1) — no key needed. Real requests are disabled.', 'info')
    );
  }

  renderModelRow();
}

// The picker under Advanced: the default first, then every model the key can
// ask, and always the one in use, so the select never disagrees with the app.
function renderModelRow() {
  const current = activeModel();
  const others = discovered.filter((m) => m.id !== DEFAULT_MODEL);
  if (current !== DEFAULT_MODEL && !others.some((m) => m.id === current)) others.unshift({ id: current, label: '' });

  const select = $('model-select');
  select.replaceChildren(
    ui.el('option', { value: DEFAULT_MODEL, text: `Default: ${DEFAULT_MODEL_LABEL}` }),
    ...others.map((m) => ui.el('option', { value: m.id, text: m.label ? `${m.label} (${m.id})` : m.id }))
  );
  select.value = current;
  $('model-note').textContent = current === DEFAULT_MODEL ? '' : `Using ${current}. Pick Default to go back to Flash-Lite.`;
}

// Ask Google what this key can reach (free). Best-effort: no key, no network
// or a refused list leaves just the default and the model in use.
async function refreshModelList() {
  if (MOCK_MODE || !hasApiKey()) return;
  try {
    discovered = await listModels({ apiKey: loadKey() });
    renderModelRow();
  } catch {
    /* the picker still works */
  }
}

// A Test result line, with Google's own words folded under it.
function testLine({ ok, text, detail }) {
  const li = ui.el('li', { text: `${ok ? '✓' : '✗'} ${text}` });
  if (detail) li.append(ui.el('details', {}, [ui.el('summary', { text: 'Details' }), ui.el('code', { text: detail })]));
  return li;
}

async function onTest() {
  const out = $('key-tests');
  if (MOCK_MODE) {
    out.replaceChildren(testLine({ ok: true, text: 'Mock mode: no request sent.' }));
    return;
  }
  out.replaceChildren(ui.el('li', { text: 'Testing…' }));
  $('key-test-btn').disabled = true;
  try {
    out.replaceChildren(...(await testGemini({ apiKey: loadKey(), model: activeModel() })).map(testLine));
  } finally {
    $('key-test-btn').disabled = false;
  }
}

async function onCopySetupLink() {
  const model = activeModel();
  const link = makeSetupLink(`${location.origin}${location.pathname}`, { g: loadKey(), m: model === DEFAULT_MODEL ? '' : model });
  const how = await copyLink(link, 'RockID setup');
  if (how === 'copied') $('key-status').replaceChildren(ui.statusLine('✓ Setup link copied. Open it on the other device.', 'ok'));
}

function wireSetup() {
  $('key-save-btn').addEventListener('click', onSaveKey);
  $('key-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') onSaveKey();
  });

  // Forgetting the key is destructive and can't be undone here, so it asks.
  $('key-remove-btn').addEventListener('click', () => {
    $('key-confirm').hidden = false;
    $('key-confirm-yes').focus();
  });
  $('key-confirm-no').addEventListener('click', () => {
    hideKeyConfirm();
    $('key-remove-btn').focus();
  });
  $('key-confirm-yes').addEventListener('click', () => {
    forgetKey();
    discovered = []; // the list belonged to that key
    renderSetup();
    $('key-status').replaceChildren(ui.statusLine('Key forgotten in this browser.', 'info'));
  });

  $('key-test-btn').addEventListener('click', onTest);
  $('key-copy-btn').addEventListener('click', onCopySetupLink);
  $('model-advanced').addEventListener('toggle', (e) => {
    if (e.target.open) refreshModelList();
  });

  $('setup-continue-btn').addEventListener('click', () => show('screen-capture'));

  $('model-select').addEventListener('change', (e) => {
    saveModel('rockid', e.target.value); // the default is stored as nothing
    renderModelRow();
  });
}

function hideKeyConfirm() {
  $('key-confirm').hidden = true;
}

// Save checks the key against Google's model list first, which costs nothing.
async function onSaveKey() {
  const key = $('key-input').value.trim();
  const statusEl = $('key-status');
  if (!key) {
    statusEl.replaceChildren(ui.statusLine('Paste a key first.', 'err'));
    return;
  }
  statusEl.replaceChildren(ui.statusLine('Checking the key…', 'info'));
  $('key-save-btn').disabled = true;
  try {
    if (!MOCK_MODE) discovered = await listModels({ apiKey: key });
    saveKey(key);
    renderSetup();
    statusEl.replaceChildren(ui.statusLine('✓ Key checked and saved.', 'ok'));
  } catch (err) {
    statusEl.replaceChildren(ui.statusLine(`✗ ${err.message || 'Could not check the key.'}`, 'err'));
  } finally {
    $('key-save-btn').disabled = false;
  }
}

// --- 2. Capture --------------------------------------------------------------
function wireCapture() {
  const input = $('photo-input');
  const dz = $('dropzone');

  input.addEventListener('change', () => {
    if (input.files?.[0]) handleFile(input.files[0]);
  });

  // Desktop drag-and-drop.
  ['dragenter', 'dragover'].forEach((ev) =>
    dz.addEventListener(ev, (e) => {
      e.preventDefault();
      dz.classList.add('dropzone-over');
    })
  );
  ['dragleave', 'drop'].forEach((ev) =>
    dz.addEventListener(ev, (e) => {
      e.preventDefault();
      dz.classList.remove('dropzone-over');
    })
  );
  dz.addEventListener('drop', (e) => {
    const f = e.dataTransfer?.files?.[0];
    if (f) handleFile(f);
  });

  $('context-input').addEventListener('input', (e) => {
    session.context = e.target.value;
  });

  $('identify-btn').addEventListener('click', onIdentify);
}

async function handleFile(file) {
  const status = $('capture-status');
  if (!file.type.startsWith('image/')) {
    status.replaceChildren(ui.statusLine('That file is not an image.', 'err'));
    return;
  }
  status.replaceChildren(ui.statusLine('Preparing image…', 'info'));
  try {
    const img = await downscaleImage(file);
    session.image = img;
    session.image_sha256 = await sha256OfBase64(img.base64);
    $('preview-img').src = img.dataUrl;
    $('preview-wrap').hidden = false;
    $('identify-btn').disabled = false;
    status.replaceChildren();
  } catch (e) {
    status.replaceChildren(ui.statusLine('Could not read that image. Try another.', 'err'));
  }
}

async function onIdentify() {
  if (!session.image) return;
  showLoading('Examining the rock…');
  try {
    const data = await getCandidates({
      base64: session.image.base64,
      mimeType: session.image.mimeType,
      userContext: session.context,
    });
    session.call1_response = data;

    if (!data.is_identifiable_rock || !data.candidates?.length) {
      $('notrock-msg').textContent =
        data.image_quality_feedback || "That doesn't look like a single natural rock.";
      show('screen-notrock');
      return;
    }
    ui.renderCandidates($('candidates-out'), data);
    // Kept from here on, so abandoning the diagnostics doesn't lose the photo
    // and the candidates that came back with it.
    await saveToLibrary();
    show('screen-candidates');
  } catch (err) {
    handleApiError(err, onIdentify);
  }
}

// --- 3. Candidates -----------------------------------------------------------
function wireCandidates() {
  $('start-diagnostics-btn').addEventListener('click', () => {
    session._qIndex = 0;
    session.answers = [];
    renderCurrentQuestion();
    show('screen-diagnostics');
  });
  $('candidates-retake-btn').addEventListener('click', backToCapture);
  $('notrock-retake-btn').addEventListener('click', backToCapture);
}

// --- 4. Diagnostics ----------------------------------------------------------
function wireDiagnostics() {
  $('skip-diagnostics-btn').addEventListener('click', finishDiagnostics);
}

function questions() {
  return session.call1_response?.questions || [];
}

function renderCurrentQuestion() {
  const qs = questions();
  const q = qs[session._qIndex];
  if (!q) return finishDiagnostics();
  ui.renderQuestion($('question-out'), {
    question: q,
    index: session._qIndex,
    total: qs.length,
    onAnswer: (answer) => {
      session.answers.push({ id: q.id, question: q.text, answer });
      session._qIndex += 1;
      saveToLibrary(); // keep the answers even if the run is abandoned here
      if (session._qIndex >= qs.length) finishDiagnostics();
      else renderCurrentQuestion();
    },
  });
}

async function finishDiagnostics() {
  showLoading('Weighing your answers…');
  try {
    const data = await getVerdict({
      base64: session.image.base64,
      mimeType: session.image.mimeType,
      candidates: session.call1_response.candidates,
      answers: session.answers,
      userContext: session.context,
    });
    session.call2_response = data;
    ui.renderVerdict($('verdict-out'), data);
    await saveToLibrary(); // fold the answers and the verdict into the row
    renderSaveState();
    show('screen-verdict');
  } catch (err) {
    handleApiError(err, finishDiagnostics);
  }
}

// --- 5. Verdict + export -----------------------------------------------------
function wireVerdict() {
  $('download-session-btn').addEventListener('click', () => downloadSession(session));
  $('library-remove-btn').addEventListener('click', onRemoveFromLibrary);
  $('restart-btn').addEventListener('click', () => {
    session = freshSession();
    resetCaptureUi();
    show('screen-capture');
  });
}

// Write the session to its library row, creating the row the first time.
// Best-effort throughout: storage can be unavailable (private mode, a full
// disk) and losing the library must never cost you the identification on
// screen, so a failure only marks the session unsaved.
let librarySaveFailed = false;
async function saveToLibrary() {
  // Nothing to keep until the model has actually identified something.
  if (!session?.call1_response?.candidates?.length) return;
  try {
    const entry = specimenFromSession(session);
    session.id = entry.id; // first save fixes the id; later ones update it
    await saveSpecimen(entry);
    librarySaveFailed = false;
  } catch {
    librarySaveFailed = true;
  }
}

// Tell the user where the specimen went — and offer a way out, since it was
// kept without being asked and a photo is part of what's kept.
function renderSaveState() {
  const status = $('save-status');
  const removeBtn = $('library-remove-btn');
  if (librarySaveFailed || !session?.id) {
    removeBtn.hidden = true;
    status.replaceChildren(
      ui.statusLine('Not saved — your browser may block local storage in private mode.', 'err')
    );
    return;
  }
  removeBtn.hidden = false;
  status.replaceChildren(
    ui.statusLine('Saved to this device automatically. Open it any time from the library (▤).', 'ok')
  );
}

async function onRemoveFromLibrary() {
  if (!session?.id) return;
  try {
    await deleteSpecimen(session.id);
  } catch {
    /* already gone, or storage is unavailable — either way it isn't saved */
  }
  session.id = null;
  $('library-remove-btn').hidden = true;
  $('save-status').replaceChildren(
    ui.statusLine('Removed from your library. This one is not kept on the device.', 'info')
  );
}

// The stable session-export shape (also used to export a saved specimen).
// Note: the image itself is NEVER included here, only its SHA-256 hash.
function sessionExportShape(src) {
  return {
    timestamp: src.timestamp,
    model_id: src.model_id,
    prompt_version: src.prompt_version,
    image_sha256: src.image_sha256,
    context: src.context || '',
    call1_response: src.call1_response,
    answers: src.answers,
    call2_response: src.call2_response,
  };
}

function downloadSession(src) {
  const out = sessionExportShape(src);
  const blob = new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `rockid-session-${(src.timestamp || 'export').replace(/[:.]/g, '-')}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

// --- 6. Library --------------------------------------------------------------
function wireLibrary() {
  $('library-back-btn').addEventListener('click', openLibrary);
}

async function openLibrary() {
  let specimens = [];
  try {
    specimens = await listSpecimens();
  } catch {
    /* IndexedDB unavailable (e.g. private mode) — show empty state */
  }
  ui.renderLibrary($('library-out'), specimens, { onOpen: openSpecimen });
  show('screen-library');
}

async function openSpecimen(id) {
  const s = await getSpecimen(id);
  if (!s) return openLibrary();
  ui.renderSpecimenDetail($('library-detail-out'), s, {
    onExport: (spec) => downloadSession(spec),
    onRedo: (spec) => redoSpecimen(spec),
    onSaveNote: async (text) => {
      await updateSpecimenNote(s.id, text);
      s.context = text; // keep the in-memory copy in sync for re-identify/export
    },
    onDelete: async (delId) => {
      await deleteSpecimen(delId);
      openLibrary();
    },
  });
  show('screen-library-detail');
}

// Re-run the identification for a saved specimen: load its photo + note into a
// fresh session (new timestamp, current model) and drop into the normal flow.
// The original entry is left untouched; the redo's result can be saved as a new
// library entry from the verdict screen.
async function redoSpecimen(s) {
  const image = imageFromDataUrl(s.image_data_url);
  if (!image) return; // nothing to re-identify without the stored photo
  session = freshSession();
  session.image = image;
  session.image_sha256 = s.image_sha256 || null;
  session.context = s.context || '';
  await onIdentify();
}

// --- Shared helpers ----------------------------------------------------------
function backToCapture() {
  show('screen-capture');
}

function resetCaptureUi() {
  $('preview-wrap').hidden = true;
  $('preview-img').removeAttribute('src');
  $('identify-btn').disabled = true;
  $('photo-input').value = '';
  $('context-input').value = '';
  $('capture-status').replaceChildren();
}

// Central API error handling. `retry` re-runs the failed action.
function handleApiError(err, retry) {
  const e = err instanceof ApiError ? err : new ApiError('server', String(err?.message || err));
  const out = $('candidates-out'); // reuse an on-screen spot for parse debug
  console.warn('RockID error:', e.kind); // never logs the key or the message detail

  // Return the user to a screen with the error visible + a retry.
  const host = document.createElement('div');
  host.className = 'error-box';
  host.append(ui.statusLine(e.userMessage, 'err'));

  const actions = ui.el('div', { class: 'row' });
  if (e.kind === 'key') {
    actions.append(
      ui.el('button', { class: 'primary-btn', type: 'button', text: 'Open Settings', onclick: () => { renderSetup(); show('screen-setup'); } })
    );
  }
  if (e.kind !== 'key') {
    actions.append(ui.el('button', { class: 'primary-btn', type: 'button', text: 'Retry', onclick: retry }));
  }
  actions.append(ui.el('button', { class: 'secondary-btn', type: 'button', text: 'Back to photo', onclick: backToCapture }));
  host.append(actions);

  if (e.detail) ui.renderRawDebug(host, e.detail, e.kind === 'parse' ? 'Show raw model response' : 'Details');

  // Render on the capture screen as a neutral home for errors.
  resetErrorHost(host);
}

function resetErrorHost(host) {
  const cap = $('screen-capture');
  // Drop any prior error box, then show capture with the error on top.
  cap.querySelectorAll('.error-box').forEach((n) => n.remove());
  cap.prepend(host);
  show('screen-capture');
}

boot();
