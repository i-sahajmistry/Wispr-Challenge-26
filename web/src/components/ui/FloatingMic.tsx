"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { MicIcon } from "@/components/ui/icons";

/** The assistant is one tap away from every page (except the home hero and the assistant itself). */
export default function FloatingMic() {
  const pathname = usePathname();
  if (pathname === "/" || pathname.startsWith("/assistant")) return null;
  return (
    <Link
      href="/assistant?listen=1"
      className="fixed bottom-5 right-4 z-40 flex min-h-14 items-center gap-2 rounded-full bg-brand px-5 text-lg font-bold text-white shadow-lg shadow-emerald-900/20 hover:bg-brand-dark sm:right-6"
    >
      <MicIcon size={26} />
      Bolo
    </Link>
  );
}
