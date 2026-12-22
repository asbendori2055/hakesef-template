// Package 4 (household), the dashboard side: opens ?data=household (invented data, dashboard/preview/datasets.js) at phone width (390px)
// in headless Chrome, all five tabs, with and without goals, and checks:
//   no console or page error · no NaN / undefined / Infinity on screen · no horizontal scroll
//   the new cards are there (upcoming charges, true monthly cost, review suggestions, category groups, sinking fund, housing, car, dog)
//   privacy mode: no visible amount (₪) in the new cards without a blur on it or on a parent
//   every visible group row is at least 44px high
//   node tools/safety/household-page-test.mjs          (CHECK_PORT=… if 4205 is busy)
// Exit code 0 = all passed. Does not touch the sheet.
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const puppeteer = createRequire(root + "app/package.json")("puppeteer");
const PORT = Number(process.env.CHECK_PORT) || 4205, BASE = `http://127.0.0.1:${PORT}/`;
const TABS = ["month", "budget", "year", "macro", "assets"];
const EXPECT = {
  "household/month": ["#c-up", "#c-tcost", "#c-rv", "#c-cats details.grp", "text:ההוצאות הקבועות שלך הן", "text:זוהה אוטומטית", "text:לאשר?", "text:הכנסה"],
  "household/budget": ["#c-ev", "text:כדי לכסות את החיובים השנתיים", "#c-house", "#c-car", "#c-dog", "text:וטרינר ב-12"],
  "household&goals=0/budget": ["#c-nob", "#c-sink", "#c-house", "#c-car", "#c-dog"],
};
const server = spawn(process.execPath, [root + "dashboard/preview/serve.mjs"], { env: { ...process.env, PORT: String(PORT) }, stdio: ["ignore", "pipe", "pipe"] });
await new Promise((ok, fail) => {
  const t = setTimeout(() => fail(new Error("preview server did not start")), 10000);
  server.stdout.on("data", (b) => { if (String(b).includes("Dashboard preview")) { clearTimeout(t); ok(); } });
  server.on("exit", (c) => fail(new Error("preview server exited " + c)));
});
const browser = await puppeteer.launch({ headless: true, args: ["--no-first-run", "--no-default-browser-check"] });
const results = [];
try {
  for (const ds of ["household", "household&goals=0"]) for (const priv of [false, true]) for (const tab of TABS) results.push(await check(ds, tab, priv));
} finally { await browser.close(); server.kill(); }

async function check(ds, tab, priv) {
  const ctx = await browser.createBrowserContext(), page = await ctx.newPage(), errors = [], fails = [];
  page.on("console", (m) => { if (m.type() === "error" && !/^Failed to load resource/.test(m.text())) errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push("page error: " + (e && e.message || e)));
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  if (priv) await page.evaluateOnNewDocument(() => { try { localStorage.setItem("hk_priv", "1"); localStorage.setItem("hk_preview_data", location.search.match(/data=(\w+)/)?.[1] || ""); } catch (e) {} });
  try {
    await page.goto(BASE + "?data=" + ds, { waitUntil: "load", timeout: 20000 });
    for (let i = 0; i < 30; i++) { if (await page.evaluate(() => !document.querySelector("#app .skl, #app .sk") && !!document.querySelector("#nav [data-tab]"))) break; await new Promise((r) => setTimeout(r, 200)); }
    if (tab !== "month") { await page.click(`#nav [data-tab="${tab}"]`).catch(() => {}); await new Promise((r) => setTimeout(r, 700)); }
    await page.evaluate(async () => { for (let y = 0; y <= document.body.scrollHeight; y += 600) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 40)); } window.scrollTo(0, 0); });
    await new Promise((r) => setTimeout(r, 300));
    // open every group row, so its categories are checked too
    await page.evaluate(() => document.querySelectorAll("details.grp").forEach((d) => { d.open = true; }));
    const st = await page.evaluate((priv) => {
      const txt = document.body.innerText, vis = (el) => !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
      const blurred = (el) => { for (let e = el; e && e !== document.body; e = e.parentElement) { const f = getComputedStyle(e).filter; if (f && f !== "none" && /blur/.test(f)) return true; } return false; };
      const leaks = [];
      if (priv) {
        for (const card of document.querySelectorAll("#c-up, #c-tcost, #c-rv, #c-sink, #c-ev, #c-house, #c-car, #c-dog, #c-cats details.grp")) {
        const w = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
        for (let n; (n = w.nextNode());) {
          const t = n.nodeValue; if (!/₪/.test(t) || !n.parentElement || !vis(n.parentElement)) continue;
          if (!blurred(n.parentElement)) leaks.push(t.trim().slice(0, 40));
        }
        }
      }
      const small = Array.from(document.querySelectorAll("details.grp > summary")).filter(vis).filter((s) => s.getBoundingClientRect().height < 43.5).length;
      return { bad: Array.from(new Set(txt.match(/\b(NaN|undefined|Infinity)\b/g) || [])), sw: document.documentElement.scrollWidth, vw: window.innerWidth, leaks, small,
        txt, onTab: (document.querySelector("#nav [aria-current]") || { getAttribute: () => "" }).getAttribute("data-tab") };
    }, priv);
    if (st.bad.length) fails.push("on screen: " + st.bad.join(", "));
    if (st.sw > st.vw + 1) fails.push(`horizontal scroll (${st.sw}px > ${st.vw}px)`);
    if (st.onTab !== tab) fails.push("tab did not open");
    if (st.leaks.length) fails.push(`privacy: ${st.leaks.length} visible amount(s), e.g. "${st.leaks[0]}"`);
    if (st.small) fails.push(`${st.small} group row(s) under 44px`);
    for (const e of EXPECT[`${ds}/${tab}`] || []) {
      const ok = e.startsWith("text:") ? st.txt.includes(e.slice(5)) : await page.evaluate((s) => !!document.querySelector(s), e);
      if (!ok) fails.push("missing " + e);
    }
  } catch (e) { fails.push("check failed: " + String(e && e.message || e).slice(0, 160)); }
  for (const e of new Set(errors)) fails.push("console: " + e.slice(0, 200));
  await ctx.close();
  return { key: `${ds}${priv ? " (privacy)" : ""}/${tab}`, fails };
}
for (const r of results) console.log(`${r.fails.length ? "FAIL" : "pass"}  ${r.key.padEnd(34)} ${r.fails.join(" | ")}`);
const failed = results.filter((r) => r.fails.length).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
