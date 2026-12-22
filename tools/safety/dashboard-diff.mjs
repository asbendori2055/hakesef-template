// Before/after for the dashboard itself: serves the Index.html of two checkouts on the same demo data and compares the text on screen,
// tab by tab. Use it after a change that must not change what the dashboard shows.
//   node tools/safety/dashboard-diff.mjs <other checkout folder> [data sets…]     default data sets: mock sparse full
// Prints "same" or "DIFFERENT" per case (and the first differing line, demo data only). Exit code 1 on any difference.
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL("../../", import.meta.url));
const other = process.argv[2] ? resolve(process.argv[2]) : null;
if (!other) { console.log("usage: node tools/safety/dashboard-diff.mjs <other checkout folder> [data sets…]"); process.exit(2); }
const sets = process.argv.slice(3).length ? process.argv.slice(3) : ["mock", "sparse", "full"];
const puppeteer = createRequire(here + "app/package.json")("puppeteer");
const TABS = ["month", "budget", "year", "macro", "assets"];

function serve(folder, port) {
  const p = spawn(process.execPath, [join(folder, "dashboard/preview/serve.mjs")], { env: { ...process.env, PORT: String(port) }, stdio: ["ignore", "pipe", "pipe"] });
  return new Promise((ok, fail) => { const t = setTimeout(() => fail(new Error("server did not start")), 10000);
    p.stdout.on("data", (b) => { if (String(b).includes("Dashboard preview")) { clearTimeout(t); ok(p); } }); });
}
const servers = [await serve(here, 4203), await serve(other, 4204)];
const browser = await puppeteer.launch({ headless: true });
async function text(port, ds, tab) {
  const ctx = await browser.createBrowserContext(), page = await ctx.newPage();
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  // the same clock in both pages, so "updated at hh:mm" cannot differ between the two loads
  await page.evaluateOnNewDocument(() => { const T = Date.now(), D = Date; Date = class extends D { constructor(...a) { super(...(a.length ? a : [T])); } static now() { return T; } }; });
  await page.goto(`http://127.0.0.1:${port}/${ds === "mock" ? "" : "?data=" + ds}`, { waitUntil: "load" });
  for (let i = 0; i < 30; i++) { if (await page.evaluate(() => !document.querySelector("#app .skl, #app .sk"))) break; await new Promise((r) => setTimeout(r, 200)); }
  if (tab !== "month") { await page.click(`#nav [data-tab="${tab}"]`).catch(() => {}); }
  await new Promise((r) => setTimeout(r, 900));
  const t = await page.evaluate(() => document.querySelector("#app").innerText);
  await ctx.close();
  return t;
}
let bad = 0;
try {
  for (const ds of sets) for (const tab of TABS) {
    const [a, b] = [await text(4203, ds, tab), await text(4204, ds, tab)];
    if (a === b) { console.log(`same       ${ds}/${tab}  (${a.length} characters)`); continue; }
    bad++;
    const A = a.split("\n"), B = b.split("\n"), i = A.findIndex((l, k) => l !== B[k]);
    console.log(`DIFFERENT  ${ds}/${tab}  line ${i + 1}: "${(A[i] ?? "").slice(0, 80)}" | "${(B[i] ?? "").slice(0, 80)}"`);
  }
} finally { await browser.close(); servers.forEach((s) => s.kill()); }
console.log(bad ? `\n${bad} case(s) differ` : "\nthe dashboard shows the same text in both");
process.exit(bad ? 1 : 0);
