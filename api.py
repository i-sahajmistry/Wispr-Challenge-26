"""FastAPI over the engine, serving a seeded demo shop.  uvicorn api:app --host 0.0.0.0 --port 8000"""
import threading
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from engine.sim import Shop, run, baseline, NAMES
from engine.advisor import Advisor, Engine
from engine.copilot import Copilot, parse_entries
from engine.cash import receivables

app = FastAPI(title="Dukaan CFO")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])
lock, cache = threading.Lock(), {}


@app.get("/", include_in_schema=False)
def root():
    """The engine has no UI of its own: the web app (web/, port 3000) is the UI and calls /v1/*."""
    return dict(service="Dukaan CFO decision engine", ui="Open the web app (default http://localhost:3000), not this port.", docs="/docs",
                endpoints=["POST /v1/briefing", "POST /v1/forecast", "POST /v1/plan", "POST /v1/whatif", "POST /v1/collections", "POST /v1/credit"])


@app.get("/health", include_in_schema=False)
def health(): return dict(ok=True)


def boot():
    """A mid-size kirana, 90 days into the owner's own routine, stopped on the first offer day so there is a live scheme to judge."""
    s = Shop("mid", 7); run(s, baseline, 60); run(s, Engine(), 75)
    while s.day not in s.offers: run(s, Engine(), s.day + 1)  # (the Engine instance is rebuilt each hop; fine for a demo)
    s.morning(); cache.clear(); cache["shop"] = s; cache["adv"] = Advisor(s); cache["copilot"] = Copilot(cache["adv"])


def get():
    with lock:
        if "shop" not in cache: boot()
    return cache["shop"], cache["adv"]


def memo(key, fn):
    with lock:
        if key not in cache: cache[key] = fn()
    return cache[key]


class Chat(BaseModel): text: str
class Entries(BaseModel): entries: list[dict]


@app.get("/briefing")
def briefing(): s, a = get(); return memo("briefing", a.briefing) | dict(shop=dict(name="Sharma General Store", date=str(s.dow[s.day]) and ""), offer=s.offers.get(s.day))
@app.get("/forecast")
def forecast(): s, a = get(); return memo("forecast", a.forecast)
@app.get("/optimize")
def optimize(budget: float): s, a = get(); d = a.decide(budget=budget); o = a.orders(d); return dict(budget=budget, spend=round(sum(x["cost"] for x in o)), expected_profit=round(d["gain"]), items=a.items(d["basket"]))
@app.post("/whatif")
def whatif(action: dict): s, a = get(); return a.whatif(action)
@app.get("/score")
def score(): s, a = get(); return memo("score", a.score)
@app.get("/skus")
def skus(): return NAMES
@app.post("/chat")
def chat(c: Chat): get(); return cache["copilot"].chat(c.text)
@app.post("/ledger/preview")
def preview(c: Chat): s, a = get(); return dict(entries=parse_entries(c.text, s, cache["copilot"].client))
@app.post("/ledger/confirm")
def confirm(e: Entries):
    s, a = get()
    with lock:
        for x in e.entries: s.post(x)
        for k in ("briefing", "forecast", "score"): cache.pop(k, None)
        cache["adv"] = Advisor(s, a.fc); cache["copilot"] = Copilot(cache["adv"])
    return dict(ok=True, cash=round(s.cash), receivables=round(sum(r[1] for r in s.recv)))
@app.post("/reset")
def reset():
    with lock: cache.clear()
    get(); return dict(ok=True)


# ---------------------------------------------------------------------------------------------------
# /v1: stateless engine for a live shop. The caller (the Next.js app) sends a snapshot of its books
# (see engine/snapshot.py) and gets decisions back. Amounts are rupees.
# ---------------------------------------------------------------------------------------------------
import datetime as dt
import numpy as np
from engine.snapshot import SnapshotShop
from engine.cash import customer_params, credit_limit
from engine.optimize import plan as _plan
from engine.i18n import tr


class Snap(BaseModel):
    snapshot: dict
    budget: float | None = None
    action: dict | None = None
    days: int = 30
    lang: str = "en"  # "en" | "hi": language of the human-readable text


def _adv(snap, lang="en"):
    sh = SnapshotShop(snap); a = Advisor(sh); a.lang = "hi" if lang == "hi" else "en"; return sh, a


def _lines(sh, items):
    for x in items: x["id"], x["pack"], x["unit"] = sh.pid[x["sku"]], int(sh.pack[x["sku"]]), sh.snap["products"][x["sku"]].get("unit", "")
    return items


def _metrics_items(sh, res):
    for k in ("alternative",):
        if res.get(k) and "items" in res[k]: _lines(sh, res[k]["items"])
    return res


@app.post("/v1/briefing")
def v1_briefing(r: Snap):
    sh, a = _adv(r.snapshot, r.lang); b = a.briefing(); _lines(sh, b["basket"]); return b


@app.post("/v1/forecast")
def v1_forecast(r: Snap):
    sh, a = _adv(r.snapshot, r.lang); f = a.forecast(everything=True)
    for x in f["stock"]: x["stockout_on"] = (sh.today + dt.timedelta(days=int(x["days_left"]))).isoformat() if x["days_left"] < 60 else None
    names = {n: i for i, n in enumerate(sh.names)}
    for x in f["stock"]: x["id"] = sh.pid[names[x["name"]]]
    p = f["cash"]; f["cash"]["dates"] = [(sh.today + dt.timedelta(days=i)).isoformat() for i in range(len(p["p50"]))]
    f["cash"]["crunch_day"] = next((i + 1 for i, q in enumerate(p["p_short"]) if q > .2), None)
    f["score"] = a.score()
    return f


@app.post("/v1/plan")
def v1_plan(r: Snap):
    sh, a = _adv(r.snapshot, r.lang)
    default = a.safe_budget()
    budget = r.budget if r.budget is not None else default
    ideal, pick = a.decide(), a.decide(budget=budget)
    o = a.orders(pick); m = a.sim(o, H=30)
    chosen = _lines(sh, a.items(pick["basket"])); drop = []
    for i, q in ideal["basket"].items():
        if pick["basket"].get(i, 0) < q:
            drop.append(dict(sku=i, name=sh.names[i], id=sh.pid[i], ideal_qty=q, got_qty=pick["basket"].get(i, 0), cost=round(float((q - pick["basket"].get(i, 0)) * sh.cost()[i])),
                             reason=tr(a.lang, "lower profit per rupee than what made the cut" if pick["basket"].get(i, 0) == 0 else "trimmed to fit the budget")))
    spend = sum(x["cost"] for x in o); ideal_spend = sum(x["cost"] for x in a.orders(ideal))
    return dict(budget=budget, default_budget=default, spend=round(spend), expected_profit=round(pick["gain"]), items=chosen, dropped=sorted(drop, key=lambda d: -d["cost"]),
                ideal=dict(spend=round(ideal_spend), expected_profit=round(ideal["gain"])), pay_now=round(sum(x["cost"] for x in o if x["pay"] == 0)), on_credit=round(sum(x["cost"] for x in o if x["pay"] > 0)), cash_after=round(sh.cash - sum(x["cost"] for x in o if x["pay"] == 0)),
                metrics=a.metrics(m), cash_path=dict(p10=m["path"][10].round().tolist(), p50=m["path"][50].round().tolist(), p90=m["path"][90].round().tolist()))


@app.post("/v1/whatif")
def v1_whatif(r: Snap):
    sh, a = _adv(r.snapshot, r.lang); res = a.whatif(r.action or {}); return _metrics_items(sh, res)


@app.post("/v1/collections")
def v1_collections(r: Snap):
    sh, a = _adv(r.snapshot, r.lang); rec = receivables(sh); cmu, sd, pd = customer_params(sh); idx = {n: i for i, n in enumerate(sh.cust)}
    for x in rec: x["expected"] = round(x["amount"] * (1 - pd[idx[x["customer"]]])); x["id"] = sh.snap["customers"][idx[x["customer"]]]["id"]
    return dict(customers=sorted(rec, key=lambda d: (not d["overdue"], -d["expected"])), overdue=round(sum(x["amount"] for x in rec if x["overdue"])), total=round(sum(x["amount"] for x in rec)))


@app.post("/v1/credit")
def v1_credit(r: Snap):
    sh, a = _adv(r.snapshot, r.lang); cp = customer_params(sh)
    return dict(customers=[dict(id=sh.snap["customers"][c]["id"], **credit_limit(sh, c, cp)) for c in range(len(sh.cust))])
