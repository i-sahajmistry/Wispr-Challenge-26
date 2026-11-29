"use client";

import { useRouter, usePathname } from "next/navigation";
import { useEffect } from "react";

/** A shop with no data yet can only do one thing: set itself up. Everything else sends the owner there. */
export default function FirstRunGuard() {
  const path = usePathname();
  const router = useRouter();
  useEffect(() => {
    if (path !== "/setup") router.replace("/setup");
  }, [path, router]);
  return null;
}
