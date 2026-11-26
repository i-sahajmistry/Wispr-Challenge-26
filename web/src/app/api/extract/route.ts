import { z } from "zod";
import { extractFields, isAnthropicError } from "@/lib/claude";
import { config } from "@/lib/config";
import { demoExtract } from "@/lib/demo";
import { GrievanceFieldsSchema, MAX_TRANSCRIPT_CHARS, mergeFields } from "@/lib/grievance";
import { rateLimit, tooManyRequests } from "@/lib/rateLimit";
import { todayInIndia } from "@/lib/today";

const Body = z.object({
  transcript: z.string().trim().min(1).max(MAX_TRANSCRIPT_CHARS),
  fields: GrievanceFieldsSchema,
});

export async function POST(request: Request) {
  const limit = rateLimit(request, "extract", 40, 10 * 60_000);
  if (!limit.ok) return tooManyRequests(limit.retryAfterSeconds);

  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return Response.json({ error: "Please say or type what happened (up to 2000 characters)." }, { status: 400 });
  }
  const { transcript, fields } = parsed.data;
  const today = todayInIndia();

  try {
    const extraction = config.useClaude
      ? await extractFields(transcript, fields, today)
      : demoExtract(transcript, fields, today);
    return Response.json({
      fields: mergeFields(fields, extraction.fields),
      nextQuestionEnglish: extraction.nextQuestionEnglish,
      nextQuestionHindi: extraction.nextQuestionHindi,
      demo: !config.useClaude,
    });
  } catch (error) {
    console.error("extract failed:", error instanceof Error ? error.message : error);
    const status = isAnthropicError(error) && error.status === 429 ? 429 : 502;
    return Response.json({ error: "Could not fill the form right now. Please try again." }, { status });
  }
}
