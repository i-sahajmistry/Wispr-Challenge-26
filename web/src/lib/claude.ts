import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { config } from "@/lib/config";
import { GrievanceFieldsSchema, type FieldKey, type GrievanceFields } from "@/lib/grievance";

let client: Anthropic | null = null;
function getClient(): Anthropic {
  client ??= new Anthropic(); // reads ANTHROPIC_API_KEY from the environment
  return client;
}

const ExtractionSchema = z.object({
  fields: GrievanceFieldsSchema,
  nextQuestionEnglish: z.string().nullable(),
  nextQuestionHindi: z.string().nullable(),
});
export type Extraction = z.infer<typeof ExtractionSchema>;

const EXTRACT_SYSTEM = `You fill in an Indian passport grievance form from what a citizen says out loud.
The speech may be Hindi, English or Hinglish (mixed), transcribed by speech recognition, so expect
spelling mistakes, Devanagari and Latin script mixed together, and filler words.

Rules:
- Fill a field only with information the citizen actually said in this message. Never guess or invent
  names, numbers, offices or dates. Leave a field null if it was not said.
- Fields already filled are given to you. Return null for a field unless this message gives a new or
  corrected value for it (e.g. "date galat hai, 12 March karo" corrects dateApplied).
- applicantName: the citizen's own name, in Latin script with normal capitalisation.
- applicationNumber: the passport application / file number, uppercase, no spaces.
- passportOffice: the Regional Passport Office or Passport Seva Kendra city, in English (e.g. "Lucknow").
- dateApplied: ISO date YYYY-MM-DD. Use today's date (given below) to resolve relative dates such as
  "40 din pehle". If the year is not said, assume the most recent past date.
- daysPending: whole days since applying or since the problem started, if said or derivable.
- issueType: police_verification_pending, application_delayed, passport_not_dispatched,
  appointment_problem, or other.
- description: 1–2 plain English sentences describing the problem in the first person.
- requestedOutcome: what the citizen wants done, in English, first person.
- nextQuestionEnglish / nextQuestionHindi: one short, polite question asking for the most important
  required field that is still missing after this message (required: applicantName, applicationNumber,
  passportOffice, dateApplied, issueType, description, requestedOutcome). The Hindi version is simple
  spoken Hindi in Devanagari. Null if nothing required is missing.
- Never ask for Aadhaar numbers, OTPs, passwords or bank details.`;

export async function extractFields(
  transcript: string,
  current: GrievanceFields,
  today: string,
  askedField: FieldKey | null = null,
): Promise<Extraction> {
  const hint = askedField
    ? `\n\nThe app just asked the citizen for "${askedField}", so a short reply is most likely the answer to that field.`
    : "";
  const response = await getClient().beta.messages.parse({
    model: config.anthropicModel,
    max_tokens: 8000,
    output_config: { effort: "low", format: betaZodOutputFormat(ExtractionSchema) },
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system: EXTRACT_SYSTEM,
    messages: [
      {
        role: "user",
        content: `Today's date: ${today}\n\nFields already filled:\n${JSON.stringify(current, null, 2)}\n\nWhat the citizen just said:\n"""${transcript}"""${hint}`,
      },
    ],
  });
  if (response.stop_reason === "refusal" || !response.parsed_output) {
    throw new Error("The form could not be filled from this message.");
  }
  return response.parsed_output;
}

const LETTER_SYSTEM = `You write formal grievance letters to Indian passport authorities on behalf of a citizen.
Write in clear, polite, formal Indian English. Use only the facts provided. Never invent names, numbers,
dates or offices; where something required is missing, write a placeholder in square brackets such as
[Your phone number]. Do not include Aadhaar numbers, OTPs or passwords.
Format: "To," the Regional Passport Officer of the given office; a "Subject:" line that names the issue and
the application number; "Respected Sir/Madam,"; two or three short paragraphs (the facts with dates, the
impact on the citizen, the specific request); "Yours faithfully,"; the name; "Phone: [Your phone number]";
"Date: <today>". Return only the letter text, with no commentary.`;

export async function writeLetter(fields: GrievanceFields, today: string): Promise<string> {
  const response = await getClient().beta.messages.create({
    model: config.anthropicModel,
    max_tokens: 8000,
    output_config: { effort: "low" },
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system: LETTER_SYSTEM,
    messages: [
      {
        role: "user",
        content: `Today's date: ${today}\n\nGrievance details:\n${JSON.stringify(fields, null, 2)}`,
      },
    ],
  });
  if (response.stop_reason === "refusal") {
    throw new Error("The letter could not be written.");
  }
  const text = response.content
    .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
    .map((b) => b.text)
    .join("")
    .trim();
  if (!text) throw new Error("The letter came back empty.");
  return text;
}

export function isAnthropicError(error: unknown): error is InstanceType<typeof Anthropic.APIError> {
  return error instanceof Anthropic.APIError;
}
