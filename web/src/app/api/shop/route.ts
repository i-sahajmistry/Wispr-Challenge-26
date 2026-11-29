import { connection } from "next/server";
import { getStore } from "@/lib/queries";

// Does this database have a shop yet? Used by the proxy to send a brand-new app to onboarding.
export async function GET() {
  await connection();
  return Response.json({ exists: (await getStore()) !== null });
}
