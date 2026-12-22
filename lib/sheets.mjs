// Minimal Google Sheets client through the service account. Never prints the key.
import { readFileSync } from "node:fs";
import { SECRETS as root, requireApp } from "./paths.mjs";
const { JWT } = requireApp("google-auth-library");
const cfg = JSON.parse(readFileSync(`${root}/sheets.json`, "utf-8"));
const key = JSON.parse(readFileSync(`${root}/${cfg.keyFile}`, "utf-8"));
export const SHEET_ID = cfg.sheetId;
const jwt = new JWT({ email: key.client_email, key: key.private_key, scopes: ["https://www.googleapis.com/auth/spreadsheets"] });
const base = `https://sheets.googleapis.com/v4/spreadsheets/${SHEET_ID}`;
export async function api(path, method = "GET", data) {
  const r = await jwt.request({ url: base + path, method, data });
  return r.data;
}
export const enc = (s) => encodeURIComponent(s);
export async function getValues(range, render = "UNFORMATTED_VALUE") {
  const d = await api(`/values/${enc(range)}?valueRenderOption=${render}&dateTimeRenderOption=FORMATTED_STRING`);
  return d.values ?? [];
}
