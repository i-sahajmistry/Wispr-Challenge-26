// Shared by the browser and the server: a visitor can paste their own Sarvam API key,
// which the browser sends with each request in this header. The server uses it for that
// request only and never stores or logs it.
export const SARVAM_KEY_HEADER = "x-sarvam-key";

export function looksLikeSarvamKey(key: string): boolean {
  return /^[A-Za-z0-9_-]{10,200}$/.test(key);
}
