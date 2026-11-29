// Fails when a screen string has no Hindi, when Hindi is not Devanagari, or when a placeholder is lost.
//   npm run i18n:check
import fs from "node:fs";
import path from "node:path";
import { hi } from "../src/lib/i18n/hi";

const SRC = path.join(process.cwd(), "src");
const files: string[] = [];
(function walk(d: string) {
  for (const f of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, f.name);
    if (f.isDirectory()) walk(p);
    else if (/\.(ts|tsx)$/.test(f.name) && !p.includes(`${path.sep}i18n${path.sep}`)) files.push(p);
  }
})(SRC);

const problems: string[] = [];
const keys = new Set<string>();
// t("...") / t('...') / t(`...`) with a literal first argument
const CALL = /(?<![\w.])t\(\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|`((?:[^`\\$]|\\.)*)`)/g;
for (const file of files) {
  const text = fs.readFileSync(file, "utf8");
  for (const m of text.matchAll(CALL)) {
    const key = (m[1] ?? m[2] ?? m[3]).replace(/\\(["'`])/g, "$1");
    keys.add(key);
    if (!(key in hi)) problems.push(`missing Hindi: ${JSON.stringify(key)}  (${path.relative(SRC, file)})`);
  }
}
const OK_WORDS = new Set(["UPI", "PDF", "CSV", "WhatsApp", "Sarvam", "Claude", "AI", "API", "ID", "GST", "PGlite", "OTP", "SMS", "SKU", "MRP", "P10", "P50", "P90"]);
for (const [en, h] of Object.entries(hi)) {
  const ph = (s: string) => [...s.matchAll(/\{\w+\}/g)].map((x) => x[0]).sort().join();
  if (ph(en) !== ph(h)) problems.push(`placeholders differ: ${JSON.stringify(en)}`);
  // Roman letters outside {placeholders} mean Hinglish or an untranslated word.
  const latin = h.replace(/\{\w+\}/g, "").match(/[A-Za-z]{2,}/g)?.filter((w) => !OK_WORDS.has(w));
  if (latin?.length) problems.push(`Roman letters in Hindi: ${JSON.stringify(h)} -> ${latin.join(", ")}`);
}
console.log(`${keys.size} t() keys used, ${Object.keys(hi).length} Hindi entries.`);
if (problems.length) {
  console.log(problems.join("\n"));
  console.log(`\n${problems.length} problem(s).`);
  process.exit(1);
}
console.log("i18n ok");
