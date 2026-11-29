"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { MenuIcon, StoreIcon } from "@/components/ui/icons";
import LanguageSwitch from "@/components/ui/LanguageSwitch";
import { useI18n } from "@/lib/i18n/client";
import { FOOTER, MAIN, MORE, TABS, isActive } from "@/components/ui/nav";

/** Desktop: a short sidebar (survival score, six screens + setup/help). Phones: a bottom tab bar (four daily tasks + More). */
export function Sidebar({ storeName, score }: { storeName: React.ReactNode; score?: React.ReactNode }) {
  const path = usePathname();
  const { t } = useI18n();
  return (
    <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col gap-1 overflow-y-auto bg-slate-900 p-4 text-slate-200 lg:flex">
      <Link href="/" className="mb-2 flex items-center gap-3 rounded-xl p-2">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-400 to-emerald-600 text-white shadow-lg shadow-emerald-900/40">
          <StoreIcon size={26} />
        </span>
        <span className="min-w-0">
          <span className="block truncate text-lg font-bold leading-tight text-white">{storeName}</span>
          <span className="block text-sm text-slate-400">Dukaan CFO</span>
        </span>
      </Link>
      <div className="mb-4">
        <LanguageSwitch dark />
      </div>
      {score}
      <nav aria-label={t("Main menu")} className="flex flex-col gap-1">
        {MAIN.map((i) => (
          <SideLink key={i.href} item={i} path={path} label={t(i.label)} />
        ))}
      </nav>
      <nav aria-label={t("Shop")} className="mt-auto flex flex-col gap-1 border-t border-white/10 pt-3">
        {FOOTER.map((i) => (
          <SideLink key={i.href} item={i} path={path} label={t(i.label)} />
        ))}
      </nav>
    </aside>
  );
}

function SideLink({ item, path, label }: { item: (typeof MAIN)[number]; path: string; label: string }) {
  const on = isActive(item, path);
  return (
    <Link
      href={item.href}
      aria-current={on ? "page" : undefined}
      className={`flex min-h-11 items-center gap-3 rounded-xl px-3 text-base font-medium transition ${
        on ? "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-400/30" : "hover:bg-white/5 hover:text-white"
      }`}
    >
      <item.icon size={22} />
      {label}
    </Link>
  );
}

export function TabBar() {
  const path = usePathname();
  const { t } = useI18n();
  const tabs = [...TABS, MORE];
  const onTab = TABS.some((x) => isActive(x, path));
  return (
    <nav aria-label={t("Main menu")} className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-card/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden">
      <ul className="mx-auto grid max-w-lg grid-cols-5">
        {tabs.map((tab) => {
          // Screens that live under "More" highlight More, so the bar always shows where you are.
          const on = tab === MORE ? !onTab || path === "/more" : isActive(tab, path);
          return (
            <li key={tab.href}>
              <Link
                href={tab.href}
                aria-current={on ? "page" : undefined}
                className={`flex min-h-16 flex-col items-center justify-center gap-0.5 text-xs font-semibold ${on ? "text-brand-dark" : "text-muted"}`}
              >
                <span className={`flex h-8 w-14 items-center justify-center rounded-full transition ${on ? "bg-brand-soft" : ""}`}>
                  {tab === MORE ? <MenuIcon size={22} /> : <tab.icon size={22} />}
                </span>
                {t(tab.label)}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
