// Settings → Library backup: one file with everything an app keeps for you,
// and the way back. The same file is in DinnerCart (web/js/backup.js), Rock ID
// (js/backup.js) and Addonaut (backup.js): change it in one, copy it to the
// other two, and bump BACKUP_VERSION.
//
// Restore only ever adds. What's already in the app stays as it is, and
// anything made since the backup stays too, so an old file can't undo newer
// work. Keys and passwords are never in a backup.

export const BACKUP_VERSION = 1;

// The app names a file can carry, for saying whose backup was picked.
const APP_NAMES = { dinnercart: 'DinnerCart', rockid: 'Rock ID', addonaut: 'Addonaut' };

export const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

const pad = (n) => String(n).padStart(2, '0');
export const backupName = (app, now = new Date()) =>
  `${app}-library-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}.json`;

// data's lists are written an item at a time, because a library of photos is
// too big to turn into one string on a phone.
export function makeBackup(app, data, now = new Date()) {
  const head = { app, version: BACKUP_VERSION, exportedAt: now.toISOString() };
  const parts = [JSON.stringify(head).slice(0, -1)];
  for (const [key, value] of Object.entries(data)) {
    parts.push(`,\n${JSON.stringify(key)}:`);
    if (Array.isArray(value)) {
      parts.push('[');
      value.forEach((item, i) => parts.push(i ? ',\n' : '\n', JSON.stringify(item)));
      parts.push(']');
    } else {
      parts.push(JSON.stringify(value ?? null));
    }
  }
  parts.push('}\n');
  return new Blob(parts, { type: 'application/json' });
}

// The file's contents, or an error that says what's wrong with it.
export function readBackup(app, text) {
  const appName = APP_NAMES[app] || app;
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`That file isn't a ${appName} backup, or it's damaged. Nothing was changed.`);
  }
  if (data?.app !== app) {
    const other = Object.hasOwn(APP_NAMES, data?.app ?? '') ? APP_NAMES[data.app] : '';
    throw new Error(other ? `That's a backup from ${other}, not ${appName}. Nothing was changed.` : `That file isn't a ${appName} backup. Nothing was changed.`);
  }
  if (!(data.version <= BACKUP_VERSION)) throw new Error(`That backup is from a newer ${appName}. Tap the app's name to reload it, then try again.`);
  return data;
}

// Collect and restore for a library kept on this device (Rock ID, Addonaut).
//   key    its name in the file      noun   what one item is called
//   list   () => every item          save   (item) => stores one
//   valid  (item) => false for anything the app couldn't open
export function deviceLibrary({ key, noun, list, save, valid }) {
  return {
    collect: async () => ({ [key]: await list() }),
    summary: async () => plural((await list()).length, noun),
    plan: async (data) => {
      const items = Array.isArray(data[key]) ? data[key] : [];
      const good = items.filter((x) => x && typeof x.id === 'string' && x.id && valid(x));
      const have = new Set((await list()).map((x) => x.id));
      const missing = good.filter((x) => !have.has(x.id));
      const bad = items.length - good.length;
      return {
        holds: plural(items.length, noun),
        adds: missing.length ? [plural(missing.length, noun)] : [],
        note: bad ? `${plural(bad, noun)} in the file can't be read and will be skipped.` : '',
        run: async () => {
          let done = 0;
          try {
            for (const item of missing) { await save(item); done += 1; }
          } catch {
            throw new Error(`Restored ${done} of ${plural(missing.length, noun)}, then this browser refused to store more. It may be out of space. Free some up and restore again: it carries on from here.`);
          }
          return `Restored ${plural(done, noun)}.`;
        },
      };
    },
  };
}

// Hands the file over; false if the share sheet was closed. An app on an
// iPhone or iPad Home Screen has no downloads, so there it goes through the
// share sheet (Save to Files).
async function handOver(blob, name) {
  if (navigator.standalone === true && navigator.canShare) {
    const file = new File([blob], name, { type: 'application/json' });
    if (navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file] });
        return true;
      } catch (err) {
        if (err?.name === 'AbortError') return false;
        // Refused for another reason: try a plain download.
      }
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return true;
}

// Builds the section into host. Each app passes its own class names, and calls
// refresh() when its Settings opens.
//   intro      one line on what the backup holds
//   collect    async () => what goes in the file
//   summary    async () => "12 specimens", what the app holds now
//   plan       async (data) => { holds, adds: [text], note, option, run(optionOn) => message }
//   blocked    () => why neither button can work now, or ''
//   settle     (button) => called when a button's work is over
export function mountBackup(host, { app, headingTag = 'h2', cls = {}, intro, collect, summary, plan, blocked = () => '', settle = () => {}, onRestored = () => {} }) {
  const el = (tag, className, props = {}, kids = []) => {
    const n = document.createElement(tag);
    if (className) n.className = className;
    Object.assign(n, props);
    n.append(...kids);
    return n;
  };
  const button = (text, kind) => el('button', cls[kind], { type: 'button', textContent: text });
  const row = (kids) => el('div', [cls.row, 'backup-row'].filter(Boolean).join(' '), {}, kids);
  const lastKey = `${app}.lastBackup`;

  const back = button('Back up', 'save');
  const restore = button('Restore from backup', 'go');
  const file = el('input', '', { type: 'file', accept: '.json,application/json', hidden: true });
  const question = el('p');
  const option = el('input', '', { type: 'checkbox' });
  const optionText = el('span');
  const optionLabel = el('label', cls.check, { hidden: true }, [option, optionText]);
  const yes = button('Restore', 'go');
  const no = button('Cancel', 'quiet');
  const confirmBox = el('div', cls.confirm, { hidden: true }, [question, optionLabel, row([yes, no])]);
  const message = el('p', cls.message, { role: 'status' });
  const last = el('p', cls.hint);
  const holds = el('p', cls.hint);

  host.replaceChildren(el('section', cls.section, { ariaLabel: 'Library backup' }, [
    el(headingTag, cls.heading, { textContent: 'Library backup' }),
    el('p', cls.intro, { textContent: intro }),
    row([back, restore]),
    file,
    confirmBox,
    message,
    last,
    holds,
  ]));

  const say = (text) => { message.textContent = text; };
  let pending = null; // the restore waiting for a yes
  let working = false;

  const buttons = () => {
    const why = blocked();
    back.disabled = restore.disabled = working || Boolean(why);
    yes.disabled = no.disabled = working;
    return why;
  };

  async function refresh() {
    let when = null;
    try { when = localStorage.getItem(lastKey); } catch { /* private mode */ }
    last.textContent = `Last backup on this device: ${when ? new Date(when).toLocaleString() : 'never'}`;
    const why = buttons();
    if (why) { holds.textContent = why; return; }
    try {
      holds.textContent = `This library: ${await summary()}`;
    } catch {
      holds.textContent = "Couldn't read the library just now.";
    }
  }

  // One thing at a time; an error lands on the message line.
  async function work(b, fn) {
    if (working) return;
    working = true;
    buttons();
    try {
      await fn();
    } catch (err) {
      say(err.message || String(err));
    } finally {
      working = false;
      settle(b);
      await refresh();
    }
  }

  const closeConfirm = () => { pending = null; confirmBox.hidden = true; };

  back.addEventListener('click', () => work(back, async () => {
    closeConfirm();
    say('Making the backup…');
    const name = backupName(app);
    if (!await handOver(makeBackup(app, await collect()), name)) { say('No backup saved.'); return; }
    try { localStorage.setItem(lastKey, new Date().toISOString()); } catch { /* private mode */ }
    say(`Backup made: ${name}. Keep it somewhere other than this device.`);
  }));

  restore.addEventListener('click', () => { closeConfirm(); file.value = ''; file.click(); settle(restore); });

  file.addEventListener('change', () => {
    const picked = file.files?.[0];
    if (!picked) return;
    work(restore, async () => {
      say('Reading the backup…');
      const data = readBackup(app, await picked.text());
      const p = await plan(data);
      if (!p.adds.length && !p.option) {
        say(['Everything in that backup is already here.', p.note].filter(Boolean).join(' '));
        return;
      }
      const made = new Date(data.exportedAt);
      const from = Number.isNaN(made.getTime()) ? 'This backup' : `The backup from ${made.toLocaleString()}`;
      question.textContent = [
        `${from} holds ${p.holds}.`,
        p.adds.length
          ? `Restoring adds ${p.adds.join(' and ')} not here now, including any you deleted since. Everything already here stays as it is.`
          : 'All of that is already here.',
        p.note,
      ].filter(Boolean).join(' ');
      option.checked = false;
      optionLabel.hidden = !p.option;
      optionText.textContent = p.option || '';
      pending = p;
      confirmBox.hidden = false;
      say('');
    }).then(() => { if (pending) yes.focus(); });
  });

  no.addEventListener('click', () => { closeConfirm(); say('Nothing was changed.'); settle(no); restore.focus(); });
  yes.addEventListener('click', () => {
    const p = pending;
    if (!p) return;
    work(yes, async () => {
      say('Restoring…');
      try {
        const done = await p.run(option.checked);
        await onRestored();
        say(done);
      } finally {
        closeConfirm();
      }
    });
  });

  buttons();
  return { refresh };
}
