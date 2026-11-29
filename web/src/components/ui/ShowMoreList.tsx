"use client";

import { useState } from "react";
import { useI18n } from "@/lib/i18n/client";

export type ListRow = { key: string; node: React.ReactNode };

/**
 * A list that shows its first few rows, and the rest on the same page behind one tap
 * ("Show 3 more" / "Show fewer"). Rows are rendered by the server and passed in.
 */
export default function ShowMoreList({ rows, first, itemClassName = "" }: { rows: ListRow[]; first: number; itemClassName?: string }) {
  const { t } = useI18n();
  const [all, setAll] = useState(false);
  const shown = all ? rows : rows.slice(0, first);
  const more = rows.length - first;
  return (
    <>
      <ul className="divide-y divide-line">
        {shown.map((r) => (
          <li key={r.key} className={itemClassName}>
            {r.node}
          </li>
        ))}
      </ul>
      {more > 0 && (
        <button
          type="button"
          aria-expanded={all}
          onClick={() => setAll((v) => !v)}
          className="mt-2 min-h-12 w-full rounded-xl border border-line bg-card px-4 text-base font-semibold text-brand-dark hover:border-brand"
        >
          {all ? t("Show fewer") : more === 1 ? t("Show 1 more") : t("Show {n} more", { n: more })}
        </button>
      )}
    </>
  );
}
