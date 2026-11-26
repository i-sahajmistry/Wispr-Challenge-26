import { z } from "zod";
import { extractFields, isAnthropicError } from "@/lib/claude";
import { config } from "@/lib/config";
import { demoExtract } from "@/lib/demo";
import {
  FIELD_KEYS,
  FIELD_QUESTIONS,
  GrievanceFieldsSchema,
  MAX_TRANSCRIPT_CHARS,
  mergeFields,
  missingRequired,
} from "@/lib/grievance";
import { rateLimit, tooManyRequests } from "@/lib/rateLimit";
import { todayInIndia } from "@/lib/today";

const Body = z.object({
  transcript: z.string().trim().min(1).max(MAX_TRANSCRIPT_CHARS),
  fields: GrievanceFieldsSchema,
  // The field the app just asked about, so a short answer like "Lucknow" lands in the right place.
  askedField: z.enum(FIELD_KEYS).nullable().optional(),
});

export async function POST(request: Request) {
  const limit = rateLimit(request, "extract", 40, 10 * 60_000);
  if (!limit.ok) return tooManyRequests(limit.retryAfterSeconds);

  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return Response.json({ error: "Please say or type what happened (up to 2000 characters)." }, { status: 400 });
  }
  const { transcript, fields } = parsed.data;
  const askedField = parsed.data.askedField ?? null;
  const today = todayInIndia();

  try {
    const extraction = config.useClaude
      ? await extractFields(transcript, fields, today, askedField)
      : demoExtract(transcript, fields, today, askedField);
    const merged = mergeFields(fields, extraction.fields);
    const nextField = missingRequired(merged)[0] ?? null;
    // Use the model's phrasing when it gave one; otherwise a standard question for the next missing field.
    const fallback = nextField ? FIELD_QUESTIONS[nextField] : null;
    return Response.json({
      fields: merged,
      nextField,
      nextQuestionEnglish: nextField ? (extraction.nextQuestionEnglish ?? fallback!.en) : null,
      nextQuestionHindi: nextField ? (extraction.nextQuestionHindi ?? fallback!.hi) : null,
      demo: !config.useClaude,
    });
  } catch (error) {
    console.error("extract failed:", error instanceof Error ? error.message : error);
    const status = isAnthropicError(error) && error.status === 429 ? 429 : 502;
    return Response.json({ error: "Could not fill the form right now. Please try again." }, { status });
  }
}
