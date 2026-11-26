import { connection } from "next/server";
import { config } from "@/lib/config";

// Lets the UI (and us) check which mode the server is running in.
// Never returns secret values, only whether demo mode is on.
export async function GET() {
  // Run at request time so it reflects the deployed environment variables.
  await connection();
  return Response.json({ ok: true, demoMode: config.demoMode });
}
