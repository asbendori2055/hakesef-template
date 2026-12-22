# Dashboard local preview

Runs `dashboard/Index.html` in a normal browser, with fake data instead of the Google Sheet.
Local only: this folder is never deployed to Apps Script.

## Open it

From the project root:

```powershell
node dashboard/preview/serve.mjs
```

Then open http://localhost:4173/ (in Chrome DevTools, switch to a 390px wide phone viewport).
In Claude Code the same server is the `dashboard-preview` entry in `.claude/launch.json`.

- `/` is the current `Index.html`.
- `/before` is `backup/Index.before-redesign.html`, for a side-by-side comparison.
- `/?slow` delays the data by 2.5 seconds, `/?slow=6000` by any number of ms (to see the loading state and the entrance animation).
- `/?fail` makes every server call fail (to see the error state).
- `/?data=empty`, `/?data=sparse`, `/?data=full` pick a fixed demo data set (`datasets.js`): every tab empty; five weeks of a new user
  with two banks and monthly-billed cards; 18 months with yearly charges. Without it the default mock is shown, unchanged.
  `tools/safety/dashboard-check.mjs` runs all five tabs on each of them.
- The dashboard keeps the last data it loaded in the browser (`localStorage`, key `hk_data`) and shows it at once on the next open.
  To see a first open again, clear the site data for `localhost:4174`.
- `/?intro` replays the entrance animation (it normally plays once per browser session). `/?intro&seed=1234` plays it with another seed;
  the seed the dashboard ships with is `SEED` in `Index.html` (5787). Combine with `slow` to watch it over the loading state: `/?intro&slow`.

Another port: `$env:PORT = 5000; node dashboard/preview/serve.mjs`

## How it works

- `serve.mjs` sends `Index.html` exactly as it is on disk and adds one `<script src="/preview/mock.js">` tag
  to the response. The file itself is never changed.
- `mock.js` defines `google.script.run` (`getData`, `saveTx`, `saveName`, `saveSub`, `addManual`, with
  `withSuccessHandler` / `withFailureHandler`) and returns data in the same shape as `Code.gs`.
  Writes succeed but save nothing: reload and they are gone.
- The data is invented and generated from a fixed seed, relative to today's date, so it stays the same on every reload.
  It contains nothing from `data/` or `secrets/`. Keep it that way.

If `Code.gs` starts returning a new field or gets a new function, add it to `mock.js` too.
