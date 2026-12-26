// Checks that the files shared by DinnerCart, RockID and Addonaut are still the
// same in all three. This script is the same in each repo too. It runs on every
// push and compares this checkout with the other two repos' main branch.
//
//   node scripts/check-shared.mjs
//
// A shared file is changed in one repo at a time, so a copy that is ahead of the
// others only gets a warning. What fails is a copy that is behind, or one that
// differs with the same version number (an edit that forgot to raise it). The number
// is SHARED_VERSION in gemini.js and BACKUP_VERSION in backup.js.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const FOLDER = { DinnerCart: 'web/js/', RockID: 'js/', Addonaut: '' };
const FILES = ['gemini.js', 'backup.js'];

const root = fileURLToPath(new URL('../', import.meta.url));
const here = Object.keys(FOLDER).find((repo) => existsSync(`${root}${FOLDER[repo]}gemini.js`));
const owner = process.env.GITHUB_REPOSITORY_OWNER || 'jarretmorton';
const versionOf = (text) => Number(text.match(/(?:SHARED|BACKUP)_VERSION = (\d+)/)?.[1]);

let failed = false;
const say = (kind, text) => {
  console.log(process.env.GITHUB_ACTIONS ? `::${kind}::${text}` : `${kind}: ${text}`);
  if (kind === 'error') failed = true;
};

for (const file of FILES) {
  const mine = readFileSync(`${root}${FOLDER[here]}${file}`, 'utf8');
  if (!versionOf(mine)) say('error', `${file} has no version number.`);
  for (const repo of Object.keys(FOLDER).filter((r) => r !== here)) {
    const url = `https://raw.githubusercontent.com/${owner}/${repo}/main/${FOLDER[repo]}${file}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(20_000) }).catch((e) => ({ ok: false, status: e.message }));
    if (!res.ok) { say('error', `Couldn't read ${repo}'s ${file} (${res.status}).`); continue; }
    const theirs = await res.text();
    if (theirs === mine) { console.log(`${file}: same as ${repo}'s`); continue; }
    const [a, b] = [versionOf(mine), versionOf(theirs) || 0];
    if (a > b) say('warning', `${file} is version ${a} here and ${b || 'unnumbered'} in ${repo}. Copy it there next.`);
    else if (a < b) say('error', `${file} is version ${a} here and ${b} in ${repo}. Copy ${repo}'s over this one.`);
    else say('error', `${file} differs from ${repo}'s with the same version number (${a}). Make them the same, and raise the version for a change.`);
  }
}
process.exitCode = failed ? 1 : 0;
