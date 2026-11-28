import { connection } from "next/server";
import { count } from "drizzle-orm";
import { config, demoMode } from "@/lib/config";
import { getHandle, schema } from "@/lib/db";

// Tells the UI which providers are active. Never returns secret values.
export async function GET() {
  // Run at request time so it reflects the deployed environment variables.
  await connection();
  let database: Record<string, unknown>;
  try {
    const { db, driver } = await getHandle();
    const [[p], [c], [s]] = await Promise.all([
      db.select({ n: count() }).from(schema.products),
      db.select({ n: count() }).from(schema.customers),
      db.select({ n: count() }).from(schema.sales),
    ]);
    database = { ok: true, driver, products: p.n, customers: c.n, bills: s.n };
  } catch (error) {
    console.error("database failed:", error instanceof Error ? error.message : error);
    database = { ok: false, error: error instanceof Error ? error.message : "Database unavailable" };
  }
  return Response.json({
    database,
    ok: true,
    demoMode,
    // "server" means the browser records audio and the server transcribes it.
    speechInput: config.stt === "browser" ? "browser" : "server",
    speechToText: config.stt,
    llm:
      config.llm === "openai-compatible" ? config.llmModel : config.llm === "sarvam" ? config.sarvamLlmModel : config.llm,
    // Model used when a visitor pastes their own Sarvam key.
    sarvamModel: config.sarvamLlmModel,
  });
}
