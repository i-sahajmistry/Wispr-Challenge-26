// Text helpers for matching what the shop owner said against product and customer names.
// Speech-to-text may return Hindi words in Devanagari ("चीनी") or in Roman letters with any
// spelling ("cheeni", "chini"), so everything is compared in a rough Roman form.

const VOWELS: Record<string, string> = {
  अ: "a", आ: "aa", इ: "i", ई: "ee", उ: "u", ऊ: "oo", ए: "e", ऐ: "ai", ओ: "o", औ: "au", ऋ: "ri",
};
const SIGNS: Record<string, string> = {
  "ा": "aa", "ि": "i", "ी": "ee", "ु": "u", "ू": "oo", "े": "e", "ै": "ai", "ो": "o", "ौ": "au", "ृ": "ri", "ॉ": "o",
};
const CONSONANTS: Record<string, string> = {
  क: "k", ख: "kh", ग: "g", घ: "gh", ङ: "n", च: "ch", छ: "chh", ज: "j", झ: "jh", ञ: "n",
  ट: "t", ठ: "th", ड: "d", ढ: "dh", ण: "n", त: "t", थ: "th", द: "d", ध: "dh", न: "n",
  प: "p", फ: "ph", ब: "b", भ: "bh", म: "m", य: "y", र: "r", ल: "l", व: "v",
  श: "sh", ष: "sh", स: "s", ह: "h",
};
const NUKTA: Record<string, string> = { क: "q", ख: "kh", ग: "g", ज: "z", ड: "r", ढ: "rh", फ: "f" };

/** Rough Devanagari → Roman transliteration (good enough for fuzzy matching, not for display). */
export function transliterate(input: string): string {
  let out = "";
  const chars = Array.from(input);
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i];
    if (c in CONSONANTS) {
      let roman = CONSONANTS[c];
      let j = i + 1;
      if (chars[j] === "़") {
        roman = NUKTA[c] ?? roman;
        j++;
      }
      const next = chars[j];
      out += roman;
      if (next === "्") j++; // virama: no vowel
      else if (next && next in SIGNS) {
        out += SIGNS[next];
        j++;
      } else if (next && /[ऀ-ॿ]/.test(next) && next !== "ं" && next !== "ँ") out += "a"; // inherent vowel mid-word
      else if (next === "ं" || next === "ँ") out += "a";
      i = j - 1;
    } else if (c in VOWELS) out += VOWELS[c];
    else if (c === "ं" || c === "ँ") out += "n";
    else if (c === "ः") out += "h";
    else if (c >= "०" && c <= "९") out += String(c.charCodeAt(0) - 0x0966);
    else if (c === "।") out += ".";
    else out += c;
  }
  return out;
}

/** Lowercase Roman text with only letters, digits and single spaces. */
export function normalize(text: string): string {
  return transliterate(text)
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Consonant skeleton, so "cheeni" ≈ "chini" and "sarson" ≈ "sarason". */
export function skeleton(normalized: string): string {
  return normalized
    .replace(/ph/g, "f")
    .replace(/w/g, "v")
    .replace(/z/g, "j")
    .replace(/q/g, "k")
    .replace(/[aeiouy\s]/g, "")
    .replace(/(.)\1+/g, "$1");
}

export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

const similarity = (a: string, b: string) => 1 - levenshtein(a, b) / Math.max(a.length, b.length, 1);

/** Does `phrase` appear in `text` as whole words? (both normalized) */
export function hasPhrase(text: string, phrase: string): boolean {
  return phrase.length > 0 && ` ${text} `.includes(` ${phrase} `);
}

/**
 * How well a spoken name matches one stored name or alias, from 0 to 1.
 * Both arguments must already be normalized.
 */
export function matchScore(query: string, candidate: string): number {
  if (!query || !candidate) return 0;
  if (query === candidate) return 1;
  if (hasPhrase(candidate, query)) return 0.93; // "maggi" in "maggi masala noodles 70g"
  if (hasPhrase(query, candidate) && candidate.length >= 3) return 0.9; // "maggi noodles" contains alias "maggi"
  const qs = skeleton(query);
  const cs = skeleton(candidate);
  if (qs.length >= 2 && qs === cs) return 0.88;
  // Spelling slips: compare with the whole name and with each word of it.
  let best = similarity(query, candidate);
  if (!query.includes(" ")) for (const word of candidate.split(" ")) best = Math.max(best, similarity(query, word));
  if (qs.length >= 3) best = Math.max(best, similarity(qs, cs) * 0.95);
  return best * 0.9;
}
