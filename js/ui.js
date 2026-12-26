// ui.js — DOM rendering helpers. All model-provided text is inserted via
// textContent (never innerHTML) so a hostile/odd model response can't inject markup.

import { icon } from './icons.js';

// Tiny element builder. attrs may include: class, text, html (trusted only),
// plus any DOM property or data-* / aria-* attribute.
export function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k === 'html') node.innerHTML = v; // only used with app-controlled strings
    else if (k === 'onclick') node.addEventListener('click', v);
    else if (k.startsWith('data-') || k.startsWith('aria-') || k === 'role') node.setAttribute(k, v);
    else node[k] = v;
  }
  for (const c of [].concat(children)) {
    if (c == null) continue;
    node.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return node;
}

// Asks on the page before something that can't be undone. Hidden until open();
// opener is the button that opens it. onYes may throw: the box closes and
// the error is shown where the caller puts it.
export function confirmBox({ question, yes, onYes }) {
  let opener = null;
  const close = () => { box.hidden = true; opener?.focus(); };
  const yesBtn = el('button', {
    class: 'danger-btn', type: 'button', text: yes,
    onclick: async () => {
      yesBtn.disabled = true;
      try { await onYes(); } finally { yesBtn.disabled = false; box.hidden = true; }
    },
  });
  const noBtn = el('button', { class: 'secondary-btn', type: 'button', text: 'Cancel', onclick: close });
  const box = el('div', { class: 'confirm-box', role: 'group', 'aria-label': question, hidden: true }, [
    el('p', { text: question }),
    el('div', { class: 'row' }, [yesBtn, noBtn]),
  ]);
  return {
    node: box,
    open(from) { opener = from; box.hidden = false; noBtn.focus(); box.scrollIntoView({ block: 'nearest' }); },
    close() { box.hidden = true; },
  };
}

export function clear(node) {
  node.replaceChildren();
  return node;
}

// Confidence → honest wording, per the design spec.
export function confidenceWord(c) {
  if (c > 0.75) return 'confident';
  if (c >= 0.5) return 'likely';
  return 'best guess';
}

// A sediment-layer style confidence fill (the signature element). 0..1 → %.
function confidenceBar(c) {
  const pct = Math.round(Math.max(0, Math.min(1, c)) * 100);
  const fill = el('span', { class: 'conf-fill' });
  fill.style.width = `${pct}%`;
  const bar = el('span', { class: 'conf-bar', role: 'img', 'aria-label': `confidence ${pct} percent` }, [fill]);
  const label = el('span', { class: 'conf-label', text: `${pct}% · ${confidenceWord(c)}` });
  return el('div', { class: 'conf' }, [bar, label]);
}

const TYPE_LABEL = {
  igneous: 'Igneous',
  sedimentary: 'Sedimentary',
  metamorphic: 'Metamorphic',
  mineral: 'Mineral',
};

// Render the candidate cards (field-guide specimen entries).
export function renderCandidates(container, data) {
  clear(container);

  if (data.image_quality_feedback) {
    container.append(el('p', { class: 'quality-note' }, [icon('camera'), data.image_quality_feedback]));
  }

  const list = el('div', { class: 'cards' });
  data.candidates.forEach((c, i) => {
    const badge = el('span', { class: `badge badge-${c.type}`, text: TYPE_LABEL[c.type] || c.type });
    const header = el('div', { class: 'card-head' }, [
      el('span', { class: 'card-rank', text: `${i + 1}` }),
      el('h3', { class: 'card-name', text: c.name }),
      badge,
    ]);
    const card = el('article', { class: 'card' }, [
      header,
      confidenceBar(c.confidence),
      el('p', { class: 'evidence', text: c.visual_evidence }),
      c.commonly_confused_with?.length
        ? el('p', { class: 'confused', text: `Easily confused with: ${c.commonly_confused_with.join(', ')}` })
        : null,
    ]);
    list.append(card);
  });
  container.append(list);
}

// Render a single diagnostic question with big answer buttons.
// onAnswer(answerString) is called when a button is tapped.
export function renderQuestion(container, { question, index, total, onAnswer }) {
  clear(container);

  container.append(el('p', { class: 'q-progress', text: `Test ${index + 1} of ${total}` }));
  container.append(el('h2', { class: 'q-text', text: question.text }));
  container.append(el('p', { class: 'q-howto', text: question.how_to }));

  const btns = el('div', { class: 'answers' });
  question.answers.forEach((ans) => {
    const isCant = /can'?t test/i.test(ans);
    btns.append(
      el('button', {
        class: `answer-btn${isCant ? ' answer-cant' : ''}`,
        type: 'button',
        text: ans,
        onclick: () => onAnswer(ans),
      })
    );
  });
  container.append(btns);

  if (question.discriminates) {
    const det = el('details', { class: 'q-why' }, [
      el('summary', { text: 'Why this test?' }),
      el('p', { text: question.discriminates }),
    ]);
    container.append(det);
  }
}

// Render the final verdict, honestly.
export function renderVerdict(container, v) {
  clear(container);
  const word = confidenceWord(v.final.confidence);

  container.append(
    el('div', { class: 'verdict-head' }, [
      el('p', { class: 'verdict-kicker', text: word.toUpperCase() }),
      el('h2', { class: 'verdict-name', text: v.final.name }),
      confidenceBar(v.final.confidence),
    ])
  );

  container.append(el('p', { class: 'verdict-reasoning', text: v.final.reasoning }));

  container.append(
    el('div', { class: 'panel panel-runner' }, [
      el('h3', { text: `Runner-up: ${v.runner_up.name}` }),
      el('p', { text: v.runner_up.why_still_possible }),
    ])
  );

  container.append(
    el('div', { class: 'panel panel-confirm' }, [
      el('h3', { text: 'Confirm it yourself' }),
      el('p', { text: v.confirm_with }),
    ])
  );

  container.append(
    el('div', { class: 'panel panel-caveat' }, [
      el('h3', { text: 'Honest caveats' }),
      el('p', { text: v.caveats }),
    ])
  );
}

// A collapsible block with the raw reply (on parse failures) or Google's own
// words (any other error).
export function renderRawDebug(container, rawText, label = 'Show raw model response') {
  const det = el('details', { class: 'raw-debug' }, [
    el('summary', { text: label }),
    el('pre', { text: rawText || '(empty)' }),
  ]);
  container.append(det);
}

// Toast-ish inline status line. kind: 'ok' | 'err' | 'info'.
export function statusLine(text, kind = 'info') {
  return el('p', { class: `status status-${kind}`, text });
}

// "Dec 26", with the year only when it isn't this year.
function shortDate(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso || '';
  const year = d.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' };
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...year });
}

// Library grid. onOpen(id) fires when a specimen card is tapped, onIdentify
// from Identify another, or the empty library's Identify a rock.
export function renderLibrary(container, specimens, { onOpen, onIdentify }) {
  clear(container);
  if (!specimens.length) {
    container.append(
      el('div', { class: 'empty' }, [
        el('p', { class: 'empty-icon' }, [icon('library')]),
        el('p', { text: 'No specimens yet. Every rock you identify is kept here automatically — identify one and it will show up.' }),
        el('button', { class: 'primary-btn big', type: 'button', text: 'Identify a rock', onclick: onIdentify }),
      ])
    );
    return;
  }
  const grid = el('div', { class: 'lib-grid' });
  specimens.forEach((s) => {
    const thumb = s.image_data_url
      ? el('img', { class: 'lib-thumb', src: s.image_data_url, alt: `Saved photo identified as ${s.name}` })
      : el('div', { class: 'lib-thumb lib-thumb-empty', 'aria-hidden': 'true' }, [icon('rock')]);
    const card = el('button', { class: 'lib-card', type: 'button', onclick: () => onOpen(s.id) }, [
      thumb,
      el('div', { class: 'lib-meta' }, [
        el('span', { class: 'lib-name', text: s.name }),
        el('span', { class: 'lib-sub', text: `${s.confidence != null ? Math.round(s.confidence * 100) + '% · ' : ''}${confidenceWord(s.confidence ?? 0)}` }),
        el('span', { class: 'lib-date', text: shortDate(s.timestamp) }),
      ]),
    ]);
    grid.append(card);
  });
  container.append(
    grid,
    el('div', { class: 'row' }, [
      el('button', { class: 'secondary-btn', type: 'button', text: 'Identify another', onclick: onIdentify }),
    ])
  );
}

// Detail view for one saved specimen. Callbacks:
//   onDelete(id) -> Promise (asked first), onExport(specimen), onRedo(specimen), onSaveNote(text) -> Promise
export function renderSpecimenDetail(container, s, { onDelete, onExport, onRedo, onSaveNote }) {
  clear(container);

  if (s.image_data_url) {
    container.append(el('figure', { class: 'detail-figure' }, [
      el('img', { src: s.image_data_url, alt: `Saved photo identified as ${s.name}` }),
    ]));
  }

  if (s.call2_response) {
    const verdictHost = el('div');
    renderVerdict(verdictHost, s.call2_response);
    container.append(verdictHost);
  } else {
    container.append(el('h2', { text: s.name }));
  }

  // Editable note. Always shown (even when empty) so a note can be added later.
  const noteField = el('textarea', {
    class: 'text-input', rows: '3',
    placeholder: 'e.g., found on an Oregon beach, feels heavy for its size',
  });
  noteField.value = s.context || '';
  const noteStatus = el('div');
  const saveNoteBtn = el('button', {
    class: 'secondary-btn', type: 'button', text: 'Save note',
    onclick: async () => {
      saveNoteBtn.disabled = true;
      noteStatus.replaceChildren(statusLine('Saving…', 'info'));
      try {
        await onSaveNote(noteField.value.trim());
        noteStatus.replaceChildren(statusLine('✓ Note saved.', 'ok'));
      } catch {
        noteStatus.replaceChildren(statusLine('Could not save the note.', 'err'));
      } finally {
        saveNoteBtn.disabled = false;
      }
    },
  });
  container.append(el('div', { class: 'panel' }, [
    el('h3', { text: 'Your note' }),
    noteField,
    el('div', { class: 'row' }, [saveNoteBtn]),
    noteStatus,
  ]));

  if (s.answers?.length) {
    const list = el('ul', { class: 'answer-log' });
    s.answers.forEach((a) => list.append(el('li', {}, [
      el('span', { class: 'al-q', text: a.question }),
      el('span', { class: 'al-a', text: a.answer }),
    ])));
    container.append(el('div', { class: 'panel' }, [
      el('h3', { text: 'Your test answers' }),
      list,
    ]));
  }

  container.append(el('p', { class: 'detail-foot', text: `Saved ${shortDate(s.timestamp)} · ${s.model_id || ''} · ${s.prompt_version || ''}` }));

  const deleteStatus = el('div', { 'aria-live': 'polite' });
  const ask = confirmBox({
    question: `Delete this specimen${s.image_data_url ? ' and its photo' : ''}? It can't be brought back.`,
    yes: 'Delete',
    onYes: async () => {
      try {
        await onDelete(s.id);
      } catch {
        deleteStatus.replaceChildren(statusLine('Could not delete it. Try again.', 'err'));
      }
    },
  });
  const deleteBtn = el('button', {
    class: 'danger-btn', type: 'button', text: 'Delete',
    onclick: () => { deleteStatus.replaceChildren(); ask.open(deleteBtn); },
  });
  const actions = el('div', { class: 'row detail-actions' }, [
    s.image_data_url
      ? el('button', { class: 'primary-btn big', type: 'button', onclick: () => onRedo(s) }, [icon('redo'), 'Re-identify'])
      : null,
    el('button', { class: 'secondary-btn', type: 'button', text: 'Download JSON', onclick: () => onExport(s) }),
    deleteBtn,
  ]);
  container.append(actions, ask.node, deleteStatus);
}
