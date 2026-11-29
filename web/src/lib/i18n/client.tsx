"use client";

import { createContext, useContext, useEffect, useMemo } from "react";
import { makeT, type Locale, type T } from "./core";

const Ctx = createContext<{ locale: Locale; t: T }>({ locale: "en", t: makeT("en") });

export function LocaleProvider({ locale, children }: { locale: Locale; children: React.ReactNode }) {
  const value = useMemo(() => ({ locale, t: makeT(locale) }), [locale]);
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** `const { t, locale } = useI18n();` in a client component. */
export const useI18n = () => useContext(Ctx);
