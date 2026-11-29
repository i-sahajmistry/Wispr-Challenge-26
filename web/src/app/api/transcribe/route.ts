import { MAX_AUDIO_BYTES } from "@/lib/limits";
import { getI18n } from "@/lib/i18n/server";
import { KEY_REJECTED_MESSAGE } from "@/lib/llm";
import { providersFor } from "@/lib/providers";
import { rateLimit, tooManyRequests } from "@/lib/rateLimit";
import { SarvamError, transcribeWithSarvam } from "@/lib/sarvam";
import { transcribeWithWhisper } from "@/lib/whisper";

// Audio is forwarded for transcription and never stored.
export async function POST(request: Request) {
  const { t } = await getI18n();
  const providers = providersFor(request);
  if (providers.stt === "browser") {
    return Response.json(
      { error: t("Server speech-to-text is not configured. Use the browser's recognition instead.") },
      { status: 503 },
    );
  }
  const limit = rateLimit(request, "transcribe", 20, 10 * 60_000);
  if (!limit.ok) return tooManyRequests(limit.retryAfterSeconds);

  const form = await request.formData().catch(() => null);
  const audio = form?.get("audio");
  if (!(audio instanceof Blob) || audio.size === 0) {
    return Response.json({ error: t("No audio received.") }, { status: 400 });
  }
  if (audio.size > MAX_AUDIO_BYTES) {
    return Response.json({ error: t("Recording is too long. Please keep it under 30 seconds.") }, { status: 413 });
  }
  // A clip this small is only a container header (the mic was stopped almost at once): no speech to read.
  if (audio.size < 1500) return Response.json({ transcript: "", languageCode: null });
  // The visitor's language: "hi-IN" or "en-IN". Hindi mode still handles Hinglish (codemix).
  const lang = String(form?.get("lang") ?? "");
  const whisperLang = lang.startsWith("en") ? "en" : lang.startsWith("hi") ? "hi" : "auto";
  const sarvamLang = whisperLang === "auto" ? "unknown" : `${whisperLang}-IN`;

  try {
    const name = audio instanceof File && audio.name ? audio.name : "speech.webm";
    if (providers.stt === "sarvam") {
      const heard = await transcribeWithSarvam(audio, name, providers.sarvamKey, sarvamLang);
      // For now the app speaks Hindi and English (Hinglish too). Other languages get a clear message, not a wrong answer.
      if (heard.transcript && heard.languageCode && !/^(hi|en)/.test(heard.languageCode)) {
        return Response.json({ error: t("Please speak in Hindi or English. Other languages are coming soon.") }, { status: 422 });
      }
      return Response.json(heard);
    }
    const transcript = await transcribeWithWhisper(audio, name, whisperLang);
    return Response.json({ transcript, languageCode: whisperLang });
  } catch (error) {
    console.error("transcribe failed:", error instanceof Error ? error.message : error);
    if (error instanceof SarvamError && (error.status === 401 || error.status === 403)) {
      return Response.json({ error: KEY_REJECTED_MESSAGE }, { status: 401 });
    }
    const status = error instanceof SarvamError && error.status === 429 ? 429 : 502;
    return Response.json({ error: t("Could not transcribe the audio. Please try again.") }, { status });
  }
}
