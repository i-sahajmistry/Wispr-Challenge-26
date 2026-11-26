import { connection } from "next/server";
import { config, demoMode } from "@/lib/config";

// Tells the UI which providers are active. Never returns secret values.
export async function GET() {
  // Run at request time so it reflects the deployed environment variables.
  await connection();
  return Response.json({
    ok: true,
    demoMode,
    // "server" means the browser records audio and the server transcribes it.
    speechInput: config.stt === "browser" ? "browser" : "server",
    speechToText: config.stt,
    formFilling: config.llm === "openai-compatible" ? config.llmModel : config.llm,
  });
}
