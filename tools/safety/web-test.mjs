// Tests of the Telegram page's data layer (web/src/api.js) in Node, with a stand-in fetch, localStorage and Telegram.
//   node tools/safety/web-test.mjs
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';

const SRC = readFileSync(new URL('../../web/src/api.js', import.meta.url), 'utf-8');
const TXT = readFileSync(new URL('../../web/src/strings.js', import.meta.url), 'utf-8');
let pass = 0, fail = 0;
function ok(cond, name) { if (cond) pass++; else { fail++; console.error('FAIL ' + name); } }

/** A fresh page: script answers are taken from `answers` in order (a value, a function of the request, or 'throw' / 'hang'). */
function page(answers) {
  const store = new Map(), sent = [];
  const w = {
    HK_CONFIG: { API_URL: 'https://script.google.com/macros/s/X/exec', PAGE_VER: 1, TIMEOUT: 80 },
    Telegram: { WebApp: { initData: 'auth_date=1&hash=h' } },
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
    navigator: { onLine: true }, crypto: webcrypto, setTimeout, clearTimeout, AbortController, JSON, Promise, Object, Array, Uint8Array, Error,
    fetch: (url, o) => {
      const q = JSON.parse(o.body); sent.push(q);
      let a = answers.shift();
      if (typeof a === 'function') a = a(q);
      if (a === 'throw') return Promise.reject(new TypeError('Failed to fetch'));
      if (a === 'hang') return new Promise((_, rej) => o.signal.addEventListener('abort', () => { const e = new Error('aborted'); e.name = 'AbortError'; rej(e); }));
      return Promise.resolve({ text: () => Promise.resolve(typeof a === 'string' ? a : JSON.stringify(a)) });
    },
  };
  w.window = w;
  const ctx = vm.createContext(w);
  vm.runInContext(TXT, ctx); vm.runInContext(SRC, ctx);
  return { w, HK: w.HK, sent, store };
}
const code = (p) => p.then(() => 'resolved', (e) => e.code);

// ---------- HK.call ----------
{ const { HK, sent } = page([{ ok: true, v: 1, data: { a: 1 } }]); HK.setKey('k1');
  const d = await HK.call('getData', {}); ok(d.a === 1, 'read returns data');
  ok(sent[0].v === 1 && sent[0].op === 'getData' && sent[0].key === 'k1' && sent[0].initData === 'auth_date=1&hash=h', 'request carries v, op, key, initData');
  ok(!('rid' in sent[0]), 'a read has no rid'); }
{ const { HK } = page([{ ok: false }]); ok(await code(HK.call('getData')) === 'auth', 'the uniform refusal is auth'); }
{ const { HK } = page([{ ok: false, err: 'busy' }]); ok(await code(HK.call('getData')) === 'busy', 'a server code passes through'); }
{ const { HK } = page(['<html>oops</html>']); ok(await code(HK.call('getData')) === 'server', 'a non-JSON answer is server'); }
{ const { HK } = page(['hang']); ok(await code(HK.call('getData')) === 'timeout', 'a hanging request times out'); }
{ const { HK, sent } = page(['throw', { ok: true, v: 1, data: 'ok' }]);
  ok(await code(HK.call('getData')) === 'offline' && sent.length === 1, 'a read is not retried'); }
{ const { HK, sent } = page(['throw', { ok: true, v: 1, data: 'ok' }]);
  const d = await HK.call('saveTx', { id: 'x' });
  ok(d === 'ok' && sent.length === 2, 'a write is retried once after a network failure');
  ok(sent[0].rid && sent[0].rid === sent[1].rid, 'the retry carries the same rid'); }
{ const { HK, sent } = page(['hang', 'hang']); ok(await code(HK.call('saveTx', {})) === 'timeout' && sent.length === 2, 'a write gives up after two timeouts'); }
{ const { HK, sent } = page([{ ok: false, err: 'busy' }]); await code(HK.call('saveTx', {})); ok(sent.length === 1, 'a server answer is never retried'); }
{ const { HK, sent } = page([{ ok: true, data: 1 }, { ok: true, data: 1 }]); await HK.call('saveTx', {}); await HK.call('saveTx', {});
  ok(sent[0].rid !== sent[1].rid && /^[0-9a-f-]{36}$/.test(sent[0].rid), 'each write has its own uuid rid'); }

// ---------- key and forget ----------
{ const { HK, store } = page([]); HK.setKey('abc'); store.set('hk_data', '{}'); store.set('other', '1');
  HK.forget(); ok(HK.key() === '' && !store.has('hk_data') && store.has('other'), 'forget clears the key and the kept data only'); }

// ---------- google.script.run ----------
function run(p) { p.HK.installRun(); return p.w.google.script.run; }
function asPromise(r, op, ...args) { return new Promise((res) => r.withSuccessHandler((v) => res(['ok', v])).withFailureHandler((e) => res(['bad', e]))[op](...args)); }
{ const p = page([{ ok: true, data: 'ok' }]); const r = run(p);
  await asPromise(r, 'saveName', 'RAW', 'Name'); ok(p.sent[0].op === 'saveName' && p.sent[0].args.raw === 'RAW' && p.sent[0].args.name === 'Name', 'saveName(raw, name) maps to {raw, name}'); }
{ const p = page([{ ok: true, data: 'ok' }]); const r = run(p);
  await asPromise(r, 'saveSub', 'n', 'active', 50); const a = p.sent[0].args; ok(a.name === 'n' && a.status === 'active' && a.amount === 50, 'saveSub maps to {name, status, amount}'); }
{ const p = page([{ ok: true, data: { id: 'm-9' } }]); const r = run(p);
  const [s, v] = await asPromise(r, 'addManual', { date: '2026-12-01', amount: 1, desc: 'x' }); ok(s === 'ok' && v === 'm-9', 'addManual answers the bare id, as Code.gs did'); }
{ const p = page([{ ok: true, data: { api: { minPage: 1 } } }]); let seen = null; p.HK.onData = (d) => { seen = d; }; const r = run(p);
  await asPromise(r, 'getData'); ok(seen && seen.api.minPage === 1, 'getData hands the data to HK.onData'); }
{ const p = page([{ ok: false, err: 'busy' }]); const r = run(p);
  const [s, e] = await asPromise(r, 'saveTx', {}); ok(s === 'bad' && e.code === 'busy' && e.message === p.w.HK_TXT.err.busy, 'a failure reaches the failure handler with the Hebrew text'); }
{ const p = page([{ ok: false }]); let lost = 0; p.HK.onAuthLost = () => { lost++; }; const r = run(p);
  const res = await Promise.race([asPromise(r, 'getData'), new Promise((x) => setTimeout(() => x('silent'), 150))]);
  ok(lost === 1 && res === 'silent', 'the uniform refusal goes to onAuthLost, not to the dashboard'); }
{ const p = page([]); const r = run(p); ok(typeof r.deleteEverything === 'undefined', 'only the mapped calls exist'); }

console.log(`web-test: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
