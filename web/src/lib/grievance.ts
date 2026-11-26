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

export function missingRequired(fields: GrievanceFields): FieldKey[] {
  return FIELD_META.filter((f) => f.required && (fields[f.key] === null || fields[f.key] === "")).map(
    (f) => f.key,
  );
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

export const SAMPLE_UTTERANCE =
  "Mera naam Ramesh Kumar hai. Maine 15 October ko Lucknow passport office mein apply kiya tha, file number LK1075123456789 hai. Ab 40 din ho gaye, police verification abhi tak pending hai. Please jaldi verification karwa dijiye.";

/** Limits shared by the client and the server. */
export const MAX_RECORDING_SECONDS = 30;
export const MAX_AUDIO_BYTES = 5 * 1024 * 1024;
export const MAX_TRANSCRIPT_CHARS = 2000;
