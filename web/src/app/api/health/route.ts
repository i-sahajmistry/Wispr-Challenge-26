import { connection } from "next/server";
import { config, demoMode } from "@/lib/config";

// Tells the UI which providers are active. Never returns secret values.
export async function GET() {
  // Run at request time so it reflects the deployed environment variables.
  await connection();
  return Response.json({
    ok: true,
    demoMode,
    speechToText: config.useSarvam ? "sarvam" : "browser",
    formFilling: config.useClaude ? "claude" : "demo",
  });
}
