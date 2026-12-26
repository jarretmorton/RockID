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
  TEXT,
  loadKey,
  makeSetupLink,
  mountSettings,
} from './gemini.js';
import { deviceLibrary, mountBackup, replaceStore } from './backup.js';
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
import { mountTheme } from './theme.js';
import { fillIcons } from './icons.js';

const $ = (id) => document.getElementById(id);

// App version — single source of truth, shown in the header. Bump on release.
export const APP_VERSION = '0.16.0';

// The key is shared with DinnerCart and Addonaut (gemini.js).
const hasApiKey = () => Boolean(loadKey('rockid'));

// --- Session state (in memory only; never persisted) -------------------------
let session = null;
function freshSession() {
  return {
    // Set once this session earns a library row, so every later save updates
    // that row instead of adding another.
    id: null,
    timestamp: new Date().toISOString(),
    model_id: activeModel(), // records the model actually called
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

// With a mouse only #page scrolls; on a phone the whole window does.
const scroller = () => (getComputedStyle($('page')).overflowY === 'scroll' ? $('page') : window);

function show(screenId) {
  for (const id of SCREENS) $(id).hidden = id !== screenId;
  const page = PAGE_OF[screenId] || 'identify';
  $('app-tagline').hidden = page === 'settings'; // Settings starts with its own title
  document.querySelectorAll('.nav-btn').forEach((b) => {
    if (b.dataset.page === page) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  scroller().scrollTo(0, 0);
  // So the arrow keys and Page Down work at once.
  if (scroller() !== window && !$('page').contains(document.activeElement)) $('page').focus({ preventScroll: true });
}

function showLoading(msg) {
  $('loading-msg').textContent = msg;
  show('screen-loading');
}

// --- Boot --------------------------------------------------------------------
function boot() {
  // Fire-and-forget: asks the browser not to evict the saved library.
  requestPersistence();

  fillIcons();
  wireHeader();
  wireSetup();
  wireCapture();
  wireCandidates();
  wireDiagnostics();
  wireVerdict();
  wireLibrary();

  session = freshSession();

  window.addEventListener('hashchange', openSetupLink);
  if (openSetupLink()) return;

  if (MOCK_MODE || hasApiKey()) {
    show('screen-capture');
  } else {
    renderSetup();
    show('screen-setup');
  }
}

// Opened from "Copy link" on another device, at the start or in a tab already
// open: Settings says what was saved, or asks before replacing a different key.
function openSetupLink() {
  const { hash } = location;
  if (!hash.startsWith('#setup=')) return false;
  history.replaceState(null, '', `${location.pathname}${location.search}`); // it holds the key
  renderSetup();
  show('screen-setup');
  geminiSettings.useLink(hash);
  return true;
}

const goHome = () => {
  const ready = MOCK_MODE || hasApiKey();
  if (!ready) renderSetup();
  show(ready ? 'screen-capture' : 'screen-setup');
};

// --- Header ------------------------------------------------------------------
function wireHeader() {
  $('app-version').textContent = `v${APP_VERSION}`;
  mountTheme($('theme-picker'));
  $('about-version').textContent = `RockID v${APP_VERSION}`;
  $('brand-btn').setAttribute('aria-label', `RockID v${APP_VERSION}. Reload`);
  $('brand-btn').addEventListener('click', () => location.reload());
  $('home-btn').addEventListener('click', goHome);
  $('settings-btn').addEventListener('click', () => {
    renderSetup();
    show('screen-setup');
  });
  $('library-btn').addEventListener('click', openLibrary);
}

// --- 1. Setup / Settings -----------------------------------------------------
// The Gemini section is built by gemini.js, the same block as in DinnerCart and
// Addonaut. Start shows once a key exists (or in mock mode).
let geminiSettings;
let backupSettings;
function renderSetup() {
  geminiSettings.refresh();
  backupSettings.refresh();
  $('setup-continue-btn').hidden = !(hasApiKey() || MOCK_MODE);
}

function wireSetup() {
  geminiSettings = mountSettings($('gemini-settings'), {
    app: 'rockid',
    appName: 'RockID',
    headingTag: 'h2',
    cls: {
      section: 'gemini-block', heading: 'gemini-head', intro: 'lede', steps: 'steps', label: 'field-label', input: 'text-input',
      status: 'key-mask', hint: 'model-current', row: 'row key-actions', get: 'secondary-btn', go: 'secondary-btn',
      save: 'primary-btn', drop: 'danger-btn', quiet: 'secondary-btn', confirm: 'confirm-box', message: 'key-message',
      results: 'test-results', details: 'advanced',
    },
    setupLink: {
      note: TEXT.copyHint('RockID'),
      make: () => {
        const model = activeModel();
        return makeSetupLink(`${location.origin}${location.pathname}`, { g: loadKey('rockid'), m: model === DEFAULT_MODEL ? '' : model });
      },
    },
    mock: MOCK_MODE ? 'Mock mode is on (?mock=1): no request sent.' : '',
    onChange: renderSetup,
  });
  // Library backup: every specimen, photos included, in one file.
  backupSettings = mountBackup($('backup-settings'), {
    app: 'rockid',
    cls: {
      section: 'backup-block', heading: 'gemini-head', intro: 'lede', row: 'row', save: 'primary-btn', go: 'secondary-btn',
      drop: 'danger-btn', quiet: 'secondary-btn', confirm: 'confirm-box', message: 'key-message', hint: 'model-current',
    },
    intro: 'Back up and restore every specimen, photos included, with one file.',
    ...deviceLibrary({
      key: 'specimens',
      noun: 'specimen',
      list: listSpecimens,
      replace: (items) => replaceStore('rockid-library', 'specimens', items), // library.js's database
      valid: (s) => typeof s.timestamp === 'string'
        && (s.image_data_url == null || /^data:image\//.test(s.image_data_url)),
    }),
  });
  $('setup-continue-btn').addEventListener('click', () => show('screen-capture'));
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
  removeAsk = ui.confirmBox({
    question: "Remove this specimen and its photo from your library? It can't be brought back.",
    yes: 'Remove',
    onYes: onRemoveFromLibrary,
  });
  $('library-remove-btn').after(removeAsk.node);
  $('library-remove-btn').addEventListener('click', (e) => removeAsk.open(e.currentTarget));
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
let removeAsk = null; // the question behind "Don't keep this one"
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
  removeAsk.close();
  if (librarySaveFailed || !session?.id) {
    removeBtn.hidden = true;
    status.replaceChildren(
      ui.statusLine('Not saved — your browser may block local storage in private mode.', 'err')
    );
    return;
  }
  removeBtn.hidden = false;
  status.replaceChildren(
    ui.statusLine('Saved to this device automatically. Open it any time from Library.', 'ok')
  );
}

async function onRemoveFromLibrary() {
  if (!session?.id) return;
  try {
    await deleteSpecimen(session.id);
  } catch {
    $('save-status').replaceChildren(ui.statusLine('Could not remove it. It is still in your library.', 'err'));
    return;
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
  ui.renderLibrary($('library-out'), specimens, { onOpen: openSpecimen, onIdentify: goHome });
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
