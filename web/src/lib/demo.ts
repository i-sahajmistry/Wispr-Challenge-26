import "server-only";
import {
  FIELD_QUESTIONS,
  ISSUE_LABELS,
  mergeFields,
  missingRequired,
  type FieldKey,
  type GrievanceFields,
} from "@/lib/grievance";
import type { Extraction } from "@/lib/prompts";

/**
 * Demo-mode extraction used when no Claude key is set. It recognises the sample
 * utterance (and similar phrasing) with simple patterns so the full journey can be
 * shown without any paid API. It is not meant to understand arbitrary speech.
 */
export function demoExtract(
  transcript: string,
  current: GrievanceFields,
  today: string,
  askedField: FieldKey | null = null,
): Extraction {
  const t = transcript.toLowerCase();
  const name = transcript.match(/(?:mera naam|my name is|मेरा नाम)\s+([A-Za-zऀ-ॿ]+(?:\s+[A-Za-zऀ-ॿ]+)?)/i)?.[1];
  const fileNo = transcript.match(/\b([A-Z]{2}\d{9,13})\b/i)?.[1];
  const office = transcript.match(/\b(delhi|mumbai|lucknow|bengaluru|bangalore|chennai|kolkata|hyderabad|pune|jaipur|patna|bhopal|ahmedabad|chandigarh)\b/i)?.[1];
  const days = t.match(/(\d{1,3})\s*(?:din|days|दिन)/)?.[1];
  const police = /police|verification|पुलिस|वेरिफिकेशन/.test(t);

  let dateApplied: string | null = null;
  const dateMatch = t.match(/(\d{1,2})\s*(january|february|march|april|may|june|july|august|september|october|november|december)/);
  if (dateMatch) {
    const year = new Date(today).getFullYear();
    const d = new Date(`${dateMatch[2]} ${dateMatch[1]}, ${year} UTC`);
    if (d > new Date(today)) d.setUTCFullYear(year - 1);
    if (!Number.isNaN(d.getTime())) dateApplied = d.toISOString().slice(0, 10);
  }

  const issueType: GrievanceFields["issueType"] = police
    ? "police_verification_pending"
    : /delay|late|pending/.test(t)
      ? "application_delayed"
      : null;

  const fields: GrievanceFields = {
    applicantName: name ? titleCase(name) : null,
    applicationNumber: fileNo ? fileNo.toUpperCase() : null,
    passportOffice: office ? titleCase(office) : null,
    dateApplied,
    issueType,
    daysPending: days ? Number(days) : null,
    description: issueType
      ? `I applied for a passport${office ? ` at the ${titleCase(office)} passport office` : ""}${days ? ` ${days} days ago` : ""}, and the ${issueType === "police_verification_pending" ? "police verification is still pending" : "application is still pending"}.`
      : null,
    requestedOutcome:
      issueType === "police_verification_pending"
        ? "Please complete my police verification at the earliest."
        : issueType
          ? "Please process my application at the earliest."
          : null,
  };

  // A short reply to a question ("Lucknow", "Sunita Devi") is taken as the answer to that question.
  Object.assign(fields, fillAskedField(fields, askedField, transcript, true));
  Object.assign(fields, applyRelativeDate(fields, transcript, today));

  // Ask about the first required field still missing after merging with what was already filled.
  const nextMissing = missingRequired(mergeFields(current, fields))[0];
  const question = nextMissing ? FIELD_QUESTIONS[nextMissing] : null;
  return {
    fields,
    nextQuestionEnglish: question?.en ?? null,
    nextQuestionHindi: question?.hi ?? null,
  };
}

/**
 * "40 din pehle" / "40 days ago" / "40 दिन पहले": work out the date in code, because small
 * models get the arithmetic wrong (e.g. 61 days and the wrong date for "40 din pehle").
 */
export function applyRelativeDate(fields: GrievanceFields, transcript: string, today: string): GrievanceFields {
  const t = transcript.toLowerCase().replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966));
  const days = t.match(/(\d{1,4})\s*(?:din|days?|दिन)\s*(?:pehle|pahle|ago|back|पहले|पूर्व)/)?.[1];
  if (!days) return fields;
  const n = Number(days);
  const date = new Date(Date.parse(today) - n * 86_400_000).toISOString().slice(0, 10);
  return { ...fields, dateApplied: date, daysPending: n };
}

/**
 * If the field the app asked about is still empty, treat a short reply as its answer
 * (e.g. "Lucknow" after "Which passport office?"). Used in demo mode and as a safety net
 * when a small LLM misses an obvious answer. `allFields` also allows free-text fields.
 */
export function fillAskedField(
  fields: GrievanceFields,
  askedField: FieldKey | null,
  transcript: string,
  allFields = false,
): GrievanceFields {
  const f = { ...fields };
  if (!askedField || f[askedField] !== null) return f;
  const answer = cleanAnswer(transcript);
  if (!answer || (!allFields && answer.split(/\s+/).length > 8)) return f;
  if (askedField === "applicantName" || askedField === "passportOffice") {
    // Only take Latin-script names here; Devanagari needs the model to transliterate.
    if (/^[A-Za-z .'-]+$/.test(answer)) f[askedField] = titleCase(answer);
  } else if (askedField === "applicationNumber") {
    const compact = answer.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
    if (/^[A-Z]{2}\d{6,}$/.test(compact)) f.applicationNumber = compact;
  } else if (askedField === "daysPending" && /\d+/.test(answer)) {
    f.daysPending = Number(answer.match(/\d+/)![0]);
  } else if (allFields && (askedField === "description" || askedField === "requestedOutcome")) {
    f[askedField] = answer;
  } else if (allFields && askedField === "issueType") {
    f.issueType = "other";
  }
  return f;
}

/** Strips common lead-ins and fillers from a short spoken answer. */
function cleanAnswer(text: string): string {
  return text
    .replace(/^(mera naam|my name is|naam|file number|number|office|मेरा नाम)\s+/i, "")
    .replace(/\s+(hai|he|h|है)\.?$/i, "")
    .replace(/[.।]+$/, "")
    .trim();
}

function titleCase(s: string): string {
  return s.replace(/\w\S*/g, (w) => w[0].toUpperCase() + w.slice(1).toLowerCase());
}

/** Deterministic letter used in demo mode and as a fallback if Claude fails. */
export function templateLetter(f: GrievanceFields, today: string): string {
  const v = (x: string | number | null, placeholder: string) => (x === null || x === "" ? `[${placeholder}]` : String(x));
  const issue = f.issueType ? ISSUE_LABELS[f.issueType] : "[Issue]";
  return `To,
The Regional Passport Officer,
Regional Passport Office, ${v(f.passportOffice, "Passport office")}

Subject: ${issue} – Application No. ${v(f.applicationNumber, "Application number")}

Respected Sir/Madam,

I, ${v(f.applicantName, "Your name")}, applied for a passport on ${v(f.dateApplied, "Date applied")} (Application No. ${v(f.applicationNumber, "Application number")}).${f.daysPending && !f.description ? ` It has now been ${f.daysPending} days.` : ""} ${v(f.description, "Describe the problem")}

${v(f.requestedOutcome, "What you want done")} I would be grateful for your kind help in resolving this matter at the earliest.

Yours faithfully,
${v(f.applicantName, "Your name")}
Phone: [Your phone number]
Date: ${today}`;
}
