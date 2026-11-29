// Text helpers for matching what the shop owner said against product and customer names.
// Speech-to-text may return Hindi words in Devanagari ("चीनी") or in Roman letters with any
// spelling ("cheeni", "chini"), so everything is compared in a rough Roman form.

const VOWELS: Record<string, string> = {
  अ: "a", आ: "a", इ: "i", ई: "i", उ: "u", ऊ: "u", ए: "e", ऐ: "ai", ओ: "o", औ: "au", ऋ: "ri",
};
const SIGNS: Record<string, string> = {
  "ा": "a", "ि": "i", "ी": "i", "ु": "u", "ू": "u", "े": "e", "ै": "ai", "ो": "o", "ौ": "au", "ृ": "ri", "ॉ": "o",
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

// Everyday Hindi words in Devanagari → the Roman keyword the parser already knows ("आज कितनी बिक्री हुई"
// reads like "aaj kitni sale hui"). Only grammar, verbs, numbers and units: product and customer names
// are not listed, they fall through to transliterate() and are matched by sound as before.
const HINDI_WORDS: Record<string, string> = {
  आज: "aaj", कल: "kal", इस: "is", पिछले: "pichhle", पिछला: "pichhla", हफ्ते: "hafte", हफ़्ते: "hafte", हफ्ता: "hafta", सप्ताह: "hafte", महीने: "mahine", महीना: "mahina", अगले: "agle",
  कितना: "kitna", कितनी: "kitni", कितने: "kitne", क्या: "kya", कौन: "kaun", किस: "kis", किसे: "kisse", किससे: "kisse", कब: "kab", बताओ: "batao", बताइए: "batao", बताएं: "batao", बता: "batao", दिखाओ: "dikhao", दिखाइए: "dikhao",
  बिक्री: "sale", सेल: "sale", कमाई: "kamai", कमाया: "kamaya", हिसाब: "hisaab", हुई: "hui", हुआ: "hua", हुयी: "hui", हाल: "haal", सारांश: "summary", रिपोर्ट: "report",
  है: "hai", हैं: "hai", का: "ka", की: "ki", के: "ke", में: "mein", से: "se", को: "ko", ने: "ne", और: "aur", भी: "bhi", पर: "pe",
  स्टॉक: "stock", बचा: "bacha", बची: "bachi", बचे: "bache", खत्म: "khatam", ख़त्म: "khatam", कम: "kam", बाकी: "baaki", बाक़ी: "baaki",
  उधार: "udhaar", उधारी: "udhaar", खाता: "khata", खाते: "khaate", देना: "dena", ग्राहक: "customer", कस्टमर: "customer", ग्राहकों: "customer",
  बेचा: "becha", बेची: "becha", बेचे: "becha", आया: "aaya", आई: "aayi", आए: "aaye", आये: "aaye", मंगवाना: "mangwana", मंगाना: "mangwana", मंगवाऊं: "mangwaun", मंगवाऊँ: "mangwaun", खरीदूँ: "kharidun", खरीदूं: "kharidun", खरीदा: "kharida", खरीदे: "kharide", खरीदना: "kharidne",
  टूट: "toot", टूटे: "toot", टूटा: "toot", गए: "gaye", गये: "gaye", गई: "gayi", खराब: "kharab", असल: "asal", असलियत: "asal", गिनती: "ginti",
  दिया: "diya", दिए: "diye", दिये: "diye", दी: "diya", दे: "de", लिया: "liya", लिए: "liye", चुका: "chuka", चुकाया: "chukaya", वापस: "wapas", जमा: "jama",
  हाँ: "haan", हां: "haan", हा: "haan", जी: "ji", नहीं: "nahi", नही: "nahi", ठीक: "theek", सही: "sahi", सेव: "save", करो: "karo", कर: "kar", करें: "karo", करिए: "kariye", कीजिए: "kijiye", कीजिये: "kijiye",
  रहने: "rehne", छोड़ो: "chhodo", छोड़: "chhodo", रद्द: "cancel", कैंसिल: "cancel", बिल्कुल: "bilkul", पक्का: "pakka", ओके: "ok", गलत: "galat", मत: "mat", दीजिए: "dijiye", दीजिये: "dijiye", कृपया: "please",
  नकद: "cash", कैश: "cash", यूपीआई: "upi", ऑनलाइन: "online", गूगल: "google", फोनपे: "phonepe", पेटीएम: "paytm",
  किलो: "kilo", किलोग्राम: "kilogram", ग्राम: "gram", लीटर: "litre", पैकेट: "packet", दर्जन: "darjan", बोतल: "bottle", पीस: "piece", नग: "piece",
  एक: "ek", दो: "do", तीन: "teen", चार: "char", पाँच: "paanch", पांच: "paanch", छह: "chhe", छः: "chhe", सात: "saat", आठ: "aath", नौ: "nau", दस: "das", बारह: "barah", पंद्रह: "pandrah", बीस: "bees", पच्चीस: "pachees", तीस: "tees", चालीस: "chalis", पचास: "pachas", सौ: "sau", हज़ार: "hazaar", हजार: "hazaar", लाख: "lakh", आधा: "aadha", आधी: "aadhi", आधे: "aadha", डेढ़: "dedh", ढाई: "dhai",
  रुपये: "rupaye", रुपए: "rupaye", रुपया: "rupaye", रूपये: "rupaye", प्रतिशत: "percent", पैसे: "paise", पैसा: "paisa", निकाल: "nikal", सकता: "sakta", सकती: "sakti", हूँ: "hoon", हूं: "hoon", मांग: "maang", माँग: "maang", मांगना: "maang", रहा: "raha", रहे: "rahe", लूँ: "lun", लूं: "lun", लेने: "lene", लेना: "lena",
  रेट: "rate", दाम: "daam", भाव: "bhaav", कीमत: "keemat", पिछली: "pichli", एंट्री: "entry", आखिरी: "aakhri", आख़िरी: "aakhri", हटाओ: "hatao", हटा: "hatao", हटाइए: "hatao", हटाना: "hatao", रखो: "rakho", बदलो: "badlo", अब: "ab",
  खर्च: "kharch", खर्चा: "kharcha", किराया: "kiraya", बिजली: "bijli", तनख्वाह: "tankhwah", वेतन: "vetan", भाड़ा: "bhada", मरम्मत: "marammat", ट्रांसपोर्ट: "transport", पैकेजिंग: "packaging", डिलीवरी: "delivery", बिल: "bill", भरा: "bhara", डिस्काउंट: "discount", स्कीम: "scheme", ऑफर: "offer", घर: "ghar", सप्लायर: "supplier", डिस्ट्रीब्यूटर: "distributor", बजट: "budget", वसूल: "vasool",
  नया: "naya", नई: "naya", प्रोडक्ट: "product", जोड़ो: "jodo", जोड़ें: "jodo", जोड़: "jodo", जोड़ना: "jodo", सामान: "saamaan", ऐड: "add",
  करना: "karna", करूं: "karun", करूँ: "karun", चाहिए: "chahiye", होगी: "hogi", होगा: "hoga", अंदाज़ा: "andaaza", अंदाजा: "andaaza", पड़ेगा: "padega", पड़ेगी: "padega", पड़: "pad", मंगवाने: "mangwana", ऑर्डर: "order",
  सिंह: "singh", मुनाफ़ा: "munafa", मुनाफा: "munafa", मुनाफ़े: "munafa", नफा: "munafa", नमस्ते: "namaste", नमस्कार: "namaskar", धन्यवाद: "dhanyavaad", शुक्रिया: "shukriya", हेलो: "hello", मदद: "madad", कैसे: "kaise", सकते: "sakte", तुलना: "tulna", ज़्यादा: "zyada", ज्यादा: "zyada",
};
const HINDI = new Map(Object.entries(HINDI_WORDS).map(([k, v]) => [k.normalize("NFC"), v]));

/** Devanagari everyday words → their Roman keyword (see HINDI_WORDS); anything else is left for transliterate(). */
export function canon(text: string): string {
  return text
    .normalize("NFC")
    .replace(/[।॥]/g, " ")
    .replace(/[\u0900-\u097F]+/g, (w) => (HINDI.has(w) ? ` ${HINDI.get(w)} ` : w));
}

/** Lowercase Roman text with only letters, digits and single spaces. */
export function normalize(text: string): string {
  return transliterate(canon(text))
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
