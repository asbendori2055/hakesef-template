# Third-party files served with the page

| File | What | Licence | Source (downloaded 19.12.2026) |
|---|---|---|---|
| `chart.umd.js` | Chart.js 4.4.1 | MIT, (c) Chart.js Contributors | cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/chart.umd.js; hash matches the package's published file list |
| `gsap.min.js` | GSAP 3.12.5 | GSAP Standard "No Charge" License (gsap.com/standard-license) | cdn.jsdelivr.net/npm/gsap@3.12.5/dist/gsap.min.js; hash matches the package's published file list |
| `fonts/assistant-*.woff2` | Assistant (variable, weights 400-700), Hebrew and Latin subsets | SIL Open Font License 1.1 | fonts.gstatic.com through the Google Fonts stylesheet (19.12.2026) |

`SHA256SUMS` holds the hash of each file; `tools/build-web.mjs` refuses to build if one changed.
Other Latin accents and Cyrillic fall back to the system font (those subsets were not downloaded).
To move to a new version: download it, update `SHA256SUMS`, and the link table in `tools/build-web.mjs`.
