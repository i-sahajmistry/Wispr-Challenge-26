// Turns a Roman-script Hinglish reply into text a Hindi voice reads well.
// Sarvam's voices read Hindi words properly only in Devanagari, but read English words
// ("sale", "stock", "UPI") fine in Roman script. The replies come from our own templates,
// so a fixed word list is exact and instant, unlike model-based transliteration, which can
// swap a word for a different one ("udhaar" came back as "क़ुर्बान").

const WORDS: Record<string, string> = {
  // Grammar and everyday words
  aap: "आप", aapka: "आपका", aapke: "आपके", aapki: "आपकी", apna: "अपना", apne: "अपने", apni: "अपनी",
  main: "मैं", mujhe: "मुझे", mera: "मेरा", meri: "मेरी", mere: "मेरे", hum: "हम", hamein: "हमें", humne: "हमने",
  yeh: "यह", ye: "ये", woh: "वह", wo: "वो", is: "इस", isi: "इसी", iss: "इस", iske: "इसके", isko: "इसको", isliye: "इसलिए",
  us: "उस", uska: "उसका", uske: "उसके", uski: "उसकी", usko: "उसको", usne: "उसने", usse: "उससे",
  unka: "उनका", unke: "उनके", unki: "उनकी", unko: "उनको", unhe: "उन्हें", unhone: "उन्होंने", inhe: "इन्हें", inko: "इनको",
  hai: "है", hain: "हैं", ho: "हो", hoga: "होगा", hogi: "होगी", honge: "होंगे", hona: "होना", hua: "हुआ", hui: "हुई", hue: "हुए",
  tha: "था", thi: "थी", thin: "थीं",
  ka: "का", ki: "की", ke: "के", ko: "को", se: "से", mein: "में", me: "में", par: "पर", pe: "पे", tak: "तक", ne: "ने",
  aur: "और", ya: "या", to: "तो", bhi: "भी", hi: "ही", sirf: "सिर्फ़", lekin: "लेकिन", magar: "मगर", balki: "बल्कि",
  yaani: "यानी", jaise: "जैसे", kyunki: "क्योंकि", agar: "अगर", toh: "तो", phir: "फिर", ab: "अब", abhi: "अभी",
  nahi: "नहीं", nahin: "नहीं", na: "ना", haan: "हाँ", haa: "हाँ", ji: "जी", theek: "ठीक", thik: "ठीक", accha: "अच्छा", achha: "अच्छा",
  kya: "क्या", kitna: "कितना", kitni: "कितनी", kitne: "कितने", kab: "कब", kaun: "कौन", kaunsi: "कौनसी", kaunsa: "कौनसा",
  kis: "किस", kisi: "किसी", kisne: "किसने", kaise: "कैसे", kahan: "कहाँ", kyun: "क्यों",
  koi: "कोई", kuch: "कुछ", sab: "सब", sabse: "सबसे", har: "हर", kul: "कुल", bahut: "बहुत", thoda: "थोड़ा", thodi: "थोड़ी",
  kam: "कम", zyada: "ज़्यादा", jyada: "ज़्यादा", utna: "उतना", utni: "उतनी", itna: "इतना", itni: "इतनी", lagbhag: "लगभग",
  bilkul: "बिल्कुल", pakka: "पक्का", sahi: "सही", galat: "ग़लत", naya: "नया", nayi: "नई", naye: "नए", purana: "पुराना", purani: "पुरानी",
  pehle: "पहले", baad: "बाद", aage: "आगे", wapas: "वापस", dobara: "दोबारा", jaldi: "जल्दी", aakhri: "आख़िरी",
  wala: "वाला", wali: "वाली", wale: "वाले", raha: "रहा", rahi: "रही", rahe: "रहे", rahega: "रहेगा", rahne: "रहने", rehne: "रहने",
  // Verbs
  kar: "कर", karo: "करो", karein: "करें", kariye: "करिए", kijiye: "कीजिए", karna: "करना", karun: "करूँ", kiya: "किया", kiye: "किए",
  kardo: "कर दो", karne: "करने", karte: "करते", karke: "करके", karta: "करता", hoon: "हूँ", hun: "हूँ", sun: "सुन", soch: "सोच", raho: "रहो", do: "दो", de: "दे", dein: "दें", dijiye: "दीजिए", diya: "दिया", diye: "दिए", di: "दी", dena: "देना", dene: "देने",
  le: "ले", lo: "लो", lein: "लें", lijiye: "लीजिए", liya: "लिया", liye: "लिए", li: "ली", lena: "लेना", lene: "लेने",
  gaya: "गया", gayi: "गई", gaye: "गए", jayega: "जाएगा", jayegi: "जाएगी", aaya: "आया", aayi: "आई", aaye: "आए", aya: "आया", ayi: "आई",
  bata: "बता", batao: "बताओ", bataiye: "बताइए", bataya: "बताया", boliye: "बोलिए", bolo: "बोलो", bolkar: "बोलकर",
  dekho: "देखो", dekhiye: "देखिए", dekhna: "देखना", kholiye: "खोलिए", likho: "लिखो", likh: "लिख", likha: "लिखा", likhna: "लिखना",
  likhun: "लिखूँ", likhunga: "लिखूँगा", jodo: "जोड़ो", jod: "जोड़", jodna: "जोड़ना", jodun: "जोड़ूँ", hata: "हटा", hatao: "हटाओ",
  chahiye: "चाहिए", sakta: "सकता", sakti: "सकती", sakte: "सकते", chalega: "चलेगा", mila: "मिला", mili: "मिली", mile: "मिले", milti: "मिलती",
  bacha: "बचा", bachi: "बची", bache: "बचे", badha: "बढ़ा", badhi: "बढ़ी", ghata: "घटा", ghati: "घटी", gira: "गिरा",
  becha: "बेचा", bechi: "बेची", beche: "बेचे", bechne: "बेचने", bechte: "बेचते", bech: "बेच", bika: "बिका", biki: "बिकी", bike: "बिके",
  kharida: "ख़रीदा", kharide: "ख़रीदे", kharidi: "ख़रीदी", khareed: "ख़रीद", kharidun: "ख़रीदूँ", mangwa: "मंगवा", mangwana: "मंगवाना",
  mangwaun: "मंगवाऊँ", mangaya: "मंगाया", lautaya: "लौटाया", chukaya: "चुकाया", chuka: "चुका", chuki: "चुकी", chuke: "चुके",
  samajh: "समझ", suniye: "सुनिए", ruk: "रुक", rukiye: "रुकिए", chhodo: "छोड़ो", chodo: "छोड़ो", shuru: "शुरू", khatam: "ख़त्म",
  toota: "टूटा", tooti: "टूटी", toote: "टूटे", kharab: "ख़राब", phat: "फट", maan: "मान", rakhte: "रखते", rakho: "रखो",
  // Shop and money
  dukaan: "दुकान", dukan: "दुकान", dhanda: "धंधा", hisaab: "हिसाब", hisab: "हिसाब", haal: "हाल", kamai: "कमाई", kamaya: "कमाया",
  munafa: "मुनाफ़ा", nuksaan: "नुक़सान", nuksan: "नुक़सान", asli: "असली", asal: "असल", paisa: "पैसा", paise: "पैसे",
  rupaye: "रुपये", rupay: "रुपये", rupiya: "रुपया", rupee: "रुपये", rupees: "रुपये", rs: "रुपये",
  hazaar: "हज़ार", hazar: "हज़ार", sau: "सौ", lakh: "लाख",
  galla: "गल्ला", galle: "गल्ले", gulla: "गल्ला", nagad: "नक़द", nakad: "नक़द", kharch: "ख़र्च", kharcha: "ख़र्चा", bachat: "बचत",
  udhaar: "उधार", udhar: "उधार", udhari: "उधारी", baaki: "बाक़ी", baki: "बाक़ी", bakaya: "बक़ाया", khata: "खाता", khaata: "खाता",
  khaate: "खाते", khate: "खाते", bikri: "बिक्री", daam: "दाम", keemat: "क़ीमत", maal: "माल", saamaan: "सामान", saman: "सामान",
  cheez: "चीज़", cheezein: "चीज़ें", kiraya: "किराया", bijli: "बिजली", tankhwah: "तनख़्वाह", bhugtan: "भुगतान",
  andaaza: "अंदाज़ा", andaza: "अंदाज़ा", andaaze: "अंदाज़े", andaazan: "अंदाज़न", tulna: "तुलना", ginti: "गिनती", madad: "मदद",
  dhyan: "ध्यान", samay: "समय", tareekh: "तारीख़", prati: "प्रति", aadha: "आधा", dedh: "डेढ़", dhai: "ढाई", sava: "सवा",
  ek: "एक", teen: "तीन", char: "चार", paanch: "पांच", darjan: "दर्जन",
  // Time
  aaj: "आज", kal: "कल", parson: "परसों", din: "दिन", dino: "दिनों", hafta: "हफ़्ता", hafte: "हफ़्ते", mahina: "महीना", mahine: "महीने",
  saal: "साल", subah: "सुबह", shaam: "शाम", raat: "रात", pichhla: "पिछला", pichhle: "पिछले", pichle: "पिछले", agla: "अगला", agle: "अगले",
  // Goods
  cheeni: "चीनी", chini: "चीनी", chawal: "चावल", atta: "आटा", aata: "आटा", tel: "तेल", sarson: "सरसों", doodh: "दूध", dahi: "दही",
  ande: "अंडे", anda: "अंडा", namak: "नमक", haldi: "हल्दी", mirch: "मिर्च", dal: "दाल", daal: "दाल", ghee: "घी", chai: "चाय", patti: "पत्ती",
  sabun: "साबुन", biscuit: "बिस्किट",
  // Greetings
  namaste: "नमस्ते", namaskar: "नमस्कार", shukriya: "शुक्रिया", dhanyavaad: "धन्यवाद", maaf: "माफ़", bhai: "भाई", logon: "लोगों", log: "लोग",
};

const HINDI_HINTS = /\b(hai|hain|nahi|kya|ka|ki|ke|ko|mein|se|aur|tha|thi|hua|hui|diya|diye|kitna|kitni|baaki|udhaar)\b/i;

export function looksHinglish(text: string): boolean {
  return HINDI_HINTS.test(text);
}

/** "₹9,020" → "9,020 रुपये" so the amount is read before its unit. */
function sayRupees(text: string): string {
  return text.replace(/(−|-)?₹\s?([\d,]+(?:\.\d+)?)/g, (_, minus: string | undefined, amount: string) => `${minus ? "minus " : ""}${amount} रुपये`);
}

/** Pack sizes in product names ("Maggi 70g", "Amul Taaza 500ml", "Fortune 1L") said as words, not letters. */
const SIZE_UNITS: Record<string, [string, string]> = {
  g: ["ग्राम", "grams"], gm: ["ग्राम", "grams"], gms: ["ग्राम", "grams"], gram: ["ग्राम", "grams"], grams: ["ग्राम", "grams"],
  kg: ["किलो", "kilo"], kgs: ["किलो", "kilo"],
  ml: ["मिलीलीटर", "millilitres"], l: ["लीटर", "litre"], ltr: ["लीटर", "litre"], litre: ["लीटर", "litre"],
};
export function saySizes(text: string, hindi: boolean): string {
  return text.replace(/(\d+(?:\.\d+)?)\s?(kgs?|gms?|grams?|g|ml|ltr|litre|l)\b/gi, (whole, n: string, unit: string) => {
    const words = SIZE_UNITS[unit.toLowerCase()];
    return words ? `${n} ${words[hindi ? 0 : 1]}` : whole;
  });
}

/**
 * Devanagari for the Hindi words, everything else as it was. In a Hinglish sentence the
 * short words that are also English (is, to, do, main, me) are Hindi, since an English
 * sentence never gets here. Abbreviations in capitals (UPI, OK) stay as they are.
 */
export function hinglishForSpeech(text: string): string {
  return saySizes(sayRupees(text), true).replace(/[A-Za-z]+/g, (word) => {
    if (word.length > 1 && word === word.toUpperCase()) return word;
    return WORDS[word.toLowerCase()] ?? word;
  });
}

/** What to send to the voice: Devanagari-ised Hinglish, or English with amounts spelled as rupees. */
export function speechText(text: string, lang: "hi-IN" | "en-IN"): { text: string; languageCode: "hi-IN" | "en-IN" } {
  const clean = text.replace(/[*_`#]/g, "").replace(/\s+/g, " ").trim();
  if (lang === "hi-IN" && looksHinglish(clean)) return { text: hinglishForSpeech(clean), languageCode: "hi-IN" };
  return { text: saySizes(clean, false).replace(/(−|-)?₹\s?([\d,]+(?:\.\d+)?)/g, (_, m, a) => `${m ? "minus " : ""}${a} rupees`), languageCode: lang === "hi-IN" ? "hi-IN" : "en-IN" };
}
