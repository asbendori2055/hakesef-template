# Safety net (package 0 of "הכסף שלי")

Tools that prove a change to the code did not change anything in the owner's own system. None of them writes to the Google Sheet.
Run everything from the project root with the portable Node: `.\node\node.exe …`

| Tool | What it does | Output |
|---|---|---|
| `backup-sheet.mjs` | Downloads every tab (values, formulas, formatted text) through the service account | `secrets/backups/sheet-<date>_<time>.json` + one status line |
| `tnuot-compare.mjs` | Replays `build-tnuot.mjs` on a backup, offline, and compares the built תנועות rows with an earlier replay | counts only: identical / different / added / removed |
| `dashboard-check.mjs` | Opens the 5 tabs on the demo data sets (`?data=empty\|sparse\|full`) at 390px in headless Chrome | pass / FAIL per case, and what is new or fixed against the baseline |

## The before-and-after routine for every later package

1. Before the change (once): `.\node\node.exe tools\safety\backup-sheet.mjs`, then `.\node\node.exe tools\safety\tnuot-compare.mjs` (saves the baseline for that backup).
2. After the change: `.\node\node.exe tools\safety\tnuot-compare.mjs --input secrets\backups\<the same backup>.json`.
   `N identical, 0 different, 0 added, 0 removed` = nothing changed for the owner. Exit code 1 means rows changed.
3. `.\node\node.exe tools\safety\dashboard-check.mjs` and read the "vs baseline" lines: nothing NEW may appear.
   Add `mock` to also check the default preview data (it passes 5/5 today).

`--rebaseline` (compare) and `--baseline` (dashboard) replace the saved baseline. Use them only after a change that was meant to change the result.

## How the replay stays offline

`tnuot-compare.mjs` runs `build-tnuot.mjs` unchanged, with `--import fake-sheets-hook.mjs`: every import of `lib/sheets.mjs`
is answered by `fake-sheets.mjs` (reads from the backup file, catches the writes), the real module refuses to load, and HTTP is pointed at a dead proxy.

## What is kept where

- `secrets/backups/`, `secrets/tnuot-snapshots/`: real data, ignored by git. Never print their contents.
- `dashboard-baseline.json`, `dashboard-baseline.md`: demo data only, tracked.
- `dashboard/preview/shots/check-*.png` (with `--shots`): demo data, ignored by git.

## Baseline on 2026-12-18

See `dashboard-baseline.md`.

## Dry run of the whole night (package 1)

`.\node\node.exe nightly.mjs --dry-run [--simulate=ok|fail|login:<company>|network|network-old|offline]`
No pull from the banks, nothing sent to Telegram, nothing written to the sheet or to the logs: the steps run against the latest backup
through `fake-sheets.mjs`, and every message is printed as `WOULD_SEND …` (the alerts message only as a count).
Any other script can be replayed the same way: `--import ./tools/safety/fake-sheets-hook.mjs` with `SAFETY_BACKUP` set
(`SAFETY_PERSIST=<file>` keeps the changed copy, so a second run can start from it).

## Data model v2 (package 2)

- `.\node\node.exe tools\safety\model-test.mjs`: builds a fake sheet for a user with two banks and monthly-billed cards (invented data)
  and checks installments, purchase ids, billing dates, account names and own-account transfers. 23 checks.
- `.\node\node.exe tools\safety\dashboard-diff.mjs <other checkout>`: the text the dashboard shows, tab by tab, against another checkout
  (for example `..\moneyman` while the work is in a separate worktree). Must say "the same text in both" after a refactor.
  With `PREVIEW_PROFILE=<profile.json>` the preview adds that profile's `display` (the owner's own display names) to the demo data: the way to check that moving names out of Index.html left her dashboard as it was.
- `tnuot-compare.mjs` compares the columns the baseline has; columns added to their right are counted, not compared.
- Package 3 added 7 checks to `model-test.mjs` (30 in all): category shared by the payments of a purchase, installments not marked fixed,
  the accounts left for the dashboard in `_מצב`, and the alerts around installments (a second run, of `alerts.mjs --dry-run`).

## One Zero and open banking (package 7)

- `.\node\node.exe tools\safety\onezero-test.mjs`: `onezero-sync.mjs` for a user with One Zero and a second bank through open banking,
  and three cards (one with a next charge of 0), on invented connector answers, offline (fake sheets, a fake Telegram). 33 checks:
  monthly windows, several files and arrays of answers, overlapping windows, the balance check per account (first load, no balance,
  a mismatch in one account), column H, `get_cards` in `_מצב` (0 = unknown), unknown banks, and the one message when the connection expired.

## The Telegram page (web/)

- `web-test.mjs`: the page's data layer (web/src/api.js) in Node: answers, refusals, timeouts, one retry for writes with the same rid, the google.script.run mapping. `node tools/safety/web-test.mjs`
- `scan-web.mjs`: run before copying web/dist to the public GitHub Pages repository. Fails on secrets, personal details of the owner of the private install (loaded at runtime from its profile.json, secrets/ and git identity by `personal-terms.mjs`; optional extra terms file in env SCAN_EXTRA_TERMS), phone numbers, emails, card-like numbers, test leftovers, a missing API_URL or CSP. Prints the place and the kind, never the value. `node tools/safety/scan-web.mjs [--dist <folder>] [--source <private install>]`.
  The private install is `--source`, else env TEMPLATE_PRIVATE_SOURCE, else the main checkout (also from a git worktree, which has no profile.json or secrets/ of its own). Without a profile.json there it warns that the owner's details are NOT checked.
  Generic words that also appear in the owner's data are dropped as in the template scan: the starter files in config/ and `REVIEWED` in `tools/public-fixes.mjs`.
- `scan-folder.mjs`: scans a whole folder (every file, file names, strings inside binaries) before it becomes a public repository: generic secrets and ids, plus the personal terms of a private install. `node tools/safety/scan-folder.mjs <folder> --source <private install> [--extra <terms file>] [--allow <reviewed.json>] [--generic-from <folder>]`. Prints `file:line  kind  hint` with the hint masked. Test: `node tools/safety/scan-folder-test.mjs` (SCAN_FOLDER_TEST_OK).
  `--generic-from` is for a folder without config/ (a built web/dist): point it at the repository.
- `public-build-test.mjs`: `build-web --public`, `tools/public-fixes.mjs` and `scan-web` agree, both ways: on a fake install and on this install's own details (counts only), the public build scans to 0 and the plain build fails. `node tools/safety/public-build-test.mjs` (PUBLIC_BUILD_TEST_OK).

### Publishing the page to the public GitHub Pages repository

The public repository is readable by anyone, and so is its history. Since 21.12.2026 dashboard/Index.html holds no personal values: the owner's own merchants, funds, links, fees and broker are in her profile (`display` in profile.json, which the nightly build leaves in the sheet's `_מצב` for the page), so the plain and the public build are the same. Still, only a `--public` build that scanned clean is published.

1. `web/src/config.js` holds the address of the server the page talks to (for a test page, the test server's address).
2. `node tools/build-web.mjs --public`: applies the Index.html fixes of `tools/public-fixes.mjs` (the same ones `make-template.mjs` applies to the template; none since 21.12.2026), then builds web/dist. A fix that no longer matches stops the build: Index.html changed, so update the fix first.
3. `node tools/safety/scan-web.mjs`: must end in `scan-web: N files clean`. Any finding: do not publish. A finding on a word that is really generic goes into `REVIEWED` only after a person has read the line.
4. Only then copy web/dist to the Pages repository (the test folder or the root), and only with the owner's approval of that publish.

`node tools/build-web.mjs --public --check` tells whether web/dist is still that public build. In the template `tools/public-fixes.mjs` is not there and is not needed (its Index.html is already clean): there the page is built without `--public`.
  On 19.12 it fails on the dashboard's personal texts (section ג of the plan) and on the empty API_URL, as it should until those are done.

## History import from the cash-flow app's CSV (B3)

- `import-history.mjs --file <csv> --map <import-map.json> [--write]` (project root): the import itself, per "מפרט ייבוא CSV.md". A dry run by default.
- `.\node\node.exe tools\safety\import-test.mjs`: the spec's acceptance checks on the invented demo in `import-demo\` (a copy of the vault's `דמו\`, same SHA-256),
  all offline through `fake-sheets.mjs`: the dry run equals section 10 line by line, the malformed file is refused and nothing is written, `--write` twice gives
  the same 408 rows, `build-tnuot` keeps 283 of them with the expected types, the overlap moves with live_start, installments and fixed mode. 35 checks.
- `lib/import-merge.mjs` is the overlap rule build-tnuot applies on every build; without a `ייבוא` tab nothing changes (`tnuot-compare`: 426 identical on 20.12).

## Household: planned charges and their alerts (packages 4-5)

Everything is behind `features.household` in profile.json (default false). Off = no `חיובים מתוכננים` tab, column P of תנועות stays empty,
`profile.me` has no `household` key, and no household card or alert appears (`tnuot-compare`: 426 identical on 21.12).

- `lib/planned.mjs`: the detection (monthly, bi-monthly, quarterly, yearly; by description and amount across all accounts, never by payment method),
  matching a transaction to a plan, and the merge of the tab with what she wrote (כן / זוהה / לא / הסתיים).
- `.\node\node.exe tools\safety\household-test.mjs [--show]`: the detection cases on invented rows (a bill that moved card to card, bank to card,
  salary that moved bank to bank, rent by cheques and a raise, bi-monthly, yearly, varying water, habits, installments, a stopped subscription),
  matching, the tab merge keeping her edits, and the three dashboard demo sets. 37 checks.
- `.\node\node.exe tools\safety\household-build-test.mjs [--show]`: end to end, offline: the cash-flow demo CSV through the B3 importer, then
  build-tnuot twice with the household on (12 plans; her edits survive the second night), and once with it off (no tab, P empty).
- `.\node\node.exe tools\safety\alerts-household-test.mjs`: "did not arrive" and "changed", once each, never for a bill that only moved to another card. 25 checks.

## The dashboard's settings screen (v7, 21.12)

The gear in the dashboard's header (only in his own dashboard; the Telegram page has its own) writes the "הגדרות" tab through `Code.gs saveSettings`:
the alerts (the same keys as the Telegram page) and the feature switches `feature_household`, `feature_allowance`, `feature_holdings`, `feature_creditOffers`
and `household_housing|car|dog` (lib/settings-defaults.mjs). `lib/profile.mjs` reads them over profile.json when a script starts; a missing tab, row or
empty value keeps profile.json. Not read without a sheet, and not in a `--dry-run` that is not a replay (SAFETY_BACKUP unset), so `nightly.mjs --dry-run` stays offline.
`build-tnuot.mjs` leaves the features it ran with in `_מצב` (`profile.features`) for the screen. oneZeroConnector and moneyMarketFund stay in profile.json, shown read-only.
`tools/build-api.mjs` keeps the screen's SETTINGS_ and saveSettings out of Data.gs (Api.gs has its own). `tnuot-compare`: 426 identical on 21.12, also with the switches
written into a copy of the backup at today's values.

## Quality gates before an install (21.12)

- `.\node\node.exe tools\safety\save-e2e-test.mjs`: gate 3 offline. Every save the page makes (category, rule, split, name, subscription, manual transaction,
  goal save/change/delete, setting) through the API's own code (`run_` of Api.gs + Data.gs in a Node stand-in), then getData ("after refresh"),
  then a second `build-tnuot` on the saved sheet and getData again. Invented data, fake sheets. 37 checks.
- `.\node\node.exe tools\safety\failure-test.mjs`: gate 4. web/dist with the test stand-ins (`web/test/fake.js ?fail=<op>:<down|timeout|html|auth|busy>`):
  the first load, a refresh and a save under each failure, the uniform refusal (bad signature / unknown key), no device key, connecting while the server is down,
  an opening older than a day. Builds web/dist first. `CHECK_PORT` (default 4231). 51 checks.
- `dashboard-check.mjs` also fails on a bare dash where a value should be (`מ-—`) and on a housing bill without its date.

## Setup tools: chat id, pull settings, block after failed logins

- `.\node\node.exe tools\safety\setup-tools-test.mjs`: made-up values in a temporary folder, a local stand-in for Telegram (nothing sent). 65 checks:
  `tools/telegram-chat-id.mjs` (no token, no message yet, one private chat, the same / a different / two chats, 401 / 409 / 500,
  waiting, the old plain file, nothing printed and no plain file written), `set-secret.mjs --days-back / --accounts / --block-after / --unblock`
  (bad values change nothing, the logins stay as they were), `lib/login-guard.mjs`, and `nightly.mjs --dry-run` with a blocked company.
  Ends with `SETUP_TOOLS_TEST_OK`.
