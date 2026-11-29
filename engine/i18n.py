"""Human-readable engine text in English and Hindi. Keys are the English templates ({name} placeholders,
str.format style); callers format numbers as before. Hindi is Devanagari only. Missing Hindi falls back to English."""

HI = {
    "Cash crunch ahead": "आगे नकदी की तंगी",
    "Cash crunch ahead around day {d}": "लगभग दिन {d} पर नकदी की तंगी",
    "{p} chance cash dips below zero in 30 days; worst-case gap ~₹{gap}. Hold non-urgent purchases and collect credit first.":
        "30 दिनों में नकदी शून्य से नीचे जाने की {p} संभावना है; सबसे बुरी स्थिति में कमी लगभग ₹{gap} की होगी। ज़रूरी न हो तो ख़रीद रोकें और पहले उधार वसूलें।",
    "Collect overdue credit": "बकाया उधार वसूलें",
    "₹{amt} is past each customer's usual repayment time. Start with {list}.":
        "₹{amt} हर ग्राहक के सामान्य भुगतान समय से ऊपर हो चुका है। शुरुआत इनसे करें: {list}।",
    "{c} (₹{a}, {age}d vs usual {usual}d)": "{c} (₹{a}, {age} दिन, सामान्यतः {usual} दिन)",
    "Buy today: ₹{sp} basket": "आज ख़रीदें: ₹{sp} की टोकरी",
    "Buy today: ₹{sp} basket (take the supplier scheme)": "आज ख़रीदें: ₹{sp} की टोकरी (सप्लायर की स्कीम लें)",
    "Best use of cash: {items}.": "नकदी का सबसे अच्छा उपयोग: {items}।",
    "{name} x{q}": "{name} × {q}",
    "Do not restock: cash locked in slow stock": "दोबारा स्टॉक न मँगाएँ: धीमे बिकने वाले माल में नकदी फँसी है",
    "₹{tot} sits above 3 weeks of demand. Biggest: {list}.": "₹{tot} का माल 3 हफ़्ते की माँग से ज़्यादा पड़ा है। सबसे ज़्यादा: {list}।",
    "{name} ({d} days)": "{name} ({d} दिन)",
    "Running low, not in today's basket": "स्टॉक कम है, आज की टोकरी में नहीं",
    "{names} will run out within 3 days and are not in the recommended basket.": "{names} 3 दिन में ख़त्म हो जाएँगे और सुझाई गई टोकरी में नहीं हैं।",
    "You can safely withdraw ₹{amt}": "आप सुरक्षित रूप से ₹{amt} निकाल सकते हैं",
    "Keeps the chance of running out of cash within 30 days under 5%, after today's purchases.":
        "आज की ख़रीद के बाद भी 30 दिनों में नकदी ख़त्म होने की संभावना 5% से कम रहती है।",
    "₹{a} of this basket is expected to sit unsold or expire (vs ₹{b} now).":
        "इस टोकरी का ₹{a} का माल बिना बिके पड़ा रहने या ख़राब होने की आशंका है (अभी ₹{b})।",
    "Cash-out risk goes {a} -> {b}; worst-case gap ₹{c}.": "नकदी ख़त्म होने का जोखिम {a} से बढ़कर {b} हो जाता है; सबसे बुरी स्थिति में कमी ₹{c}।",
    "Negotiate: buy only ₹{s} of fast movers at the same {d} off": "मोलभाव करें: उसी {d} छूट पर केवल ₹{s} का तेज़ बिकने वाला माल ख़रीदें",
    "₹{amt} due in {day} day(s); collections slip by {delay} days.": "₹{amt} {day} दिन में देना है; वसूली {delay} दिन देर से होगी।",
    "Recovery plan: {parts}": "सुधार योजना: {parts}",
    "spend ₹{freed} less on stock today": "आज स्टॉक पर ₹{freed} कम ख़र्च करें",
    "spend ₹{freed} less on stock today (defer {cut})": "आज स्टॉक पर ₹{freed} कम ख़र्च करें (टालें: {cut})",
    "restock about 40% leaner this month": "इस महीने लगभग 40% कम माल मँगाएँ",
    "chase ₹{push} of the ₹{tot} overdue credit this week": "इस हफ़्ते ₹{tot} के बकाया उधार में से ₹{push} वसूलें",
    "lower profit per rupee than what made the cut": "चुने गए माल की तुलना में प्रति रुपया मुनाफ़ा कम है",
    "trimmed to fit the budget": "बजट में आने के लिए घटाया गया",
}


def tr(lang, key, **v):
    s = HI.get(key, key) if lang == "hi" else key
    return s.format(**v) if v else s
