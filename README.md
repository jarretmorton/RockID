# RockID

<img width="120" height="120" alt="RockID icon" src="icon.svg"/>

**Identify rocks from images**

**[Open RockID →](https://jarretmorton.github.io/RockID/)** It runs in your browser,
with your own free Gemini API key ([how to get one](#getting-a-free-gemini-api-key)).

RockID identifies rocks from a photo using the Gemini vision API, and is
**honest about uncertainty**. Photo-only rock ID is unreliable, so instead of
faking confidence, RockID returns the top candidates, then walks you through
real physical diagnostic tests (vinegar fizz, glass scratch, streak,
magnetism…) to narrow it down the way a geologist would.

<p>
  <img width="200" alt="Top candidates for a photo of a dark rock: basalt, gabbro and andesite, each with a confidence and the reasons" src="docs/screenshots/candidates.png"/>
  <img width="200" alt="A test: can you see individual crystals with a hand lens, with the answers as buttons" src="docs/screenshots/test.png"/>
  <img width="200" alt="Best identification: basalt, 72% likely, with the runner-up and a way to confirm it yourself" src="docs/screenshots/verdict.png"/>
  <img width="200" alt="Your library: five identified rocks, each with its photo, confidence and date" src="docs/screenshots/library.png"/>
</p>

<sub>Sample results; the rocks are illustrations standing in for photos.</sub>

## How it works

photograph rock → top-3 candidates with reasoning → answer a few diagnostic
questions → final verdict with confidence, a runner-up, and one confirming test →
optionally download the session as JSON.

Every identification is saved to your **library** (the shelf button in the header) automatically,
from the moment candidates come back — so an abandoned run keeps its photo and
its answers, and nothing is lost by closing the tab. See [Data and backup](#data-and-backup)
for what that means, and how to remove one.

**Back** (the phone's button or the browser's) goes to the page before, one test
at a time during the questions. Going back while the AI is working stops waiting
for it; an answer that still arrives goes to your library. Settings, the library
and each specimen have their own address, so a reload stays there.

**Settings** (the gear) holds Appearance (Light, Dark or System), the Gemini key and
model, Library backup and About.

## Add to your Home Screen

- **iPhone or iPad (Safari):** Share → **Add to Home Screen**
- **Android (Chrome or Edge):** ⋮ → **Add to Home screen**, or **Install app**

It needs an internet connection, even when installed. On an iPhone or iPad the installed app may
keep its own storage, so it may need its own key. Use a setup link (see
[Gemini](#gemini-the-key-and-the-model)) or paste it again.

## Getting a free Gemini API key

1. Go to <https://aistudio.google.com/apikey> and sign in with Google.
2. Click **Create API key**.
3. Copy the key (it starts with `AIza` or `AQ.`) and paste it into **Settings** (the gear), then tap
   **Save key**.

The free tier has daily quotas that reset at midnight Pacific, and is **not
available in the EEA, UK, or Switzerland**.

## Data and backup

**Bring your own key (BYOK).** The app runs entirely in your browser. You supply
your own free Gemini API key; it's stored only on your device and sent straight
to Google, never to any server of ours.

- Your API key lives only in `localStorage` (shared with DinnerCart and Addonaut
  on the same site) and is sent **only** via the
  `x-goog-api-key` request header — never as a URL parameter, never logged.
- Photos are sent directly from your browser to Google, and are **also kept on
  this device**: every identification is saved to the library automatically —
  photo included — as soon as the model returns candidates, so a session is
  never lost by closing the tab. Saved specimens live in this browser's
  `IndexedDB`, on your device only, and are never uploaded to us. Delete any of
  them from the library at any time, or tap **Don't keep this one** on a result
  to remove it immediately.
- **Settings → Library backup** saves every specimen, photos included, to one
  file. The file is not encrypted, and it never holds your key. **Restore from
  backup** puts the library back exactly as it was in the file: it says what
  comes back, what changes and what is deleted, asks, then does all of it or
  none. The same file also moves a library to another device.
- The JSON session export contains a SHA-256 **hash** of the image, not the
  image itself.

## Local development

It's a static site — no build step, no dependencies. Serve the folder with any
static file server (a plain `file://` open won't work because it uses ES modules
and `fetch`):

```bash
# Python
python -m http.server 4173

# or Node
npx serve .
```

Then open <http://localhost:4173>.

`npm test` runs a few small checks (Node 22 or later, nothing to install). They run
on GitHub on every push too, along with a check that the files shared with the
other Gemini apps are still identical.

### Mock mode (no API key needed)

Append `?mock=1` to the URL to run the **entire flow** against canned fixtures in
`fixtures/` — no key, no network, no cost:

```
http://localhost:4173/?mock=1
```

Type `not a rock` in the context field in mock mode to exercise the
non-rock / unidentifiable path.

## Configuration

Everything model-facing lives in [`js/prompts.js`](js/prompts.js): the prompts,
the JSON response schemas and `PROMPT_VERSION`.

### Gemini: the key and the model

The Gemini client is [`js/gemini.js`](js/gemini.js), the same file as in
DinnerCart and Addonaut. Change it in one repo, then copy it to the other two.

- **One key for all three apps.** They share one site
  (`jarretmorton.github.io`), so they share the browser's storage, and the key
  is kept once, under `gemini.apiKey`. Paste it into any of them and the others
  find it in that browser. **Forget config** asks first, then forgets the key
  and the model in this app only (`<app>.geminiOff`); the others keep the key.
  Saving a key here, or opening a setup link, puts it back in use. Once every
  app has forgotten it, the key itself is deleted. A Home Screen app on an iPhone or iPad may keep its own storage, so it
  may need its own paste. A key saved by an older version is copied across on
  first open.
- **The same Settings block in all three.** `mountSettings()` in the shared
  file builds the Gemini section, so the three apps have the same buttons in the
  same order with the same words: **Get key**, **Save key**, **Test key** on
  one row; **Copy link** and **Forget config** on the next; then **Advanced**
  with the model. The text calls the others "your other local web apps".
  Each app passes only its own class names, so it keeps its own look.
- **Flash-Lite by default** (`gemini-flash-lite-latest`). Google keeps that
  name pointed at its current stable Flash-Lite, which has the free tier's
  highest limits. Nothing switches models by itself. **Settings → Advanced**
  lists every model the key can reach (from Google's
  [ListModels](https://ai.google.dev/api/models), which costs nothing) and
  can pick another; some, such as Pro, have no free allowance at all.
- **Save key** checks the key against that list first, so a mistyped key is
  caught without spending a request. **Test key** checks it again and times one
  short request to the model.
- **Copy link** copies a link that sets RockID up on another device: the
  key, and the model if it isn't the default, ride in the part after `#`, which
  browsers never send to a server.
  Open it on the other device, or paste it into **Setup link** there and tap
  **Use link** (an installed app has no address bar). It asks before replacing
  a different key.
- **Errors** say what to do: the daily limit and when it resets (midnight
  Pacific), a model with no free allowance, a refused key. Google's own words
  are under **Details**. A per-minute limit or an overloaded server is waited
  out and retried.

## Project structure

```
index.html          screen containers
styles.css          field-guide mineral-tone styling, mobile-first
js/main.js          app state machine and flow control
js/api.js           RockID's two Gemini calls, downscale, MOCK_MODE
js/gemini.js        Gemini client shared with DinnerCart and Addonaut: key, model, errors, Test
js/backup.js        Settings → Library backup, shared with DinnerCart and Addonaut
js/prompts.js       ALL prompts + schemas + PROMPT_VERSION  (edit here)
js/storage.js       asks the browser to keep stored data
js/theme.js         Settings → Appearance: Light, Dark or System (the default), kept per device
js/icons.js         the line icons used below the banner
js/library.js       saved-specimen library (IndexedDB) — the only image persistence
js/ui.js            DOM rendering helpers
fixtures/           canned API responses for mock mode
icon.svg            the app icon (the master); favicon-32.png and
                    apple-touch-icon.png are rasterised from it
icon-android-*.png  192 and 512px Android icons, for the manifest
manifest.webmanifest  makes the app installable; its scope is this folder
scripts/android-icons.mjs  renders the Android icons from icon.svg
scripts/check-shared.mjs   compares js/gemini.js and js/backup.js with the other apps' copies
test/app.test.js    small checks: versions match, files and element ids exist
```

The manifest is what lets Chrome offer **Install**; without one it says the
app cannot be installed. Android masks a home-screen icon to a circle or
squircle, so the Android icons show the mark scaled down on the full-bleed
ground until its furthest ink is 0.355 of the width from the centre, inside
Android's safe circle of 0.40. After changing `icon.svg`, regenerate them with
`node scripts/android-icons.mjs` (needs Playwright).

## Deploy to GitHub Pages

No build step — just publish the files.

1. Push this folder to a GitHub repo.
2. Repo **Settings → Pages**.
3. Under **Build and deployment**, set **Source: Deploy from a branch**, pick
   your branch (e.g. `main`) and folder `/ (root)`, and save.
4. Your app will be live at `https://<user>.github.io/<repo>/` in a minute or two.

If you deploy from a subfolder of a larger repo, either set Pages to serve that
folder or move these files to the repo root, since all asset paths are relative.

## Non-goals

No accounts, no server, no remote database, no offline use, no custom
classifier, no frameworks, no paid APIs. (Saved specimens live in a local,
on-device library — see Data and backup above.) The model's reasoning is the content —
this isn't a rock encyclopedia.

## License

MIT. See [LICENSE](LICENSE).
