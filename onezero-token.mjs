// One-time setup for One Zero: gets the long-term SMS token and saves it to secrets.
// He runs this himself and types the phone number and the SMS code. The token is
// never printed; it goes straight to secrets/onezero-token.txt, and run-with-sheets.mjs
// adds it to the One Zero account in memory on every run.
// Talks only to identity.tfd-bank.com (One Zero's own server), through the pinned
// israeli-bank-scrapers already installed in app/.
import { writeFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";

import { join } from "node:path";
import { SECRETS, requireApp } from "./lib/paths.mjs";
const { createScraper } = requireApp("israeli-bank-scrapers");

const rl = createInterface({ input: stdin, output: stdout });
let phone = (await rl.question("מספר הטלפון שרשום ב-One Zero (למשל 0501234567): ")).trim().replace(/[\s-]/g, "");
if (phone.startsWith("0")) phone = "+972" + phone.slice(1);
if (!/^\+9725\d{8}$/.test(phone)) {
  console.log("המספר לא נראה כמו נייד ישראלי. לא נשלח כלום.");
  process.exit(1);
}

const scraper = createScraper({ companyId: "oneZero", startDate: new Date() });
const trig = await scraper.triggerTwoFactorAuth(phone);
if (!trig.success) {
  console.log("שליחת ה-SMS נכשלה:", trig.errorType ?? "", trig.errorMessage ?? "");
  process.exit(1);
}
const code = (await rl.question("הקוד שהגיע ב-SMS: ")).trim();
rl.close();

const res = await scraper.getLongTermTwoFactorToken(code);
if (!res.success || !res.longTermTwoFactorAuthToken) {
  console.log("אימות הקוד נכשל:", res.errorType ?? "", res.errorMessage ?? "");
  process.exit(1);
}
writeFileSync(join(SECRETS, "onezero-token.txt"), res.longTermTwoFactorAuthToken, "utf-8");
console.log("הצליח. הטוקן נשמר ב-secrets\\onezero-token.txt (לא הוצג).");
