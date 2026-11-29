"use client";

import { useI18n } from "@/lib/i18n/client";
import type { Vars } from "@/lib/i18n/core";

/** Translated text for server components that cannot call hooks (shared UI building blocks). */
export default function Tx({ k, vars }: { k: string; vars?: Vars }) {
  return <>{useI18n().t(k, vars)}</>;
}
