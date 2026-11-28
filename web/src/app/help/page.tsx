import type { Metadata } from "next";
import Link from "next/link";
import { BoxIcon, CartIcon, ChartIcon, CheckIcon, MicIcon, PencilIcon, TruckIcon, UsersIcon } from "@/components/ui/icons";
import { Card, PageTitle } from "@/components/ui/kit";

export const metadata: Metadata = { title: "Help · Dukaan CFO" };

const GUIDES = [
  {
    icon: CartIcon,
    title: "Record a sale",
    say: ["2 kilo chawal aur ek Maggi, cash mein", "Sunita ko 500 ka saamaan udhaar diya"],
  },
  {
    icon: BoxIcon,
    title: "Check or add stock",
    say: ["Maggi ka stock kitna hai?", "20 kilo cheeni aayi hai"],
  },
  {
    icon: UsersIcon,
    title: "Udhar",
    say: ["Mohan Singh ka kitna udhaar hai?", "Deepak ne 200 rupaye wapas diye"],
  },
  {
    icon: TruckIcon,
    title: "Suppliers",
    say: ["Sharma ko 5000 UPI se diye", "Kal Agarwal ko 2000 advance diye", "Agarwal se 20 kilo cheeni aayi, 15 din baad denge", "Sharma ka aakhri payment hatao"],
  },
  {
    icon: PencilIcon,
    title: "Change or fix",
    say: ["Maggi ka rate 15 kar do", "Pichli entry cancel karo", "Sunita ka aakhri udhaar hatao", "Kala namak stock se hata do"],
  },
  {
    icon: ChartIcon,
    title: "Reports",
    say: ["Aaj kitni sale hui?", "Is hafte kitna munafa hua?"],
  },
];

export default function HelpPage() {
  return (
    <main className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 py-6 sm:px-6 sm:py-8">
      <PageTitle title="Help" subtitle="Dukaan CFO aapki dukaan ka hisaab aur paisa sambhalta hai. Bas boliye." />

      <Card className="flex flex-col gap-4 md:flex-row md:items-center">
        <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-brand-soft text-brand-dark">
          <MicIcon size={36} />
        </span>
        <div className="flex-1">
          <h2 className="text-xl font-bold">How to speak</h2>
          <ol className="mt-2 flex list-decimal flex-col gap-1 pl-6 text-lg">
            <li>Tap the green mic button.</li>
            <li>Speak in Hindi, Hinglish or English, the way you normally talk.</li>
            <li>Check what Dukaan CFO heard, then tap Confirm to save.</li>
          </ol>
        </div>
        <Link href="/assistant?listen=1" className="flex min-h-14 items-center justify-center gap-2 rounded-xl bg-brand px-6 text-lg font-bold text-white hover:bg-brand-dark">
          <MicIcon size={24} /> Try it now
        </Link>
      </Card>

      <section aria-label="Things you can say" className="grid gap-4 sm:grid-cols-2">
        {GUIDES.map((g) => (
          <Card key={g.title}>
            <h2 className="flex items-center gap-3 text-xl font-bold">
              <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-page text-muted">
                <g.icon size={28} />
              </span>
              {g.title}
            </h2>
            <p className="mt-3 text-base font-semibold text-muted">Try saying:</p>
            <ul className="mt-2 flex flex-col gap-2">
              {g.say.map((s) => (
                <li key={s}>
                  <Link href={`/assistant?q=${encodeURIComponent(s)}`} className="flex min-h-12 items-center rounded-xl border border-line px-4 text-lg hover:border-brand">
                    “{s}”
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        ))}
      </section>

      <Card>
        <h2 className="text-xl font-bold">Your data is safe</h2>
        <ul className="mt-3 flex flex-col gap-2 text-lg">
          {[
            "Nothing is saved until you confirm it.",
            "Voice recordings are not stored. Only the text of what you said is used.",
            "Dukaan CFO will never ask for your OTP, bank details, passwords or Aadhaar number.",
          ].map((t) => (
            <li key={t} className="flex items-start gap-3">
              <CheckIcon size={24} className="mt-0.5 shrink-0 text-brand" />
              {t}
            </li>
          ))}
        </ul>
      </Card>
    </main>
  );
}
