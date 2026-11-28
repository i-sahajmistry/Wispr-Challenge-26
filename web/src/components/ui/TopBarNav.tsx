"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowLeftIcon, StoreIcon } from "@/components/ui/icons";

export function StoreLink({ storeName }: { storeName: React.ReactNode }) {
  return (
    <Link href="/" className="flex min-w-0 items-center gap-2 rounded-lg py-1 font-bold text-ink">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-brand-dark">
        <StoreIcon size={24} />
      </span>
      <span className="min-w-0 truncate text-lg sm:text-xl">{storeName}</span>
    </Link>
  );
}

/** Store name on Home; a big "Back to Home" button everywhere else. */
export function HomeOrBack({ storeName }: { storeName: React.ReactNode }) {
  const pathname = usePathname();
  if (pathname === "/") return <StoreLink storeName={storeName} />;
  return (
    <Link href="/" className="flex min-h-12 items-center gap-2 rounded-xl border border-line bg-card px-4 text-base font-semibold text-ink shadow-sm hover:bg-page">
      <ArrowLeftIcon size={22} />
      Back to Home
    </Link>
  );
}
