"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { MicIcon } from "@/components/ui/icons";
import { useI18n } from "@/lib/i18n/client";

/** The assistant is one tap away from every page (except the home hero and the assistant itself). */
export default function FloatingMic() {
  const pathname = usePathname();
  const { t } = useI18n();
  if (pathname === "/" || pathname.startsWith("/assistant") || pathname.startsWith("/sell") || pathname.startsWith("/setup")) return null;
  return (
    // Phones: a round mic button, so it covers less of the page. From 640px: the labelled pill.
    <Link
      href="/assistant?listen=1"
      aria-label={t("Speak")}
      className="fixed bottom-20 right-3 z-40 flex h-14 w-14 items-center justify-center gap-2 rounded-full bg-brand text-lg font-bold text-white shadow-lg shadow-emerald-900/20 hover:bg-brand-dark sm:bottom-24 sm:right-6 sm:w-auto sm:px-5 lg:bottom-6"
    >
      <MicIcon size={26} />
      <span className="hidden sm:inline">{t("Speak")}</span>
    </Link>
  );
}
