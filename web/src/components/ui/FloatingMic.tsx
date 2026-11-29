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
    <Link
      href="/assistant?listen=1"
      className="fixed bottom-24 right-4 lg:bottom-6 z-40 flex min-h-14 items-center gap-2 rounded-full bg-brand px-5 text-lg font-bold text-white shadow-lg shadow-emerald-900/20 hover:bg-brand-dark sm:right-6"
    >
      <MicIcon size={26} />
      {t("Speak")}
    </Link>
  );
}
