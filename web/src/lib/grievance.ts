// Shared by server and client: the passport grievance form.
import { z } from "zod";

export const ISSUE_TYPES = [
  "police_verification_pending",
  "application_delayed",
  "passport_not_dispatched",
  "appointment_problem",
  "other",
] as const;

export const ISSUE_LABELS: Record<(typeof ISSUE_TYPES)[number], string> = {
  police_verification_pending: "Police verification pending",
  application_delayed: "Application delayed",
  passport_not_dispatched: "Passport not dispatched",
  appointment_problem: "Appointment problem",
  other: "Other",
};

export const GrievanceFieldsSchema = z.object({
  applicantName: z.string().nullable(),
  applicationNumber: z.string().nullable(),
  passportOffice: z.string().nullable(),
  dateApplied: z.string().nullable(),
  issueType: z.enum(ISSUE_TYPES).nullable(),
  daysPending: z.number().int().nullable(),
  description: z.string().nullable(),
  requestedOutcome: z.string().nullable(),
});

export type GrievanceFields = z.infer<typeof GrievanceFieldsSchema>;
export type FieldKey = keyof GrievanceFields;

export const FIELD_KEYS = [
  "applicantName",
  "applicationNumber",
  "passportOffice",
  "dateApplied",
  "issueType",
  "daysPending",
  "description",
  "requestedOutcome",
] as const satisfies readonly FieldKey[];

export const EMPTY_FIELDS: GrievanceFields = {
  applicantName: null,
  applicationNumber: null,
  passportOffice: null,
  dateApplied: null,
  issueType: null,
  daysPending: null,
  description: null,
  requestedOutcome: null,
};

export const FIELD_META: { key: FieldKey; label: string; hint: string; required: boolean }[] = [
  { key: "applicantName", label: "Applicant name", hint: "As written on the application", required: true },
  { key: "applicationNumber", label: "Application / file number", hint: "e.g. DL1075123456789", required: true },
  { key: "passportOffice", label: "Passport office", hint: "Regional Passport Office or PSK city", required: true },
  { key: "dateApplied", label: "Date applied", hint: "YYYY-MM-DD", required: true },
  { key: "issueType", label: "Issue", hint: "What went wrong", required: true },
  { key: "daysPending", label: "Days pending", hint: "Number of days", required: false },
  { key: "description", label: "What happened", hint: "Short description in English", required: true },
  { key: "requestedOutcome", label: "What you want done", hint: "e.g. complete police verification", required: true },
];

/** Plain follow-up questions per field, used when no LLM is available to phrase one. */
export const FIELD_QUESTIONS: Record<FieldKey, { en: string; hi: string }> = {
  applicantName: { en: "What is your full name as on the application?", hi: "आवेदन में लिखा आपका पूरा नाम क्या है?" },
  applicationNumber: { en: "What is your passport application or file number?", hi: "आपका पासपोर्ट आवेदन या फ़ाइल नंबर क्या है?" },
  passportOffice: { en: "Which passport office or Passport Seva Kendra did you apply at?", hi: "आपने किस पासपोर्ट ऑफ़िस या पासपोर्ट सेवा केंद्र में आवेदन किया था?" },
  dateApplied: { en: "On which date did you apply?", hi: "आपने किस तारीख़ को आवेदन किया था?" },
  issueType: { en: "What is the problem with your application?", hi: "आपके आवेदन में क्या समस्या है?" },
  daysPending: { en: "How many days has it been pending?", hi: "कितने दिनों से यह रुका हुआ है?" },
  description: { en: "Please tell us briefly what happened.", hi: "कृपया थोड़े में बताइए कि क्या हुआ।" },
  requestedOutcome: { en: "What would you like the passport office to do?", hi: "आप पासपोर्ट ऑफ़िस से क्या करवाना चाहते हैं?" },
};

export function missingRequired(fields: GrievanceFields): FieldKey[] {
  return FIELD_META.filter((f) => f.required && (fields[f.key] === null || fields[f.key] === "")).map(
    (f) => f.key,
  );
}

/**
 * Cleans values that small models and speech recognition often get wrong:
 * stray punctuation in file numbers, impossible dates, and day counts that
 * contradict the application date.
 */
export function sanitizeFields(fields: GrievanceFields, today: string): GrievanceFields {
  const f = { ...fields };
  if (f.applicationNumber) f.applicationNumber = f.applicationNumber.toUpperCase().replace(/[^A-Z0-9]/g, "") || null;
  if (f.dateApplied && (!/^\d{4}-\d{2}-\d{2}$/.test(f.dateApplied) || f.dateApplied > today)) f.dateApplied = null;
  if (f.daysPending !== null && f.daysPending < 0) f.daysPending = null;
  if (f.dateApplied && f.daysPending !== null) {
    const daysSince = Math.round((Date.parse(today) - Date.parse(f.dateApplied)) / 86_400_000);
    if (f.daysPending > daysSince) f.daysPending = daysSince;
  }
  return f;
}

/** New non-empty values win; anything the new extraction left empty keeps its old value. */
export function mergeFields(current: GrievanceFields, update: Partial<GrievanceFields>): GrievanceFields {
  const merged = { ...current };
  for (const key of Object.keys(EMPTY_FIELDS) as FieldKey[]) {
    const value = update[key];
    if (value !== null && value !== undefined && value !== "") {
      (merged as Record<FieldKey, unknown>)[key] = value;
    }
  }
  return merged;
}

export type VoiceCommand = "repeat" | "done";

/**
 * Recognises short spoken commands, e.g. "repeat" / "dobara bolo" or "done" / "ho gaya" /
 * "letter likho". Long sentences are treated as answers, not commands.
 */
export function detectCommand(text: string): VoiceCommand | null {
  const t = text.toLowerCase().replace(/[.,!?।]/g, " ").trim();
  if (!t || t.split(/\s+/).length > 6) return null;
  if (/\b(repeat|again|dobara|phir se|fir se)\b|दोबारा|फिर से|फिर से बोलो/.test(t)) return "repeat";
  if (/\b(done|finish|ho gaya|ho gya|bas|letter likho|letter banao|write (the )?letter)\b|हो गया|बस|लेटर लिखो|पत्र लिखो/.test(t))
    return "done";
  return null;
}

export const SAMPLE_UTTERANCE =
  "Mera naam Ramesh Kumar hai. Maine 15 October ko Lucknow passport office mein apply kiya tha, file number LK1075123456789 hai. Ab 40 din ho gaye, police verification abhi tak pending hai. Please jaldi verification karwa dijiye.";

/** Limits shared by the client and the server. */
export const MAX_RECORDING_SECONDS = 30;
export const MAX_AUDIO_BYTES = 5 * 1024 * 1024;
export const MAX_TRANSCRIPT_CHARS = 2000;
