import { z } from "zod";
import { config } from "@/lib/config";
import { templateLetter } from "@/lib/demo";
import { writeLetter } from "@/lib/llm";
import { GrievanceFieldsSchema } from "@/lib/grievance";
import { rateLimit, tooManyRequests } from "@/lib/rateLimit";
import { todayInIndia } from "@/lib/today";

const Body = z.object({ fields: GrievanceFieldsSchema });

export async function POST(request: Request) {
  const limit = rateLimit(request, "letter", 15, 10 * 60_000);
  if (!limit.ok) return tooManyRequests(limit.retryAfterSeconds);

  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Invalid form data." }, { status: 400 });

  const today = todayInIndia();
  if (config.llm === "demo") {
    return Response.json({ letter: templateLetter(parsed.data.fields, today), demo: true });
  }
  try {
    return Response.json({ letter: await writeLetter(parsed.data.fields, today), demo: false });
  } catch (error) {
    // Fall back to the template so the user always gets a usable letter.
    console.error("letter failed:", error instanceof Error ? error.message : error);
    return Response.json({ letter: templateLetter(parsed.data.fields, today), demo: true });
  }
}
