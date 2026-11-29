// Language support. English is the source language: the English sentence IS the key, so code
// reads naturally (t("Save bill")) and a missing translation falls back to English, never to a blank.
// Hindi lives in lib/i18n/hi/*.ts as { "English sentence": "हिंदी वाक्य" }, in proper Devanagari
// (no Roman-letter Hindi). Dynamic parts use {name} placeholders: t("{n} items", { n: 3 }).
import { hi } from "./hi";

export type Locale = "en" | "hi";
export const LOCALE_COOKIE = "locale";
export const LOCALES: { code: Locale; label: string; tag: string }[] = [
  { code: "en", label: "English", tag: "en-IN" },
  { code: "hi", label: "हिन्दी", tag: "hi-IN" },
];
export const isLocale = (v: unknown): v is Locale => v === "en" || v === "hi";
export const localeTag = (l: Locale) => LOCALES.find((x) => x.code === l)!.tag;

export type Vars = Record<string, string | number>;
export type T = (en: string, vars?: Vars) => string;

export function interpolate(s: string, vars?: Vars): string {
  return vars ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : s;
}

export function translate(locale: Locale, en: string, vars?: Vars): string {
  return interpolate(locale === "hi" ? (hi[en] ?? en) : en, vars);
}

export const makeT = (locale: Locale): T => (en, vars) => translate(locale, en, vars);
