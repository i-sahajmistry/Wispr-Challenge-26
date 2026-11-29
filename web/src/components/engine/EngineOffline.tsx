"use client";

import { AlertIcon } from "@/components/ui/icons";
import { Card } from "@/components/ui/kit";
import { useI18n } from "@/lib/i18n/client";

/** Shown instead of a forecast when the engine is unreachable, or the shop is too new to forecast. `message` is the English cause. */
export default function EngineOffline({ message }: { message: string }) {
  const { t } = useI18n();
  if (message.startsWith("Not enough sales")) {
    const days = message.match(/(\d+) of (\d+)/);
    return (
      <Card className="border-sky-200 bg-info-soft">
        <p className="text-xl font-bold text-sky-900">{t("Getting to know your shop…")}</p>
        <p className="mt-2 text-base">
          {days
            ? t("Not enough sales yet: {days} of {min} trading days recorded. Keep recording bills and the forecasts, buying plans and briefing will switch on by themselves.", { days: days[1], min: days[2] })
            : message}
        </p>
      </Card>
    );
  }
  return (
    <Card className="border-amber-300 bg-warn-soft">
      <p className="flex items-center gap-2 text-xl font-bold text-warn"><AlertIcon size={26} /> {t("Decision engine is offline")}</p>
      <p className="mt-2 text-base">{t("The decision engine could not be reached. Start the app with ./start.sh, then refresh this page.")}</p>
      <p className="mt-1 break-words text-sm text-faint">{message}</p>
      <p className="mt-2 text-base text-muted">{t("Profit, cash, stock and credit pages keep working; forecasts, buying plans and what-if need the engine.")}</p>
    </Card>
  );
}
