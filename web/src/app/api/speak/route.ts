import { z } from "zod";
import { KEY_REJECTED_MESSAGE } from "@/lib/llm";
import { providersFor } from "@/lib/providers";
import { rateLimit, tooManyRequests } from "@/lib/rateLimit";
import { speechText } from "@/lib/speech/hinglish";

// Reads a reply aloud with Sarvam's Bulbul voices. Returns MP3 audio; nothing is stored.
// Without a Sarvam key (server's or the visitor's) the browser falls back to its own voices.

const TTS_URL = "https://api.sarvam.ai/text-to-speech";

// Hindi-English code-mixed personas suit Hinglish replies; they also read plain English well.
const SPEAKERS = { female: "ishita_enhi_customer", male: "shubh_enhi_companion" } as const;

const Body = z.object({
  text: z.string().trim().min(1).max(1500),
  lang: z.enum(["hi-IN", "en-IN"]),
  voice: z.enum(["female", "male"]).default("female"),
  pace: z.number().min(0.6).max(1.6).default(1),
});

export async function POST(request: Request) {
  const providers = providersFor(request);
  if (!providers.sarvamKey) return Response.json({ error: "Natural voice needs a Sarvam key." }, { status: 503 });
  const limit = rateLimit(request, "speak", 80, 10 * 60_000);
  if (!limit.ok) return tooManyRequests(limit.retryAfterSeconds);

  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Nothing to read aloud." }, { status: 400 });
  const { text, lang, voice, pace } = parsed.data;
  const speech = speechText(text, lang);

  const res = await fetch(TTS_URL, {
    method: "POST",
    headers: { "api-subscription-key": providers.sarvamKey, "Content-Type": "application/json" },
    body: JSON.stringify({
      text: speech.text,
      language_code: speech.languageCode,
      model: "bulbul:v4-flash",
      speaker: SPEAKERS[voice],
      pace,
      output_audio_codec: "mp3",
      enable_preprocessing: true,
    }),
    signal: AbortSignal.timeout(20_000),
  }).catch((error: unknown) => {
    console.error("speech failed:", error instanceof Error ? error.message : error);
    return null;
  });
  if (!res) return Response.json({ error: "Could not make the voice. Please try again." }, { status: 502 });
  if (res.status === 401 || res.status === 403) return Response.json({ error: KEY_REJECTED_MESSAGE }, { status: 401 });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
    console.error("speech failed:", res.status, body?.error?.message ?? "");
    return Response.json({ error: "Could not make the voice. Please try again." }, { status: res.status === 429 ? 429 : 502 });
  }
  const data = (await res.json()) as { audios?: string[] };
  const audio = Buffer.from((data.audios ?? []).join(""), "base64");
  if (!audio.length) return Response.json({ error: "Could not make the voice. Please try again." }, { status: 502 });
  return new Response(audio, { headers: { "Content-Type": "audio/mpeg", "Cache-Control": "no-store" } });
}
