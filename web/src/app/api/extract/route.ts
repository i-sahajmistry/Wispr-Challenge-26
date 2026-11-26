import { z } from "zod";
import { config } from "@/lib/config";
import { applyRelativeDate, demoExtract, fillAskedField } from "@/lib/demo";
import { extractFields, isLlmRateLimited } from "@/lib/llm";
import {
  FIELD_KEYS,
  FIELD_QUESTIONS,
  GrievanceFieldsSchema,
  MAX_TRANSCRIPT_CHARS,
  mergeFields,
  missingRequired,
  sanitizeFields,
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
    const extraction = config.llm !== "demo"
      ? await extractFields(transcript, fields, today, askedField)
      : demoExtract(transcript, fields, today, askedField);
    const extracted = applyRelativeDate(fillAskedField(extraction.fields, askedField, transcript), transcript, today);
    const merged = sanitizeFields(mergeFields(fields, extracted), today);
    const nextField = missingRequired(merged)[0] ?? null;
    // Always ask our own reviewed question for the next missing field: the model may ask about a
    // different field, and small models write awkward Hindi.
    const question = nextField ? FIELD_QUESTIONS[nextField] : null;
    return Response.json({
      fields: merged,
      nextField,
      nextQuestionEnglish: question?.en ?? null,
      nextQuestionHindi: question?.hi ?? null,
      demo: config.llm === "demo",
    });
  } catch (error) {
    console.error("extract failed:", error instanceof Error ? error.message : error);
    const status = isLlmRateLimited(error) ? 429 : 502;
    return Response.json({ error: "Could not fill the form right now. Please try again." }, { status });
  }
}
