import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import { connection } from "next/server";
import { Suspense } from "react";
import FloatingMic from "@/components/ui/FloatingMic";
import TopBar from "@/components/ui/TopBar";
import { getStore } from "@/lib/queries";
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
      <body className="flex min-h-full flex-col font-sans">
        <TopBar
          storeName={
            <Suspense fallback="Dukaan CFO">
              <StoreName />
            </Suspense>
          }
        />
        <div className="flex flex-1 flex-col pb-24">{children}</div>
        <Suspense fallback={null}>
          <FloatingMic />
        </Suspense>
      </body>
    </html>
  );
}
