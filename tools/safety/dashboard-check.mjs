// Automated check of the dashboard on the preview's demo data (never real data): opens each of the five tabs on each data set
// at phone width (390px) in headless Chrome, and fails on:
//   a console error or an uncaught page error · the text NaN / undefined / Infinity on screen
//   a bare dash where a value should be ("מ-—") · a housing bill without its date (quality gate 2)
//   a loading skeleton that never goes away · horizontal scrolling of the page
//
//   node tools/safety/dashboard-check.mjs                  all three data sets (empty, sparse, full)
//   node tools/safety/dashboard-check.mjs sparse full      only these (also: mock = the default preview data)
//   node tools/safety/dashboard-check.mjs --baseline       save this run as the known baseline (dashboard-baseline.json)
//   node tools/safety/dashboard-check.mjs --shots          also save a full-page screenshot of every case in dashboard/preview/shots/
//
// Every run is compared with dashboard-baseline.json: it lists what is new and what was fixed since.
// Exit code 0 = everything passed, 1 = at least one failure.
// Uses the puppeteer that moneyman already installed (app/node_modules) and dashboard/preview/serve.mjs on port 4199.
import { mkdirSync } from "node:fs";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const require = createRequire(root + "app/package.json");
const puppeteer = require("puppeteer");

const TABS = ["month", "budget", "year", "macro", "assets"];
const args = process.argv.slice(2);
const SETS = args.filter((a) => !a.startsWith("--"));
const DATASETS = SETS.length ? SETS : ["empty", "sparse", "full"];
const PORT = Number(process.env.CHECK_PORT) || 4199, BASE = `http://127.0.0.1:${PORT}/`;
const BASELINE = new URL("./dashboard-baseline.json", import.meta.url);

// ---------- preview server ----------
const server = spawn(process.execPath, [root + "dashboard/preview/serve.mjs"], { env: { ...process.env, PORT: String(PORT) }, stdio: ["ignore", "pipe", "pipe"] });
await new Promise((ok, fail) => {
  const t = setTimeout(() => fail(new Error("preview server did not start")), 10000);
  server.stdout.on("data", (b) => { if (String(b).includes("Dashboard preview")) { clearTimeout(t); ok(); } });
  server.on("exit", (c) => fail(new Error("preview server exited " + c)));
});

const browser = await puppeteer.launch({ headless: true, args: ["--no-first-run", "--no-default-browser-check"] });
const results = [];
try {
  for (const ds of DATASETS) for (const tab of TABS) results.push(await check(ds, tab));
} finally {
  await browser.close();
  server.kill();
}

async function check(ds, tab) {
  const ctx = await browser.createBrowserContext(); // fresh storage every time: no data kept from an earlier case
  const page = await ctx.newPage();
  const errors = [];
  // a failed resource is reported with its address (the console line alone does not say which); the browser's own /favicon.ico
  // request is a preview-server artifact (Apps Script serves the page differently) and is not counted
  page.on("console", (m) => { if (m.type() === "error" && !/^Failed to load resource/.test(m.text())) errors.push(m.text()); });
  page.on("response", (r) => { const u = new URL(r.url()); if (r.status() >= 400 && u.pathname !== "/favicon.ico") errors.push(`http ${r.status()}: ${u.host === `127.0.0.1:${PORT}` ? u.pathname : u.host + u.pathname}`); });
  page.on("requestfailed", (q) => errors.push(`request failed: ${new URL(q.url()).host}${new URL(q.url()).pathname} (${q.failure()?.errorText || ""})`));
  page.on("pageerror", (e) => {
    const at = /:(\d+):\d+\)?\s*$/.exec(String(e && e.stack || "").split("\n").find((l) => /^\s+at /.test(l)) || "") || [];
    errors.push("page error: " + (e && e.message || e) + (at[1] ? ` (served page line ${at[1]})` : ""));
  });
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]); // no entrance animation
  const fails = [];
  try {
    await page.goto(BASE + (ds === "mock" ? "" : "?data=" + ds), { waitUntil: "load", timeout: 20000 });
    const loaded = () => page.evaluate(() => !document.querySelector("#app .skl, #app .sk, #app .loading") && !!document.querySelector("#nav [data-tab]"));
    let ok = false;
    for (let i = 0; i < 30 && !(ok = await loaded()); i++) await new Promise((r) => setTimeout(r, 200));
    if (tab !== "month") { await page.click(`#nav [data-tab="${tab}"]`).catch(() => {}); await new Promise((r) => setTimeout(r, 700)); }
    // scroll through the whole tab so lazily drawn cards and charts render too
    await page.evaluate(async () => { for (let y = 0; y <= document.body.scrollHeight; y += 600) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 60)); } window.scrollTo(0, 0); });
    await new Promise((r) => setTimeout(r, 400));
    if (args.includes("--shots")) { mkdirSync(`${root}dashboard/preview/shots`, { recursive: true }); } // the folder is ignored by git, so a fresh checkout has none
    if (args.includes("--shots")) await page.screenshot({ path: `${root}dashboard/preview/shots/check-${ds}-${tab}.png`, fullPage: true }); // ignored by git
    const st = await page.evaluate(() => {
      const txt = document.body.innerText;
      const bad = Array.from(new Set((txt.match(/\b(NaN|undefined|Infinity)\b|-—/g) || [])));
      const undated = Array.from(document.querySelectorAll("#c-bills .row.tx .mt")).filter((m) => !/^\d\d\/\d\d/.test(m.textContent)).length;
      return { stuck: !!document.querySelector("#app .skl, #app .sk"), loadErr: (document.querySelector("#app .loading") || {}).innerText || "",
        bad, undated, sw: document.documentElement.scrollWidth, vw: window.innerWidth,
        onTab: (document.querySelector("#nav [aria-current]") || { getAttribute: () => "" }).getAttribute("data-tab") };
    });
    if (st.stuck) fails.push("loading skeleton never went away");
    if (st.loadErr) fails.push("load error shown: " + st.loadErr.slice(0, 120));
    if (st.bad.length) fails.push("on screen: " + st.bad.join(", "));
    if (st.undated) fails.push(`${st.undated} housing bills without a date`);
    if (st.sw > st.vw + 1) fails.push(`horizontal scroll (${st.sw}px > ${st.vw}px)`);
    if (!st.stuck && st.onTab !== tab) fails.push(`tab did not open (shown: ${st.onTab || "none"})`);
  } catch (e) {
    fails.push("check failed: " + String(e && e.message || e).slice(0, 160));
  }
  for (const e of Array.from(new Set(errors))) fails.push("console: " + e.replace(/\s+/g, " ").slice(0, 200));
  await ctx.close();
  return { ds, tab, fails };
}

// ---------- report ----------
const key = (r) => `${r.ds}/${r.tab}`;
let base = null;
try { base = existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, "utf-8")) : null; } catch (e) {}
const baseMap = new Map((base?.results ?? []).map((r) => [key(r), r.fails]));
for (const r of results) {
  console.log(`${r.fails.length ? "FAIL" : "pass"}  ${key(r).padEnd(14)} ${r.fails.join(" | ")}`);
}
const failed = results.filter((r) => r.fails.length).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
if (base && !args.includes("--baseline")) {
  const newF = [], fixed = [];
  for (const r of results) {
    const was = baseMap.get(key(r));
    if (!was) continue;
    for (const f of r.fails) if (!was.includes(f)) newF.push(`${key(r)}: ${f}`);
    for (const f of was) if (!r.fails.includes(f)) fixed.push(`${key(r)}: ${f}`);
  }
  console.log(`vs baseline (${base.date}): ${newF.length} new, ${fixed.length} fixed`);
  for (const f of newF) console.log("  NEW   " + f);
  for (const f of fixed) console.log("  FIXED " + f);
}
if (args.includes("--baseline")) {
  writeFileSync(BASELINE, JSON.stringify({ date: new Date().toISOString().slice(0, 10), results }, null, 1));
  console.log("baseline saved: tools/safety/dashboard-baseline.json");
}
process.exit(failed ? 1 : 0);
