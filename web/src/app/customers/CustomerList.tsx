"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { ArrowRightIcon, SearchIcon } from "@/components/ui/icons";
import { Badge, Card, EmptyState } from "@/components/ui/kit";
import { formatDate, formatINR } from "@/lib/format";
import { useI18n } from "@/lib/i18n/client";
import type { CustomerRow } from "@/lib/queries";

const DAY = 86_400_000;

/** Overdue = owes money and hasn't paid anything in 30 days. */
function overdue(c: CustomerRow, now: number) {
  if (c.balancePaise <= 0) return false;
  const last = c.lastPayment ? Date.parse(c.lastPayment) : 0;
  return now - last > 30 * DAY;
}

export default function CustomerList({ customers, now }: { customers: CustomerRow[]; now: string }) {
  const { t, locale } = useI18n();
  const [query, setQuery] = useState("");
  const [onlyOwing, setOnlyOwing] = useState(true);
  const nowMs = Date.parse(now);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return customers
      .filter((c) => (onlyOwing && !q ? c.balancePaise > 0 : true))
      .filter((c) => (q ? c.name.toLowerCase().includes(q) || (c.phone ?? "").replace(/\s/g, "").includes(q.replace(/\s/g, "")) : true));
  }, [customers, query, onlyOwing]);

  const owingCount = customers.filter((c) => c.balancePaise > 0).length;

  return (
    <Card>
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <label htmlFor="customer-search" className="text-base font-semibold">
            {t("Find a customer")}
          </label>
          <div className="relative">
            <SearchIcon size={22} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-faint" />
            <input
              id="customer-search"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("Name or phone number")}
              className="min-h-14 w-full rounded-xl border border-line bg-card pl-12 pr-4 text-lg outline-none focus:border-brand focus:ring-2 focus:ring-brand-soft"
            />
          </div>
        </div>

        <div role="group" aria-label={t("Show")} className="flex flex-wrap gap-2">
          {(
            [
              [true, t("Credit pending ({n})", { n: owingCount })],
              [false, t("All customers ({n})", { n: customers.length })],
            ] as const
          ).map(([value, label]) => (
            <button
              key={label}
              type="button"
              aria-pressed={onlyOwing === value}
              onClick={() => setOnlyOwing(value)}
              className={`min-h-12 rounded-full border px-5 text-base font-semibold transition ${
                onlyOwing === value ? "border-brand bg-brand text-white" : "border-line bg-card hover:border-brand"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {shown.length === 0 ? (
          <EmptyState title={query ? t("No customer matches “{query}”.", { query }) : t("No one owes you anything. 🎉")} />
        ) : (
          <ul className="flex flex-col divide-y divide-line">
            {shown.map((c) => {
              const late = overdue(c, nowMs);
              return (
                <li key={c.id}>
                  <Link href={`/customers/${c.id}`} className="flex min-h-16 items-center gap-4 rounded-xl px-2 py-3 hover:bg-page">
                    <span
                      aria-hidden="true"
                      className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-brand-soft text-lg font-bold text-brand-dark"
                    >
                      {c.name.charAt(0)}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold">{c.name}</p>
                      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-base text-muted">
                        {late && <Badge tone="red">{t("Overdue")}</Badge>}
                        <span className="truncate">
                          {c.lastPayment ? t("Paid {date}", { date: formatDate(c.lastPayment, locale) }) : c.lastVisit ? t("Visited {date}", { date: formatDate(c.lastVisit, locale) }) : (c.phone ?? "")}
                        </span>
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      {c.balancePaise > 0 ? (
                        <span className={`num text-xl font-bold ${late ? "text-danger" : "text-warn"}`}>{formatINR(c.balancePaise)}</span>
                      ) : (
                        <Badge tone="green">{t("No dues")}</Badge>
                      )}
                    </div>
                    <ArrowRightIcon size={22} className="hidden shrink-0 text-faint sm:block" />
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Card>
  );
}
