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
export const APP_VERSION = '0.17.0';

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
    pass: 0, // the AI request in progress, so a late answer never replaces a newer one's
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
const scrolledTo = () => (scroller() === window ? window.scrollY : $('page').scrollTop);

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

// --- Pages and the Back button ------------------------------------------------
// Every page is an entry in the browser's history, so Back goes to the page
// before. Settings, Library and a specimen also have an address (#settings,
// #library, #library/<id>) that survives a reload; the steps of an
// identification live in memory, so their entries only work while it's open.
const ADDRESS = { 'screen-setup': '#settings', 'screen-library': '#library' };
const STEPS = ['screen-candidates', 'screen-notrock', 'screen-diagnostics', 'screen-verdict'];

let here = null; // the entry on screen: { screen, i, id?, q?, run?, fromLibrary?, y? }; i counts entries, to tell Back from Forward
let drawing = 0; // counts page draws, so a slow one never lands on a newer page

const samePage = (a, b) => Boolean(a && b) && a.screen === b.screen && a.id === b.id && a.q === b.q;

function writeEntry(method, entry) {
  const hash = entry.id ? `#library/${encodeURIComponent(entry.id)}` : ADDRESS[entry.screen] || '';
  history[method](entry, '', `${location.pathname}${location.search}${hash}`);
}

function entryFromAddress() {
  const { hash } = location;
  if (hash.startsWith('#library/')) {
    try { return { screen: 'screen-library-detail', id: decodeURIComponent(hash.slice(9)) }; } catch { /* not ours */ }
  }
  const screen = Object.keys(ADDRESS).find((k) => ADDRESS[k] === hash);
  return { screen: screen || 'screen-capture' };
}

// A step of an identification that is over, or whose answer never came.
function isGone(entry) {
  if (entry.screen === 'screen-loading') return true;
  if (!STEPS.includes(entry.screen)) return false;
  if (entry.run !== session.timestamp || !session.call1_response) return true;
  return entry.screen === 'screen-verdict' && !session.call2_response;
}

// Go to a page. The loading page is replaced by whatever follows it, so Back
// never returns to a spinner.
function go(screen, extra = {}, { replace = false } = {}) {
  const entry = { screen, ...extra };
  if (STEPS.includes(screen)) entry.run = session.timestamp;
  if (replace || !here || here.screen === 'screen-loading' || samePage(entry, here)) {
    entry.i = here ? here.i : history.state?.i || 0;
    writeEntry('replaceState', entry);
  } else {
    entry.i = here.i + 1;
    writeEntry('replaceState', { ...here, y: scrolledTo() }); // where to come back to
    writeEntry('pushState', entry);
  }
  here = entry;
  return draw(entry);
}

async function draw(entry) {
  const n = ++drawing;
  if (entry.screen === 'screen-setup') renderSetup();
  if (entry.screen === 'screen-library') await renderLibrary();
  if (entry.screen === 'screen-library-detail' && !(await renderSpecimen(entry.id))) {
    if (n === drawing) go('screen-library', {}, { replace: true }); // deleted since
    return;
  }
  if (n !== drawing) return;
  if (entry.screen === 'screen-diagnostics') renderQuestionAt(entry.q);
  show(entry.screen);
  scroller().scrollTo(0, entry.y || 0);
}

function onPopState(e) {
  if (location.hash.startsWith('#setup=')) return; // openSetupLink handles it
  let entry = e.state;
  if (!entry?.screen) { // an address typed by hand
    entry = { ...entryFromAddress(), i: here.i + 1 };
    writeEntry('replaceState', entry);
  }
  if (entry.i === here.i) return; // returned by the line below
  if (isGone(entry) && entry.i > here.i) return history.go(here.i - entry.i); // nothing there to go forward to
  // Back passes over a step that's gone, and a second copy of the page on screen.
  if (entry.i < here.i && (isGone(entry) || samePage(entry, here))) return history.back();
  here = entry;
  draw(entry);
}

function goLoading(msg) {
  $('loading-msg').textContent = msg;
  go('screen-loading');
  const mine = here;
  return () => here === mine; // still waiting on this page?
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

  history.scrollRestoration = 'manual'; // draw() puts the page back where it was
  window.addEventListener('popstate', onPopState);
  window.addEventListener('hashchange', openSetupLink);
  if (openSetupLink()) return;

  const start = entryFromAddress();
  if (start.screen === 'screen-capture') goHome();
  else go(start.screen, start.id ? { id: start.id, fromLibrary: history.state?.fromLibrary } : {});
}

// Identify, or Settings while there's no key to identify with.
function goHome() {
  go(MOCK_MODE || hasApiKey() ? 'screen-capture' : 'screen-setup');
}

// Opened from "Copy link" on another device, at the start or in a tab already
// open: Settings says what was saved, or asks before replacing a different key.
function openSetupLink() {
  const { hash } = location;
  if (!hash.startsWith('#setup=')) return false;
  if (here) here = { ...here, i: here.i + 1 }; // the browser added an entry for the link
  go('screen-setup', {}, { replace: true }); // takes the link, which holds the key, out of the address
  geminiSettings.useLink(hash);
  return true;
}

// --- Header ------------------------------------------------------------------
function wireHeader() {
  $('app-version').textContent = `v${APP_VERSION}`;
  mountTheme($('theme-picker'));
  $('about-version').textContent = `RockID v${APP_VERSION}`;
  $('brand-btn').setAttribute('aria-label', `RockID v${APP_VERSION}. Reload`);
  $('brand-btn').addEventListener('click', () => location.reload());
  $('home-btn').addEventListener('click', goHome);
  $('settings-btn').addEventListener('click', () => go('screen-setup'));
  $('library-btn').addEventListener('click', () => go('screen-library'));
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
  $('setup-continue-btn').addEventListener('click', backToCapture);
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
    const sha = await sha256OfBase64(img.base64);
    // A new photo is a new run. An answer still on its way for the last one goes
    // to that one's own library row.
    session = { ...freshSession(), context: $('context-input').value, image: img, image_sha256: sha };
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
  const run = session;
  const pass = ++run.pass;
  $('screen-capture').querySelectorAll('.error-box').forEach((n) => n.remove());
  const waiting = goLoading('Examining the rock…');
  try {
    const data = await getCandidates({
      base64: run.image.base64,
      mimeType: run.image.mimeType,
      userContext: run.context,
    });
    if (run.pass !== pass) return; // asked again about this photo meanwhile
    run.call1_response = data;
    run.answers = []; // from an earlier pass over the same photo
    run.call2_response = null;

    if (!data.is_identifiable_rock || !data.candidates?.length) {
      if (!waiting()) return;
      $('notrock-msg').textContent =
        data.image_quality_feedback || "That doesn't look like a single natural rock.";
      go('screen-notrock');
      return;
    }
    // Kept from here on, so abandoning the diagnostics doesn't lose the photo
    // and the candidates that came back with it.
    await saveToLibrary(run);
    if (run === session) ui.renderCandidates($('candidates-out'), data);
    if (waiting()) go('screen-candidates');
    else libraryChanged(); // Back was pressed: the answer is in the library
  } catch (err) {
    if (waiting()) handleApiError(err, onIdentify);
  }
}

// --- 3. Candidates -----------------------------------------------------------
function wireCandidates() {
  $('start-diagnostics-btn').addEventListener('click', () => {
    goQuestion(0);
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

function goQuestion(index) {
  if (index < questions().length) go('screen-diagnostics', { q: index });
  else finishDiagnostics();
}

// Back to a question drops its answer and the ones after it, to give again.
function renderQuestionAt(index) {
  const qs = questions();
  const q = qs[index];
  session.answers = session.answers.slice(0, index);
  ui.renderQuestion($('question-out'), {
    question: q,
    index,
    total: qs.length,
    onAnswer: (answer) => {
      session.answers.push({ id: q.id, question: q.text, answer });
      // Keep the answers even if the run is abandoned here. With a verdict
      // already saved, wait for the new one, so the row's two halves match.
      if (!session.call2_response) saveToLibrary();
      goQuestion(index + 1);
    },
  });
}

async function finishDiagnostics() {
  const run = session;
  const pass = ++run.pass;
  const { answers } = run; // Back to a question starts a new list, so this one stands
  const waiting = goLoading('Weighing your answers…');
  try {
    const data = await getVerdict({
      base64: run.image.base64,
      mimeType: run.image.mimeType,
      candidates: run.call1_response.candidates,
      answers,
      userContext: run.context,
    });
    if (run.pass !== pass) return; // asked again meanwhile
    run.call2_response = data;
    await saveToLibrary(run, answers); // fold the answers and the verdict into the row
    if (run === session) {
      ui.renderVerdict($('verdict-out'), data);
      renderSaveState();
    }
    if (waiting()) go('screen-verdict');
    else libraryChanged(); // Back was pressed: the answer is in the library
  } catch (err) {
    if (waiting()) handleApiError(err, finishDiagnostics);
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
    go('screen-capture');
  });
}

// Write the session to its library row, creating the row the first time.
// Best-effort throughout: storage can be unavailable (private mode, a full
// disk) and losing the library must never cost you the identification on
// screen, so a failure only marks the session unsaved.
let librarySaveFailed = false;
let removeAsk = null; // the question behind "Don't keep this one"
async function saveToLibrary(run = session, answers = run.answers) {
  // Nothing to keep until the model has actually identified something.
  if (!run.call1_response?.candidates?.length) return;
  try {
    const entry = specimenFromSession({ ...run, answers });
    run.id = entry.id; // first save fixes the id; later ones update it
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
  setTimeout(() => URL.revokeObjectURL(url), 10_000); // some browsers are still reading it
}

// --- 6. Library --------------------------------------------------------------
function wireLibrary() {
  $('library-back-btn').addEventListener('click', upToLibrary);
}

// From a specimen: the same as Back when the library is the page before.
function upToLibrary() {
  if (here.fromLibrary) history.back();
  else go('screen-library', {}, { replace: true });
}

// An answer landed in the library after Back: show it if the library is open.
function libraryChanged() {
  if (here.screen === 'screen-library') renderLibrary();
}

async function renderLibrary() {
  let specimens = [];
  try {
    specimens = await listSpecimens();
  } catch {
    /* IndexedDB unavailable (e.g. private mode) — show empty state */
  }
  ui.renderLibrary($('library-out'), specimens, {
    onOpen: (id) => go('screen-library-detail', { id, fromLibrary: true }),
    onIdentify: goHome,
  });
}

// False when there is no such specimen (or no storage to look in).
async function renderSpecimen(id) {
  const s = await getSpecimen(id).catch(() => null);
  if (!s) return false;
  ui.renderSpecimenDetail($('library-detail-out'), s, {
    onExport: (spec) => downloadSession(spec),
    onRedo: (spec) => redoSpecimen(spec),
    onSaveNote: async (text) => {
      await updateSpecimenNote(s.id, text);
      s.context = text; // keep the in-memory copy in sync for re-identify/export
    },
    onDelete: async (delId) => {
      await deleteSpecimen(delId);
      if (session.id === delId) { // an answer still on its way would bring it back
        session.id = null;
        session.pass += 1;
      }
      upToLibrary();
    },
  });
  return true;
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
  // Back, or a retake, returns to a page showing this photo.
  resetCaptureUi();
  $('preview-img').src = image.dataUrl;
  $('preview-wrap').hidden = false;
  $('context-input').value = session.context;
  $('identify-btn').disabled = false;
  await onIdentify();
}

// --- Shared helpers ----------------------------------------------------------
function backToCapture() {
  go('screen-capture');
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
      ui.el('button', { class: 'primary-btn', type: 'button', text: 'Open Settings', onclick: () => go('screen-setup') })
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
  go('screen-capture');
}

boot();
window.appStarted = true; // index.html says so when this is never reached
