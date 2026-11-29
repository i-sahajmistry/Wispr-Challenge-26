import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import { connection } from "next/server";
import { Suspense } from "react";
import FloatingMic from "@/components/ui/FloatingMic";
import { Sidebar, TabBar } from "@/components/ui/AppNav";
import TopBar from "@/components/ui/TopBar";
import { getStore } from "@/lib/queries";
import FirstRunGuard from "@/components/ui/FirstRunGuard";
import ScoreBadge from "@/components/engine/ScoreBadge";
import { LocaleProvider } from "@/lib/i18n/client";
import { getLocale } from "@/lib/i18n/server";
import "./globals.css";

const inter = Inter({ variable: "--font-inter", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Dukaan CFO",
  description: "Every shop deserves a CFO: real profit, cash, what to buy and what to do today, by voice.",
};

export const viewport: Viewport = { themeColor: "#ffffff" };

async function StoreName() {
  await connection();
  const store = await getStore();
  return <>{store?.name ?? "Dukaan CFO"}</>;
}

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${inter.variable} h-full antialiased`}>
      {/* Browser extensions (Grammarly and the like) add attributes to <body> before React loads. */}
      <body className="min-h-full font-sans" suppressHydrationWarning>
        <Suspense fallback={null}>
          <Shell>{children}</Shell>
        </Suspense>
      </body>
    </html>
  );
}

/** Everything below the <html> tag, wrapped so every client component can read the chosen language. */
async function Shell({ children }: { children: React.ReactNode }) {
  // Per-request: it reads the cookie and the database, so it must not be prerendered.
  await connection();
  const locale = await getLocale();
  const store = await getStore();
  if (!store) {
    // First run: no shop yet. The proxy already redirects page requests to /setup; this shows setup
    // without menus, and the client guard is a backstop for in-app navigation.
    return (
      <LocaleProvider locale={locale}>
        <FirstRunGuard />
        <div className="flex min-h-screen flex-col">{children}</div>
      </LocaleProvider>
    );
  }
  const name = (
    <Suspense fallback="Dukaan CFO">
      <StoreName />
    </Suspense>
  );
  return (
    <LocaleProvider locale={locale}>
      <Sidebar
        storeName={name}
        score={
          <Suspense fallback={null}>
            <ScoreBadge variant="sidebar" />
          </Suspense>
        }
      />
      <div className="flex min-h-screen flex-col lg:pl-64">
        <TopBar
          storeName={name}
          score={
            <Suspense fallback={null}>
              <ScoreBadge variant="chip" />
            </Suspense>
          }
        />
        <div className="flex flex-1 flex-col pb-24 lg:pb-10">{children}</div>
      </div>
      <TabBar />
      <Suspense fallback={null}>
        <FloatingMic />
      </Suspense>
    </LocaleProvider>
  );
}
