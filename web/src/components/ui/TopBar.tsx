import Link from "next/link";
import { Suspense } from "react";
import { HelpIcon, SettingsIcon } from "@/components/ui/icons";
import { HomeOrBack, StoreLink } from "@/components/ui/TopBarNav";

/**
 * Simple header: store name on the left, voice settings and Help on the right, and a big "Back to Home"
 * button inside any sub-page (hub-and-spoke navigation, no sidebar or hamburger menu).
 */
export default function TopBar({ storeName }: { storeName: React.ReactNode }) {
  return (
    <header className="sticky top-0 z-30 border-b border-line bg-card/95 backdrop-blur">
      <div className="mx-auto flex min-h-16 w-full max-w-6xl items-center gap-3 px-4 py-2 sm:px-6">
        {/* Which button shows depends on the URL, so it streams in after the static shell. */}
        <Suspense fallback={<StoreLink storeName={storeName} />}>
          <HomeOrBack storeName={storeName} />
        </Suspense>
        <div className="flex-1" />
        <Link
          href="/settings"
          aria-label="Voice settings"
          className="flex min-h-12 min-w-12 items-center justify-center gap-2 rounded-xl border border-line px-3 text-base font-semibold text-ink hover:bg-page sm:px-4"
        >
          <SettingsIcon size={22} />
          <span className="hidden sm:inline">Voice</span>
        </Link>
        <Link href="/setup" className="hidden min-h-12 items-center rounded-xl border border-line px-4 text-base font-semibold text-ink hover:bg-page sm:flex">
          Shop setup
        </Link>
        <Link href="/help" className="flex min-h-12 items-center gap-2 rounded-xl border border-line px-4 text-base font-semibold text-ink hover:bg-page">
          <HelpIcon size={22} />
          Help
        </Link>
      </div>
    </header>
  );
}
