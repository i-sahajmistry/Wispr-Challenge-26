import "server-only";

const SARVAM_STT_URL = "https://api.sarvam.ai/speech-to-text";

export class SarvamError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

/**
 * Transcribes a short clip (under ~30 seconds) with Sarvam's Saaras model.
 * "codemix" mode keeps English words in English and writes Hindi in Devanagari,
 * which suits Hinglish speech. `languageCode` is "hi-IN", "en-IN" or "unknown" (auto-detect).
 */
export async function transcribeWithSarvam(
  audio: Blob,
  filename: string,
  key: string,
  languageCode: string,
): Promise<{ transcript: string; languageCode: string | null }> {
  // Browsers label recordings "audio/webm;codecs=opus" (Chrome) or "audio/mp4;codecs=..." (Safari);
  // Sarvam accepts only the bare type, so drop the parameters.
  const baseType = audio.type.split(";")[0].trim() || "audio/webm";
  const form = new FormData();
  form.append("file", new Blob([audio], { type: baseType }), filename);
  form.append("model", "saaras:v4");
  form.append("mode", "codemix");
  form.append("language_code", languageCode);

  const res = await fetch(SARVAM_STT_URL, {
    method: "POST",
    headers: { "api-subscription-key": key },
    body: form,
    signal: AbortSignal.timeout(30_000),
  });

  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
    throw new SarvamError(body?.error?.message || `Sarvam request failed (${res.status})`, res.status);
  }
  const data = (await res.json()) as { transcript?: string; language_code?: string | null };
  return { transcript: (data.transcript ?? "").trim(), languageCode: data.language_code ?? null };
}
