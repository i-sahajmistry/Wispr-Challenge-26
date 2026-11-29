import type { Metadata } from "next";
import MoreList from "./MoreList";

export const metadata: Metadata = { title: "More · Dukaan CFO" };

export default function MorePage() {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-6 sm:px-6">
      <MoreList />
    </main>
  );
}
