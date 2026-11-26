import "server-only";
import { config } from "@/lib/config";

/**
 * Transcribes with a local whisper.cpp server (`whisper-server --convert`), used for
 * testing on a laptop without any API key. `language` is "hi", "en" or "auto".
 */
export async function transcribeWithWhisper(audio: Blob, filename: string, language: string): Promise<string> {
  const form = new FormData();
  form.append("file", audio, filename);
  form.append("response_format", "json");
  form.append("language", language);
  const res = await fetch(`${config.whisperUrl}/inference`, {
    method: "POST",
    body: form,
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new Error(`Whisper request failed (${res.status})`);
  const data = (await res.json()) as { text?: string; error?: string };
  if (data.error) throw new Error(`Whisper error: ${data.error}`);
  return (data.text ?? "").trim();
}
