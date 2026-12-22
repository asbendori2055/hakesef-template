// Tests of the API project (dashboard-api/Api.gs + Data.gs) outside Apps Script: the two files run in a Node vm with stand-ins for
// Utilities, PropertiesService, CacheService, LockService, SpreadsheetApp, UrlFetchApp, Session, and a clock the test moves.
// Everything is invented: a fake token, a fake owner, an empty sheet. Nothing leaves this computer.
//   node tools/safety/api-test.mjs        one line per check; exit code 1 if any failed
// What this cannot check is Apps Script itself (signed bytes, UTF-8 of getBytes, the apostrophe before a formula): adminSelfTest does, after a deploy.
import vm from "node:vm";
import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = new URL("../../", import.meta.url);
const fresh = spawnSync(process.execPath, [fileURLToPath(new URL("tools/build-api.mjs", root)), "--check"], { encoding: "utf-8" });
const TOKEN = "1234567890:TEST-FAKE-TOKEN-not-a-real-bot-000000", OWNER = "111222333", AT = 1797638400;
const VECTOR = "auth_date=1797638400&query_id=AAHdF6IQAAAAAN0XohDhrOrc&signature=c2lnbmF0dXJlLXBsYWNlaG9sZGVyLW5vdC1yZWFs&user=%7B%22id%22%3A111222333%2C%22first_name%22%3A%22%D7%93%D7%A0%D7%94%22%2C%22last_name%22%3A%22%22%2C%22username%22%3A%22test_user%22%2C%22language_code%22%3A%22he%22%2C%22allows_write_to_pm%22%3Atrue%7D&hash=be182ce8766e39fe1d773c7372871444e40898f6e8e2b9986a2691c51835912c";

// ---------- the reference signer (Node crypto) ----------
const hmac = (key, msg) => crypto.createHmac("sha256", key).update(msg).digest();
function sign(fields, token = TOKEN, enc = encodeURIComponent) {
  const dcs = Object.keys(fields).sort().map((k) => `${k}=${fields[k]}`).join("\n");
  const hash = hmac(hmac("WebAppData", token), dcs).toString("hex");
  return Object.entries(fields).map(([k, v]) => `${k}=${enc(v)}`).join("&") + `&hash=${hash}`;
}
const user = (id = 111222333) => JSON.stringify({ id, first_name: "דנה" });
const good = (at = AT) => sign({ auth_date: String(at), query_id: "q1", user: user() });

// ---------- the stand-ins ----------
function world() {
  const w = { now: (AT + 60) * 1000, props: {}, cache: new Map(), sheets: {}, sent: [], logs: [], email: "", failWrites: false, locks: 0 };
  const signed = (buf) => Array.from(buf, (b) => (b > 127 ? b - 256 : b)), un = (arr) => Buffer.from(arr.map((b) => b & 0xff));
  class Clock extends Date { constructor(...a) { super(...(a.length ? a : [w.now])); } static now() { return w.now; } }
  const fmt = (d, tz, f) => { // enough of Utilities.formatDate for this code (Israel is taken as UTC+2: winter time)
    const x = new Date(d.getTime() + (tz === "UTC" ? 0 : 2 * 3600000)).toISOString();
    return f.replace("yyyy", x.slice(0, 4)).replace("MM", x.slice(5, 7)).replace("dd", x.slice(8, 10)).replace("HH", x.slice(11, 13)).replace("mm", x.slice(14, 16));
  };
  const sheet = (name) => {
    const rows = w.sheets[name];
    const range = (r, c, nr = 1, nc = 1) => ({
      getValues: () => rows.slice(r - 1, r - 1 + nr).map((x) => Array.from({ length: nc }, (_, i) => x[c - 1 + i] ?? "")),
      getValue: () => rows[r - 1]?.[c - 1] ?? "",
      setValues(v) { if (w.failWrites) throw new Error("write failed 4580 סודי"); v.forEach((vr, i) => { rows[r - 1 + i] ??= []; vr.forEach((val, j) => { rows[r - 1 + i][c - 1 + j] = val; }); }); return this; },
      setValue(v) { return this.setValues([[v]]); }, setNumberFormat() { return this; },
    });
    return { getDataRange: () => ({ getValues: () => { const n = Math.max(0, ...rows.map((r) => r.length)); return rows.map((r) => Array.from({ length: n }, (_, i) => r[i] ?? "")); } }),
      getRange: range, getLastRow: () => rows.length, appendRow(v) { if (w.failWrites) throw new Error("write failed 4580 סודי"); rows.push(v.slice()); return this; },
      deleteRow(i) { rows.splice(i - 1, 1); }, setRightToLeft() { return this; }, setFrozenRows() { return this; }, hideSheet() { return this; } };
  };
  const ss = { getSheetByName: (n) => (w.sheets[n] ? sheet(n) : null), insertSheet: (n) => { w.sheets[n] = []; return sheet(n); } };
  const ctx = {
    Date: Clock, JSON, Math, Object, Array, String, Number, RegExp, Error, isNaN, isFinite, decodeURIComponent, encodeURIComponent, parseFloat, parseInt,
    console: { log: (...a) => w.logs.push(a.join(" ")) },
    Utilities: {
      DigestAlgorithm: { SHA_256: "sha256" },
      newBlob: (s) => ({ getBytes: () => signed(Buffer.from(String(s), "utf-8")) }),
      computeHmacSha256Signature: (value, key) => signed(hmac(un(key), un(value))),
      computeDigest: (alg, bytes) => signed(crypto.createHash("sha256").update(un(bytes)).digest()),
      getUuid: () => crypto.randomUUID(), formatDate: fmt,
    },
    PropertiesService: { getScriptProperties: () => ({ getProperties: () => ({ ...w.props }), getProperty: (k) => w.props[k] ?? null, setProperty: (k, v) => { w.props[k] = String(v); }, deleteProperty: (k) => { delete w.props[k]; } }) },
    CacheService: { getScriptCache: () => ({ get: (k) => w.cache.get(k) ?? null, put: (k, v) => { w.cache.set(k, v); } }) },
    LockService: { getScriptLock: () => ({ waitLock() { if (w.locks) throw new Error("lock timeout"); w.locks++; }, releaseLock() { w.locks--; } }) },
    SpreadsheetApp: { getActiveSpreadsheet: () => { w.opened = (w.opened || 0) + 1; return ss; }, openById: () => ss },
    UrlFetchApp: { fetch: (url, o) => { if (w.noFetchScope) throw new Error("You do not have permission to call UrlFetchApp.fetch. Required permissions: https://www.googleapis.com/auth/script.external_request"); w.sent.push({ url, text: JSON.parse(o.payload).text, mute: o.muteHttpExceptions }); return { getResponseCode: () => 200, getContentText: () => "{}" }; } },
    ContentService: { MimeType: { JSON: "json" }, createTextOutput: (s) => ({ text: s, setMimeType() { return this; } }) },
    HtmlService: { createHtmlOutput: (h) => ({ html: h, setTitle() { return this; }, addMetaTag() { return this; } }) },
    Session: { getActiveUser: () => ({ getEmail: () => w.email }), getEffectiveUser: () => ({ getEmail: () => "owner@example.com" }) },
  };
  vm.createContext(ctx);
  for (const f of ["Data.gs", "Api.gs"]) vm.runInContext(readFileSync(new URL(`dashboard-api/${f}`, root), "utf-8"), ctx, { filename: f });
  w.props = { BOT_TOKEN: TOKEN, OWNER_ID: OWNER, DEVICES: "[]", APPROVE_URL: "https://script.google.com/macros/s/TEST/exec" };
  w.run = (code) => vm.runInContext(code, ctx);
  w.post = (o) => ctx.doPost({ postData: { contents: typeof o === "string" ? o : JSON.stringify(o) } }).text;
  w.call = (op, args = {}, extra = {}) => JSON.parse(w.post({ v: 1, op, initData: good(Math.floor(w.now / 1000) - 60), args, ...extra }));
  w.verify = (d, tok = TOKEN, owner = OWNER, now = AT + 60) => ctx.verifyInitData_(d, tok, owner, now);
  w.ctx = ctx;
  return w;
}
const KEY = "A".repeat(43), sha = (s) => crypto.createHash("sha256").update(s).digest("hex"), rid = () => crypto.randomUUID();
/** connects a device the way the owner would: the page asks, she approves on the approval page */
function connect(w, key = KEY, label = "ios 18.12") {
  w.call("enrollStart", { h: sha(key), label });
  const pend = JSON.parse(w.props.PENDING ?? "null");
  w.email = "owner@example.com";
  const msg = pend ? w.ctx.approvalAction("approve", pend.id) : "no pending";
  w.email = "";
  return msg;
}

let failed = 0, n = 0;
const check = (name, ok, got) => { n++; if (!ok) failed++; console.log(`${ok ? "pass" : "FAIL"}  ${name}${ok ? "" : `  (got: ${JSON.stringify(got)?.slice(0, 200)})`}`); };
check("Data.gs is what dashboard/Code.gs gives now", fresh.status === 0, fresh.stdout);

// ---------- A. the verifier (the numbers are those of the spec, 9-א) ----------
{
  const w = world(), v = w.verify, F = { auth_date: String(AT), query_id: "q1", user: user() };
  check("1 valid, with a Hebrew name (the fixed vector)", v(VECTOR) === true);
  check("3 one character of the hash changed", v(VECTOR.slice(0, -1) + "8") === false);
  check("4 another user id, the original hash", v(VECTOR.replace("111222333", "111222334")) === false);
  check("5 another auth_date, the original hash", v(VECTOR.replace("1797638400", "1797638401")) === false);
  check("6 a field added without a signature", v(VECTOR.replace("&hash=", "&x=1&hash=")) === false);
  check("7 a field removed", v(VECTOR.replace("&query_id=AAHdF6IQAAAAAN0XohDhrOrc", "")) === false);
  check("8 another token", v(VECTOR, TOKEN.slice(0, -1) + "1") === false);
  check("9 a user who is not the owner, signed correctly", v(sign({ ...F, user: user(999) })) === false);
  check("10 no user, signed correctly", v(sign({ auth_date: String(AT), query_id: "q1" })) === false);
  check("11 a user that is not JSON, signed correctly", v(sign({ ...F, user: "not json" })) === false);
  check("12 exactly a day old", v(good(), TOKEN, OWNER, AT + 86400) === true);
  check("13 a second older than a day", v(good(), TOKEN, OWNER, AT + 86401) === false);
  check("14 five minutes in the future", v(good(), TOKEN, OWNER, AT - 300) === true);
  check("15 a second more than that", v(good(), TOKEN, OWNER, AT - 301) === false);
  check("16 auth_date missing or not a number, signed correctly", v(sign({ query_id: "q1", user: user() })) === false && v(sign({ ...F, auth_date: "abc" })) === false);
  check("17 no hash, an empty hash, a hash of the wrong length", [VECTOR.replace(/&hash=.*/, ""), VECTOR.replace(/&hash=.*/, "&hash="), VECTOR.slice(0, -2)].every((d) => v(d) === false));
  check("18 the hash in capitals", v(VECTOR.replace(/hash=(.*)$/, (m, h) => "hash=" + h.toUpperCase())) === true);
  check("19 a field twice", v(VECTOR.replace("auth_date=1797638400&", "auth_date=1797638400&auth_date=1797638400&")) === false);
  check("20 broken encoding", v("user=%E0%A4%A&hash=" + "0".repeat(64)) === false);
  check("21 empty, null, a number, an object", ["", null, 5, {}].every((d) => v(d) === false));
  check("22 the same fields in another order", v(VECTOR.split("&").reverse().join("&")) === true);
  const sp = { ...F, user: JSON.stringify({ id: 111222333, first_name: "a b" }) };
  check("23 a space, sent as + and as %20", v(sign(sp)) === true && v(sign(sp, TOKEN, (s) => encodeURIComponent(s).replace(/%20/g, "+"))) === true);
  check("24 the same initData twice in a row (allowed, by design)", v(VECTOR) === true && v(VECTOR) === true);
  check("25 …and not after it expired", v(VECTOR, TOKEN, OWNER, AT + 86401) === false);
  check("the self test that runs inside Apps Script passes here too", w.ctx.selfTest_().every((t) => t[1] === true), w.ctx.selfTest_().filter((t) => !t[1]).map((t) => t[0]));
}

// ---------- B. the server ----------
{
  const w = world(), FAIL = '{"ok":false}', env = (o) => ({ v: 1, op: "getData", initData: good(), key: KEY, args: {}, ...o });
  check("26 valid initData, no device key", w.post(env({ key: undefined })) === FAIL);
  check("27 valid initData, a key that is not connected: refused, noted once, one message", w.post(env({})) === FAIL && w.post(env({})) === FAIL &&
    w.sheets["_מכשירים"].filter((r) => r[1] === "bad_key").length === 1 && w.sent.length === 1, w.sent.length);
  const bad = ["", "{", "[]", JSON.stringify(env({ v: 2 })), JSON.stringify(env({ op: "nope" })), JSON.stringify(env({ op: "constructor" })), JSON.stringify(env({ initData: VECTOR.slice(0, -1) + "8" })),
    JSON.stringify(env({ initData: sign({ auth_date: String(AT), user: user(999) }) })), JSON.stringify(env({ initData: good(AT - 90000) })), JSON.stringify(env({ key: "short" })), JSON.stringify(env({ initData: 5 }))];
  check("28 every failure before or during the checks answers the very same bytes", bad.every((b) => w.post(b) === FAIL), bad.map((b) => w.post(b)).filter((x) => x !== FAIL));
  check("40 a body of 20,001 characters", w.post(JSON.stringify(env({ pad: "x".repeat(20001) }))) === FAIL);
  check("the sheet was not opened by any refused request (apart from noting the unknown key)", (w.opened || 0) === 1, w.opened);
  check("doGet of the open deployment answers nothing", w.ctx.doGet().text === "");
}
{
  // connecting a device: asked from the page, approved by the owner on the approval page
  const w = world();
  const r1 = w.call("enrollStart", { h: sha(KEY), label: "ios 18.12" });
  check("a request to connect answers ok with nothing in it, and the bot sends the approval link", r1.ok === true && r1.data === null && w.sent.length === 1 && w.sent[0].text.includes(w.props.APPROVE_URL), r1);
  check("…the message holds no secret (no key, no hash of it)", !w.sent[0].text.includes(sha(KEY)) && !w.sent[0].text.includes(KEY));
  check("the page sees 'pending' for its own key, and 'none' for another", w.call("enrollCheck", {}, { key: KEY }).data.state === "pending" && w.call("enrollCheck", {}, { key: "B".repeat(43) }).data.state === "none");
  check("until she approves, the key opens nothing", w.post({ v: 1, op: "getData", initData: good(), key: KEY, args: {} }) === '{"ok":false}');
  const pend = JSON.parse(w.props.PENDING);
  check("whoever is not the signed-in owner cannot approve (the open deployment, or another Google account)", w.ctx.approvalAction("approve", pend.id) === "אין הרשאה." && (w.email = "other@example.com", w.ctx.approvalAction("approve", pend.id)) === "אין הרשאה." && JSON.parse(w.props.DEVICES).length === 0);
  w.email = "owner@example.com";
  check("the owner sees the request on the approval page", w.ctx.doGet().html.includes("ios 18.12") && w.ctx.doGet().html.includes("אשרי"));
  const msg = w.ctx.approvalAction("approve", pend.id);
  w.email = "";
  check("she approves: the device is in the list, the request is gone, a message and a log line follow", JSON.parse(w.props.DEVICES).length === 1 && !w.props.PENDING && w.sent.length === 3 && w.sheets["_מכשירים"].some((r) => r[1] === "enroll"), msg);
  check("only the hash of the key is kept", !w.props.DEVICES.includes(KEY) && w.props.DEVICES.includes(sha(KEY)));
  check("now the key works, and the page sees 'approved'", w.call("getData", {}, { key: KEY }).ok === true && w.call("enrollCheck", {}, { key: KEY }).data.state === "approved");
  w.email = "owner@example.com";
  check("approving the same request again does nothing", /לא בתוקף/.test(w.ctx.approvalAction("approve", pend.id)) && JSON.parse(w.props.DEVICES).length === 1);
  w.email = "";
  // a request that waited too long
  w.now += 61000; w.call("enrollStart", { h: sha("C".repeat(43)), label: "x" });
  const p2 = JSON.parse(w.props.PENDING); w.now += 10 * 60000 + 1000; w.email = "owner@example.com";
  check("31 a request older than 10 minutes cannot be approved", /לא בתוקף/.test(w.ctx.approvalAction("approve", p2.id)) && JSON.parse(w.props.DEVICES).length === 1);
  w.email = "";
}
{
  const w = world();
  for (let i = 0; i < 4; i++) { w.call("enrollStart", { h: sha("k" + i), label: "d" }); w.now += 61000; }
  check("32 four requests in an hour: three messages, the same answer every time", w.sent.length === 3, w.sent.length);
  const a = JSON.stringify(w.call("enrollStart", { h: sha("kx"), label: "d" }));
  check("…a request a few seconds after another sends nothing and answers the same", a === '{"ok":true,"v":1,"data":null}' && w.sent.length === 3, a);
}
{
  const w = world(); connect(w); const before = w.sent.length;
  for (let i = 0; i < 8; i++) { w.now += 21 * 60000; w.call("enrollStart", { h: sha("k" + i), label: "d" }); }
  const lockMsgs = w.sent.filter((s) => s.text.includes("נחסמו")).length;
  check("33 a seventh request in a day closes connecting for a day, with one message", lockMsgs === 1 && Number(w.props.ENROLL_LOCK_UNTIL) > w.now && !w.props.PENDING, [lockMsgs, w.sent.length - before]);
  check("…and a device that is already connected keeps working", w.call("getData", {}, { key: KEY }).ok === true);
  w.email = "owner@example.com"; w.ctx.adminUnlockEnroll(); w.email = "";
  w.now += 61000; w.call("enrollStart", { h: sha("after"), label: "d" });
  check("…until the owner releases it from the editor", !!w.props.PENDING);
}
{
  const w = world();
  for (let i = 0; i < 6; i++) { w.now += DAYISH(); connect(w, String(i).repeat(43), "dev" + i); }
  function DAYISH() { return 25 * 3600000; }
  const d = JSON.parse(w.props.DEVICES).map((x) => x.label);
  check("34 a sixth device pushes out the one unused the longest", d.length === 5 && !d.includes("dev0") && d.includes("dev5"), d);
  const first = String(1).repeat(43), list = w.call("listDevices", {}, { key: first }).data;
  check("the device list marks the current one, and shows no hash", list.length === 5 && list.filter((x) => x.current).length === 1 && !JSON.stringify(list).includes(sha(first)), list);
  const other = list.find((x) => !x.current);
  check("35 a device that was disconnected is refused", w.call("revokeDevice", { id: other.id }, { key: first, rid: rid() }).data === "ok" &&
    w.post({ v: 1, op: "getData", initData: good(Math.floor(w.now / 1000)), key: String(JSON.parse(w.props.DEVICES).length < 5 ? list.indexOf(other) + 1 : 0).repeat(43), args: {} }) === '{"ok":false}');
  check("36 disconnecting all but this one leaves one, and it works", w.call("revokeAll", { keepCurrent: true }, { key: first, rid: rid() }).data.left === 1 && w.call("getData", {}, { key: first }).ok === true);
}
{
  const w = world(); connect(w);
  const k = { key: KEY }, W = (op, args, r = rid()) => w.call(op, args, { key: KEY, rid: r });
  const d = w.call("getData", {}, k).data;
  check("getData on an empty sheet: the usual fields, and settings with defaults, owner, api version", Array.isArray(d.rows) && d.settings.alert_charge_min === 400 && d.settings.alerts_show_amounts === true && d.api.ver === 1 && "name" in d.owner, Object.keys(d));
  const r = rid(), a1 = W("addManual", { date: "2026-12-18", amount: -50, desc: "קפה לדוגמה", cat: "", source: "", note: "" }, r), a2 = W("addManual", { date: "2026-12-18", amount: -50, desc: "קפה לדוגמה", cat: "", source: "", note: "" }, r);
  check("37 the same write sent twice: one row, the same id in both answers", w.sheets["תנועות ידניות"].length === 2 && a1.data.id === a2.data.id && /^manual-/.test(a1.data.id), [w.sheets["תנועות ידניות"].length, a1, a2]);
  check("…and it is in getData at once", w.call("getData", {}, k).data.rows.some((x) => x[9] === a1.data.id && x[4] === -50));
  check("a write without a request id is refused", w.call("saveName", { raw: "x", name: "y" }, k).err === "bad_request");
  const before = JSON.stringify(w.sheets);
  check("38 a setting that is not in the table, or out of range: refused, nothing written", W("saveSettings", { changes: { alert_charge_min: 500, nope: 1 } }).err === "bad_request" &&
    W("saveSettings", { changes: { alert_charge_ratio: 99 } }).err === "bad_request" && W("saveSettings", { changes: { alerts_show_amounts: "yes" } }).err === "bad_request" && JSON.stringify(w.sheets) === before);
  check("a valid setting is saved and comes back", W("saveSettings", { changes: { alert_charge_min: 500, alerts_show_amounts: false } }).data.settings.alert_charge_min === 500 && w.call("getData", {}, k).data.settings.alerts_show_amounts === false);
  W("saveTx", { id: "t1", cat: "סופר", tags: "", desc: "=HYPERLINK(1)", split: "", rule: true }); W("saveName", { raw: "+972 טלפון", name: "@x" });
  const ov = w.sheets["עקיפות"][1], nm = w.sheets["שמות תצוגה"][1], rule = w.sheets["קטגוריות"].at(-1);
  check("39 text that a sheet would read as a formula is written as text", ov[4] === "'=HYPERLINK(1)" && rule[0] === "'=HYPERLINK(1)" && nm[0] === "'+972 טלפון" && nm[1] === "'@x", [ov, nm, rule]);
  check("bad arguments: a date that does not exist, an amount that is not a number, an unknown status, a text too long", [W("addManual", { date: "2026-02-30", amount: 1, desc: "x" }), W("addManual", { date: "2026-12-01", amount: "5", desc: "x" }),
    W("saveSub", { name: "x", status: "אולי", amount: 1 }), W("saveTx", { id: "t", cat: "x".repeat(61) }), W("saveName", { raw: "", name: "x" }), W("revokeDevice", { id: "zz" })].every((x) => x.ok === false && x.err === "bad_request"));
  // goals
  w.sheets["יעדים"] = [["סוג", "שם", "חודש", "סכום", "הערה", "יעד נלמד", "מצב", "עודכן"], ["קטגוריה", "סופר", "", 1500, "", 1420, "אוטומטי", ""]];
  W("saveGoal", { type: "קטגוריה", name: "סופר", month: "", amount: 1800, note: "עודכן" }); W("saveGoal", { type: "יעד", name: "חופשה", month: "2027-08", amount: 6000, note: "", mode: "x" });
  const g = w.sheets["יעדים"];
  check("41 saving a goal that exists leaves the learned target (column 6) and the mode alone", g[1][3] === 1800 && g[1][5] === 1420 && g[1][6] === "אוטומטי" && g[1][7] !== "" && g.length === 3 && g[2][1] === "חופשה", g);
  check("deleting a goal removes its row; a goal that is not there says so", W("deleteGoal", { type: "יעד", name: "חופשה" }).data === "ok" && w.sheets["יעדים"].length === 2 && W("deleteGoal", { type: "יעד", name: "חופשה" }).err === "not_found");
  w.failWrites = true;
  const x = W("saveName", { raw: "a", name: "b" });
  w.failWrites = false;
  check("42 a write that throws answers 'server', and the lock is free again", x.ok === false && x.err === "server" && w.locks === 0 && W("saveName", { raw: "a", name: "b" }).data === "ok", x);
  w.locks = 1;
  check("a lock that cannot be taken answers 'busy'", W("saveName", { raw: "a", name: "c" }).err === "busy");
  w.locks = 0;
  const all = w.logs.join("\n") + JSON.stringify(w.sheets["_מכשירים"] ?? []);
  check("43 the log holds no token, key, initData or user text", ![TOKEN, KEY, sha(KEY), "auth_date", "קפה לדוגמה", "סודי", "4580"].some((s) => all.includes(s)) && w.logs.some((l) => /^saveName server \d+ms$/.test(l)), w.logs.filter((l) => /TEST|auth_date|סודי/.test(l)));
  check("every message of the bot went out with errors muted, so the address with the token is never thrown", w.sent.every((s) => s.mute === true));
  // a permission added in a new version and not approved yet: Apps Script fails at run time, the page must be able to say so
  w.noFetchScope = true; w.now += 3 * 3600 * 1000;
  const ra = w.call("enrollStart", { h: sha("R".repeat(43)), label: "reauth" });
  w.noFetchScope = false;
  check("a bot message that fails for a missing permission makes enrollStart answer 'reauth'", ra.ok === false && ra.err === "reauth", ra);
  const realErr = w.ctx.SpreadsheetApp.getActiveSpreadsheet;
  w.ctx.SpreadsheetApp.getActiveSpreadsheet = () => { throw new Error("Authorization is required to perform that action."); };
  const rb = W("saveName", { raw: "a", name: "d" });
  w.ctx.SpreadsheetApp.getActiveSpreadsheet = realErr;
  check("a sheet call that fails for a missing permission answers 'reauth', not 'server'", rb.ok === false && rb.err === "reauth" && w.locks === 0, rb);
  check("after that, a normal request is not marked 'reauth'", W("saveName", { raw: "a", name: "e" }).data === "ok");
}
console.log(failed ? `\n${failed} of ${n} check(s) FAILED` : `\nall ${n} checks passed`);
process.exit(failed ? 1 : 0);
