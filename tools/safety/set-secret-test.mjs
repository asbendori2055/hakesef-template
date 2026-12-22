// Automatic test of tools/set-secret.mjs with made-up values, in a temporary folder (never the real secrets).
//   node tools/safety/set-secret-test.mjs
// Checks:
//   - the hidden input: raw mode on and back off, no character echoed, Backspace / paste / Ctrl+C
//   - a full run writes only the two .dpapi files: the folder is scanned before and after, and no file anywhere in it
//     (nor any new file in the system temp folder) holds a typed value, in UTF-8 or UTF-16
//   - the encrypted files decrypt to exactly what was typed
//   - updating one value (the token, or one field) keeps everything else
//   - readers take the encrypted copy first, and fall back to the plain file when it is missing
//   - the tool never prints a typed value
// Prints PASS / FAIL lines and SET_SECRET_TEST_OK or SET_SECRET_TEST_FAIL <n>. Exit code 0 only when all passed.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";

const CODE = resolve(fileURLToPath(import.meta.url), "../../..");
const TOOL = join(CODE, "tools", "set-secret.mjs");
let failed = 0;
const ok = (cond, what) => { console.log(`${cond ? "PASS" : "FAIL"} ${what}`); if (!cond) failed++; };

// ---------- made-up values (none of them is real) ----------
const FAKE = {
  maxUser: "fake-user-7731", maxPass: "Fake-Pass-ש1!xq",
  isrId: "000000018", isrCard6: "654321", isrPass: "FakeIsra#2026zz",
  token: "123456789:AAFAKEfaketokenFAKEfaketoken000000x", token2: "987654321:BBFAKEanotherFAKEtokenvalue11111y",
  isrPass2: "FakeIsra#Changed99",
};

// ---------- a temporary installation: profile + secrets folder ----------
const TMP = mkdtempSync(join(tmpdir(), "set-secret-test-"));
const SECRETS = join(TMP, "secrets");
mkdirSync(SECRETS);
const PROFILE = join(TMP, "profile.json");
writeFileSync(PROFILE, JSON.stringify({
  displayName: "בדיקה", accounts: [
    { id: "card-1", kind: "card", company: "max", source: "מקס", last4: "0000" },
    { id: "card-2", kind: "card", company: "isracard", source: "ישראכרט", last4: "1111" },
  ], features: {},
}));
const ENV = { ...process.env, MONEYMAN_PROFILE: PROFILE, MONEYMAN_SECRETS: SECRETS };
process.env.MONEYMAN_PROFILE = PROFILE; process.env.MONEYMAN_SECRETS = SECRETS; // for lib/config.mjs below
const cfg = await import("../../lib/config.mjs");
const { askHidden, Cancelled } = await import("../../lib/hidden-input.mjs");

// ---------- helpers ----------
const sha = (b) => createHash("sha256").update(b).digest("hex");
function scan(dir) { // path -> sha256, recursively
  const m = new Map();
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) for (const [k, v] of scan(p)) m.set(k, v); else m.set(p, sha(readFileSync(p)));
  }
  return m;
}
const needles = Object.values(FAKE).flatMap((v) => [Buffer.from(v, "utf-8"), Buffer.from(v, "utf16le")]);
const holdsFake = (buf) => needles.some((n) => buf.includes(n));
function newTempFilesWithFake(since) { // the system temp folder, files changed since the run started (skipping our own folder)
  const hits = [];
  const walk = (dir, depth) => {
    let list = []; try { list = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of list) {
      const p = join(dir, e.name);
      if (p.startsWith(TMP)) continue;
      try {
        if (e.isDirectory()) { if (depth < 3) walk(p, depth + 1); continue; }
        const st = statSync(p);
        if (st.mtimeMs >= since && st.size < 5e6 && holdsFake(readFileSync(p))) hits.push(p);
      } catch {}
    }
  };
  walk(tmpdir(), 0);
  return hits;
}
function runTool(args, lines) {
  const r = spawnSync(process.execPath, [TOOL, ...args], { env: ENV, input: lines.join("\n") + "\n", encoding: "utf-8", cwd: CODE });
  return { code: r.status, text: (r.stdout ?? "") + (r.stderr ?? "") };
}
const printsFake = (text) => Object.values(FAKE).some((v) => text.includes(v));

try {
  // ---------- 1. hidden input in a (fake) terminal ----------
  {
    const input = new PassThrough(); input.isTTY = true; input.isRaw = false;
    const raw = []; input.setRawMode = (on) => { raw.push(on); input.isRaw = on; };
    let shown = ""; const output = { write: (s) => { shown += s; } };
    const p = askHidden("Q: ", { input, output });
    input.write("ab\x7fc"); input.write("\x1b[200~x y\x1b[201~"); input.write("\r");
    const v = await p;
    ok(v === "acx y", "hidden input: typing, Backspace and a paste give the right value");
    ok(shown === "Q: \n", "hidden input: nothing echoed (not even stars)");
    ok(raw[0] === true && raw.at(-1) === false, "hidden input: raw mode on while typing, back off after");
    const p2 = askHidden("Q: ", { input, output });
    input.write("abc\u0003");
    ok(await p2.then(() => false, (e) => e instanceof Cancelled), "hidden input: Ctrl+C cancels");
  }

  // ---------- 2. full run: two .dpapi files and nothing else ----------
  const before = scan(TMP), t0 = Date.now() - 1000;
  const r1 = runTool([], [FAKE.maxUser, FAKE.maxPass, FAKE.maxPass, FAKE.isrId, FAKE.isrCard6, FAKE.isrPass, FAKE.isrPass, FAKE.token, FAKE.token]);
  ok(r1.code === 0 && /SET_SECRET_OK settings=max,isracard token checked=yes/.test(r1.text), "full run ends with SET_SECRET_OK");
  const after = scan(TMP);
  const added = [...after.keys()].filter((k) => !before.has(k)).map((k) => k.slice(SECRETS.length + 1)).sort();
  ok(JSON.stringify(added) === JSON.stringify(["config.jsonc.dpapi", "telegram-token.txt.dpapi"]), `only the two encrypted files were added (${added.join(", ")})`);
  ok([...after.keys()].every((k) => !holdsFake(readFileSync(k))), "no file in the folder holds a typed value");
  ok(newTempFilesWithFake(t0).length === 0, "no new file in the system temp folder holds a typed value");
  ok(!printsFake(r1.text), "the tool printed no typed value");
  const expected = { accounts: [
    { companyId: "max", username: FAKE.maxUser, password: FAKE.maxPass },
    { companyId: "isracard", id: FAKE.isrId, card6Digits: FAKE.isrCard6, password: FAKE.isrPass },
  ], storage: {} };
  const conf1 = cfg.dpapiRead(cfg.CONFIG_DPAPI);
  ok(JSON.stringify(JSON.parse(conf1)) === JSON.stringify(expected), "the settings decrypt to exactly what was typed");
  ok(cfg.readTelegramToken() === FAKE.token, "the token decrypts to exactly what was typed");

  // ---------- 3. update only the token ----------
  const r2 = runTool(["--only", "token"], [FAKE.token2, FAKE.token2]);
  ok(r2.code === 0 && cfg.readTelegramToken() === FAKE.token2, "--only token replaces the token");
  ok(cfg.dpapiRead(cfg.CONFIG_DPAPI) === conf1, "--only token leaves the settings as they were");

  // ---------- 4. update one field ----------
  const r3 = runTool(["--only", "isracard.password"], [FAKE.isrPass2, FAKE.isrPass2]);
  const conf3 = JSON.parse(cfg.dpapiRead(cfg.CONFIG_DPAPI));
  const exp3 = structuredClone(expected); exp3.accounts[1].password = FAKE.isrPass2;
  ok(r3.code === 0 && JSON.stringify(conf3) === JSON.stringify(exp3), "--only isracard.password changes that field and nothing else");
  ok(cfg.readTelegramToken() === FAKE.token2, "--only isracard.password leaves the token as it was");

  // ---------- 5. typos are caught, nothing written on cancel ----------
  const snap = scan(TMP);
  const r4 = runTool(["--only", "max.password"], ["first", "second", "first", "second", "first", "second"]);
  ok(r4.code === 1 && /too_many_tries/.test(r4.text), "three mismatched confirmations stop without saving");
  const r5 = runTool(["--only", "token"], ["not-a-token", "also-not", "nope"]);
  ok(r5.code === 1, "a value that is not a bot token is refused");
  const r6 = runTool(["--only", "token"], []);
  ok(r6.code === 1 && /cancelled/.test(r6.text), "input that ends early cancels");
  const same = scan(TMP);
  ok([...snap].every(([k, v]) => same.get(k) === v) && same.size === snap.size, "after the refused runs the folder is exactly as it was");

  // ---------- 6. --list shows no value ----------
  const r7 = runTool(["--list"], []);
  ok(r7.code === 0 && /מוצפנות/.test(r7.text) && !printsFake(r7.text), "--list says what is stored, without values");

  // ---------- 7. readers: encrypted first, plain as fallback ----------
  rmSync(cfg.TOKEN_DPAPI); rmSync(cfg.CONFIG_DPAPI);
  writeFileSync(cfg.TOKEN_PLAIN, FAKE.token + "\n"); writeFileSync(cfg.CONFIG_PLAIN, JSON.stringify(expected));
  ok(cfg.readTelegramToken() === FAKE.token, "with no encrypted token, the plain file is read (as before)");
  ok(cfg.readConfigText() === JSON.stringify(expected), "with no encrypted settings, the plain file is read (as before)");
  const r8 = runTool(["--only", "token"], [FAKE.token2, FAKE.token2]);
  ok(r8.code === 0 && cfg.readTelegramToken() === FAKE.token2, "once the encrypted token exists it is read first");
  ok(/telegram-token\.txt עדיין קיים/.test(r8.text), "the tool warns that an old plain file is still there");
  const r9 = runTool(["--only", "max.username", "--delete-plain"], [FAKE.maxUser]);
  const conf9 = JSON.parse(cfg.readConfigText());
  ok(r9.code === 0 && /plain_removed=config\.jsonc/.test(r9.text), "--delete-plain removes the plain settings after the encrypted copy was checked");
  ok(JSON.stringify(conf9) === JSON.stringify(expected), "the settings carried over from the plain file into the encrypted one");
  const left = readdirSync(SECRETS).sort();
  ok(JSON.stringify(left) === JSON.stringify(["config.jsonc.dpapi", "telegram-token.txt", "telegram-token.txt.dpapi"]), `files left: ${left.join(", ")}`);
} catch (e) {
  ok(false, `unexpected error: ${e?.message}`);
} finally {
  rmSync(TMP, { recursive: true, force: true });
}
console.log(failed ? `SET_SECRET_TEST_FAIL ${failed}` : "SET_SECRET_TEST_OK");
process.exit(failed ? 1 : 0);
