import { config } from "@/lib/config";
import { MAX_AUDIO_BYTES } from "@/lib/grievance";
import { rateLimit, tooManyRequests } from "@/lib/rateLimit";
import { SarvamError, transcribeWithSarvam } from "@/lib/sarvam";

// Audio is forwarded to Sarvam for transcription and never stored.
export async function POST(request: Request) {
  if (!config.useSarvam) {
    return Response.json(
      { error: "Server speech-to-text is not configured. Use the browser's recognition instead." },
      { status: 503 },
    );
  }
  const limit = rateLimit(request, "transcribe", 20, 10 * 60_000);
  if (!limit.ok) return tooManyRequests(limit.retryAfterSeconds);

  const form = await request.formData().catch(() => null);
  const audio = form?.get("audio");
  if (!(audio instanceof Blob) || audio.size === 0) {
    return Response.json({ error: "No audio received." }, { status: 400 });
  }
  if (audio.size > MAX_AUDIO_BYTES) {
    return Response.json({ error: "Recording is too long. Please keep it under 30 seconds." }, { status: 413 });
  }

  try {
    const name = audio instanceof File && audio.name ? audio.name : "speech.webm";
    const result = await transcribeWithSarvam(audio, name);
    return Response.json(result);
  } catch (error) {
    const status = error instanceof SarvamError && error.status === 429 ? 429 : 502;
    console.error("transcribe failed:", error instanceof Error ? error.message : error);
    return Response.json({ error: "Could not transcribe the audio. Please try again." }, { status });
  }
}
