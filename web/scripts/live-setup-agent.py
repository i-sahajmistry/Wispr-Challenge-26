#!/usr/bin/env python3
"""Drives /api/setup-agent like the browser does, with scripted owner utterances.
Needs the app running with the AI gateway token in its environment. Usage: live-setup-agent.py [en|hi|hinglish]"""
import json, sys, time, urllib.request
BASE = "http://localhost:3000"
EMPTY = {"shop": {"name": "", "city": "", "phone": ""}, "cash": {"drawer": None, "bank": None}, "products": [], "suppliers": [], "costs": []}
SCRIPTS = {
  "en": ("en", ["My shop is called Sharma General Store in Kanpur", "I sell rice, Maggi and Amul milk", "Rice I buy at 45, I have 80 kg", "Maggi standard rates are fine, I have 40 packets", "Milk I buy for 27, 24 packets", "I have 5000 rupees in the drawer and 20000 in the bank", "I also sell kala namak, I buy it for 22", "Supplier is Agarwal Traders, phone 9811122233, 7 days credit", "Rent is 12000 on the 5th, helper salary 8000 on the 1st", "That's all"], "yes please open it"),
  "hinglish": ("en", ["mera dukaan ka naam Gupta Kirana hai, Lucknow mein", "chawal, dal, Maggi, doodh aur Parle-G rakhta hoon", "sabke standard rate theek hain, chawal 40 kilo, dal 20 kilo, Maggi 30 packet, doodh 24 packet, Parle-G 50 packet", "galle mein paanch hazaar aur bank mein dedh lakh hai", "kiraya das hazaar hai har mahine ki 1 tarikh ko", "bas itna hi"], "haan kar do"),
  "hi": ("hi", ["मेरी दुकान का नाम वर्मा स्टोर है, जयपुर में", "मैं आटा, चीनी, मैगी और अमूल दूध बेचता हूँ", "सबके स्टैंडर्ड रेट ठीक हैं, आटा 50 किलो, चीनी 30 किलो, मैगी 40 पैकेट, दूध 20 पैकेट", "गल्ले में आठ हज़ार और बैंक में पचास हज़ार रुपये हैं", "बिजली का बिल तीन हज़ार है, हर महीने की 10 तारीख़", "बस इतना ही"], "हाँ, खोल दो"),
}
def call(body):
    r = urllib.request.Request(BASE + "/api/setup-agent", json.dumps(body).encode(), {"Content-Type": "application/json"})
    t = time.time()
    try:
        d = json.load(urllib.request.urlopen(r, timeout=60))
    except urllib.error.HTTPError as e:
        d = {"error": e.read().decode()[:300]}
    return d, time.time() - t
name = sys.argv[1] if len(sys.argv) > 1 else "en"
locale, lines, yes = SCRIPTS[name]
draft, msgs, awaiting, times = EMPTY, [], False, []
def turn(said):
    global draft, msgs, awaiting
    msgs = msgs + [{"role": "user", "content": said}]
    d, dt = call({"messages": msgs[-12:], "draft": draft, "locale": locale, "awaitingConfirm": awaiting})
    times.append(dt)
    if "error" in d: print(f"USER: {said}\n  ERROR {d['error']}"); return d
    draft, awaiting = d["draft"], d["awaitingConfirm"]
    msgs = msgs + [{"role": "assistant", "content": d["reply"]}]
    print(f"USER: {said}\n  BOT ({dt:.1f}s): {d['reply']}\n  products={[p['name'] for p in draft['products']]} missing={d['missing']} await={awaiting} confirm={d['confirm']}")
    return d
for l in lines: turn(l)
d = turn("ok that's everything, summarise" if locale == "en" else "बस, सारांश बताइए")
if not awaiting:
    d = turn("yes that is all, please ask me to open the shop" if locale == "en" else "ठीक है, दुकान खोलने के लिए पूछिए")
d = turn(yes)
if d.get("reask"):  # the app re-asked instead of opening; a second yes now counts
    print("  (app re-asked)"); d = turn(yes)
print("\nFINAL DRAFT:", json.dumps(draft, ensure_ascii=False))
print(f"confirm={d.get('confirm')}  turns={len(times)} avg={sum(times)/len(times):.1f}s max={max(times):.1f}s")
