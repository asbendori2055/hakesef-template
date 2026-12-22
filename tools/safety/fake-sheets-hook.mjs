// Loaded with `node --import` by tnuot-compare.mjs: every import of lib/sheets.mjs is answered by fake-sheets.mjs,
// and the real module refuses to load, so a replayed build can never reach the real sheet.
import { registerHooks } from "node:module";

const FAKE = new URL("./fake-sheets.mjs", import.meta.url).href;
const isReal = (url) => /\/lib\/sheets\.mjs$/i.test(url.replace(/\\/g, "/"));

registerHooks({
  resolve(specifier, context, next) {
    const r = next(specifier, context);
    return isReal(r.url) ? { url: FAKE, shortCircuit: true, format: "module" } : r;
  },
  load(url, context, next) {
    if (isReal(url)) throw new Error("safety: the real lib/sheets.mjs must not load during a replay");
    return next(url, context);
  },
});
