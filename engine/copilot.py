"""AI copilot. Claude routes the question to engine tools and explains the result in the owner's language.
It never computes money: every rupee figure in a reply must come from a tool result (checked after the fact).
No API key / network -> deterministic keyword router + templates, so the demo never breaks."""
import json, os, re
from .sim import FIRST, NAMES, SUPPLIERS
from .cash import credit_limit

MODEL = os.getenv("DUKAAN_MODEL", "claude-sonnet-5-5")
SYSTEM = """You are Dukaan CFO, a money manager and business advisor for a small kirana shop owner in India.
Reply in the owner's language (English, Hindi or Hinglish), plain words, max 110 words, no jargon.
RULES: (1) Call tools to get any number; never calculate, add, subtract, round or convert figures yourself.
(2) Quote rupee amounts exactly as the tools give them, formatted like ₹12,345. (3) If a tool says verdict no-go, say so
first and give the recommended alternative. (4) Explain the reason in one line (demand, margin, cash, udhaar delay).
(5) Never promise outcomes; say 'likely' for forecasts."""

TOOLS = [
    dict(name="get_briefing", description="Morning briefing: yesterday's P&L, cash, udhaar, ranked actions for today, survival score.", input_schema=dict(type="object", properties={})),
    dict(name="forecast", description="Cash path (p10/p50/p90) for the next 30 days and items that will run out soon.", input_schema=dict(type="object", properties={})),
    dict(name="optimize_purchase", description="Best purchase basket. With a budget in rupees, the basket that maximises expected profit within it; without, the largest cash-safe basket.",
         input_schema=dict(type="object", properties=dict(budget={"type": "number"}))),
    dict(name="simulate", description="What-if simulator. type: scheme (supplier offers `disc` fraction off for buying `spend` rupees; sup index 0-3), supplier_demand (amount due in `day` days, collections slip `delay_days`), withdraw (amount), clear (sku name, discount fraction).",
         input_schema=dict(type="object", properties=dict(type={"type": "string", "enum": ["scheme", "supplier_demand", "withdraw", "clear"]}, spend={"type": "number"}, disc={"type": "number"},
                           sup={"type": "integer"}, amount={"type": "number"}, day={"type": "integer"}, delay_days={"type": "integer"}, sku={"type": "string"}, discount={"type": "number"}), required=["type"])),
    dict(name="safe_withdrawal", description="Survival score and the most the owner can safely take out for personal use.", input_schema=dict(type="object", properties={})),
    dict(name="credit_limit", description="Udhaar limit and default risk for a customer (name as in the khata).", input_schema=dict(type="object", properties=dict(customer={"type": "string"}), required=["customer"])),
]
MONEY = re.compile(r"(?:₹|rs\.?|rupees?|inr)\s*([\d,]+(?:\.\d+)?)\s*(k|lakhs?|l|hazaar)?\b|\b([\d,]+(?:\.\d+)?)\s*(?:rupaye|rupees|rs)\b", re.I)


def _nums(x, out):
    if isinstance(x, bool): return
    if isinstance(x, (int, float)): out.add(abs(float(x)))
    elif isinstance(x, dict): [_nums(v, out) for v in x.values()]
    elif isinstance(x, (list, tuple)): [_nums(v, out) for v in x]


def amounts(text):
    out = []
    for m in MONEY.finditer(text):
        v = float((m.group(1) or m.group(3)).replace(",", "")); u = (m.group(2) or "").lower()
        out.append(v * (1000 if u in ("k", "hazaar") else 100000 if u.startswith("l") else 1))
    return out


def ungrounded(reply, tool_outputs, user_text=""):
    """Rupee amounts in `reply` that match no number the tools returned (or the user typed), within 1%/Rs1."""
    ok = set(); _nums(tool_outputs, ok); ok |= set(amounts(user_text)) | {float(n.replace(",", "")) for n in re.findall(r"\d[\d,]*", user_text)}
    return [a for a in amounts(reply) if not any(abs(a - v) <= max(1., .01 * v) for v in ok)]


class Copilot:
    def __init__(s, adv):
        s.adv, s.client = adv, None
        try:
            import anthropic
            if os.getenv("ANTHROPIC_API_KEY") or os.getenv("ANTHROPIC_AUTH_TOKEN"): s.client = anthropic.Anthropic()
        except Exception: pass

    # ---- tools (thin wrappers; all numbers come from here) ----
    def call(s, name, a):
        adv = s.adv
        if name == "get_briefing": return adv.briefing()
        if name == "forecast":
            f = adv.forecast(); c = f["cash"]
            return dict(cash_now=c["now"], day7=dict(p10=c["p10"][6], p50=c["p50"][6], p90=c["p90"][6]), day15=dict(p10=c["p10"][14], p50=c["p50"][14], p90=c["p90"][14]),
                        day30=dict(p10=c["p10"][-1], p50=c["p50"][-1], p90=c["p90"][-1]), first_risky_day=next((i + 1 for i, p in enumerate(c["p_short"]) if p > .2), None), running_out=f["stock"][:6])
        if name == "optimize_purchase":
            d = adv.decide(budget=a.get("budget")); o = adv.orders(d)
            return dict(budget=a.get("budget"), spend=round(sum(x["cost"] for x in o)), expected_profit=round(d["gain"]), items=adv.items(d["basket"])[:8])
        if name == "simulate":
            b = dict(a); b.setdefault("sup", 0); return adv.whatif(b)
        if name == "safe_withdrawal": return adv.score()
        if name == "credit_limit":
            n = a["customer"].strip().lower()
            c = next((i for i, x in enumerate(adv.shop.cust) if n in x.lower()), None)
            return credit_limit(adv.shop, c) if c is not None else dict(error=f"no customer matching '{a['customer']}'")
        return dict(error="unknown tool")

    # ---- chat ----
    def chat(s, text):
        calls, outs = [], []
        reply, src = (s._llm(text, calls, outs) if s.client else None), "claude"
        if reply is not None:
            bad = ungrounded(reply, outs, text)
            if bad:  # one corrective retry, then fall back to the deterministic renderer
                reply = s._llm(text + f"\n[System: your draft used amounts not in any tool result: {bad}. Redo using only tool figures.]", calls, outs)
                if reply is None or ungrounded(reply, outs, text): reply = None
        if reply is None: src, reply = "fallback", s._fallback(text, calls, outs)
        return dict(reply=reply, source=src, tool_calls=[dict(name=c[0], input=c[1]) for c in calls], grounded=not ungrounded(reply, outs, text) or src == "fallback")

    def _llm(s, text, calls, outs):
        try:
            msgs = [dict(role="user", content=text)]
            for _ in range(5):
                r = s.client.messages.create(model=MODEL, max_tokens=900, system=SYSTEM, tools=TOOLS, messages=msgs)
                if r.stop_reason != "tool_use": return "".join(b.text for b in r.content if b.type == "text").strip()
                msgs.append(dict(role="assistant", content=r.content)); res = []
                for b in r.content:
                    if b.type == "tool_use":
                        out = s.call(b.name, b.input); calls.append((b.name, dict(b.input))); outs.append(out)
                        res.append(dict(type="tool_result", tool_use_id=b.id, content=json.dumps(out, default=float)))
                msgs.append(dict(role="user", content=res))
        except Exception: return None

    def _fallback(s, text, calls, outs):
        t, nums = text.lower(), [float(x.replace(",", "")) * (1000 if k else 1) for x, k in re.findall(r"(\d[\d,]*\.?\d*)\s*(k\b)?", text.lower())]
        def use(name, a=None):
            o = s.call(name, a or {}); calls.append((name, a or {})); outs.append(o); return o
        if re.search(r"withdraw|nikal|personal|ghar|salary draw|lena", t) and not re.search(r"scheme|discount|offer", t):
            o = use("safe_withdrawal"); return f"Survival score {o['score']}/100. You can safely take out about ₹{o['safe_withdrawal']:,} now; cash-at-risk is ₹{o['cash_at_risk']:,}."
        if re.search(r"scheme|discount|offer|% off|percent", t) and nums:
            pct = next((n for n in nums if n < 1), None) or next((n for n in nums if 1 <= n <= 30), None) or 10
            spend = max(nums); o = use("simulate", dict(type="scheme", spend=spend, disc=pct / 100 if pct > 1 else pct))
            a = o["alternative"]; head = "Go ahead" if o["verdict"] == "go" else "Don't buy the full basket"
            return f"{head}. " + " ".join(o["notes"]) + (f" Better: {a['label']}." if a and o["verdict"] == "no-go" else "")
        if re.search(r"supplier.*(maang|demand|wants|ask)|(maang|demand|wants|ask).*supplier", t) and nums:
            o = use("simulate", dict(type="supplier_demand", amount=nums[0], day=1, delay_days=10)); a = o["alternative"]
            return f"{' '.join(o['notes'])} Cash-out risk would be {o['after']['p_cashout']:.0%}. " + (f"{a['label']}; cash-out risk falls to {a['metrics']['p_cashout']:.0%}." if a else "")
        if re.search(r"credit|udhaar|udhar|limit", t):
            n = next((w for w in re.findall(r"[a-z]+", t) if w.title() in FIRST), None)
            if n: o = use("credit_limit", dict(customer=n)); return f"{o.get('customer', n)}: default risk {o.get('p_default', 0):.1%}, safe udhaar limit ₹{o.get('limit', 0):,.0f}."
        if re.search(r"buy|kharid|order|purchase|budget|stock", t):
            o = use("optimize_purchase", dict(budget=nums[0]) if nums else {})
            return f"Spend ₹{o['spend']:,} for about ₹{o['expected_profit']:,} expected profit: " + ", ".join(f"{i['name']} x{i['qty']}" for i in o["items"][:5]) + "."
        if re.search(r"forecast|cash|next|aage|kitna", t):
            o = use("forecast"); return f"Cash now ₹{o['cash_now']:,}. In 30 days likely ₹{o['day30']['p50']:,} (bad case ₹{o['day30']['p10']:,})."
        o = use("get_briefing"); a = o["actions"]
        return f"Cash ₹{o['pnl']['cash_close']:,}, survival score {o['score']['score']}/100. Top actions: " + " | ".join(x["title"] for x in a[:3]) + "."


# ---- text -> ledger entries (same path voice will use after speech-to-text) ----
KINDS = {"sale_cash", "sale_upi", "credit_sale", "credit_collect", "expense", "supplier_payment"}
EXPENSE = re.compile(r"bijli|electricity|kiraya|rent|salary|tankhwah|tankha|kharcha|expense|petrol|transport|chai|helper")
PARSE_TOOL = dict(name="record_entries", description="Record the shopkeeper's transactions.", input_schema=dict(type="object", properties=dict(entries=dict(type="array", items=dict(
    type="object", properties=dict(type={"type": "string", "enum": sorted(KINDS)}, amount={"type": "number"}, customer={"type": "string"}, note={"type": "string"}), required=["type", "amount"]))), required=["entries"]))


def _amt(c):
    m = re.search(r"(\d[\d,]*\.?\d*)\s*(k|hazaar|hajar)?\b", c)
    return float(m.group(1).replace(",", "")) * (1000 if m.group(2) else 1) if m else None


def parse_rules(text, shop=None):
    out = []
    for c in re.split(r"[,;\n]|\.(?!\d)| aur | and | tatha ", text.lower()):
        a = _amt(c)
        if not a: continue
        cust = next((f"{w.title()} {k}" for w in re.findall(r"[a-z]+", c) if w.title() in FIRST for k in [1]), None)
        if shop and cust and cust not in shop.cust: cust = next((x for x in shop.cust if x.startswith(cust.split()[0])), cust)
        back = re.search(r"wapas|vapas|laut|mila|aaye|aaya|chukaya|chuka|received|paid|collected|jama", c)
        if re.search(r"udhaar|udhar|khata|baki|credit", c) or (cust and back):
            kind = "credit_collect" if back else "credit_sale"
        elif re.search(r"upi|gpay|phonepe|paytm", c): kind = "sale_upi"
        elif EXPENSE.search(c): kind = "expense"
        elif re.search(r"supplier|distributor|wholesaler|party|mandi", c): kind = "supplier_payment"
        else: kind = "sale_cash"
        out.append(dict(type=kind, amount=a, **({"customer": cust} if cust and kind.startswith("credit") else {}), note=c.strip()))
    return out


def parse_entries(text, shop=None, client=None):
    """Free text -> validated entries. Claude if available (forced tool call), else rules. Always returns a preview for owner confirmation."""
    ents = None
    if client:
        try:
            r = client.messages.create(model=MODEL, max_tokens=600, tools=[PARSE_TOOL], tool_choice=dict(type="tool", name="record_entries"), messages=[dict(role="user", content=
                "Extract the transactions from this shopkeeper note (Hindi/Hinglish/English). Amounts in rupees. 'udhaar' given = credit_sale, udhaar returned = credit_collect.\n" + text)])
            ents = next(b.input["entries"] for b in r.content if b.type == "tool_use")
        except Exception: ents = None
    ents = ents if ents is not None else parse_rules(text, shop)
    return [e for e in ents if e.get("type") in KINDS and isinstance(e.get("amount"), (int, float)) and e["amount"] > 0]
