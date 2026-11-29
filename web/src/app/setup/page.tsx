import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { PageTitle, Skeleton } from "@/components/ui/kit";
import { getStore } from "@/lib/queries";
import { getStarters } from "./starters";
import Wizard from "./Wizard";

export const metadata: Metadata = { title: "Shop setup · Dukaan CFO" };

export default function SetupPage() {
  return (
    <main className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-4 py-6 sm:px-6 sm:py-8">
      <Suspense fallback={<Skeleton className="h-[30rem]" />}>
        <Setup />
      </Suspense>
    </main>
  );
}

async function Setup() {
  await connection();
  const store = await getStore();
  return (
    <>
      <PageTitle
        title={store ? "Open a new shop" : "Welcome! Let's open your shop"}
        subtitle={store ? "Five small steps. This replaces the current shop's books." : "Your shop starts empty. Answer a few questions and record your first sale in minutes."}
      />
      <Wizard starters={getStarters()} currentShop={store?.name ?? null} />
    </>
  );
}
