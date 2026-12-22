// Small key/value state kept in the sheet itself, in the hidden tab "_מצב" (key, value, updated),
// so it survives a new computer and is shared by everything that runs against the same sheet.
// A value longer than one cell allows is split over "key#1", "key#2"…
import { api, enc, getValues } from "./sheets.mjs";

export const STATE_TAB = "_מצב";
const HEAD = ["מפתח", "ערך", "עודכן"];
const CHUNK = 40000; // a cell holds 50,000 characters at most
const stamp = () => new Date().toLocaleString("sv-SE", { timeZone: "Asia/Jerusalem" }).slice(0, 16);

async function rows() {
  try { return await getValues(`'${STATE_TAB}'!A2:C`); } catch { return null; } // null: the tab does not exist yet
}
function join(list) {
  const parts = new Map(), out = {};
  for (const r of list) {
    const k = String(r[0] ?? ""), m = /^(.*)#(\d+)$/.exec(k);
    if (!k) continue;
    if (m) { if (!parts.has(m[1])) parts.set(m[1], []); parts.get(m[1])[+m[2] - 1] = String(r[1] ?? ""); }
    else out[k] = String(r[1] ?? "");
  }
  for (const [k, p] of parts) out[k] = p.join("");
  return out;
}

// { key: text }. An empty object when the tab does not exist.
export async function readState() {
  return join((await rows()) ?? []);
}

// updates: { key: text, or null to remove }. The other keys are kept.
export async function writeState(updates) {
  let cur = await rows();
  if (cur == null) {
    await api(":batchUpdate", "POST", { requests: [{ addSheet: { properties: { title: STATE_TAB, hidden: true, rightToLeft: true, gridProperties: { rowCount: 50, columnCount: 3, frozenRowCount: 1 } } } }] });
    cur = [];
  }
  const when = new Map(cur.map((r) => [String(r[0] ?? "").replace(/#\d+$/, ""), String(r[2] ?? "")]));
  const all = join(cur), now = stamp();
  for (const [k, v] of Object.entries(updates)) {
    if (v == null) { delete all[k]; continue; }
    if (all[k] !== String(v)) when.set(k, now);
    all[k] = String(v);
  }
  const out = [HEAD];
  for (const k of Object.keys(all).sort()) {
    const v = all[k], t = when.get(k) || now;
    if (v.length <= CHUNK) out.push([k, v, t]);
    else for (let i = 0, n = 1; i < v.length; i += CHUNK, n++) out.push([`${k}#${n}`, v.slice(i, i + CHUNK), t]);
  }
  await api(`/values/${enc(`'${STATE_TAB}'!A1:C`)}:clear`, "POST", {});
  await api(`/values/${enc(`'${STATE_TAB}'!A1`)}?valueInputOption=RAW`, "PUT", { values: out });
}
