import "server-only";
import { cookies } from "next/headers";
import { LOCALE_COOKIE, isLocale, makeT, type Locale } from "./core";

/** The visitor's language from the cookie (English until they choose). Call inside a dynamic (Suspense) section. */
export async function getLocale(): Promise<Locale> {
  const v = (await cookies()).get(LOCALE_COOKIE)?.value;
  return isLocale(v) ? v : "en";
}

/** `const { t, locale } = await getI18n();` in a server component. */
export async function getI18n() {
  const locale = await getLocale();
  return { locale, t: makeT(locale) };
}
