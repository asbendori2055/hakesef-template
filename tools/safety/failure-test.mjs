// Quality gate 4: every failure is shown to the user, in words she can act on. Runs web/dist (built by tools/build-web.mjs) in headless Chrome
// with the local stand-ins for Telegram and the server (web/test/fake.js, its ?fail= switch), invented data only, at phone width:
//   the first load and a refresh: server down (no answer), timeout, the server's HTML error page, busy
//   a save (category of a transaction, a manual transaction): the same four, the save button comes back, and the failure is told
//   the uniform refusal (bad signature, a key the server no longer knows): the connect screen, nothing of the data left on screen
//   no device key on this device: the connect screen; asking to connect while the server is down: said so, with a button to try again
//   no text that promises what is not there ("the last data is shown" when there is none), no NaN / undefined, no console error
//   node tools/safety/failure-test.mjs        (CHECK_PORT=… if 4231 is busy). Exit code 1 if any check failed.
import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const puppeteer = createRequire(root + "app/package.json")("puppeteer");
const PORT = Number(process.env.CHECK_PORT) || 4231, BASE = `http://127.0.0.1:${PORT}/`;
const KEY = "k".repeat(43);
let pass = 0, fail = 0;
const ok = (name, cond, detail = "") => { cond ? pass++ : fail++; console.log(`${cond ? "ok  " : "FAIL"}  ${name}${cond || !detail ? "" : "  (" + String(detail).replace(/\s+/g, " ").slice(0, 220) + ")"}`); };

const built = spawnSync(process.execPath, [root + "tools/build-web.mjs"], { encoding: "utf-8" });
if (built.status !== 0) { console.log("FAIL  build-web: " + (built.stderr || built.stdout).slice(0, 200)); process.exit(1); }
const server = spawn(process.execPath, [root + "web/test/serve.mjs"], { env: { ...process.env, PORT: String(PORT) }, stdio: ["ignore", "pipe", "pipe"] });
await new Promise((res, rej) => {
  const t = setTimeout(() => rej(new Error("test server did not start")), 10000);
  server.stdout.on("data", (b) => { if (String(b).includes("http://")) { clearTimeout(t); res(); } });
  server.on("exit", (c) => rej(new Error("test server exited " + c)));
});
const browser = await puppeteer.launch({ headless: true, args: ["--no-first-run", "--no-default-browser-check"] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A fresh device: with or without a key, opened on ?<query>. Returns the page and the errors it logged. */
async function open(query, { key = true, keep = null } = {}) {
  const ctx = await browser.createBrowserContext(), page = await ctx.newPage(), errors = [];
  page.on("pageerror", (e) => errors.push("page error: " + e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  // the device as it was before this opening: once only, so a reload the page does itself sees what the page left
  await page.evaluateOnNewDocument((k, kept) => { try { if (sessionStorage.getItem("seeded")) return; sessionStorage.setItem("seeded", "1"); if (k) localStorage.setItem("hk_dk", k); if (kept) localStorage.setItem("hk_data", kept); } catch (e) {} }, key ? KEY : "", keep);
  await page.goto(BASE + "?known=1" + (query ? "&" + query : ""), { waitUntil: "load" });
  return { page, errors, close: () => ctx.close() };
}
const text = (page) => page.evaluate(() => document.body.innerText);
const loaded = (page) => page.evaluate(() => !!document.querySelector("#app .card") && !document.querySelector("#app .skl, #app .sk")); // the tab bar is static markup: cards mean data
async function until(page, fn, ms = 6000) { const end = Date.now() + ms; while (Date.now() < end) { if (await page.evaluate(fn).catch(() => false)) return true; await sleep(100); } return false; }
const toasts = (page) => page.evaluate(() => Array.from(document.querySelectorAll(".toast")).map((t) => t.textContent).join(" | "));
const clean = (t) => !/\b(NaN|undefined|Infinity|null)\b|\[object/.test(t);
const PROMISE = /מוצגים הנתונים האחרונים/; // only true when kept data is on screen

const WHY = { // what the words must say, per failure
  down: /אין חיבור|לא זמין|לא ענה/, timeout: /לא ענה בזמן/, html: /השתבש בשרת/, busy: /עסוק/,
};

// ---------- 1. the first load fails (nothing kept on this device) ----------
for (const how of ["down", "timeout", "html", "busy"]) {
  const { page, errors, close } = await open(`fail=getData:${how}`);
  await until(page, () => /לא הצלחתי/.test(document.body.innerText), 4000);
  const t = await text(page);
  ok(`first load, ${how}: told why`, /לא הצלחתי לטעון/.test(t) && WHY[how].test(t), t);
  ok(`first load, ${how}: promises no data that is not there`, !PROMISE.test(t), t);
  ok(`first load, ${how}: a way to try again`, await page.evaluate(() => !!document.querySelector("#app [data-act=reload]")));
  ok(`first load, ${how}: clean text, no console error`, clean(t) && !errors.length, errors.join(" | ") || t);
  await close();
}
// trying again after the server is back loads the data
{
  const { page, close } = await open("fail=getData:down&failn=1");
  const shown = await until(page, () => !!document.querySelector("#app [data-act=reload]"), 4000);
  const early = await loaded(page);
  await page.click("#app [data-act=reload]").catch(() => {});
  ok("first load failed: the data did not come by itself before 'try again'", shown && !early);
  ok("first load failed, then 'try again' loads the data", await until(page, () => !!document.querySelector("#app .card") && !document.querySelector("#app .skl, #app .sk"), 6000));
  await close();
}

// ---------- 2. a refresh fails (the data stays on screen) ----------
for (const how of ["down", "timeout", "html", "busy"]) {
  const { page, errors, close } = await open("");
  await until(page, () => !!document.querySelector("#app .card") && !document.querySelector("#app .skl, #app .sk"));
  await page.evaluate((h) => { window.__FAKE__.fail.getData = { how: h, left: 9 }; }, how);
  await page.click("[data-act=refresh]");
  await until(page, () => !!document.querySelector(".toast"), 4000);
  const tt = await toasts(page);
  ok(`refresh, ${how}: told, and the data is still there`, /לא הצלחתי לרענן|אין חיבור/.test(tt) && (await loaded(page)), tt);
  ok(`refresh, ${how}: no console error`, !errors.length, errors.join(" | "));
  await close();
}

// ---------- 3. a save fails ----------
for (const how of ["down", "timeout", "html", "busy"]) {
  const { page, errors, close } = await open("");
  await until(page, () => !!document.querySelector("#app .card") && !document.querySelector("#app .skl, #app .sk"));
  await page.evaluate((h) => { window.__FAKE__.fail.saveTx = { how: h, left: 9 }; }, how);
  await page.evaluate(() => document.querySelector("#app .row.tx").click());
  await until(page, () => !!document.getElementById("td-save"));
  await page.evaluate(() => { document.getElementById("td-tags").value = "בדיקה"; document.getElementById("td-save").click(); });
  await until(page, () => !!document.querySelector(".toast"), 4000);
  const tt = await toasts(page), btn = await page.evaluate(() => { const b = document.getElementById("td-save"); return b ? { dis: b.disabled, t: b.textContent } : null; });
  ok(`save, ${how}: told it failed, and why`, /השמירה נכשלה/.test(tt) && WHY[how].test(tt), tt);
  ok(`save, ${how}: no false promise, clean text`, !PROMISE.test(tt) && clean(tt), tt);
  ok(`save, ${how}: the sheet stays open and its button works again`, btn && !btn.dis && btn.t === "שמירה", JSON.stringify(btn));
  ok(`save, ${how}: no console error`, !errors.length, errors.join(" | "));
  await close();
}
{ // a manual transaction, server down
  const { page, close } = await open("");
  await until(page, () => !!document.querySelector("#app .card") && !document.querySelector("#app .skl, #app .sk"));
  await page.evaluate(() => { window.__FAKE__.fail.addManual = { how: "down", left: 9 }; document.querySelector("[data-act=manual]").click(); });
  await until(page, () => !!document.getElementById("mn-save"));
  await page.evaluate(() => { document.getElementById("mn-a").value = "50"; document.getElementById("mn-s").value = "בדיקה"; document.getElementById("mn-save").click(); });
  await until(page, () => !!document.querySelector(".toast"), 4000);
  const tt = await toasts(page);
  ok("manual transaction, down: told it failed, and why", /ההוספה נכשלה/.test(tt) && WHY.down.test(tt) && !PROMISE.test(tt), tt);
  await close();
}

// ---------- 4. the uniform refusal and the device key ----------
{ // bad signature / a key the server no longer knows, on the first load
  const { page, errors, close } = await open("fail=getData:auth");
  await until(page, () => !!document.querySelector(".gate"), 4000);
  const t = await text(page);
  ok("refused on load: the 'device disconnected' screen with a connect button", /המכשיר נותק/.test(t) && /חברי את המכשיר/.test(t), t);
  ok("refused on load: the key is forgotten", await page.evaluate(() => !localStorage.getItem("hk_dk")));
  ok("refused on load: no console error", !errors.length, errors.join(" | "));
  await close();
}
{ // refused on a save, after the data was on screen: the page reloads to the connect screen, no data left in memory or on the device
  const { page, close } = await open("");
  await until(page, () => !!document.querySelector("#app .card") && !document.querySelector("#app .skl, #app .sk"));
  await page.evaluate(() => { window.__FAKE__.fail.saveTx = { how: "auth", left: 9 }; window.__FAKE__.fail.getData = { how: "auth", left: 9 }; document.querySelector("#app .row.tx").click(); });
  await until(page, () => !!document.getElementById("td-save"));
  await page.evaluate(() => { document.getElementById("td-tags").value = "בדיקה"; document.getElementById("td-save").click(); });
  await until(page, () => !!document.querySelector(".gate"), 6000);
  const t = await text(page);
  ok("refused on a save: the 'device disconnected' screen, no amounts left", /המכשיר נותק/.test(t) && !/₪/.test(t), t);
  ok("refused on a save: the kept data is gone from the device", await page.evaluate(() => !localStorage.getItem("hk_data") && !localStorage.getItem("hk_dk")));
  await close();
}
{ // no key on this device at all
  const { page, close } = await open("", { key: false });
  await until(page, () => !!document.querySelector(".gate"), 4000);
  const t = await text(page);
  ok("no device key: the connect screen", /המכשיר הזה עוד לא מחובר/.test(t) && /חברי את המכשיר/.test(t), t);
  await close();
}
{ // asking to connect while the server is down
  const { page, close } = await open("fail=enrollStart:down", { key: false });
  await until(page, () => !!document.querySelector(".gbtn"), 4000);
  await page.click(".gbtn");
  await until(page, () => /נסי שוב/.test(document.body.innerText), 4000);
  const t = await text(page);
  ok("connecting while the server is down: told why, with 'try again'", WHY.down.test(t) && /נסי שוב/.test(t) && !PROMISE.test(t), t);
  await close();
}
{ // an opening older than a day
  const { page, close } = await open("old=1");
  await until(page, () => !!document.querySelector(".gate"), 4000);
  ok("an opening older than a day: the 'expired' screen", /הפתיחה הזאת פגה/.test(await text(page)));
  await close();
}

await browser.close();
server.kill();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
