# RockID: notes for Claude

## Style

This app follows the app style guide (`2026-12-25-app-style-guide.md` in the private `notes` repo), shared by
HarkenJot, DinnerCart, RockID, Addonaut, AtomiTron and AlphaBrick. Before changing anything people can see, read
the part it touches. Before asking for a look or a merge, do its section "Before Jarret looks": run the style
check, compare with the sibling apps, look for the same fault in all six, and say what only a real device can show.

## Every change

- Bump `APP_VERSION` in `js/main.js` and both `?v=` values in `index.html` to match. A new file in `js/` goes in
  the list there.
- `npm test` must pass. `js/gemini.js` and `js/backup.js` are the same files in DinnerCart and Addonaut; change all three.
- A push to `main` deploys to GitHub Pages.

See README.md for how the app works.
