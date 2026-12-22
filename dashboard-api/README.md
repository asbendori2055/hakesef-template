# dashboard-api: the server behind the page that opens in Telegram

A separate Apps Script project, bound to the same sheet as the old dashboard (`dashboard/`), which stays as it is.

| File | What |
|---|---|
| `Api.gs` | `doPost` (the only way in), the checks, devices, settings, goals, the approval page (`doGet`), the admin functions |
| `Data.gs` | GENERATED from `dashboard/Code.gs` by `node tools/build-api.mjs`. Never edit it by hand |
| `appsscript.json` | the manifest: runs as the owner, open to anyone (every request is checked by the code) |

## Two deployments of the one project
1. **The API**: access "Anyone". Its `/exec` address goes into the page's `config.js`. Not a secret.
2. **The approval page**: access "Only myself". Its `/exec` address goes into the Script Property `APPROVE_URL`.
   The owner opens it signed in to Google, approves a device that asked to connect, and disconnects devices.

## Script Properties (set by the owner herself, in the script editor)
`BOT_TOKEN`, `OWNER_ID` (her Telegram user id), `APPROVE_URL`. Optional `SHEET_ID` (only if `getActiveSpreadsheet` does not work in the open deployment).
The server itself keeps `DEVICES` (hashes only), `PENDING`, `ENROLL_LOG`, `ENROLL_LOCK_UNTIL`, `ALERT_BAD_AT`, `ALERT_KEY_AT`.
Then run `adminInit` once, and `adminSelfTest` (it checks the signature code inside Apps Script itself).

## Tests
`.\node\node.exe tools\safety\api-test.mjs`: 66 checks in a Node stand-in for Apps Script (invented token, empty sheet).

## Not checked yet (needs a real deployment)
The gate tests of the spec, 9-ב: CORS of `fetch` from github.io, `getActiveSpreadsheet` in an open deployment, two projects bound to one sheet,
two deployments of one project with different access, `Session.getActiveUser()` in each of them, the apostrophe before a formula.

## Error codes after a request passed the checks
`bad_request`, `not_found`, `busy`, `server`, and `reauth`: the code uses a permission the owner has not approved yet
(a scope added in a new version fails only at run time, with no warning at deployment). The page shows: "open the script and approve the permissions again".

## Gate tests in Apps Script
Run on 19.12 by the planning session (results in the security spec, "תוצאות בדיקות השער ב-Apps Script (19.12)"): two deployments side by side,
CORS from GitHub Pages, `getActiveSpreadsheet` in the open deployment, and the address kept on a new version all work.
Found there: in the open deployment too, `getActiveUser` returns the owner when she opens the address herself, so every approve or revoke
checks active === effective on its own, runs only from a click through `google.script.run`, never on GET.

## "This app is blocked" when approving the permissions
Found on 19.12: under the default Apps Script GCP project Google blocked the `script.external_request` permission.
It passed only after linking the script to a normal GCP project of her own, set to Production (Project Settings, Google Cloud Platform project).
Linking it did not change the deployment addresses, and the existing deployment worked at once after the approval, with no new deployment.
The install guide: try first without a GCP project; if "This app is blocked" shows, link one of her own in Production.
